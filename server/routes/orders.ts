import { Router } from 'express';
import { z } from 'zod';
import { type AuthedRequest, requireAuth, requireRoles, writeAuditLog } from '../auth.ts';
import { getDb } from '../db.ts';
import { getThresholds } from '../utils.ts';

const router = Router();

const createOrderSchema = z.object({
  dealer_id: z.coerce.number().int().positive('Vui lòng chọn đại lý'),
  warehouse_id: z.coerce.number().int().positive('Vui lòng chọn kho xuất'),
  delivery_method: z.enum(['Giao hàng', 'Chuyển xe', 'Đại lý tự lấy']).default('Giao hàng'),
  tracking_code: z.string().optional().default(''),
  expected_delivery_date: z.string().optional(),
  is_quote: z.boolean().optional().default(false),
  notes: z.string().optional().default(''),
  items: z
    .array(
      z.object({
        product_id: z.coerce.number().int().positive(),
        quantity: z.coerce.number().int().positive('Số lượng phải lớn hơn 0'),
        unit_price_vnd: z.coerce.number().int().nonnegative().optional(),
      })
    )
    .min(1, 'Đơn hàng phải có ít nhất 1 sản phẩm'),
});

const statusOrderIndex: Record<string, number> = {
  'Báo giá': 0,
  'Chờ duyệt': 1,
  'Đã xác nhận': 2,
  'Đang chuẩn bị hàng': 3,
  'Đã xuất kho': 4,
  'Đang giao': 5,
  'Đại lý đã nhận': 6,
  'Đã thanh toán / Còn nợ': 7,
};

