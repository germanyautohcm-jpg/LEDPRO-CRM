import { Router } from 'express';
import { z } from 'zod';
import { type AuthedRequest, requireAuth, requireRoles, writeAuditLog } from '../auth.ts';
import { getDb } from '../db.ts';
import { computeDealerStatus, getThresholds } from '../utils.ts';

const router = Router();

const dealerBodySchema = z.object({
  dealer_code: z.string().min(2).max(30).optional(),
  name: z.string().min(2, 'Tên đại lý không được để trống'),
  contact_name: z.string().optional().default(''),
  phone: z.string().optional().default(''),
  address: z.string().optional().default(''),
  province: z.string().optional().default(''),
  region: z.string().optional().default(''),
  branches: z.coerce.number().int().min(0).optional().default(1),
  tier_id: z.coerce.number().int().positive(),
  staff_id: z.coerce.number().int().positive().nullable().optional(),
  credit_limit_override_vnd: z.coerce.number().int().min(0).nullable().optional(),
  payment_terms_override_days: z.coerce.number().int().min(0).nullable().optional(),
  notes: z.string().optional().default(''),
  force: z.boolean().optional().default(false),
});

function normalizePhone(phone: string): string {
  return phone.replace(/\D+/g, '');
}

function normalizeName(name: string): string {
  return name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
}

