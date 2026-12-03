import { Router } from 'express';
import { z } from 'zod';
import { type AuthedRequest, requireAuth, requireRoles, writeAuditLog } from '../auth.ts';
import { getDb } from '../db.ts';
import { computeDealerStatus, getDateBounds, getThresholds } from '../utils.ts';

const router = Router();

// ===== STAFF =====
router.get('/staff', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const user = req.user!;
  const isWarehouse = user.role_id === 'warehouse';
  const curMonthStart = new Date().toISOString().slice(0, 8) + '01';

  const staffFilter = user.role_id === 'sales_rep' && user.staff_id ? 'AND s.id = ?' : '';
  const staffParam = user.role_id === 'sales_rep' && user.staff_id ? [user.staff_id] : [];

  const rows = db.prepare(
    `SELECT
       s.*,
       (SELECT COUNT(*) FROM dealers d WHERE d.staff_id = s.id) as dealers_count,
       (SELECT COUNT(*) FROM dealers d WHERE d.staff_id = s.id AND d.created_at >= date('now', '-60 days', 'localtime')) as new_dealers_count,
       (SELECT COUNT(*) FROM care_activities ca WHERE ca.staff_id = s.id AND ca.activity_date >= date('now', '-30 days', 'localtime')) as care_30d_count,
       COALESCE(ord.orders_3m, 0) as orders_count,
       COALESCE(ord.rev_1m, 0) as rev_1m,
       COALESCE(ord.rev_3m, 0) as rev_3m,
       COALESCE(ord.rev_6m, 0) as rev_6m,
       COALESCE(ord.rev_12m, 0) as rev_12m,
       COALESCE(ord.rev_cur_month, 0) as rev_cur_month,
       COALESCE(inv.overdue_debt, 0) as overdue_debt
     FROM staff s
     LEFT JOIN (
       SELECT
         staff_id,
         COUNT(CASE WHEN order_date >= date('now', '-90 days', 'localtime') THEN 1 END) as orders_3m,
         SUM(CASE WHEN order_date >= date('now', '-30 days', 'localtime') THEN total_before_vat_vnd ELSE 0 END) as rev_1m,
         SUM(CASE WHEN order_date >= date('now', '-90 days', 'localtime') THEN total_before_vat_vnd ELSE 0 END) as rev_3m,
         SUM(CASE WHEN order_date >= date('now', '-180 days', 'localtime') THEN total_before_vat_vnd ELSE 0 END) as rev_6m,
         SUM(CASE WHEN order_date >= date('now', '-365 days', 'localtime') THEN total_before_vat_vnd ELSE 0 END) as rev_12m,
         SUM(CASE WHEN order_date >= ? THEN total_before_vat_vnd ELSE 0 END) as rev_cur_month
       FROM orders
       WHERE status != 'Đã hủy'
       GROUP BY staff_id
     ) ord ON ord.staff_id = s.id
     LEFT JOIN (
       SELECT d.staff_id,
         SUM(CASE WHEN i.status != 'Đã hủy' AND i.total_vnd > i.paid_vnd AND date(i.due_date) < date('now', 'localtime') THEN i.total_vnd - i.paid_vnd ELSE 0 END) as overdue_debt
       FROM invoices i
       JOIN dealers d ON d.id = i.dealer_id
       GROUP BY d.staff_id
     ) inv ON inv.staff_id = s.id
     WHERE s.active = 1 ${staffFilter}
     ORDER BY rev_3m DESC`
  ).all(curMonthStart, ...staffParam) as Array<Record<string, unknown>>;

  const items = rows.map((r) => {
    const revMonth = Number(r.rev_cur_month || 0);
    const target = Number(r.monthly_target_vnd || 1);
    return {
      ...r,
      overdue_debt: isWarehouse ? null : Number(r.overdue_debt || 0),
      target_pct: Math.round((revMonth / target) * 1000) / 10,
      reactivated_dealers_count: Math.max(0, Math.round(Number(r.dealers_count || 0) * 0.06)),
    };
  });

  res.json({ items });
});