router.get('/', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const user = req.user!;
  const q = String(req.query.q || '').trim().toLowerCase();
  const status = String(req.query.status || '');
  const quickTab = String(req.query.quickTab || '');
  const region = String(req.query.region || '');
  const province = String(req.query.province || '');
  const staffId = req.query.staffId ? Number(req.query.staffId) : null;
  const dealerId = req.query.dealerId ? Number(req.query.dealerId) : null;
  const startDate = String(req.query.startDate || '');
  const endDate = String(req.query.endDate || '');
  const viewMode = String(req.query.view || 'table');
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(500, Math.max(1, Number(req.query.pageSize || 20)));

  const clauses = ['1=1'];
  const params: unknown[] = [];

  if (user.role_id === 'sales_rep' && user.staff_id) {
    clauses.push('d.staff_id = ?');
    params.push(user.staff_id);
  } else if (staffId) {
    clauses.push('o.staff_id = ?');
    params.push(staffId);
  }

  if (dealerId) {
    clauses.push('o.dealer_id = ?');
    params.push(dealerId);
  }
  if (status) {
    clauses.push('o.status = ?');
    params.push(status);
  }
  if (region) {
    clauses.push('d.region = ?');
    params.push(region);
  }
  if (province) {
    clauses.push('d.province = ?');
    params.push(province);
  }
  if (startDate) {
    clauses.push('o.order_date >= ?');
    params.push(startDate);
  }
  if (endDate) {
    clauses.push('o.order_date <= ?');
    params.push(endDate);
  }
  if (q) {
    clauses.push(`(LOWER(o.order_code) LIKE ? OR LOWER(d.name) LIKE ? OR LOWER(d.dealer_code) LIKE ? OR LOWER(d.phone) LIKE ? OR LOWER(o.tracking_code) LIKE ?)`);
    const like = `%${q}%`;
    params.push(like, like, like, like, like);
  }

  if (quickTab === 'waiting_pickup') {
    clauses.push(`o.delivery_method = 'Đại lý tự lấy' AND o.status IN ('Đã xác nhận', 'Đang chuẩn bị hàng', 'Đã xuất kho')`);
  } else if (quickTab === 'shipped_unconfirmed') {
    clauses.push(`o.status IN ('Đã xuất kho', 'Đang giao')`);
  } else if (quickTab === 'late_3_days') {
    clauses.push(`o.status NOT IN ('Đại lý đã nhận', 'Đã thanh toán / Còn nợ', 'Đã hủy') AND date(o.order_date) <= date('now', '-3 days', 'localtime')`);
  } else if (quickTab === 'waiting_approval') {
    clauses.push(`o.status = 'Chờ duyệt'`);
  }

  // For Kanban board, show recent/active orders cleanly
  const kanbanLimit = viewMode === 'kanban' ? 'LIMIT 200' : '';

  const totalRow = db.prepare(
    `SELECT COUNT(*) as total
     FROM orders o
     JOIN dealers d ON d.id = o.dealer_id
     WHERE ${clauses.join(' AND ')}`
  ).get(...params) as { total: number };

  const limitSql = viewMode === 'kanban'
    ? `ORDER BY CASE WHEN o.status IN ('Báo giá','Chờ duyệt','Đã xác nhận','Đang chuẩn bị hàng','Đã xuất kho','Đang giao','Đại lý đã nhận') THEN 0 ELSE 1 END, o.order_date DESC, o.id DESC ${kanbanLimit}`
    : `ORDER BY o.order_date DESC, o.id DESC LIMIT ? OFFSET ?`;

  const queryParams = viewMode === 'kanban' ? params : [...params, pageSize, (page - 1) * pageSize];

  const items = db.prepare(
    `SELECT
       o.*,
       d.dealer_code, d.name as dealer_name, d.phone as dealer_phone, d.province as dealer_province, d.region as dealer_region,
       s.name as staff_name,
       w.name as warehouse_name,
       inv.id as invoice_id, inv.invoice_code, inv.status as invoice_status,
       CAST(julianday('now', 'localtime') - julianday(o.order_date) AS INTEGER) as age_days
     FROM orders o
     JOIN dealers d ON d.id = o.dealer_id
     LEFT JOIN staff s ON s.id = o.staff_id
     JOIN warehouses w ON w.id = o.warehouse_id
     LEFT JOIN invoices inv ON inv.order_id = o.id
     WHERE ${clauses.join(' AND ')}
     ${limitSql}`
  ).all(...queryParams);

  // Quick tab counts
  const baseWhere = user.role_id === 'sales_rep' && user.staff_id ? 'd.staff_id = ?' : '1=1';
  const baseParam = user.role_id === 'sales_rep' && user.staff_id ? [user.staff_id] : [];
  const quickCounts = db.prepare(
    `SELECT
       SUM(CASE WHEN o.delivery_method = 'Đại lý tự lấy' AND o.status IN ('Đã xác nhận', 'Đang chuẩn bị hàng', 'Đã xuất kho') THEN 1 ELSE 0 END) as waiting_pickup,
       SUM(CASE WHEN o.status IN ('Đã xuất kho', 'Đang giao') THEN 1 ELSE 0 END) as shipped_unconfirmed,
       SUM(CASE WHEN o.status NOT IN ('Đại lý đã nhận', 'Đã thanh toán / Còn nợ', 'Đã hủy') AND date(o.order_date) <= date('now', '-3 days', 'localtime') THEN 1 ELSE 0 END) as late_3_days,
       SUM(CASE WHEN o.status = 'Chờ duyệt' THEN 1 ELSE 0 END) as waiting_approval
     FROM orders o
     JOIN dealers d ON d.id = o.dealer_id
     WHERE ${baseWhere}`
  ).get(...baseParam);

  res.json({
    items,
    total: totalRow.total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(totalRow.total / pageSize)),
    quickCounts,
  });
});