router.get('/', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const user = req.user!;
  const thresholds = getThresholds();
  const bonusRulesRow = db.prepare(`SELECT value_json FROM settings WHERE key = 'bonus_rules'`).get() as { value_json: string } | undefined;
  const bonusRules: Array<{ minRevenueVnd: number; bonusPct: number; label: string }> = bonusRulesRow ? JSON.parse(bonusRulesRow.value_json) : [];

  const q = String(req.query.q || '').trim().toLowerCase();
  const region = String(req.query.region || '');
  const province = String(req.query.province || '');
  const tierId = req.query.tierId ? Number(req.query.tierId) : null;
  const staffId = req.query.staffId ? Number(req.query.staffId) : null;
  const statusFilter = String(req.query.status || '');
  const debtFilter = String(req.query.debtFilter || '');
  const missingInfo = String(req.query.missingInfo || '') === '1';
  const lastDaysMin = req.query.lastOrderDaysMin !== undefined && req.query.lastOrderDaysMin !== '' ? Number(req.query.lastOrderDaysMin) : null;
  const lastDaysMax = req.query.lastOrderDaysMax !== undefined && req.query.lastOrderDaysMax !== '' ? Number(req.query.lastOrderDaysMax) : null;
  const sortBy = String(req.query.sortBy || 'rev_3m');
  const sortDir = String(req.query.sortDir || 'desc') === 'asc' ? 1 : -1;
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(500, Math.max(1, Number(req.query.pageSize || 20)));
  const exportAll = String(req.query.exportAll || '') === '1';

  const whereClauses = ['1=1'];
  const params: unknown[] = [];

  if (user.role_id === 'sales_rep' && user.staff_id) {
    whereClauses.push('d.staff_id = ?');
    params.push(user.staff_id);
  } else if (staffId) {
    whereClauses.push('d.staff_id = ?');
    params.push(staffId);
  }

  if (region) {
    whereClauses.push('d.region = ?');
    params.push(region);
  }
  if (province) {
    whereClauses.push('d.province = ?');
    params.push(province);
  }
  if (tierId) {
    whereClauses.push('d.tier_id = ?');
    params.push(tierId);
  }
  if (missingInfo) {
    whereClauses.push('d.missing_info = 1');
  }
  if (q) {
    whereClauses.push(`(LOWER(d.dealer_code) LIKE ? OR LOWER(d.name) LIKE ? OR LOWER(d.phone) LIKE ? OR LOWER(d.contact_name) LIKE ? OR LOWER(d.province) LIKE ?)`);
    const like = `%${q}%`;
    params.push(like, like, like, like, like);
  }

  const curMonthStart = new Date().toISOString().slice(0, 8) + '01';
  const isWarehouse = user.role_id === 'warehouse';

  const rows = db.prepare(
    `SELECT
       d.*,
       dt.name as tier_name, dt.discount_pct,
       COALESCE(d.credit_limit_override_vnd, dt.credit_limit_vnd) as effective_credit_limit,
       COALESCE(d.payment_terms_override_days, dt.payment_terms_days) as effective_payment_terms,
       s.name as staff_name,
       COALESCE(ord.rev_1m, 0) as rev_1m,
       COALESCE(ord.rev_3m, 0) as rev_3m,
       COALESCE(ord.rev_6m, 0) as rev_6m,
       COALESCE(ord.rev_12m, 0) as rev_12m,
       COALESCE(ord.rev_cur_month, 0) as rev_cur_month,
       COALESCE(ord.orders_count, 0) as orders_count,
       ord.first_order_date,
       ord.last_order_date,
       COALESCE(inv.current_debt, 0) as current_debt,
       COALESCE(inv.overdue_debt, 0) as overdue_debt
     FROM dealers d
     JOIN dealer_tiers dt ON dt.id = d.tier_id
     LEFT JOIN staff s ON s.id = d.staff_id
     LEFT JOIN (
       SELECT
         dealer_id,
         COUNT(*) as orders_count,
         MIN(order_date) as first_order_date,
         MAX(order_date) as last_order_date,
         SUM(CASE WHEN order_date >= date('now', '-30 days', 'localtime') THEN total_before_vat_vnd ELSE 0 END) as rev_1m,
         SUM(CASE WHEN order_date >= date('now', '-90 days', 'localtime') THEN total_before_vat_vnd ELSE 0 END) as rev_3m,
         SUM(CASE WHEN order_date >= date('now', '-180 days', 'localtime') THEN total_before_vat_vnd ELSE 0 END) as rev_6m,
         SUM(CASE WHEN order_date >= date('now', '-365 days', 'localtime') THEN total_before_vat_vnd ELSE 0 END) as rev_12m,
         SUM(CASE WHEN order_date >= ? THEN total_before_vat_vnd ELSE 0 END) as rev_cur_month
       FROM orders
       WHERE status != 'Đã hủy'
       GROUP BY dealer_id
     ) ord ON ord.dealer_id = d.id
     LEFT JOIN (
       SELECT
         dealer_id,
         SUM(CASE WHEN status != 'Đã hủy' AND total_vnd > paid_vnd THEN total_vnd - paid_vnd ELSE 0 END) as current_debt,
         SUM(CASE WHEN status != 'Đã hủy' AND total_vnd > paid_vnd AND date(due_date) < date('now', 'localtime') THEN total_vnd - paid_vnd ELSE 0 END) as overdue_debt
       FROM invoices
       GROUP BY dealer_id
     ) inv ON inv.dealer_id = d.id
     WHERE ${whereClauses.join(' AND ')}`
  ).all(curMonthStart, ...params) as Array<Record<string, unknown>>;

  const enriched = rows
    .map((r) => {
      const st = computeDealerStatus(
        r.first_order_date as string | null,
        r.last_order_date as string | null,
        r.created_at as string,
        thresholds
      );
      const revCurMonth = Number(r.rev_cur_month || 0);
      const sortedRules = [...bonusRules].sort((a, b) => a.minRevenueVnd - b.minRevenueVnd);
      let achievedBonus = 0;
      let nextMilestone: { minRevenueVnd: number; bonusPct: number; label: string; remainingVnd: number } | null = null;
      for (const rule of sortedRules) {
        if (revCurMonth >= rule.minRevenueVnd) {
          achievedBonus = rule.bonusPct;
        } else if (!nextMilestone) {
          nextMilestone = { ...rule, remainingVnd: rule.minRevenueVnd - revCurMonth };
        }
      }

      return {
        ...r,
        effective_credit_limit: Number(r.effective_credit_limit || 0),
        current_debt: isWarehouse ? null : Number(r.current_debt || 0),
        overdue_debt: isWarehouse ? null : Number(r.overdue_debt || 0),
        computed_status: st.status,
        days_since_last_order: st.daysSinceLastOrder,
        achieved_bonus_pct: achievedBonus,
        next_bonus_milestone: nextMilestone,
      };
    })
    .filter((item) => {
      if (statusFilter && item.computed_status !== statusFilter) return false;
      if (!isWarehouse) {
        if (debtFilter === 'has_debt' && Number(item.current_debt || 0) <= 0) return false;
        if (debtFilter === 'overdue' && Number(item.overdue_debt || 0) <= 0) return false;
        if (debtFilter === 'over_limit' && Number(item.current_debt || 0) <= Number(item.effective_credit_limit || 0)) return false;
      }
      if (lastDaysMin !== null && (item.days_since_last_order === null || item.days_since_last_order < lastDaysMin)) return false;
      if (lastDaysMax !== null && (item.days_since_last_order === null || item.days_since_last_order > lastDaysMax)) return false;
      return true;
    });

  enriched.sort((a, b) => {
    const valA = (a as Record<string, unknown>)[sortBy];
    const valB = (b as Record<string, unknown>)[sortBy];
    if (typeof valA === 'number' && typeof valB === 'number') {
      return (valA - valB) * sortDir;
    }
    return String(valA ?? '').localeCompare(String(valB ?? ''), 'vi') * sortDir;
  });

  const total = enriched.length;
  const items = exportAll ? enriched : enriched.slice((page - 1) * pageSize, page * pageSize);

  res.json({
    items,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  });
});