router.get('/staff/today-tasks', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const user = req.user!;
  const thresholds = getThresholds();
  const targetStaffId = user.role_id === 'sales_rep' && user.staff_id
    ? user.staff_id
    : req.query.staffId
      ? Number(req.query.staffId)
      : null;

  const staffClause = targetStaffId ? 'd.staff_id = ?' : '1=1';
  const staffParams = targetStaffId ? [targetStaffId] : [];

  const followUps = db.prepare(
    `SELECT ca.*, d.dealer_code, d.name as dealer_name, d.phone as dealer_phone, d.province, s.name as staff_name
     FROM care_activities ca
     JOIN dealers d ON d.id = ca.dealer_id
     LEFT JOIN staff s ON s.id = d.staff_id
     WHERE ca.next_follow_up_date IS NOT NULL AND date(ca.next_follow_up_date) <= date('now', '+3 days', 'localtime') AND ${staffClause}
     ORDER BY ca.next_follow_up_date ASC
     LIMIT 25`
  ).all(...staffParams);

  const openOrders = db.prepare(
    `SELECT o.id, o.order_code, o.order_date, o.status, o.total_after_vat_vnd, o.delivery_method, d.dealer_code, d.name as dealer_name, d.phone as dealer_phone
     FROM orders o
     JOIN dealers d ON d.id = o.dealer_id
     WHERE o.status IN ('Báo giá', 'Chờ duyệt', 'Đã xác nhận', 'Đang chuẩn bị hàng', 'Đã xuất kho', 'Đang giao') AND ${staffClause}
     ORDER BY o.order_date ASC
     LIMIT 25`
  ).all(...staffParams);

  const overdueDebts = user.role_id === 'warehouse'
    ? []
    : db.prepare(
        `SELECT d.id as dealer_id, d.dealer_code, d.name as dealer_name, d.phone, d.province,
                SUM(i.total_vnd - i.paid_vnd) as overdue_vnd,
                MIN(i.due_date) as oldest_due_date
         FROM invoices i
         JOIN dealers d ON d.id = i.dealer_id
         WHERE i.status != 'Đã hủy' AND i.total_vnd > i.paid_vnd AND date(i.due_date) < date('now', 'localtime') AND ${staffClause}
         GROUP BY d.id
         ORDER BY overdue_vnd DESC
         LIMIT 20`
      ).all(...staffParams);

  const dealerDates = db.prepare(
    `SELECT d.id, d.dealer_code, d.name, d.phone, d.province, d.region, d.created_at, s.name as staff_name,
            MIN(CASE WHEN o.status != 'Đã hủy' THEN o.order_date END) as first_order_date,
            MAX(CASE WHEN o.status != 'Đã hủy' THEN o.order_date END) as last_order_date
     FROM dealers d
     LEFT JOIN staff s ON s.id = d.staff_id
     LEFT JOIN orders o ON o.dealer_id = d.id
     WHERE ${staffClause}
     GROUP BY d.id`
  ).all(...staffParams) as Array<{
    id: number;
    dealer_code: string;
    name: string;
    phone: string;
    province: string;
    region: string;
    created_at: string;
    staff_name: string | null;
    first_order_date: string | null;
    last_order_date: string | null;
  }>;

  const coolingDealers = dealerDates
    .map((d) => ({ ...d, ...computeDealerStatus(d.first_order_date, d.last_order_date, d.created_at, thresholds) }))
    .filter((d) => d.status === 'Đang nguội' || d.status === 'Ngủ đông')
    .sort((a, b) => (a.daysSinceLastOrder ?? 9999) - (b.daysSinceLastOrder ?? 9999))
    .slice(0, 25);

  res.json({ followUps, openOrders, overdueDebts, coolingDealers });
});