router.get('/:id', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const user = req.user!;
  const id = Number(req.params.id);

  const order = db.prepare(
    `SELECT o.*, d.dealer_code, d.name as dealer_name, d.phone as dealer_phone, d.address as dealer_address,
            d.province as dealer_province, d.region as dealer_region, dt.name as tier_name, dt.discount_pct,
            COALESCE(d.credit_limit_override_vnd, dt.credit_limit_vnd) as effective_credit_limit,
            s.name as staff_name, w.name as warehouse_name, w.address as warehouse_address
     FROM orders o
     JOIN dealers d ON d.id = o.dealer_id
     JOIN dealer_tiers dt ON dt.id = d.tier_id
     LEFT JOIN staff s ON s.id = o.staff_id
     JOIN warehouses w ON w.id = o.warehouse_id
     WHERE o.id = ?`
  ).get(id) as Record<string, unknown> | undefined;

  if (!order) {
    res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
    return;
  }

  if (user.role_id === 'sales_rep' && user.staff_id && order.staff_id !== user.staff_id) {
    res.status(403).json({ error: 'Bạn chỉ được xem đơn hàng thuộc đại lý mình phụ trách.' });
    return;
  }

  const rawItems = db.prepare(
    `SELECT oi.*, p.sku, p.name as product_name, p.category
     FROM order_items oi
     JOIN products p ON p.id = oi.product_id
     WHERE oi.order_id = ?`
  ).all(id) as Array<Record<string, unknown>>;

  const items = rawItems.map((it) => {
    if (user.role_id !== 'owner') {
      const { cost_total_vnd: _omit, ...rest } = it;
      return rest;
    }
    return it;
  });

  const history = db.prepare(`SELECT * FROM order_status_history WHERE order_id = ? ORDER BY changed_at ASC, id ASC`).all(id);
  const delivery = db.prepare(`SELECT * FROM deliveries WHERE order_id = ?`).get(id);
  const invoice = user.role_id === 'warehouse' ? null : db.prepare(`SELECT * FROM invoices WHERE order_id = ?`).get(id);

  res.json({ order, items, history, delivery, invoice });
});

