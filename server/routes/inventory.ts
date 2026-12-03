import { Router } from 'express';
import { z } from 'zod';
import { type AuthedRequest, requireAuth, requireRoles, writeAuditLog } from '../auth.ts';
import { getDb } from '../db.ts';

const router = Router();

router.get('/levels', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const user = req.user!;
  const warehouseId = req.query.warehouseId ? Number(req.query.warehouseId) : null;
  const category = String(req.query.category || '');
  const lowOnly = String(req.query.lowOnly || '') === '1';
  const q = String(req.query.q || '').trim().toLowerCase();

  const clauses = ['1=1'];
  const params: unknown[] = [];

  if (warehouseId) {
    clauses.push('sl.warehouse_id = ?');
    params.push(warehouseId);
  }
  if (category) {
    clauses.push('p.category = ?');
    params.push(category);
  }
  if (lowOnly) {
    clauses.push('(sl.on_hand - sl.reserved) <= sl.min_level');
  }
  if (q) {
    clauses.push('(LOWER(p.sku) LIKE ? OR LOWER(p.name) LIKE ?)');
    params.push(`%${q}%`, `%${q}%`);
  }

  const rows = db.prepare(
    `SELECT
       sl.id, sl.product_id, sl.warehouse_id, sl.on_hand, sl.reserved,
       (sl.on_hand - sl.reserved) as available, sl.min_level,
       p.sku, p.name as product_name, p.category, p.variant, p.list_price_vnd,
       p.sale_price_vnd, p.cost_price_vnd, p.stock_status_on_website, p.requires_serial, p.tech_highlights,
       w.name as warehouse_name, w.code as warehouse_code,
       COALESCE(vel.sold_90d, 0) as sold_90d
     FROM stock_levels sl
     JOIN products p ON p.id = sl.product_id
     JOIN warehouses w ON w.id = sl.warehouse_id
     LEFT JOIN (
       SELECT oi.product_id, o.warehouse_id, SUM(oi.quantity) as sold_90d
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       WHERE o.status != 'Đã hủy' AND o.order_date >= date('now', '-90 days', 'localtime')
       GROUP BY oi.product_id, o.warehouse_id
     ) vel ON vel.product_id = sl.product_id AND vel.warehouse_id = sl.warehouse_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY available ASC, p.id ASC`
  ).all(...params) as Array<Record<string, unknown>>;

  const items = rows.map((r) => {
    const sold90 = Number(r.sold_90d || 0);
    const available = Number(r.available || 0);
    const minLevel = Number(r.min_level || 8);
    // Target 45 days of stock based on 90d velocity
    const target45d = Math.ceil((sold90 / 90) * 45);
    const suggestedReorder = available <= minLevel || available < target45d ? Math.max(0, Math.max(minLevel * 2, target45d) - available) : 0;

    const result: Record<string, unknown> = {
      ...r,
      is_low_stock: available <= minLevel,
      daily_velocity: Math.round((sold90 / 90) * 100) / 100,
      suggested_reorder_qty: suggestedReorder,
    };
    if (user.role_id !== 'owner') {
      delete result.cost_price_vnd;
    }
    return result;
  });

  res.json({ items });
});

router.get('/movements', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const warehouseId = req.query.warehouseId ? Number(req.query.warehouseId) : null;
  const movementType = String(req.query.movementType || '');
  const q = String(req.query.q || '').trim().toLowerCase();
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize || 20)));

  const clauses = ['1=1'];
  const params: unknown[] = [];

  if (warehouseId) {
    clauses.push('(sm.warehouse_id = ? OR sm.target_warehouse_id = ?)');
    params.push(warehouseId, warehouseId);
  }
  if (movementType) {
    clauses.push('sm.movement_type = ?');
    params.push(movementType);
  }
  if (q) {
    clauses.push('(LOWER(sm.movement_code) LIKE ? OR LOWER(p.sku) LIKE ? OR LOWER(p.name) LIKE ? OR LOWER(sm.note) LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }

  const total = (
    db.prepare(
      `SELECT COUNT(*) as c FROM stock_movements sm JOIN products p ON p.id = sm.product_id WHERE ${clauses.join(' AND ')}`
    ).get(...params) as { c: number }
  ).c;

  const items = db.prepare(
    `SELECT sm.*, p.sku, p.name as product_name, w.name as warehouse_name, tw.name as target_warehouse_name
     FROM stock_movements sm
     JOIN products p ON p.id = sm.product_id
     JOIN warehouses w ON w.id = sm.warehouse_id
     LEFT JOIN warehouses tw ON tw.id = sm.target_warehouse_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY sm.created_at DESC, sm.id DESC
     LIMIT ? OFFSET ?`
  ).all(...params, pageSize, (page - 1) * pageSize);

  res.json({ items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) });
});