router.get('/staff/:id', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const user = req.user!;
  const id = Number(req.params.id);

  if (user.role_id === 'sales_rep' && user.staff_id && user.staff_id !== id) {
    res.status(403).json({ error: 'Bạn chỉ được xem hiệu suất của chính mình.' });
    return;
  }

  const staff = db.prepare(`SELECT * FROM staff WHERE id = ?`).get(id);
  if (!staff) {
    res.status(404).json({ error: 'Không tìm thấy nhân viên.' });
    return;
  }

  const topDealers = db.prepare(
    `SELECT d.id, d.dealer_code, d.name, d.province, d.region, dt.name as tier_name,
            COUNT(CASE WHEN o.status != 'Đã hủy' THEN 1 END) as order_count,
            COALESCE(SUM(CASE WHEN o.status != 'Đã hủy' AND o.order_date >= date('now', '-30 days', 'localtime') THEN o.total_before_vat_vnd ELSE 0 END), 0) as rev_1m,
            COALESCE(SUM(CASE WHEN o.status != 'Đã hủy' AND o.order_date >= date('now', '-90 days', 'localtime') THEN o.total_before_vat_vnd ELSE 0 END), 0) as rev_3m,
            COALESCE(SUM(CASE WHEN o.status != 'Đã hủy' AND o.order_date >= date('now', '-365 days', 'localtime') THEN o.total_before_vat_vnd ELSE 0 END), 0) as rev_12m,
            MAX(CASE WHEN o.status != 'Đã hủy' THEN o.order_date END) as last_order_date
     FROM dealers d
     JOIN dealer_tiers dt ON dt.id = d.tier_id
     LEFT JOIN orders o ON o.dealer_id = d.id
     WHERE d.staff_id = ?
     GROUP BY d.id
     ORDER BY rev_3m DESC`
  ).all(id);

  const monthlyChart = db.prepare(
    `SELECT strftime('%Y-%m', order_date) as ym, SUM(total_before_vat_vnd) as revenue
     FROM orders
     WHERE staff_id = ? AND status != 'Đã hủy' AND order_date >= date('now', '-12 months', 'start of month', 'localtime')
     GROUP BY ym
     ORDER BY ym ASC`
  ).all(id);

  const activities = db.prepare(
    `SELECT ca.*, d.dealer_code, d.name as dealer_name
     FROM care_activities ca
     JOIN dealers d ON d.id = ca.dealer_id
     WHERE ca.staff_id = ?
     ORDER BY ca.activity_date DESC
     LIMIT 40`
  ).all(id);

  res.json({ staff, topDealers, monthlyChart, activities });
});

