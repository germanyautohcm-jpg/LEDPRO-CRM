import { Router } from 'express';
import { z } from 'zod';
import { type AuthedRequest, requireAuth, requireRoles, writeAuditLog } from '../auth.ts';
import { getDb } from '../db.ts';
import { vndToVietnameseWords } from '../utils.ts';

const router = Router();

// Warehouse cannot access financial/debt endpoints
router.use(requireAuth, (req: AuthedRequest, res, next) => {
  if (req.user?.role_id === 'warehouse') {
    res.status(403).json({ error: 'Tài khoản Thủ kho không được phép truy cập dữ liệu hóa đơn và công nợ.' });
    return;
  }
  next();
});

router.get('/invoices', (req: AuthedRequest, res) => {
  const db = getDb();
  const user = req.user!;
  const q = String(req.query.q || '').trim().toLowerCase();
  const status = String(req.query.status || '');
  const dealerId = req.query.dealerId ? Number(req.query.dealerId) : null;
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize || 20)));

  const clauses = ['1=1'];
  const params: unknown[] = [];

  if (user.role_id === 'sales_rep' && user.staff_id) {
    clauses.push('d.staff_id = ?');
    params.push(user.staff_id);
  }
  if (status) {
    if (status === 'Quá hạn') {
      clauses.push(`i.status != 'Đã hủy' AND i.total_vnd > i.paid_vnd AND date(i.due_date) < date('now', 'localtime')`);
    } else {
      clauses.push('i.status = ?');
      params.push(status);
    }
  }
  if (dealerId) {
    clauses.push('i.dealer_id = ?');
    params.push(dealerId);
  }
  if (q) {
    clauses.push('(LOWER(i.invoice_code) LIKE ? OR LOWER(o.order_code) LIKE ? OR LOWER(d.name) LIKE ? OR LOWER(d.dealer_code) LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }

  const total = (
    db.prepare(`SELECT COUNT(*) as c FROM invoices i JOIN orders o ON o.id = i.order_id JOIN dealers d ON d.id = i.dealer_id WHERE ${clauses.join(' AND ')}`).get(...params) as { c: number }
  ).c;

  const items = db.prepare(
    `SELECT
       i.*,
       CASE
         WHEN i.status != 'Đã hủy' AND i.total_vnd > i.paid_vnd AND date(i.due_date) < date('now', 'localtime') THEN 'Quá hạn'
         ELSE i.status
       END as effective_status,
       o.order_code, d.dealer_code, d.name as dealer_name, d.province as dealer_province, s.name as staff_name,
       (i.total_vnd - i.paid_vnd) as remaining_vnd
     FROM invoices i
     JOIN orders o ON o.id = i.order_id
     JOIN dealers d ON d.id = i.dealer_id
     LEFT JOIN staff s ON s.id = i.staff_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY i.invoice_date DESC, i.id DESC
     LIMIT ? OFFSET ?`
  ).all(...params, pageSize, (page - 1) * pageSize);

  res.json({ items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) });
});

router.get('/invoices/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const user = req.user!;
  const id = Number(req.params.id);

  const invoice = db.prepare(
    `SELECT i.*, o.order_code, o.delivery_method, d.dealer_code, d.name as dealer_name, d.contact_name, d.phone as dealer_phone, d.address as dealer_address, d.province as dealer_province, d.staff_id as dealer_staff_id, s.name as staff_name
     FROM invoices i
     JOIN orders o ON o.id = i.order_id
     JOIN dealers d ON d.id = i.dealer_id
     LEFT JOIN staff s ON s.id = i.staff_id
     WHERE i.id = ?`
  ).get(id) as Record<string, unknown> | undefined;

  if (!invoice) {
    res.status(404).json({ error: 'Không tìm thấy hóa đơn.' });
    return;
  }
  if (user.role_id === 'sales_rep' && user.staff_id && invoice.dealer_staff_id !== user.staff_id) {
    res.status(403).json({ error: 'Bạn không có quyền xem hóa đơn của đại lý khác.' });
    return;
  }

  const items = db.prepare(
    `SELECT ii.*, p.sku, p.category
     FROM invoice_items ii
     JOIN products p ON p.id = ii.product_id
     WHERE ii.invoice_id = ?`
  ).all(id);

  const allocations = db.prepare(
    `SELECT pa.allocated_vnd, p.payment_code, p.payment_date, p.payment_method, p.reference_no
     FROM payment_allocations pa
     JOIN payments p ON p.id = pa.payment_id
     WHERE pa.invoice_id = ?
     ORDER BY p.payment_date DESC`
  ).all(id);

  const companyRow = db.prepare(`SELECT value_json FROM settings WHERE key = 'company'`).get() as { value_json: string } | undefined;

  res.json({
    invoice: {
      ...invoice,
      amount_in_words: vndToVietnameseWords(Number(invoice.total_vnd || 0)),
    },
    items,
    allocations,
    company: companyRow ? JSON.parse(companyRow.value_json) : {},
  });
});