router.get('/:id', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const user = req.user!;
  const id = Number(req.params.id);
  const thresholds = getThresholds();
  const isWarehouse = user.role_id === 'warehouse';

  const dealer = db.prepare(
    `SELECT d.*, dt.name as tier_name, dt.discount_pct, dt.description as tier_description,
            COALESCE(d.credit_limit_override_vnd, dt.credit_limit_vnd) as effective_credit_limit,
            COALESCE(d.payment_terms_override_days, dt.payment_terms_days) as effective_payment_terms,
            s.name as staff_name, s.phone as staff_phone, s.email as staff_email
     FROM dealers d
     JOIN dealer_tiers dt ON dt.id = d.tier_id
     LEFT JOIN staff s ON s.id = d.staff_id
     WHERE d.id = ?`
  ).get(id) as Record<string, unknown> | undefined;

  if (!dealer) {
    res.status(404).json({ error: 'Không tìm thấy đại lý.' });
    return;
  }

  if (user.role_id === 'sales_rep' && user.staff_id && dealer.staff_id !== user.staff_id) {
    res.status(403).json({ error: 'Bạn chỉ được phép xem đại lý do mình phụ trách.' });
    return;
  }

  const contacts = db.prepare(`SELECT * FROM dealer_contacts WHERE dealer_id = ? ORDER BY is_primary DESC`).all(id);
  const branches = db.prepare(`SELECT * FROM dealer_branches WHERE dealer_id = ?`).all(id);
  const orders = db.prepare(
    `SELECT o.*, w.name as warehouse_name, s.name as staff_name
     FROM orders o
     JOIN warehouses w ON w.id = o.warehouse_id
     LEFT JOIN staff s ON s.id = o.staff_id
     WHERE o.dealer_id = ?
     ORDER BY o.order_date DESC, o.id DESC
     LIMIT 100`
  ).all(id);

  const invoices = isWarehouse
    ? []
    : db.prepare(`SELECT * FROM invoices WHERE dealer_id = ? ORDER BY invoice_date DESC, id DESC LIMIT 100`).all(id);
  const payments = isWarehouse
    ? []
    : db.prepare(`SELECT * FROM payments WHERE dealer_id = ? ORDER BY payment_date DESC, id DESC LIMIT 100`).all(id);

  const careActivities = db.prepare(
    `SELECT ca.*, s.name as staff_name
     FROM care_activities ca
     LEFT JOIN staff s ON s.id = ca.staff_id
     WHERE ca.dealer_id = ?
     ORDER BY ca.activity_date DESC, ca.id DESC`
  ).all(id);

  const warrantyRecords = db.prepare(
    `SELECT wr.*, p.sku, p.name as product_name
     FROM warranty_records wr
     JOIN products p ON p.id = wr.product_id
     WHERE wr.dealer_id = ?
     ORDER BY wr.sale_date DESC`
  ).all(id);

  const supportItems = db.prepare(
    `SELECT * FROM dealer_support_items WHERE dealer_id = ? ORDER BY delivered_date DESC`
  ).all(id);

  const assignmentHistory = db.prepare(
    `SELECT sa.*, fs.name as from_staff_name, ts.name as to_staff_name
     FROM staff_assignments sa
     LEFT JOIN staff fs ON fs.id = sa.from_staff_id
     LEFT JOIN staff ts ON ts.id = sa.to_staff_id
     WHERE sa.dealer_id = ?
     ORDER BY sa.assigned_at DESC, sa.id DESC`
  ).all(id);

  // 12-month revenue chart
  const revenue12m = db.prepare(
    `SELECT strftime('%Y-%m', order_date) as ym, SUM(total_before_vat_vnd) as revenue, COUNT(*) as orders_count
     FROM orders
     WHERE dealer_id = ? AND status != 'Đã hủy' AND order_date >= date('now', '-12 months', 'start of month', 'localtime')
     GROUP BY ym
     ORDER BY ym ASC`
  ).all(id);

  // Product mix
  const productMix = db.prepare(
    `SELECT p.category, SUM(oi.quantity) as qty, SUM(oi.line_total_vnd) as revenue
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     JOIN products p ON p.id = oi.product_id
     WHERE o.dealer_id = ? AND o.status != 'Đã hủy'
     GROUP BY p.category
     ORDER BY revenue DESC`
  ).all(id);

  const agg = db.prepare(
    `SELECT
       MIN(CASE WHEN status != 'Đã hủy' THEN order_date END) as first_order_date,
       MAX(CASE WHEN status != 'Đã hủy' THEN order_date END) as last_order_date,
       COALESCE(SUM(CASE WHEN status != 'Đã hủy' AND order_date >= date('now', '-30 days', 'localtime') THEN total_before_vat_vnd ELSE 0 END), 0) as rev_1m,
       COALESCE(SUM(CASE WHEN status != 'Đã hủy' AND order_date >= date('now', '-90 days', 'localtime') THEN total_before_vat_vnd ELSE 0 END), 0) as rev_3m,
       COALESCE(SUM(CASE WHEN status != 'Đã hủy' AND order_date >= date('now', '-180 days', 'localtime') THEN total_before_vat_vnd ELSE 0 END), 0) as rev_6m,
       COALESCE(SUM(CASE WHEN status != 'Đã hủy' AND order_date >= date('now', '-365 days', 'localtime') THEN total_before_vat_vnd ELSE 0 END), 0) as rev_12m,
       COALESCE(SUM(CASE WHEN status != 'Đã hủy' AND order_date >= ? THEN total_before_vat_vnd ELSE 0 END), 0) as rev_cur_month
     FROM orders WHERE dealer_id = ?`
  ).get(new Date().toISOString().slice(0, 8) + '01', id) as Record<string, unknown>;

  const debtAgg = isWarehouse
    ? { current_debt: null, overdue_debt: null }
    : (db.prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN status != 'Đã hủy' AND total_vnd > paid_vnd THEN total_vnd - paid_vnd ELSE 0 END), 0) as current_debt,
           COALESCE(SUM(CASE WHEN status != 'Đã hủy' AND total_vnd > paid_vnd AND date(due_date) < date('now', 'localtime') THEN total_vnd - paid_vnd ELSE 0 END), 0) as overdue_debt
         FROM invoices WHERE dealer_id = ?`
      ).get(id) as { current_debt: number; overdue_debt: number });

  const statusInfo = computeDealerStatus(
    agg.first_order_date as string | null,
    agg.last_order_date as string | null,
    dealer.created_at as string,
    thresholds
  );

  const policyRow = db.prepare(`SELECT value_json FROM settings WHERE key = 'dealer_policy'`).get() as { value_json: string } | undefined;
  const bonusRow = db.prepare(`SELECT value_json FROM settings WHERE key = 'bonus_rules'`).get() as { value_json: string } | undefined;
  const bonusRules: Array<{ minRevenueVnd: number; bonusPct: number; label: string }> = bonusRow ? JSON.parse(bonusRow.value_json) : [];
  const revCurMonth = Number(agg.rev_cur_month || 0);
  const sortedRules = [...bonusRules].sort((a, b) => a.minRevenueVnd - b.minRevenueVnd);
  let achievedBonus = 0;
  let nextMilestone: { minRevenueVnd: number; bonusPct: number; label: string; remainingVnd: number } | null = null;
  for (const rule of sortedRules) {
    if (revCurMonth >= rule.minRevenueVnd) achievedBonus = rule.bonusPct;
    else if (!nextMilestone) nextMilestone = { ...rule, remainingVnd: rule.minRevenueVnd - revCurMonth };
  }

  res.json({
    dealer: {
      ...dealer,
      ...agg,
      ...debtAgg,
      computed_status: statusInfo.status,
      days_since_last_order: statusInfo.daysSinceLastOrder,
      achieved_bonus_pct: achievedBonus,
      next_bonus_milestone: nextMilestone,
    },
    contacts,
    branches,
    orders,
    invoices,
    payments,
    careActivities,
    warrantyRecords,
    supportItems,
    assignmentHistory,
    revenue12m,
    productMix,
    policy: policyRow ? JSON.parse(policyRow.value_json) : [],
  });
});

router.post('/', requireAuth, requireRoles('owner', 'sales_manager', 'sales_rep'), (req: AuthedRequest, res) => {
  const parsed = dealerBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dữ liệu không hợp lệ.' });
    return;
  }

  const db = getDb();
  const user = req.user!;
  const data = parsed.data;

  // Duplicate detection (same phone or very similar name)
  if (!data.force) {
    const allDealers = db.prepare(`SELECT id, dealer_code, name, phone, province FROM dealers`).all() as Array<{
      id: number;
      dealer_code: string;
      name: string;
      phone: string;
      province: string;
    }>;
    const normPhone = normalizePhone(data.phone);
    const normName = normalizeName(data.name);

    const dup = allDealers.find((d) => {
      if (normPhone && normPhone.length >= 8 && normalizePhone(d.phone) === normPhone) return true;
      if (normName && normName.length >= 5 && normalizeName(d.name) === normName) return true;
      return false;
    });

    if (dup) {
      res.status(409).json({
        error: `Phát hiện đại lý trùng thông tin: ${dup.dealer_code} - ${dup.name} (${dup.phone || 'Chưa có SĐT'})`,
        duplicateDealer: dup,
      });
      return;
    }
  }

  // Derive region from province
  let resolvedRegion = data.region;
  if (data.province) {
    const pr = db.prepare(`SELECT region FROM province_regions WHERE province = ?`).get(data.province) as { region: string } | undefined;
    if (pr) resolvedRegion = pr.region;
  }

  const maxIdRow = db.prepare(`SELECT COALESCE(MAX(id), 0) as maxId FROM dealers`).get() as { maxId: number };
  const code = data.dealer_code || `DL${String(maxIdRow.maxId + 1).padStart(4, '0')}`;
  const assignedStaffId = user.role_id === 'sales_rep' ? user.staff_id : (data.staff_id ?? null);
  const missingInfo = !data.contact_name || !data.phone || !data.address || !data.province || !resolvedRegion ? 1 : 0;

  const result = db.prepare(
    `INSERT INTO dealers (dealer_code, name, contact_name, phone, address, province, region, branches, tier_id, staff_id, credit_limit_override_vnd, payment_terms_override_days, behavior_profile, missing_info, notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Mới', ?, ?, date('now', 'localtime'))`
  ).run(
    code,
    data.name,
    data.contact_name,
    data.phone,
    data.address,
    data.province,
    resolvedRegion,
    data.branches,
    data.tier_id,
    assignedStaffId,
    data.credit_limit_override_vnd ?? null,
    data.payment_terms_override_days ?? null,
    missingInfo,
    data.notes
  );

  const newId = Number(result.lastInsertRowid);
  if (data.contact_name || data.phone) {
    db.prepare(`INSERT INTO dealer_contacts (dealer_id, name, role, phone, zalo, is_primary) VALUES (?, ?, 'Người liên hệ chính', ?, ?, 1)`).run(
      newId,
      data.contact_name || data.name,
      data.phone,
      data.phone
    );
  }
  if (assignedStaffId) {
    db.prepare(
      `INSERT INTO staff_assignments (dealer_id, from_staff_id, to_staff_id, assigned_by, handover_note, assigned_at)
       VALUES (?, NULL, ?, ?, 'Phân công khi tạo mới đại lý', datetime('now', 'localtime'))`
    ).run(newId, assignedStaffId, user.full_name);
  }

  writeAuditLog(user, 'TẠO ĐẠI LÝ', 'dealer', code, `Tạo đại lý mới: ${data.name} (${data.province})`);
  res.status(201).json({ id: newId, dealer_code: code });
});