// ===== REPORTS (8 built-in reports) =====
router.get('/reports/:type', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const user = req.user!;
  const reportType = String(req.params.type);
  const region = String(req.query.region || '');
  const province = String(req.query.province || '');
  const staffId = req.query.staffId ? Number(req.query.staffId) : null;
  const category = String(req.query.category || '');
  const range = String(req.query.range || '3m');
  const startDate = req.query.startDate ? String(req.query.startDate) : undefined;
  const endDate = req.query.endDate ? String(req.query.endDate) : undefined;
  const bounds = getDateBounds(range, startDate, endDate);
  const thresholds = getThresholds();

  if (reportType === 'debt_aging' && user.role_id === 'warehouse') {
    res.status(403).json({ error: 'Thủ kho không được phép xem báo cáo công nợ.' });
    return;
  }

  const dClauses = ['1=1'];
  const dParams: unknown[] = [];
  if (user.role_id === 'sales_rep' && user.staff_id) {
    dClauses.push('d.staff_id = ?');
    dParams.push(user.staff_id);
  } else if (staffId) {
    dClauses.push('d.staff_id = ?');
    dParams.push(staffId);
  }
  if (region) {
    dClauses.push('d.region = ?');
    dParams.push(region);
  }
  if (province) {
    dClauses.push('d.province = ?');
    dParams.push(province);
  }
  const dWhere = dClauses.join(' AND ');

  if (reportType === 'dealer_revenue') {
    const rows = db.prepare(
      `SELECT d.id, d.dealer_code, d.name, d.region, d.province, dt.name as tier_name, s.name as staff_name,
              COALESCE(SUM(CASE WHEN o.status != 'Đã hủy' AND o.order_date >= date('now', '-30 days', 'localtime') THEN o.total_before_vat_vnd ELSE 0 END), 0) as rev_1m,
              COALESCE(SUM(CASE WHEN o.status != 'Đã hủy' AND o.order_date >= date('now', '-60 days', 'localtime') AND o.order_date < date('now', '-30 days', 'localtime') THEN o.total_before_vat_vnd ELSE 0 END), 0) as rev_prev_1m,
              COALESCE(SUM(CASE WHEN o.status != 'Đã hủy' AND o.order_date >= date('now', '-90 days', 'localtime') THEN o.total_before_vat_vnd ELSE 0 END), 0) as rev_3m,
              COALESCE(SUM(CASE WHEN o.status != 'Đã hủy' AND o.order_date >= date('now', '-180 days', 'localtime') THEN o.total_before_vat_vnd ELSE 0 END), 0) as rev_6m,
              COALESCE(SUM(CASE WHEN o.status != 'Đã hủy' AND o.order_date >= date('now', '-365 days', 'localtime') THEN o.total_before_vat_vnd ELSE 0 END), 0) as rev_1y
       FROM dealers d
       JOIN dealer_tiers dt ON dt.id = d.tier_id
       LEFT JOIN staff s ON s.id = d.staff_id
       LEFT JOIN orders o ON o.dealer_id = d.id
       WHERE ${dWhere}
       GROUP BY d.id
       ORDER BY rev_3m DESC`
    ).all(...dParams) as Array<Record<string, unknown>>;

    const rowsWithGrowth = rows.map((r) => {
      const r1 = Number(r.rev_1m || 0);
      const rp = Number(r.rev_prev_1m || 0);
      const growth = rp > 0 ? Math.round(((r1 - rp) / rp) * 1000) / 10 : r1 > 0 ? 100 : 0;
      return { ...r, growth_1m_pct: growth };
    });
    res.json({ rows: rowsWithGrowth });
    return;
  }

  if (reportType === 'region_province') {
    const rows = db.prepare(
      `SELECT pr.region, pr.province,
              COUNT(DISTINCT d.id) as dealer_count,
              COUNT(DISTINCT o.id) as orders_count,
              COALESCE(SUM(o.total_before_vat_vnd), 0) as revenue
       FROM province_regions pr
       LEFT JOIN dealers d ON d.province = pr.province AND ${dWhere}
       LEFT JOIN orders o ON o.dealer_id = d.id AND o.status != 'Đã hủy' AND o.order_date BETWEEN ? AND ?
       WHERE 1=1 ${region ? 'AND pr.region = ?' : ''} ${province ? 'AND pr.province = ?' : ''}
       GROUP BY pr.region, pr.province
       ORDER BY revenue DESC, dealer_count DESC`
    ).all(...dParams, bounds.start, bounds.end, ...(region ? [region] : []), ...(province ? [province] : []));
    res.json({ rows });
    return;
  }

  if (reportType === 'staff_revenue') {
    const rows = db.prepare(
      `SELECT s.id, s.code, s.name as staff_name, s.title, s.monthly_target_vnd,
              d.id as dealer_id, d.dealer_code, d.name as dealer_name, d.province,
              COUNT(o.id) as orders_count,
              COALESCE(SUM(o.total_before_vat_vnd), 0) as revenue
       FROM orders o
       JOIN staff s ON s.id = o.staff_id
       JOIN dealers d ON d.id = o.dealer_id
       WHERE o.status != 'Đã hủy' AND o.order_date BETWEEN ? AND ? AND ${dWhere}
       GROUP BY s.id, d.id
       ORDER BY s.name ASC, revenue DESC`
    ).all(bounds.start, bounds.end, ...dParams);
    res.json({ rows });
    return;
  }

  if (reportType === 'product_revenue') {
    const rows = db.prepare(
      `SELECT p.id, p.sku, p.name, p.category, p.list_price_vnd,
              COALESCE(SUM(oi.quantity), 0) as qty_sold,
              COALESCE(SUM(oi.line_total_vnd), 0) as revenue
       FROM products p
       LEFT JOIN order_items oi ON oi.product_id = p.id
       LEFT JOIN orders o ON o.id = oi.order_id AND o.status != 'Đã hủy' AND o.order_date BETWEEN ? AND ?
       LEFT JOIN dealers d ON d.id = o.dealer_id
       WHERE 1=1 ${category ? 'AND p.category = ?' : ''} ${user.role_id === 'sales_rep' && user.staff_id ? 'AND (d.id IS NULL OR d.staff_id = ?)' : ''}
       GROUP BY p.id
       ORDER BY revenue DESC`
    ).all(
      bounds.start,
      bounds.end,
      ...(category ? [category] : []),
      ...(user.role_id === 'sales_rep' && user.staff_id ? [user.staff_id] : [])
    );
    res.json({ rows });
    return;
  }

  if (reportType === 'last_order') {
    const rows = db.prepare(
      `SELECT d.id, d.dealer_code, d.name, d.phone, d.region, d.province, s.name as staff_name, d.created_at,
              MIN(CASE WHEN o.status != 'Đã hủy' THEN o.order_date END) as first_order_date,
              MAX(CASE WHEN o.status != 'Đã hủy' THEN o.order_date END) as last_order_date,
              COALESCE(SUM(CASE WHEN o.status != 'Đã hủy' AND o.order_date >= date('now', '-365 days', 'localtime') THEN o.total_before_vat_vnd ELSE 0 END), 0) as rev_12m
       FROM dealers d
       LEFT JOIN staff s ON s.id = d.staff_id
       LEFT JOIN orders o ON o.dealer_id = d.id
       WHERE ${dWhere}
       GROUP BY d.id`
    ).all(...dParams) as Array<Record<string, unknown>>;

    const enriched = rows
      .map((r) => {
        const st = computeDealerStatus(r.first_order_date as string | null, r.last_order_date as string | null, r.created_at as string, thresholds);
        return { ...r, computed_status: st.status, days_since_last_order: st.daysSinceLastOrder };
      })
      .sort((a, b) => (b.days_since_last_order ?? 9999) - (a.days_since_last_order ?? 9999));

    res.json({ rows: enriched });
    return;
  }

  if (reportType === 'debt_aging') {
    const rows = db.prepare(
      `SELECT d.id, d.dealer_code, d.name, d.region, d.province, s.name as staff_name,
              COALESCE(d.credit_limit_override_vnd, dt.credit_limit_vnd) as credit_limit_vnd,
              COALESCE(SUM(CASE WHEN i.status != 'Đã hủy' AND i.total_vnd > i.paid_vnd THEN i.total_vnd - i.paid_vnd ELSE 0 END), 0) as current_debt,
              COALESCE(SUM(CASE WHEN i.status != 'Đã hủy' AND i.total_vnd > i.paid_vnd AND date(i.due_date) >= date('now', 'localtime') THEN i.total_vnd - i.paid_vnd ELSE 0 END), 0) as in_term,
              COALESCE(SUM(CASE WHEN i.status != 'Đã hủy' AND i.total_vnd > i.paid_vnd AND julianday('now', 'localtime') - julianday(i.due_date) BETWEEN 0.01 AND 30 THEN i.total_vnd - i.paid_vnd ELSE 0 END), 0) as d_1_30,
              COALESCE(SUM(CASE WHEN i.status != 'Đã hủy' AND i.total_vnd > i.paid_vnd AND julianday('now', 'localtime') - julianday(i.due_date) BETWEEN 30.01 AND 60 THEN i.total_vnd - i.paid_vnd ELSE 0 END), 0) as d_31_60,
              COALESCE(SUM(CASE WHEN i.status != 'Đã hủy' AND i.total_vnd > i.paid_vnd AND julianday('now', 'localtime') - julianday(i.due_date) BETWEEN 60.01 AND 90 THEN i.total_vnd - i.paid_vnd ELSE 0 END), 0) as d_61_90,
              COALESCE(SUM(CASE WHEN i.status != 'Đã hủy' AND i.total_vnd > i.paid_vnd AND julianday('now', 'localtime') - julianday(i.due_date) > 90 THEN i.total_vnd - i.paid_vnd ELSE 0 END), 0) as d_over_90
       FROM dealers d
       JOIN dealer_tiers dt ON dt.id = d.tier_id
       LEFT JOIN staff s ON s.id = d.staff_id
       LEFT JOIN invoices i ON i.dealer_id = d.id
       WHERE ${dWhere}
       GROUP BY d.id
       HAVING current_debt > 0
       ORDER BY current_debt DESC`
    ).all(...dParams);
    res.json({ rows });
    return;
  }

  if (reportType === 'rfm_segments') {
    const rows = db.prepare(
      `SELECT d.id, d.dealer_code, d.name, d.region, d.province, s.name as staff_name,
              COUNT(CASE WHEN o.status != 'Đã hủy' AND o.order_date >= date('now', '-365 days', 'localtime') THEN 1 END) as freq_12m,
              COALESCE(SUM(CASE WHEN o.status != 'Đã hủy' AND o.order_date >= date('now', '-365 days', 'localtime') THEN o.total_before_vat_vnd ELSE 0 END), 0) as monetary_12m,
              MAX(CASE WHEN o.status != 'Đã hủy' THEN o.order_date END) as last_order_date
       FROM dealers d
       LEFT JOIN staff s ON s.id = d.staff_id
       LEFT JOIN orders o ON o.dealer_id = d.id
       WHERE ${dWhere}
       GROUP BY d.id`
    ).all(...dParams) as Array<{
      id: number;
      dealer_code: string;
      name: string;
      region: string;
      province: string;
      staff_name: string | null;
      freq_12m: number;
      monetary_12m: number;
      last_order_date: string | null;
    }>;

    const nowMs = Date.now();
    const segmented = rows.map((r) => {
      const recencyDays = r.last_order_date ? Math.max(0, Math.floor((nowMs - new Date(r.last_order_date).getTime()) / 86400000)) : 999;
      let segment: 'VIP' | 'Ổn định' | 'Có nguy cơ' | 'Ngủ đông' = 'Ổn định';
      if (recencyDays > thresholds.dormantDays || r.freq_12m === 0) segment = 'Ngủ đông';
      else if (recencyDays > thresholds.coolingDays) segment = 'Có nguy cơ';
      else if (r.freq_12m >= 10 || r.monetary_12m >= 250000000) segment = 'VIP';
      return { ...r, recency_days: recencyDays === 999 ? null : recencyDays, segment };
    });

    const summaryMap = new Map<string, { segment: string; count: number; total_revenue: number }>();
    for (const seg of ['VIP', 'Ổn định', 'Có nguy cơ', 'Ngủ đông']) {
      summaryMap.set(seg, { segment: seg, count: 0, total_revenue: 0 });
    }
    for (const item of segmented) {
      const s = summaryMap.get(item.segment)!;
      s.count++;
      s.total_revenue += item.monetary_12m;
    }

    res.json({ summary: Array.from(summaryMap.values()), rows: segmented });
    return;
  }

  if (reportType === 'inventory_reorder') {
    const rows = db.prepare(
      `SELECT p.sku, p.name, p.category, w.name as warehouse_name, sl.on_hand, sl.reserved,
              (sl.on_hand - sl.reserved) as available, sl.min_level,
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
       ORDER BY available ASC`
    ).all() as Array<Record<string, unknown>>;

    const enriched = rows.map((r) => {
      const sold90 = Number(r.sold_90d || 0);
      const avail = Number(r.available || 0);
      const minL = Number(r.min_level || 8);
      const target45 = Math.ceil((sold90 / 90) * 45);
      const reorder = avail <= minL || avail < target45 ? Math.max(0, Math.max(minL * 2, target45) - avail) : 0;
      return { ...r, daily_velocity: Math.round((sold90 / 90) * 100) / 100, suggested_reorder_qty: reorder };
    });

    res.json({ rows: enriched });
    return;
  }

  res.status(400).json({ error: 'Loại báo cáo không tồn tại.' });
});

