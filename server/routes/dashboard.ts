import { Router } from 'express';
import { type AuthedRequest, requireAuth } from '../auth.ts';
import { getDb } from '../db.ts';
import { computeDealerStatus, getDateBounds, getThresholds } from '../utils.ts';

const router = Router();

router.get('/summary', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const user = req.user!;
  const range = String(req.query.range || '3m');
  const region = String(req.query.region || '');
  const province = String(req.query.province || '');
  const startDate = req.query.startDate ? String(req.query.startDate) : undefined;
  const endDate = req.query.endDate ? String(req.query.endDate) : undefined;

  const bounds = getDateBounds(range, startDate, endDate);
  const thresholds = getThresholds();
  const isWarehouse = user.role_id === 'warehouse';
  const isSalesRep = user.role_id === 'sales_rep';

  const dealerFilterClauses: string[] = ['1=1'];
  const dealerParams: unknown[] = [];

  if (isSalesRep && user.staff_id) {
    dealerFilterClauses.push('d.staff_id = ?');
    dealerParams.push(user.staff_id);
  }
  if (region) {
    dealerFilterClauses.push('d.region = ?');
    dealerParams.push(region);
  }
  if (province) {
    dealerFilterClauses.push('d.province = ?');
    dealerParams.push(province);
  }
  const dealerWhere = dealerFilterClauses.join(' AND ');

  // Current calendar month vs previous calendar month
  const now = new Date();
  const curMonthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  const curMonthEnd = now.toISOString().slice(0, 10);
  const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const prevMonthStart = `${prevMonthDate.getFullYear()}-${String(prevMonthDate.getMonth() + 1).padStart(2, '0')}-01`;
  const prevMonthEndDate = new Date(now.getFullYear(), now.getMonth(), 0);
  const prevMonthEnd = prevMonthEndDate.toISOString().slice(0, 10);

  // Rolling 30d & 90d & selected period revenue (net of cancelled, before VAT)
  const revThisMonth = (
    db.prepare(
      `SELECT COALESCE(SUM(o.total_before_vat_vnd), 0) as total
       FROM orders o
       JOIN dealers d ON d.id = o.dealer_id
       WHERE o.status != 'Đã hủy' AND o.order_date BETWEEN ? AND ? AND ${dealerWhere}`
    ).get(curMonthStart, curMonthEnd, ...dealerParams) as { total: number }
  ).total;

  const revPrevMonth = (
    db.prepare(
      `SELECT COALESCE(SUM(o.total_before_vat_vnd), 0) as total
       FROM orders o
       JOIN dealers d ON d.id = o.dealer_id
       WHERE o.status != 'Đã hủy' AND o.order_date BETWEEN ? AND ? AND ${dealerWhere}`
    ).get(prevMonthStart, prevMonthEnd, ...dealerParams) as { total: number }
  ).total;

  const monthDeltaPct = revPrevMonth > 0 ? Math.round(((revThisMonth - revPrevMonth) / revPrevMonth) * 1000) / 10 : 0;

  const revPeriod = (
    db.prepare(
      `SELECT COALESCE(SUM(o.total_before_vat_vnd), 0) as total
       FROM orders o
       JOIN dealers d ON d.id = o.dealer_id
       WHERE o.status != 'Đã hủy' AND o.order_date BETWEEN ? AND ? AND ${dealerWhere}`
    ).get(bounds.start, bounds.end, ...dealerParams) as { total: number }
  ).total;

  const rev3m = (
    db.prepare(
      `SELECT COALESCE(SUM(o.total_before_vat_vnd), 0) as total
       FROM orders o
       JOIN dealers d ON d.id = o.dealer_id
       WHERE o.status != 'Đã hủy' AND o.order_date >= date('now', '-90 days', 'localtime') AND ${dealerWhere}`
    ).get(...dealerParams) as { total: number }
  ).total;

  // Gross profit only for owner
  let grossProfitPeriod: number | null = null;
  if (user.role_id === 'owner') {
    const gpRow = db.prepare(
      `SELECT COALESCE(SUM(oi.line_total_vnd - oi.cost_total_vnd), 0) as gp
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       JOIN dealers d ON d.id = o.dealer_id
       WHERE o.status != 'Đã hủy' AND o.order_date BETWEEN ? AND ? AND ${dealerWhere}`
    ).get(bounds.start, bounds.end, ...dealerParams) as { gp: number };
    grossProfitPeriod = gpRow.gp;
  }

  // Receivables (hidden for warehouse role)
  let totalReceivable = 0;
  let overdueDebt = 0;
  if (!isWarehouse) {
    const debtRow = db.prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN i.status != 'Đã hủy' AND i.total_vnd > i.paid_vnd THEN i.total_vnd - i.paid_vnd ELSE 0 END), 0) as total_rec,
         COALESCE(SUM(CASE WHEN i.status != 'Đã hủy' AND i.total_vnd > i.paid_vnd AND date(i.due_date) < date('now', 'localtime') THEN i.total_vnd - i.paid_vnd ELSE 0 END), 0) as overdue_rec
       FROM invoices i
       JOIN dealers d ON d.id = i.dealer_id
       WHERE ${dealerWhere}`
    ).get(...dealerParams) as { total_rec: number; overdue_rec: number };
    totalReceivable = debtRow.total_rec;
    overdueDebt = debtRow.overdue_rec;
  }

  // Pending fulfillment & waiting approval
  const orderStatsRows = db.prepare(
    `SELECT o.status, COUNT(*) as count, COALESCE(SUM(o.total_before_vat_vnd), 0) as total_vnd
     FROM orders o
     JOIN dealers d ON d.id = o.dealer_id
     WHERE ${dealerWhere}
       AND o.status IN ('Báo giá', 'Chờ duyệt', 'Đã xác nhận', 'Đang chuẩn bị hàng', 'Đã xuất kho', 'Đang giao', 'Đại lý đã nhận')
     GROUP BY o.status`
  ).all(...dealerParams) as Array<{ status: string; count: number; total_vnd: number }>;

  const pendingFulfillmentCount = orderStatsRows
    .filter((r) => ['Đã xác nhận', 'Đang chuẩn bị hàng'].includes(r.status))
    .reduce((sum, r) => sum + r.count, 0);

  const waitingApprovalCount = orderStatsRows.find((r) => r.status === 'Chờ duyệt')?.count || 0;

  // Monthly revenue stacked by region (last 12 months)
  const monthlyRaw = db.prepare(
    `SELECT
       strftime('%Y-%m', o.order_date) as ym,
       COALESCE(NULLIF(d.region, ''), 'Nam') as region,
       SUM(o.total_before_vat_vnd) as revenue
     FROM orders o
     JOIN dealers d ON d.id = o.dealer_id
     WHERE o.status != 'Đã hủy' AND o.order_date >= date('now', '-12 months', 'start of month', 'localtime') AND ${dealerWhere}
     GROUP BY ym, region
     ORDER BY ym ASC`
  ).all(...dealerParams) as Array<{ ym: string; region: string; revenue: number }>;

  const monthMap = new Map<string, { month: string; label: string; Bac: number; Trung: number; Nam: number; total: number }>();
  for (const r of monthlyRaw) {
    if (!monthMap.has(r.ym)) {
      const [y, m] = r.ym.split('-');
      monthMap.set(r.ym, { month: r.ym, label: `T${m}/${y.slice(2)}`, Bac: 0, Trung: 0, Nam: 0, total: 0 });
    }
    const entry = monthMap.get(r.ym)!;
    if (r.region === 'Bắc') entry.Bac += r.revenue;
    else if (r.region === 'Trung') entry.Trung += r.revenue;
    else entry.Nam += r.revenue;
    entry.total += r.revenue;
  }
  const revenueByMonthRegion = Array.from(monthMap.values());

  // Top 10 dealers in period
  const topDealers = db.prepare(
    `SELECT
       d.id, d.dealer_code, d.name, d.province, d.region, dt.name as tier_name,
       COUNT(o.id) as order_count,
       COALESCE(SUM(o.total_before_vat_vnd), 0) as revenue
     FROM orders o
     JOIN dealers d ON d.id = o.dealer_id
     JOIN dealer_tiers dt ON dt.id = d.tier_id
     WHERE o.status != 'Đã hủy' AND o.order_date BETWEEN ? AND ? AND ${dealerWhere}
     GROUP BY d.id
     ORDER BY revenue DESC
     LIMIT 10`
  ).all(bounds.start, bounds.end, ...dealerParams);

  // Top products in period
  const topProducts = db.prepare(
    `SELECT
       p.id, p.sku, p.name, p.category,
       SUM(oi.quantity) as qty_sold,
       SUM(oi.line_total_vnd) as revenue
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     JOIN products p ON p.id = oi.product_id
     JOIN dealers d ON d.id = o.dealer_id
     WHERE o.status != 'Đã hủy' AND o.order_date BETWEEN ? AND ? AND ${dealerWhere}
     GROUP BY p.id
     ORDER BY revenue DESC
     LIMIT 8`
  ).all(bounds.start, bounds.end, ...dealerParams);

  // Staff performance in current period (use order.staff_id per business rule #10)
  const staffFilter = isSalesRep && user.staff_id ? 'AND s.id = ?' : '';
  const staffParams: unknown[] = [bounds.start, bounds.end];
  if (isSalesRep && user.staff_id) staffParams.push(user.staff_id);

  const staffPerformance = db.prepare(
    `SELECT
       s.id, s.code, s.name, s.title, s.region_scope, s.monthly_target_vnd,
       COUNT(DISTINCT CASE WHEN o.status != 'Đã hủy' AND o.order_date BETWEEN ? AND ? THEN o.id END) as orders_count,
       COALESCE(SUM(CASE WHEN o.status != 'Đã hủy' AND o.order_date BETWEEN ? AND ? THEN o.total_before_vat_vnd ELSE 0 END), 0) as revenue_period,
       COALESCE(SUM(CASE WHEN o.status != 'Đã hủy' AND o.order_date BETWEEN ? AND ? THEN o.total_before_vat_vnd ELSE 0 END), 0) as revenue_month
     FROM staff s
     LEFT JOIN orders o ON o.staff_id = s.id
     WHERE s.active = 1 ${staffFilter}
     GROUP BY s.id
     ORDER BY revenue_period DESC`
  ).all(bounds.start, bounds.end, bounds.start, bounds.end, curMonthStart, curMonthEnd, ...(isSalesRep && user.staff_id ? [user.staff_id] : [])) as Array<{
    id: number;
    code: string;
    name: string;
    title: string;
    region_scope: string;
    monthly_target_vnd: number;
    orders_count: number;
    revenue_period: number;
    revenue_month: number;
  }>;

  const staffPerfWithPct = staffPerformance.map((sp) => ({
    ...sp,
    target_pct: sp.monthly_target_vnd > 0 ? Math.round((sp.revenue_month / sp.monthly_target_vnd) * 1000) / 10 : 0,
  }));

  // Dealer statuses & cooling dealers
  const dealerOrdersAgg = db.prepare(
    `SELECT
       d.id, d.dealer_code, d.name, d.phone, d.province, d.region, d.created_at,
       s.name as staff_name,
       MIN(CASE WHEN o.status != 'Đã hủy' THEN o.order_date END) as first_order_date,
       MAX(CASE WHEN o.status != 'Đã hủy' THEN o.order_date END) as last_order_date,
       COALESCE(SUM(CASE WHEN o.status != 'Đã hủy' AND o.order_date >= date('now', '-90 days', 'localtime') THEN o.total_before_vat_vnd ELSE 0 END), 0) as rev_3m
     FROM dealers d
     LEFT JOIN staff s ON s.id = d.staff_id
     LEFT JOIN orders o ON o.dealer_id = d.id
     WHERE ${dealerWhere}
     GROUP BY d.id`
  ).all(...dealerParams) as Array<{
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
    rev_3m: number;
  }>;

  let activeDealersCount = 0;
  let coolingCount = 0;
  let dormantCount = 0;
  let newCount = 0;
  const coolingList: Array<{
    id: number;
    dealer_code: string;
    name: string;
    phone: string;
    province: string;
    region: string;
    staff_name: string | null;
    last_order_date: string | null;
    days_since_last_order: number | null;
    status: string;
  }> = [];

  for (const row of dealerOrdersAgg) {
    const st = computeDealerStatus(row.first_order_date, row.last_order_date, row.created_at, thresholds);
    if (st.status === 'Hoạt động') activeDealersCount++;
    else if (st.status === 'Mới') {
      newCount++;
      if (row.last_order_date) activeDealersCount++;
    } else if (st.status === 'Đang nguội') {
      coolingCount++;
      coolingList.push({
        id: row.id,
        dealer_code: row.dealer_code,
        name: row.name,
        phone: row.phone,
        province: row.province,
        region: row.region,
        staff_name: row.staff_name,
        last_order_date: row.last_order_date,
        days_since_last_order: st.daysSinceLastOrder,
        status: st.status,
      });
    } else {
      dormantCount++;
      coolingList.push({
        id: row.id,
        dealer_code: row.dealer_code,
        name: row.name,
        phone: row.phone,
        province: row.province,
        region: row.region,
        staff_name: row.staff_name,
        last_order_date: row.last_order_date,
        days_since_last_order: st.daysSinceLastOrder,
        status: st.status,
      });
    }
  }

  coolingList.sort((a, b) => (a.days_since_last_order ?? 9999) - (b.days_since_last_order ?? 9999));

  // Low stock alerts
  const lowStockItems = db.prepare(
    `SELECT
       p.id, p.sku, p.name, p.category, w.name as warehouse_name,
       sl.on_hand, sl.reserved, (sl.on_hand - sl.reserved) as available, sl.min_level
     FROM stock_levels sl
     JOIN products p ON p.id = sl.product_id
     JOIN warehouses w ON w.id = sl.warehouse_id
     WHERE (sl.on_hand - sl.reserved) <= sl.min_level
     ORDER BY available ASC
     LIMIT 12`
  ).all();

  // Province & region density (highlighting coverage gaps especially Miền Bắc)
  const provinceDensity = db.prepare(
    `SELECT
       pr.province, pr.region,
       COUNT(d.id) as dealer_count,
       COALESCE(SUM(o_agg.rev), 0) as revenue_period
     FROM province_regions pr
     LEFT JOIN dealers d ON d.province = pr.province ${isSalesRep && user.staff_id ? 'AND d.staff_id = ?' : ''}
     LEFT JOIN (
       SELECT dealer_id, SUM(total_before_vat_vnd) as rev
       FROM orders
       WHERE status != 'Đã hủy' AND order_date BETWEEN ? AND ?
       GROUP BY dealer_id
     ) o_agg ON o_agg.dealer_id = d.id
     WHERE 1=1 ${region ? 'AND pr.region = ?' : ''} ${province ? 'AND pr.province = ?' : ''}
     GROUP BY pr.province, pr.region
     ORDER BY dealer_count DESC, pr.region ASC`
  ).all(
    ...(isSalesRep && user.staff_id ? [user.staff_id] : []),
    bounds.start,
    bounds.end,
    ...(region ? [region] : []),
    ...(province ? [province] : [])
  );

  res.json({
    range,
    bounds,
    kpis: {
      revenueCurrentMonth: revThisMonth,
      revenuePrevMonth: revPrevMonth,
      monthDeltaPct,
      revenuePeriod: revPeriod,
      revenue3Months: rev3m,
      grossProfitPeriod,
      totalReceivable: isWarehouse ? null : totalReceivable,
      overdueDebt: isWarehouse ? null : overdueDebt,
      activeDealersCount,
      totalDealersCount: dealerOrdersAgg.length,
      coolingCount,
      dormantCount,
      newCount,
      pendingFulfillmentCount,
      waitingApprovalCount,
      lowStockCount: lowStockItems.length,
    },
    revenueByMonthRegion,
    topDealers,
    topProducts,
    staffPerformance: staffPerfWithPct,
    coolingDealers: coolingList.slice(0, 15),
    ordersByStatus: orderStatsRows,
    lowStockItems,
    provinceDensity,
  });
});

export default router;