router.put('/:id', requireAuth, requireRoles('owner', 'sales_manager', 'sales_rep'), (req: AuthedRequest, res) => {
  const db = getDb();
  const user = req.user!;
  const id = Number(req.params.id);
  const existing = db.prepare(`SELECT * FROM dealers WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Không tìm thấy đại lý.' });
    return;
  }
  if (user.role_id === 'sales_rep' && user.staff_id && existing.staff_id !== user.staff_id) {
    res.status(403).json({ error: 'Bạn chỉ được sửa đại lý do mình phụ trách.' });
    return;
  }

  const parsed = dealerBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dữ liệu không hợp lệ.' });
    return;
  }
  const data = parsed.data;

  // Business rule #12: changing province updates region automatically
  let resolvedRegion = data.region;
  if (data.province) {
    const pr = db.prepare(`SELECT region FROM province_regions WHERE province = ?`).get(data.province) as { region: string } | undefined;
    if (pr) resolvedRegion = pr.region;
  }

  const missingInfo = !data.contact_name || !data.phone || !data.address || !data.province || !resolvedRegion ? 1 : 0;
  const nextStaffId = user.role_id === 'sales_rep' ? (existing.staff_id as number | null) : (data.staff_id ?? null);

  db.prepare(
    `UPDATE dealers
     SET name = ?, contact_name = ?, phone = ?, address = ?, province = ?, region = ?,
         branches = ?, tier_id = ?, staff_id = ?, credit_limit_override_vnd = ?, payment_terms_override_days = ?,
         missing_info = ?, notes = ?
     WHERE id = ?`
  ).run(
    data.name,
    data.contact_name,
    data.phone,
    data.address,
    data.province,
    resolvedRegion,
    data.branches,
    data.tier_id,
    nextStaffId,
    data.credit_limit_override_vnd ?? null,
    data.payment_terms_override_days ?? null,
    missingInfo,
    data.notes,
    id
  );

  if (nextStaffId !== existing.staff_id) {
    db.prepare(
      `INSERT INTO staff_assignments (dealer_id, from_staff_id, to_staff_id, assigned_by, handover_note, assigned_at)
       VALUES (?, ?, ?, ?, 'Cập nhật nhân viên phụ trách từ hồ sơ đại lý', datetime('now', 'localtime'))`
    ).run(id, existing.staff_id ?? null, nextStaffId, user.full_name);
  }

  writeAuditLog(user, 'CẬP NHẬT ĐẠI LÝ', 'dealer', String(existing.dealer_code), `Cập nhật thông tin đại lý ${data.name}`);
  res.json({ ok: true });
});

router.post('/bulk-assign', requireAuth, requireRoles('owner', 'sales_manager'), (req: AuthedRequest, res) => {
  const schema = z.object({
    dealerIds: z.array(z.number().int().positive()).min(1, 'Vui lòng chọn ít nhất 1 đại lý'),
    toStaffId: z.number().int().positive(),
    handoverNote: z.string().optional().default('Điều chuyển phụ trách hàng loạt'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dữ liệu không hợp lệ.' });
    return;
  }

  const db = getDb();
  const user = req.user!;
  const { dealerIds, toStaffId, handoverNote } = parsed.data;

  const tx = db.transaction(() => {
    const getOld = db.prepare(`SELECT id, staff_id FROM dealers WHERE id = ?`);
    const upd = db.prepare(`UPDATE dealers SET staff_id = ? WHERE id = ?`);
    const hist = db.prepare(
      `INSERT INTO staff_assignments (dealer_id, from_staff_id, to_staff_id, assigned_by, handover_note, assigned_at)
       VALUES (?, ?, ?, ?, ?, datetime('now', 'localtime'))`
    );

    for (const did of dealerIds) {
      const row = getOld.get(did) as { id: number; staff_id: number | null } | undefined;
      if (!row) continue;
      upd.run(toStaffId, did);
      hist.run(did, row.staff_id, toStaffId, user.full_name, handoverNote);
    }
  });
  tx();

  writeAuditLog(user, 'PHÂN CÔNG ĐẠI LÝ', 'dealer', dealerIds.join(','), `Gán ${dealerIds.length} đại lý cho nhân viên ID=${toStaffId}`);
  res.json({ ok: true, updatedCount: dealerIds.length });
});

router.post('/import-preview', requireAuth, requireRoles('owner', 'sales_manager'), (req: AuthedRequest, res) => {
  const schema = z.object({
    rows: z.array(
      z.object({
        name: z.string(),
        contact_name: z.string().optional().default(''),
        phone: z.string().optional().default(''),
        address: z.string().optional().default(''),
        province: z.string().optional().default(''),
        region: z.string().optional().default(''),
      })
    ),
    commit: z.boolean().optional().default(false),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dữ liệu nhập không hợp lệ.' });
    return;
  }

  const db = getDb();
  const existing = db.prepare(`SELECT id, dealer_code, name, phone FROM dealers`).all() as Array<{
    id: number;
    dealer_code: string;
    name: string;
    phone: string;
  }>;

  const preview = parsed.data.rows.map((r, idx) => {
    const nPhone = normalizePhone(r.phone);
    const nName = normalizeName(r.name);
    const dup = existing.find(
      (e) => (nPhone && nPhone.length >= 8 && normalizePhone(e.phone) === nPhone) || (nName && normalizeName(e.name) === nName)
    );
    return {
      rowIndex: idx + 1,
      ...r,
      isDuplicate: Boolean(dup),
      duplicateInfo: dup ? `${dup.dealer_code} - ${dup.name}` : null,
      valid: Boolean(r.name.trim()),
    };
  });

  if (parsed.data.commit) {
    const validNew = preview.filter((p) => p.valid && !p.isDuplicate);
    const maxIdRow = db.prepare(`SELECT COALESCE(MAX(id), 0) as maxId FROM dealers`).get() as { maxId: number };
    let seq = maxIdRow.maxId + 1;
    const defaultTier = db.prepare(`SELECT id FROM dealer_tiers ORDER BY discount_pct ASC LIMIT 1`).get() as { id: number };
    const ins = db.prepare(
      `INSERT INTO dealers (dealer_code, name, contact_name, phone, address, province, region, branches, tier_id, behavior_profile, missing_info, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 'Mới', ?, date('now', 'localtime'))`
    );
    const tx = db.transaction(() => {
      for (const row of validNew) {
        const code = `DL${String(seq++).padStart(4, '0')}`;
        const miss = !row.phone || !row.address || !row.province ? 1 : 0;
        ins.run(code, row.name.trim(), row.contact_name, row.phone, row.address, row.province, row.region || 'Nam', defaultTier.id, miss);
      }
    });
    tx();
    writeAuditLog(req.user!, 'NHẬP EXCEL ĐẠI LÝ', 'dealer', 'import', `Nhập thêm ${validNew.length} đại lý từ tệp.`);
  }

  res.json({
    totalRows: preview.length,
    duplicateCount: preview.filter((p) => p.isDuplicate).length,
    validNewCount: preview.filter((p) => p.valid && !p.isDuplicate).length,
    preview,
  });
});

router.post('/:id/care', requireAuth, requireRoles('owner', 'sales_manager', 'sales_rep'), (req: AuthedRequest, res) => {
  const schema = z.object({
    activity_type: z.enum(['Gọi điện', 'Zalo', 'Thăm trực tiếp', 'Đào tạo', 'Khiếu nại']),
    summary: z.string().min(3, 'Vui lòng nhập nội dung chăm sóc'),
    outcome: z.string().optional().default(''),
    next_follow_up_date: z.string().optional().nullable(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dữ liệu không hợp lệ.' });
    return;
  }

  const db = getDb();
  const user = req.user!;
  const dealerId = Number(req.params.id);
  const dealer = db.prepare(`SELECT id, name, staff_id FROM dealers WHERE id = ?`).get(dealerId) as { id: number; name: string; staff_id: number | null } | undefined;
  if (!dealer) {
    res.status(404).json({ error: 'Không tìm thấy đại lý.' });
    return;
  }
  if (user.role_id === 'sales_rep' && user.staff_id && dealer.staff_id !== user.staff_id) {
    res.status(403).json({ error: 'Bạn chỉ được ghi nhận chăm sóc đại lý mình phụ trách.' });
    return;
  }

  const staffId = user.staff_id || dealer.staff_id;
  db.prepare(
    `INSERT INTO care_activities (dealer_id, staff_id, activity_type, summary, outcome, next_follow_up_date, activity_date)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))`
  ).run(dealerId, staffId, parsed.data.activity_type, parsed.data.summary, parsed.data.outcome, parsed.data.next_follow_up_date || null);

  writeAuditLog(user, 'CHĂM SÓC ĐẠI LÝ', 'dealer', dealerId, `${parsed.data.activity_type}: ${parsed.data.summary}`);
  res.status(201).json({ ok: true });
});

router.post('/:id/support-items', requireAuth, requireRoles('owner', 'sales_manager', 'sales_rep'), (req: AuthedRequest, res) => {
  const schema = z.object({
    item_name: z.string().min(2),
    quantity: z.coerce.number().int().min(1).default(1),
    delivered_date: z.string().min(8),
    note: z.string().optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dữ liệu hỗ trợ không hợp lệ.' });
    return;
  }

  const db = getDb();
  const dealerId = Number(req.params.id);
  db.prepare(
    `INSERT INTO dealer_support_items (dealer_id, item_name, quantity, delivered_date, note) VALUES (?, ?, ?, ?, ?)`
  ).run(dealerId, parsed.data.item_name, parsed.data.quantity, parsed.data.delivered_date, parsed.data.note);

  writeAuditLog(req.user!, 'CẤP VẬT PHẨM HỖ TRỢ', 'dealer', dealerId, `${parsed.data.item_name} (SL: ${parsed.data.quantity})`);
  res.status(201).json({ ok: true });
});

export default router;