router.post('/movements', requireAuth, requireRoles('owner', 'warehouse'), (req: AuthedRequest, res) => {
  const schema = z.object({
    movement_type: z.enum(['Nhập kho', 'Chuyển kho', 'Kiểm kê']),
    product_id: z.coerce.number().int().positive(),
    warehouse_id: z.coerce.number().int().positive(),
    target_warehouse_id: z.coerce.number().int().positive().nullable().optional(),
    quantity: z.coerce.number().int().nonnegative(),
    note: z.string().optional().default(''),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dữ liệu phiếu kho không hợp lệ.' });
    return;
  }

  const db = getDb();
  const user = req.user!;
  const data = parsed.data;

  const tx = db.transaction(() => {
    const product = db.prepare(`SELECT sku, name FROM products WHERE id = ?`).get(data.product_id) as { sku: string; name: string } | undefined;
    if (!product) throw new Error('Không tìm thấy sản phẩm.');

    const current = db.prepare(`SELECT on_hand, reserved FROM stock_levels WHERE product_id = ? AND warehouse_id = ?`).get(data.product_id, data.warehouse_id) as { on_hand: number; reserved: number } | undefined;
    if (!current) throw new Error('Không tìm thấy tồn kho tại kho đã chọn.');

    const maxM = (db.prepare(`SELECT COALESCE(MAX(id), 0) as m FROM stock_movements`).get() as { m: number }).m + 1;
    const prefix = data.movement_type === 'Nhập kho' ? 'NK' : data.movement_type === 'Chuyển kho' ? 'CK' : 'KK';
    const moveCode = `${prefix}-${new Date().getFullYear()}-${String(maxM).padStart(5, '0')}`;

    let loggedQty = data.quantity;

    if (data.movement_type === 'Nhập kho') {
      if (data.quantity <= 0) throw new Error('Số lượng nhập kho phải lớn hơn 0.');
      db.prepare(`UPDATE stock_levels SET on_hand = on_hand + ? WHERE product_id = ? AND warehouse_id = ?`).run(data.quantity, data.product_id, data.warehouse_id);
    } else if (data.movement_type === 'Chuyển kho') {
      if (!data.target_warehouse_id || data.target_warehouse_id === data.warehouse_id) {
        throw new Error('Vui lòng chọn kho nhận khác với kho xuất.');
      }
      if (data.quantity <= 0) throw new Error('Số lượng chuyển kho phải lớn hơn 0.');
      const available = current.on_hand - current.reserved;
      if (available < data.quantity) {
        throw new Error(`Số lượng có thể chuyển chỉ còn ${available}.`);
      }
      db.prepare(`UPDATE stock_levels SET on_hand = on_hand - ? WHERE product_id = ? AND warehouse_id = ?`).run(data.quantity, data.product_id, data.warehouse_id);
      db.prepare(`UPDATE stock_levels SET on_hand = on_hand + ? WHERE product_id = ? AND warehouse_id = ?`).run(data.quantity, data.product_id, data.target_warehouse_id);
    } else if (data.movement_type === 'Kiểm kê') {
      const diff = data.quantity - current.on_hand;
      loggedQty = diff;
      db.prepare(`UPDATE stock_levels SET on_hand = ? WHERE product_id = ? AND warehouse_id = ?`).run(data.quantity, data.product_id, data.warehouse_id);
    }

    db.prepare(
      `INSERT INTO stock_movements (movement_code, movement_type, product_id, warehouse_id, target_warehouse_id, quantity, reference_type, note, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'MANUAL', ?, ?, datetime('now', 'localtime'))`
    ).run(moveCode, data.movement_type, data.product_id, data.warehouse_id, data.target_warehouse_id ?? null, loggedQty, data.note, user.full_name);

    writeAuditLog(user, data.movement_type.toUpperCase(), 'inventory', moveCode, `${data.movement_type} ${product.sku} (SL: ${loggedQty})`);
    return { moveCode };
  });

  try {
    const result = tx();
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Lỗi xử lý phiếu kho.' });
  }
});

router.get('/serials', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const q = String(req.query.q || '').trim().toLowerCase();
  const status = String(req.query.status || '');
  const clauses = ['1=1'];
  const params: unknown[] = [];

  if (q) {
    clauses.push('(LOWER(sn.serial_code) LIKE ? OR LOWER(p.sku) LIKE ? OR LOWER(p.name) LIKE ? OR LOWER(COALESCE(d.name, "")) LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  if (status) {
    clauses.push('sn.status = ?');
    params.push(status);
  }

  const items = db.prepare(
    `SELECT sn.*, p.sku, p.name as product_name, w.name as warehouse_name, d.dealer_code, d.name as dealer_name, o.order_code
     FROM serial_numbers sn
     JOIN products p ON p.id = sn.product_id
     LEFT JOIN warehouses w ON w.id = sn.warehouse_id
     LEFT JOIN dealers d ON d.id = sn.dealer_id
     LEFT JOIN orders o ON o.id = sn.order_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY sn.id DESC
     LIMIT 100`
  ).all(...params);

  res.json({ items });
});

export default router;