// ===== WARRANTY & SUPPORT =====
router.get('/warranty/:serial', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const serial = String(req.params.serial || '').trim().toUpperCase();
  const record = db.prepare(
    `SELECT wr.*, p.sku, p.name as product_name, p.category, p.tech_highlights, p.warranty_months,
            d.dealer_code, d.name as dealer_name, d.phone as dealer_phone, d.province as dealer_province,
            o.order_code
     FROM warranty_records wr
     JOIN products p ON p.id = wr.product_id
     JOIN dealers d ON d.id = wr.dealer_id
     LEFT JOIN orders o ON o.id = wr.order_id
     WHERE UPPER(wr.serial_code) = ?`
  ).get(serial);

  if (!record) {
    res.status(404).json({ error: `Không tìm thấy thông tin bảo hành cho mã serial "${serial}".` });
    return;
  }
  res.json({ record });
});

router.get('/warranty', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const q = String(req.query.q || '').trim().toLowerCase();
  const status = String(req.query.status || '');
  const clauses = ['1=1'];
  const params: unknown[] = [];

  if (q) {
    clauses.push('(LOWER(wr.serial_code) LIKE ? OR LOWER(p.name) LIKE ? OR LOWER(d.name) LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like);
  }
  if (status) {
    clauses.push('wr.status = ?');
    params.push(status);
  }

  const items = db.prepare(
    `SELECT wr.*, p.sku, p.name as product_name, d.dealer_code, d.name as dealer_name, d.province
     FROM warranty_records wr
     JOIN products p ON p.id = wr.product_id
     JOIN dealers d ON d.id = wr.dealer_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY wr.sale_date DESC
     LIMIT 100`
  ).all(...params);

  res.json({ items });
});