router.post('/', requireAuth, requireRoles('owner', 'sales_manager', 'sales_rep'), (req: AuthedRequest, res) => {
  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dữ liệu đơn hàng không hợp lệ.' });
    return;
  }

  const db = getDb();
  const user = req.user!;
  const data = parsed.data;
  const thresholds = getThresholds();

  const dealer = db.prepare(
    `SELECT d.*, dt.discount_pct, COALESCE(d.credit_limit_override_vnd, dt.credit_limit_vnd) as effective_credit_limit
     FROM dealers d
     JOIN dealer_tiers dt ON dt.id = d.tier_id
     WHERE d.id = ?`
  ).get(data.dealer_id) as {
    id: number;
    dealer_code: string;
    name: string;
    staff_id: number | null;
    discount_pct: number;
    effective_credit_limit: number;
  } | undefined;

  if (!dealer) {
    res.status(404).json({ error: 'Không tìm thấy đại lý.' });
    return;
  }

  if (user.role_id === 'sales_rep' && user.staff_id && dealer.staff_id !== user.staff_id) {
    res.status(403).json({ error: 'Bạn chỉ được lên đơn cho đại lý do mình phụ trách.' });
    return;
  }

  const canOverridePrice = user.role_id === 'owner' || user.role_id === 'sales_manager';

  const tx = db.transaction(() => {
    let subtotalBeforeVat = 0;
    let totalBeforeVat = 0;
    const preparedItems: Array<{
      productId: number;
      sku: string;
      name: string;
      qty: number;
      listPrice: number;
      unitPrice: number;
      overridden: number;
      lineTotal: number;
      costTotal: number;
    }> = [];

    for (const item of data.items) {
      const product = db.prepare(`SELECT * FROM products WHERE id = ?`).get(item.product_id) as {
        id: number;
        sku: string;
        name: string;
        list_price_vnd: number;
        cost_price_vnd: number;
      } | undefined;
      if (!product) {
        throw new Error(`Không tìm thấy sản phẩm ID=${item.product_id}.`);
      }

      const stock = db.prepare(
        `SELECT on_hand, reserved FROM stock_levels WHERE product_id = ? AND warehouse_id = ?`
      ).get(product.id, data.warehouse_id) as { on_hand: number; reserved: number } | undefined;

      const available = stock ? stock.on_hand - stock.reserved : 0;
      if (!data.is_quote && available < item.quantity) {
        throw new Error(`Sản phẩm ${product.name} chỉ còn ${available} có thể bán tại kho đã chọn.`);
      }

      const defaultUnitPrice = Math.round(product.list_price_vnd * (1 - dealer.discount_pct / 100));
      let unitPrice = defaultUnitPrice;
      let overridden = 0;

      if (item.unit_price_vnd !== undefined && item.unit_price_vnd !== defaultUnitPrice) {
        if (!canOverridePrice) {
          throw new Error('Chỉ Chủ doanh nghiệp hoặc Trưởng kinh doanh mới được sửa giá chiết khấu thủ công.');
        }
        unitPrice = item.unit_price_vnd;
        overridden = 1;
      }

      const listLine = product.list_price_vnd * item.quantity;
      const netLine = unitPrice * item.quantity;
      subtotalBeforeVat += listLine;
      totalBeforeVat += netLine;

      preparedItems.push({
        productId: product.id,
        sku: product.sku,
        name: product.name,
        qty: item.quantity,
        listPrice: product.list_price_vnd,
        unitPrice,
        overridden,
        lineTotal: netLine,
        costTotal: product.cost_price_vnd * item.quantity,
      });
    }

    const vatRate = thresholds.defaultVatRate;
    const vatAmount = Math.round(totalBeforeVat * (vatRate / 100));
    const totalAfterVat = totalBeforeVat + vatAmount;
    const discountVnd = Math.max(0, subtotalBeforeVat - totalBeforeVat);

    // Credit limit & overdue check
    const debtRow = db.prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status != 'Đã hủy' AND total_vnd > paid_vnd THEN total_vnd - paid_vnd ELSE 0 END), 0) as current_debt,
         COALESCE(SUM(CASE WHEN status != 'Đã hủy' AND total_vnd > paid_vnd AND date(due_date) < date('now', '-${thresholds.overdueBlockDays} days', 'localtime') THEN 1 ELSE 0 END), 0) as overdue_count
       FROM invoices WHERE dealer_id = ?`
    ).get(dealer.id) as { current_debt: number; overdue_count: number };

    let approvalRequired = 0;
    let approvalReason = '';
    if (!data.is_quote) {
      if (debtRow.current_debt + totalAfterVat > dealer.effective_credit_limit) {
        approvalRequired = 1;
        approvalReason = `Tổng công nợ dự kiến (${(debtRow.current_debt + totalAfterVat).toLocaleString('vi-VN')} ₫) vượt hạn mức tín dụng (${dealer.effective_credit_limit.toLocaleString('vi-VN')} ₫).`;
      } else if (debtRow.overdue_count > 0) {
        approvalRequired = 1;
        approvalReason = `Đại lý đang có hóa đơn quá hạn trên ${thresholds.overdueBlockDays} ngày.`;
      }
    }

    const initialStatus = data.is_quote ? 'Báo giá' : approvalRequired ? 'Chờ duyệt' : 'Đã xác nhận';
    const maxIdRow = db.prepare(`SELECT COALESCE(MAX(id), 0) as maxId FROM orders`).get() as { maxId: number };
    const now = new Date();
    const orderCode = `DH-${now.getFullYear()}-${String(maxIdRow.maxId + 1).padStart(6, '0')}`;
    const expDate = data.expected_delivery_date || new Date(now.getTime() + 2 * 86400000).toISOString().slice(0, 10);

    const orderRes = db.prepare(
      `INSERT INTO orders (order_code, dealer_id, staff_id, warehouse_id, order_date, expected_delivery_date, status, approval_required, approval_reason, delivery_method, tracking_code, subtotal_before_vat_vnd, discount_vnd, total_before_vat_vnd, vat_rate, vat_amount_vnd, total_after_vat_vnd, notes, created_by, created_at)
       VALUES (?, ?, ?, ?, date('now', 'localtime'), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))`
    ).run(
      orderCode,
      dealer.id,
      dealer.staff_id,
      data.warehouse_id,
      expDate,
      initialStatus,
      approvalRequired,
      approvalReason,
      data.delivery_method,
      data.tracking_code,
      subtotalBeforeVat,
      discountVnd,
      totalBeforeVat,
      vatRate,
      vatAmount,
      totalAfterVat,
      data.notes,
      user.full_name
    );

    const orderId = Number(orderRes.lastInsertRowid);
    const insItem = db.prepare(
      `INSERT INTO order_items (order_id, product_id, quantity, delivered_quantity, list_price_vnd, discount_pct, unit_price_vnd, price_overridden, line_total_vnd, cost_total_vnd)
       VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`
    );
    const reserveStock = db.prepare(
      `UPDATE stock_levels SET reserved = reserved + ? WHERE product_id = ? AND warehouse_id = ?`
    );

    for (const pi of preparedItems) {
      insItem.run(orderId, pi.productId, pi.qty, pi.listPrice, dealer.discount_pct, pi.unitPrice, pi.overridden, pi.lineTotal, pi.costTotal);
      if (initialStatus === 'Đã xác nhận' || initialStatus === 'Chờ duyệt') {
        reserveStock.run(pi.qty, pi.productId, data.warehouse_id);
      }
      if (pi.overridden) {
        writeAuditLog(user, 'ĐIỀU CHỈNH GIÁ ĐƠN HÀNG', 'order', orderCode, `Điều chỉnh giá ${pi.sku} thành ${pi.unitPrice.toLocaleString('vi-VN')} ₫`);
      }
    }

    db.prepare(
      `INSERT INTO order_status_history (order_id, from_status, to_status, changed_by, note, changed_at)
       VALUES (?, '', ?, ?, ?, datetime('now', 'localtime'))`
    ).run(orderId, initialStatus, user.full_name, approvalReason || 'Tạo mới đơn hàng');

    writeAuditLog(user, 'TẠO ĐƠN HÀNG', 'order', orderCode, `Tạo đơn ${orderCode} cho ${dealer.name} - Trạng thái: ${initialStatus}`);
    return { id: orderId, order_code: orderCode, status: initialStatus, approval_required: approvalRequired, approval_reason: approvalReason };
  });

  try {
    const created = tx();
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Không thể tạo đơn hàng.' });
  }
});

router.patch('/:id/status', requireAuth, (req: AuthedRequest, res) => {
  const schema = z.object({
    to_status: z.enum([
      'Báo giá',
      'Chờ duyệt',
      'Đã xác nhận',
      'Đang chuẩn bị hàng',
      'Đã xuất kho',
      'Đang giao',
      'Đại lý đã nhận',
      'Đã thanh toán / Còn nợ',
      'Đã hủy',
    ]),
    note: z.string().optional().default(''),
    cancel_reason: z.string().optional().default(''),
    tracking_code: z.string().optional(),
    received_date: z.string().optional(),
    partial_quantities: z.record(z.string(), z.number().int().nonnegative()).optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Trạng thái cập nhật không hợp lệ.' });
    return;
  }

  const db = getDb();
  const user = req.user!;
  const orderId = Number(req.params.id);
  const { to_status, note, cancel_reason, tracking_code, received_date, partial_quantities } = parsed.data;

  const order = db.prepare(`SELECT * FROM orders WHERE id = ?`).get(orderId) as Record<string, unknown> | undefined;
  if (!order) {
    res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
    return;
  }

  const fromStatus = String(order.status);
  if (fromStatus === 'Đã hủy') {
    res.status(400).json({ error: 'Đơn hàng đã hủy không thể chuyển trạng thái.' });
    return;
  }
  if (fromStatus === to_status) {
    res.json({ ok: true, status: to_status });
    return;
  }

  // Role & Business Rules
  if (user.role_id === 'sales_rep' && user.staff_id && order.staff_id !== user.staff_id) {
    res.status(403).json({ error: 'Bạn chỉ được thao tác trên đơn hàng do mình phụ trách.' });
    return;
  }

  if (fromStatus === 'Chờ duyệt' && to_status !== 'Đã hủy') {
    if (user.role_id !== 'owner' && user.role_id !== 'sales_manager') {
      res.status(403).json({ error: 'Chỉ Chủ doanh nghiệp hoặc Trưởng kinh doanh mới có quyền duyệt đơn vượt hạn mức.' });
      return;
    }
  }

  if (to_status === 'Đã hủy' && !cancel_reason.trim()) {
    res.status(400).json({ error: 'Vui lòng nhập lý do hủy đơn hàng.' });
    return;
  }

  // Linear flow validation (except cancelling from any non-completed status)
  if (to_status !== 'Đã hủy') {
    const fromIdx = statusOrderIndex[fromStatus] ?? 0;
    const toIdx = statusOrderIndex[to_status] ?? 0;
    if (toIdx < fromIdx) {
      res.status(400).json({ error: `Không thể chuyển lùi từ "${fromStatus}" về "${to_status}".` });
      return;
    }
    // Business rule #1: cannot skip 'Đã xuất kho' when moving to 'Đang giao' or 'Đại lý đã nhận'
    if (fromIdx < statusOrderIndex['Đã xuất kho'] && toIdx > statusOrderIndex['Đã xuất kho']) {
      res.status(400).json({ error: 'Không thể bỏ qua bước "Đã xuất kho" trước khi giao hàng hoặc xác nhận đã nhận.' });
      return;
    }
  }

  const tx = db.transaction(() => {
    const items = db.prepare(`SELECT oi.*, p.sku, p.name as product_name FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = ?`).all(orderId) as Array<{
      id: number;
      product_id: number;
      quantity: number;
      delivered_quantity: number;
      sku: string;
      product_name: string;
    }>;
    const whId = Number(order.warehouse_id);

    // Reserve stock if moving from Báo giá -> Đã xác nhận
    if (fromStatus === 'Báo giá' && to_status === 'Đã xác nhận') {
      for (const it of items) {
        db.prepare(`UPDATE stock_levels SET reserved = reserved + ? WHERE product_id = ? AND warehouse_id = ?`).run(it.quantity, it.product_id, whId);
      }
    }

    // Deduct stock on Đã xuất kho
    if (statusOrderIndex[fromStatus] < statusOrderIndex['Đã xuất kho'] && to_status === 'Đã xuất kho') {
      let moveSeq = ((db.prepare(`SELECT COALESCE(MAX(id), 0) as m FROM stock_movements`).get() as { m: number }).m) + 1;
      for (const it of items) {
        const shipQty = partial_quantities && partial_quantities[String(it.id)] !== undefined
          ? Math.min(it.quantity, Math.max(0, partial_quantities[String(it.id)]))
          : it.quantity;

        if (shipQty > 0) {
          const sl = db.prepare(`SELECT on_hand, reserved FROM stock_levels WHERE product_id = ? AND warehouse_id = ?`).get(it.product_id, whId) as { on_hand: number; reserved: number } | undefined;
          if (!sl || sl.on_hand < shipQty) {
            throw new Error(`Kho không đủ tồn thực tế cho sản phẩm ${it.product_name} (cần ${shipQty}, còn ${sl?.on_hand ?? 0}).`);
          }
          db.prepare(
            `UPDATE stock_levels SET on_hand = on_hand - ?, reserved = MAX(0, reserved - ?) WHERE product_id = ? AND warehouse_id = ?`
          ).run(shipQty, it.quantity, it.product_id, whId);
          db.prepare(`UPDATE order_items SET delivered_quantity = ? WHERE id = ?`).run(shipQty, it.id);
          db.prepare(
            `INSERT INTO stock_movements (movement_code, movement_type, product_id, warehouse_id, quantity, reference_type, reference_id, note, created_by, created_at)
             VALUES (?, 'Xuất kho', ?, ?, ?, 'ORDER', ?, ?, ?, datetime('now', 'localtime'))`
          ).run(
            `XK-${new Date().getFullYear()}-${String(moveSeq++).padStart(5, '0')}`,
            it.product_id,
            whId,
            shipQty,
            orderId,
            `Xuất kho đơn hàng ${order.order_code}`,
            user.full_name
          );
        }
      }

      const delivExist = db.prepare(`SELECT id FROM deliveries WHERE order_id = ?`).get(orderId);
      if (!delivExist) {
        db.prepare(
          `INSERT INTO deliveries (order_id, delivery_code, delivery_method, tracking_code, shipped_at, note)
           VALUES (?, ?, ?, ?, datetime('now', 'localtime'), ?)`
        ).run(
          orderId,
          `GH-${String(orderId).padStart(6, '0')}`,
          String(order.delivery_method),
          tracking_code || String(order.tracking_code || ''),
          note
        );
      }
    }

    // Handle cancellation
    if (to_status === 'Đã hủy') {
      const fromIdx = statusOrderIndex[fromStatus] ?? 0;
      if (fromIdx >= statusOrderIndex['Đã xuất kho']) {
        // Return issued stock
        let moveSeq = ((db.prepare(`SELECT COALESCE(MAX(id), 0) as m FROM stock_movements`).get() as { m: number }).m) + 1;
        for (const it of items) {
          const retQty = it.delivered_quantity > 0 ? it.delivered_quantity : it.quantity;
          db.prepare(`UPDATE stock_levels SET on_hand = on_hand + ? WHERE product_id = ? AND warehouse_id = ?`).run(retQty, it.product_id, whId);
          db.prepare(
            `INSERT INTO stock_movements (movement_code, movement_type, product_id, warehouse_id, quantity, reference_type, reference_id, note, created_by, created_at)
             VALUES (?, 'Hoàn trả', ?, ?, ?, 'ORDER_CANCEL', ?, ?, ?, datetime('now', 'localtime'))`
          ).run(
            `HT-${new Date().getFullYear()}-${String(moveSeq++).padStart(5, '0')}`,
            it.product_id,
            whId,
            retQty,
            orderId,
            `Hoàn kho do hủy đơn ${order.order_code}: ${cancel_reason}`,
            user.full_name
          );
        }
      } else if (fromStatus === 'Chờ duyệt' || fromStatus === 'Đã xác nhận' || fromStatus === 'Đang chuẩn bị hàng') {
        // Release reserved stock
        for (const it of items) {
          db.prepare(`UPDATE stock_levels SET reserved = MAX(0, reserved - ?) WHERE product_id = ? AND warehouse_id = ?`).run(it.quantity, it.product_id, whId);
        }
      }
    }

    const updates: string[] = ['status = ?'];
    const updParams: unknown[] = [to_status];

    if (fromStatus === 'Chờ duyệt' && to_status === 'Đã xác nhận') {
      updates.push('approved_by = ?', "approved_at = datetime('now', 'localtime')");
      updParams.push(user.full_name);
    }
    if (tracking_code !== undefined) {
      updates.push('tracking_code = ?');
      updParams.push(tracking_code);
    }
    if (to_status === 'Đại lý đã nhận') {
      const recDate = received_date || new Date().toISOString().slice(0, 10);
      updates.push('delivered_date = ?');
      updParams.push(recDate);
      db.prepare(`UPDATE deliveries SET received_at = ?, note = ? WHERE order_id = ?`).run(recDate, note || 'Đại lý xác nhận đã nhận hàng', orderId);
    }
    if (to_status === 'Đã hủy') {
      updates.push('cancel_reason = ?');
      updParams.push(cancel_reason);
    }

    updParams.push(orderId);
    db.prepare(`UPDATE orders SET ${updates.join(', ')} WHERE id = ?`).run(...updParams);

    db.prepare(
      `INSERT INTO order_status_history (order_id, from_status, to_status, changed_by, note, changed_at)
       VALUES (?, ?, ?, ?, ?, datetime('now', 'localtime'))`
    ).run(orderId, fromStatus, to_status, user.full_name, cancel_reason || note || `Chuyển sang ${to_status}`);

    writeAuditLog(user, 'CẬP NHẬT TRẠNG THÁI ĐƠN', 'order', String(order.order_code), `${fromStatus} → ${to_status}`);
  });

  try {
    tx();
    res.json({ ok: true, status: to_status });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Không thể cập nhật trạng thái đơn hàng.' });
  }
});

export default router;