router.post('/invoices/from-order/:orderId', requireRoles('owner', 'accountant', 'sales_manager'), (req: AuthedRequest, res) => {
  const db = getDb();
  const user = req.user!;
  const orderId = Number(req.params.orderId);

  const existing = db.prepare(`SELECT id, invoice_code FROM invoices WHERE order_id = ?`).get(orderId) as { id: number; invoice_code: string } | undefined;
  if (existing) {
    res.status(409).json({ error: `Đơn hàng này đã có hóa đơn ${existing.invoice_code}.`, invoiceId: existing.id });
    return;
  }

  const order = db.prepare(
    `SELECT o.*, COALESCE(d.payment_terms_override_days, dt.payment_terms_days) as payment_terms_days
     FROM orders o
     JOIN dealers d ON d.id = o.dealer_id
     JOIN dealer_tiers dt ON dt.id = d.tier_id
     WHERE o.id = ?`
  ).get(orderId) as Record<string, unknown> | undefined;

  if (!order) {
    res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
    return;
  }
  if (!['Đã xuất kho', 'Đang giao', 'Đại lý đã nhận', 'Đã thanh toán / Còn nợ'].includes(String(order.status))) {
    res.status(400).json({ error: 'Chỉ có thể xuất hóa đơn cho đơn hàng đã xuất kho hoặc đã giao.' });
    return;
  }

  const tx = db.transaction(() => {
    const maxId = (db.prepare(`SELECT COALESCE(MAX(id), 0) as m FROM invoices`).get() as { m: number }).m + 1;
    const now = new Date();
    const invCode = `INV-${now.getFullYear()}-${String(maxId).padStart(6, '0')}`;
    const invDate = now.toISOString().slice(0, 10);
    const terms = Number(order.payment_terms_days || 15);
    const dueDate = new Date(now.getTime() + terms * 86400000).toISOString().slice(0, 10);

    const invRes = db.prepare(
      `INSERT INTO invoices (invoice_code, order_id, dealer_id, staff_id, invoice_date, due_date, subtotal_vnd, vat_rate, vat_amount_vnd, total_vnd, paid_vnd, status, notes, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'Đã phát hành', ?, ?, datetime('now', 'localtime'))`
    ).run(
      invCode,
      orderId,
      order.dealer_id,
      order.staff_id ?? null,
      invDate,
      dueDate,
      order.total_before_vat_vnd,
      order.vat_rate,
      order.vat_amount_vnd,
      order.total_after_vat_vnd,
      `Xuất từ đơn hàng ${order.order_code}`,
      user.full_name
    );

    const invId = Number(invRes.lastInsertRowid);
    const orderItems = db.prepare(
      `SELECT oi.*, p.name as product_name FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = ?`
    ).all(orderId) as Array<{ product_id: number; product_name: string; quantity: number; unit_price_vnd: number; line_total_vnd: number }>;

    const insItem = db.prepare(
      `INSERT INTO invoice_items (invoice_id, product_id, description, quantity, unit_price_vnd, line_total_vnd) VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const oi of orderItems) {
      insItem.run(invId, oi.product_id, oi.product_name, oi.quantity, oi.unit_price_vnd, oi.line_total_vnd);
    }

    writeAuditLog(user, 'PHÁT HÀNH HÓA ĐƠN', 'invoice', invCode, `Tạo hóa đơn ${invCode} từ đơn ${order.order_code}`);
    return { id: invId, invoice_code: invCode };
  });

  const created = tx();
  res.status(201).json(created);
});

router.patch('/invoices/:id/status', requireRoles('owner', 'accountant'), (req: AuthedRequest, res) => {
  const schema = z.object({ status: z.enum(['Nháp', 'Đã phát hành', 'Đã hủy']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Trạng thái hóa đơn không hợp lệ.' });
    return;
  }

  const db = getDb();
  const id = Number(req.params.id);
  const inv = db.prepare(`SELECT invoice_code, paid_vnd FROM invoices WHERE id = ?`).get(id) as { invoice_code: string; paid_vnd: number } | undefined;
  if (!inv) {
    res.status(404).json({ error: 'Không tìm thấy hóa đơn.' });
    return;
  }
  if (parsed.data.status === 'Đã hủy' && inv.paid_vnd > 0) {
    res.status(400).json({ error: 'Không thể hủy hóa đơn đã có phát sinh thanh toán.' });
    return;
  }

  db.prepare(`UPDATE invoices SET status = ? WHERE id = ?`).run(parsed.data.status, id);
  writeAuditLog(req.user!, 'CẬP NHẬT HÓA ĐƠN', 'invoice', inv.invoice_code, `Chuyển trạng thái sang ${parsed.data.status}`);
  res.json({ ok: true });
});

router.get('/debts/aging', (req: AuthedRequest, res) => {
  const db = getDb();
  const user = req.user!;
  const region = String(req.query.region || '');
  const staffId = req.query.staffId ? Number(req.query.staffId) : null;
  const bucket = String(req.query.bucket || '');
  const overLimitOnly = String(req.query.overLimitOnly || '') === '1';
  const q = String(req.query.q || '').trim().toLowerCase();

  const clauses = ['1=1'];
  const params: unknown[] = [];

  if (user.role_id === 'sales_rep' && user.staff_id) {
    clauses.push('d.staff_id = ?');
    params.push(user.staff_id);
  } else if (staffId) {
    clauses.push('d.staff_id = ?');
    params.push(staffId);
  }
  if (region) {
    clauses.push('d.region = ?');
    params.push(region);
  }
  if (q) {
    clauses.push('(LOWER(d.dealer_code) LIKE ? OR LOWER(d.name) LIKE ? OR LOWER(d.phone) LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like);
  }

  const rows = db.prepare(
    `SELECT
       d.id as dealer_id, d.dealer_code, d.name as dealer_name, d.phone, d.province, d.region,
       dt.name as tier_name,
       COALESCE(d.credit_limit_override_vnd, dt.credit_limit_vnd) as credit_limit_vnd,
       s.name as staff_name,
       COALESCE(SUM(CASE WHEN i.status != 'Đã hủy' THEN i.total_vnd ELSE 0 END), 0) as total_invoiced,
       COALESCE(SUM(CASE WHEN i.status != 'Đã hủy' THEN i.paid_vnd ELSE 0 END), 0) as total_paid,
       COALESCE(SUM(CASE WHEN i.status != 'Đã hủy' AND i.total_vnd > i.paid_vnd THEN i.total_vnd - i.paid_vnd ELSE 0 END), 0) as current_debt,
       COALESCE(SUM(CASE WHEN i.status != 'Đã hủy' AND i.total_vnd > i.paid_vnd AND date(i.due_date) >= date('now', 'localtime') THEN i.total_vnd - i.paid_vnd ELSE 0 END), 0) as bucket_current,
       COALESCE(SUM(CASE WHEN i.status != 'Đã hủy' AND i.total_vnd > i.paid_vnd AND julianday('now', 'localtime') - julianday(i.due_date) BETWEEN 0.01 AND 30 THEN i.total_vnd - i.paid_vnd ELSE 0 END), 0) as bucket_1_30,
       COALESCE(SUM(CASE WHEN i.status != 'Đã hủy' AND i.total_vnd > i.paid_vnd AND julianday('now', 'localtime') - julianday(i.due_date) BETWEEN 30.01 AND 60 THEN i.total_vnd - i.paid_vnd ELSE 0 END), 0) as bucket_31_60,
       COALESCE(SUM(CASE WHEN i.status != 'Đã hủy' AND i.total_vnd > i.paid_vnd AND julianday('now', 'localtime') - julianday(i.due_date) BETWEEN 60.01 AND 90 THEN i.total_vnd - i.paid_vnd ELSE 0 END), 0) as bucket_61_90,
       COALESCE(SUM(CASE WHEN i.status != 'Đã hủy' AND i.total_vnd > i.paid_vnd AND julianday('now', 'localtime') - julianday(i.due_date) > 90 THEN i.total_vnd - i.paid_vnd ELSE 0 END), 0) as bucket_over_90
     FROM dealers d
     JOIN dealer_tiers dt ON dt.id = d.tier_id
     LEFT JOIN staff s ON s.id = d.staff_id
     LEFT JOIN invoices i ON i.dealer_id = d.id
     WHERE ${clauses.join(' AND ')}
     GROUP BY d.id
     HAVING current_debt > 0
     ORDER BY current_debt DESC`
  ).all(...params) as Array<Record<string, unknown>>;

  const enriched = rows
    .map((r) => {
      const currentDebt = Number(r.current_debt || 0);
      const limit = Number(r.credit_limit_vnd || 1);
      const overdue = Number(r.bucket_1_30) + Number(r.bucket_31_60) + Number(r.bucket_61_90) + Number(r.bucket_over_90);
      return {
        ...r,
        overdue_debt: overdue,
        limit_usage_pct: Math.round((currentDebt / limit) * 1000) / 10,
        is_over_limit: currentDebt > limit,
      };
    })
    .filter((r) => {
      if (overLimitOnly && !r.is_over_limit) return false;
      if (bucket === 'current' && Number((r as Record<string, unknown>).bucket_current) <= 0) return false;
      if (bucket === '1_30' && Number((r as Record<string, unknown>).bucket_1_30) <= 0) return false;
      if (bucket === '31_60' && Number((r as Record<string, unknown>).bucket_31_60) <= 0) return false;
      if (bucket === '61_90' && Number((r as Record<string, unknown>).bucket_61_90) <= 0) return false;
      if (bucket === 'over_90' && Number((r as Record<string, unknown>).bucket_over_90) <= 0) return false;
      return true;
    });

  const summary = enriched.reduce(
    (acc, r) => {
      const row = r as Record<string, unknown>;
      acc.totalReceivable += Number(row.current_debt || 0);
      acc.inTerm += Number(row.bucket_current || 0);
      acc.overdue += Number(row.overdue_debt || 0);
      acc.b1_30 += Number(row.bucket_1_30 || 0);
      acc.b31_60 += Number(row.bucket_31_60 || 0);
      acc.b61_90 += Number(row.bucket_61_90 || 0);
      acc.bOver90 += Number(row.bucket_over_90 || 0);
      if (Boolean(row.is_over_limit)) acc.overLimitCount++;
      return acc;
    },
    { totalReceivable: 0, inTerm: 0, overdue: 0, b1_30: 0, b31_60: 0, b61_90: 0, bOver90: 0, overLimitCount: 0 }
  );

  const agingChart = [
    { bucket: 'Trong hạn', amount: summary.inTerm, key: 'current' },
    { bucket: '1–30 ngày', amount: summary.b1_30, key: '1_30' },
    { bucket: '31–60 ngày', amount: summary.b31_60, key: '31_60' },
    { bucket: '61–90 ngày', amount: summary.b61_90, key: '61_90' },
    { bucket: '> 90 ngày', amount: summary.bOver90, key: 'over_90' },
  ];

  res.json({ summary, agingChart, dealers: enriched });
});

router.get('/debts/reconcile/:dealerId', (req: AuthedRequest, res) => {
  const db = getDb();
  const dealerId = Number(req.params.dealerId);
  const startDate = String(req.query.startDate || new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10));
  const endDate = String(req.query.endDate || new Date().toISOString().slice(0, 10));

  const dealer = db.prepare(`SELECT * FROM dealers WHERE id = ?`).get(dealerId);
  if (!dealer) {
    res.status(404).json({ error: 'Không tìm thấy đại lý.' });
    return;
  }

  const openingInv = (
    db.prepare(`SELECT COALESCE(SUM(total_vnd), 0) as t FROM invoices WHERE dealer_id = ? AND status != 'Đã hủy' AND invoice_date < ?`).get(dealerId, startDate) as { t: number }
  ).t;
  const openingPaid = (
    db.prepare(`SELECT COALESCE(SUM(amount_vnd), 0) as t FROM payments WHERE dealer_id = ? AND payment_date < ?`).get(dealerId, startDate) as { t: number }
  ).t;
  const openingDebt = openingInv - openingPaid;

  const periodInvoices = db.prepare(
    `SELECT invoice_code, invoice_date, due_date, total_vnd, paid_vnd, (total_vnd - paid_vnd) as remaining_vnd
     FROM invoices
     WHERE dealer_id = ? AND status != 'Đã hủy' AND invoice_date BETWEEN ? AND ?
     ORDER BY invoice_date ASC`
  ).all(dealerId, startDate, endDate) as Array<{ total_vnd: number }>;

  const periodPayments = db.prepare(
    `SELECT payment_code, payment_date, payment_method, amount_vnd, reference_no, note
     FROM payments
     WHERE dealer_id = ? AND payment_date BETWEEN ? AND ?
     ORDER BY payment_date ASC`
  ).all(dealerId, startDate, endDate) as Array<{ amount_vnd: number }>;

  const periodInvoicedSum = periodInvoices.reduce((s, r) => s + r.total_vnd, 0);
  const periodPaidSum = periodPayments.reduce((s, r) => s + r.amount_vnd, 0);
  const closingDebt = openingDebt + periodInvoicedSum - periodPaidSum;

  const companyRow = db.prepare(`SELECT value_json FROM settings WHERE key = 'company'`).get() as { value_json: string } | undefined;

  res.json({
    dealer,
    company: companyRow ? JSON.parse(companyRow.value_json) : {},
    startDate,
    endDate,
    openingDebt,
    periodInvoicedSum,
    periodPaidSum,
    closingDebt,
    closingDebtWords: vndToVietnameseWords(Math.max(0, closingDebt)),
    periodInvoices,
    periodPayments,
  });
});

router.get('/payments', (req: AuthedRequest, res) => {
  const db = getDb();
  const user = req.user!;
  const dealerId = req.query.dealerId ? Number(req.query.dealerId) : null;
  const clauses = ['1=1'];
  const params: unknown[] = [];

  if (user.role_id === 'sales_rep' && user.staff_id) {
    clauses.push('d.staff_id = ?');
    params.push(user.staff_id);
  }
  if (dealerId) {
    clauses.push('p.dealer_id = ?');
    params.push(dealerId);
  }

  const items = db.prepare(
    `SELECT p.*, d.dealer_code, d.name as dealer_name
     FROM payments p
     JOIN dealers d ON d.id = p.dealer_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY p.payment_date DESC, p.id DESC
     LIMIT 100`
  ).all(...params);

  res.json({ items });
});

router.post('/payments', requireRoles('owner', 'accountant', 'sales_manager'), (req: AuthedRequest, res) => {
  const schema = z.object({
    dealer_id: z.coerce.number().int().positive(),
    amount_vnd: z.coerce.number().int().positive('Số tiền thanh toán phải lớn hơn 0'),
    payment_method: z.enum(['Chuyển khoản', 'Tiền mặt']),
    payment_date: z.string().min(8),
    reference_no: z.string().optional().default(''),
    note: z.string().optional().default(''),
    invoice_ids: z.array(z.number().int().positive()).optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dữ liệu thanh toán không hợp lệ.' });
    return;
  }

  const db = getDb();
  const user = req.user!;
  const data = parsed.data;

  const tx = db.transaction(() => {
    const dealer = db.prepare(`SELECT id, dealer_code, name FROM dealers WHERE id = ?`).get(data.dealer_id) as { id: number; dealer_code: string; name: string } | undefined;
    if (!dealer) throw new Error('Không tìm thấy đại lý.');

    const maxP = (db.prepare(`SELECT COALESCE(MAX(id), 0) as m FROM payments`).get() as { m: number }).m + 1;
    const payCode = `PT-${new Date().getFullYear()}-${String(maxP).padStart(6, '0')}`;

    const payRes = db.prepare(
      `INSERT INTO payments (payment_code, dealer_id, amount_vnd, payment_method, payment_date, reference_no, note, recorded_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))`
    ).run(payCode, dealer.id, data.amount_vnd, data.payment_method, data.payment_date, data.reference_no, data.note, user.full_name);

    const paymentId = Number(payRes.lastInsertRowid);

    // Fetch unpaid invoices for dealer (prioritize selected invoice_ids if any, then oldest due_date)
    const unpaidInvoices = db.prepare(
      `SELECT id, order_id, invoice_code, total_vnd, paid_vnd
       FROM invoices
       WHERE dealer_id = ? AND status != 'Đã hủy' AND total_vnd > paid_vnd
       ORDER BY due_date ASC, id ASC`
    ).all(dealer.id) as Array<{ id: number; order_id: number; invoice_code: string; total_vnd: number; paid_vnd: number }>;

    const prioritized = data.invoice_ids && data.invoice_ids.length > 0
      ? [
          ...unpaidInvoices.filter((i) => data.invoice_ids!.includes(i.id)),
          ...unpaidInvoices.filter((i) => !data.invoice_ids!.includes(i.id)),
        ]
      : unpaidInvoices;

    let remainingPay = data.amount_vnd;
    for (const inv of prioritized) {
      if (remainingPay <= 0) break;
      const owed = inv.total_vnd - inv.paid_vnd;
      const alloc = Math.min(remainingPay, owed);
      if (alloc > 0) {
        const newPaid = inv.paid_vnd + alloc;
        const newStatus = newPaid >= inv.total_vnd ? 'Đã thanh toán' : 'Đã phát hành';
        db.prepare(`UPDATE invoices SET paid_vnd = ?, status = ? WHERE id = ?`).run(newPaid, newStatus, inv.id);
        db.prepare(`INSERT INTO payment_allocations (payment_id, invoice_id, allocated_vnd) VALUES (?, ?, ?)`).run(paymentId, inv.id, alloc);
        if (newPaid >= inv.total_vnd) {
          db.prepare(`UPDATE orders SET status = 'Đã thanh toán / Còn nợ' WHERE id = ? AND status = 'Đại lý đã nhận'`).run(inv.order_id);
        }
        remainingPay -= alloc;
      }
    }

    writeAuditLog(user, 'GHI NHẬN THANH TOÁN', 'payment', payCode, `Thu ${data.amount_vnd.toLocaleString('vi-VN')} ₫ từ ${dealer.name}`);
    return { id: paymentId, payment_code: payCode };
  });

  try {
    const result = tx();
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Không thể ghi nhận thanh toán.' });
  }
});

router.get('/debts/reminders', (req: AuthedRequest, res) => {
  const db = getDb();
  const dealerId = req.query.dealerId ? Number(req.query.dealerId) : null;
  const items = db.prepare(
    `SELECT dr.*, d.dealer_code, d.name as dealer_name
     FROM debt_reminders dr
     JOIN dealers d ON d.id = dr.dealer_id
     WHERE ${dealerId ? 'dr.dealer_id = ?' : '1=1'}
     ORDER BY dr.reminded_at DESC
     LIMIT 100`
  ).all(...(dealerId ? [dealerId] : []));
  res.json({ items });
});

router.post('/debts/reminders', requireRoles('owner', 'accountant', 'sales_manager', 'sales_rep'), (req: AuthedRequest, res) => {
  const schema = z.object({
    dealer_id: z.coerce.number().int().positive(),
    channel: z.string().default('Zalo'),
    message_content: z.string().min(3),
    promise_to_pay_date: z.string().optional().nullable(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dữ liệu nhắc nợ không hợp lệ.' });
    return;
  }

  const db = getDb();
  db.prepare(
    `INSERT INTO debt_reminders (dealer_id, channel, message_content, promise_to_pay_date, reminded_by, reminded_at)
     VALUES (?, ?, ?, ?, ?, datetime('now', 'localtime'))`
  ).run(parsed.data.dealer_id, parsed.data.channel, parsed.data.message_content, parsed.data.promise_to_pay_date || null, req.user!.full_name);

  writeAuditLog(req.user!, 'NHẮC CÔNG NỢ', 'dealer', parsed.data.dealer_id, `Nhắc nợ qua ${parsed.data.channel}`);
  res.status(201).json({ ok: true });
});

export default router;