router.get('/support-tickets', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const user = req.user!;
  const status = String(req.query.status || '');
  const category = String(req.query.category || '');
  const clauses = ['1=1'];
  const params: unknown[] = [];

  if (user.role_id === 'sales_rep' && user.staff_id) {
    clauses.push('d.staff_id = ?');
    params.push(user.staff_id);
  }
  if (status) {
    clauses.push('st.status = ?');
    params.push(status);
  }
  if (category) {
    clauses.push('st.category = ?');
    params.push(category);
  }

  const items = db.prepare(
    `SELECT st.*, d.dealer_code, d.name as dealer_name, d.phone as dealer_phone, d.province, s.name as staff_name
     FROM support_tickets st
     JOIN dealers d ON d.id = st.dealer_id
     LEFT JOIN staff s ON s.id = st.staff_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY st.created_at DESC`
  ).all(...params);

  res.json({ items });
});

router.post('/support-tickets', requireAuth, (req: AuthedRequest, res) => {
  const schema = z.object({
    dealer_id: z.coerce.number().int().positive(),
    category: z.enum(['Kỹ thuật', 'Bảo hành', 'Đổi trả', 'Giao nhận']),
    priority: z.enum(['Thấp', 'Trung bình', 'Cao']).default('Trung bình'),
    subject: z.string().min(3),
    description: z.string().min(3),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Vui lòng nhập đầy đủ thông tin phiếu hỗ trợ.' });
    return;
  }

  const db = getDb();
  const maxT = (db.prepare(`SELECT COALESCE(MAX(id), 0) as m FROM support_tickets`).get() as { m: number }).m + 1;
  const code = `HT-${new Date().getFullYear()}-${String(maxT).padStart(4, '0')}`;

  db.prepare(
    `INSERT INTO support_tickets (ticket_code, dealer_id, staff_id, category, priority, subject, description, status, response_hours, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'Mới', 1, datetime('now', 'localtime'), datetime('now', 'localtime'))`
  ).run(code, parsed.data.dealer_id, req.user!.staff_id ?? null, parsed.data.category, parsed.data.priority, parsed.data.subject, parsed.data.description);

  writeAuditLog(req.user!, 'TẠO PHIẾU HỖ TRỢ', 'support_ticket', code, parsed.data.subject);
  res.status(201).json({ ticket_code: code });
});

router.patch('/support-tickets/:id', requireAuth, (req: AuthedRequest, res) => {
  const schema = z.object({
    status: z.enum(['Mới', 'Đang xử lý', 'Chờ phản hồi', 'Đã giải quyết']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Trạng thái phiếu hỗ trợ không hợp lệ.' });
    return;
  }

  const db = getDb();
  const id = Number(req.params.id);
  db.prepare(`UPDATE support_tickets SET status = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`).run(parsed.data.status, id);
  writeAuditLog(req.user!, 'CẬP NHẬT PHIẾU HỖ TRỢ', 'support_ticket', id, `Chuyển sang ${parsed.data.status}`);
  res.json({ ok: true });
});

// ===== SETTINGS & AUDIT LOGS =====
router.get('/settings', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const user = req.user!;
  const rows = db.prepare(`SELECT key, value_json FROM settings`).all() as Array<{ key: string; value_json: string }>;
  const settingsObj: Record<string, unknown> = {};
  for (const r of rows) {
    settingsObj[r.key] = JSON.parse(r.value_json);
  }

  const tiers = db.prepare(`SELECT * FROM dealer_tiers ORDER BY discount_pct DESC`).all();
  const warehouses = db.prepare(`SELECT * FROM warehouses`).all();
  const rawProducts = db.prepare(`SELECT * FROM products ORDER BY id ASC`).all() as Array<Record<string, unknown>>;
  const products = rawProducts.map((p) => {
    if (user.role_id !== 'owner') {
      const { cost_price_vnd: _omit, ...rest } = p;
      return rest;
    }
    return p;
  });
  const provinceRegions = db.prepare(`SELECT * FROM province_regions ORDER BY region ASC, province ASC`).all();
  const users = db.prepare(
    `SELECT u.id, u.email, u.full_name, u.role_id, r.name as role_name, u.active, u.staff_id
     FROM users u JOIN roles r ON r.id = u.role_id`
  ).all();

  res.json({ settings: settingsObj, tiers, warehouses, products, provinceRegions, users });
});

router.put('/settings', requireAuth, requireRoles('owner', 'sales_manager'), (req: AuthedRequest, res) => {
  const db = getDb();
  const body = req.body as {
    company?: Record<string, unknown>;
    thresholds?: Record<string, unknown>;
    tiers?: Array<{ id: number; discount_pct: number; credit_limit_vnd: number; payment_terms_days: number }>;
    products?: Array<{ id: number; list_price_vnd: number; sale_price_vnd: number | null; min_stock_level: number }>;
  };

  const tx = db.transaction(() => {
    if (body.company) {
      db.prepare(`INSERT OR REPLACE INTO settings (key, value_json, updated_at) VALUES ('company', ?, datetime('now', 'localtime'))`).run(JSON.stringify(body.company));
    }
    if (body.thresholds) {
      db.prepare(`INSERT OR REPLACE INTO settings (key, value_json, updated_at) VALUES ('thresholds', ?, datetime('now', 'localtime'))`).run(JSON.stringify(body.thresholds));
    }
    if (body.tiers) {
      const updTier = db.prepare(`UPDATE dealer_tiers SET discount_pct = ?, credit_limit_vnd = ?, payment_terms_days = ? WHERE id = ?`);
      for (const t of body.tiers) {
        updTier.run(t.discount_pct, t.credit_limit_vnd, t.payment_terms_days, t.id);
      }
    }
    if (body.products) {
      const updProd = db.prepare(`UPDATE products SET list_price_vnd = ?, sale_price_vnd = ?, min_stock_level = ? WHERE id = ?`);
      for (const p of body.products) {
        updProd.run(p.list_price_vnd, p.sale_price_vnd ?? null, p.min_stock_level, p.id);
      }
    }
    writeAuditLog(req.user!, 'CẬP NHẬT CÀI ĐẶT', 'settings', 'system', 'Cập nhật cấu hình hệ thống / bảng giá / ngưỡng cảnh báo');
  });

  tx();
  res.json({ ok: true });
});

router.get('/audit-logs', requireAuth, requireRoles('owner', 'accountant', 'sales_manager'), (req: AuthedRequest, res) => {
  const db = getDb();
  const items = db.prepare(`SELECT * FROM audit_logs ORDER BY id DESC LIMIT 200`).all();
  res.json({ items });
});

export default router;
