import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Info,
  MessageSquare,
  Phone,
  Plus,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch, type AuthUser } from '../lib/api';
import { formatDateVi, formatPhoneVi, formatShortVnd, formatVnd, getZaloUrl } from '../lib/format';
import { Badge, Button, Card, Modal, RegionBadge, SkeletonRows, StatusBadge } from './ui';

interface MetaData {
  provinceRegions: Array<{ province: string; region: string }>;
}

interface DashboardResponse {
  range: string;
  bounds: { start: string; end: string };
  kpis: {
    revenueCurrentMonth: number;
    revenuePrevMonth: number;
    monthDeltaPct: number;
    revenuePeriod: number;
    revenue3Months: number;
    grossProfitPeriod: number | null;
    totalReceivable: number | null;
    overdueDebt: number | null;
    activeDealersCount: number;
    totalDealersCount: number;
    coolingCount: number;
    dormantCount: number;
    newCount: number;
    pendingFulfillmentCount: number;
    waitingApprovalCount: number;
    lowStockCount: number;
  };
  revenueByMonthRegion: Array<{ month: string; label: string; Bac: number; Trung: number; Nam: number; total: number }>;
  topDealers: Array<{ id: number; dealer_code: string; name: string; province: string; region: string; tier_name: string; order_count: number; revenue: number }>;
  topProducts: Array<{ id: number; sku: string; name: string; category: string; qty_sold: number; revenue: number }>;
  staffPerformance: Array<{ id: number; code: string; name: string; title: string; monthly_target_vnd: number; orders_count: number; revenue_period: number; revenue_month: number; target_pct: number }>;
  coolingDealers: Array<{ id: number; dealer_code: string; name: string; phone: string; province: string; region: string; staff_name: string | null; last_order_date: string | null; days_since_last_order: number | null; status: string }>;
  ordersByStatus: Array<{ status: string; count: number; total_vnd: number }>;
  lowStockItems: Array<{ id: number; sku: string; name: string; warehouse_name: string; on_hand: number; reserved: number; available: number; min_level: number }>;
  provinceDensity: Array<{ province: string; region: string; dealer_count: number; revenue_period: number }>;
}

export function DashboardView({
  user,
  meta,
  onOpenDealer,
  onNavigate,
  notifyToast,
}: {
  user: AuthUser;
  meta: MetaData;
  onOpenDealer: (id: number) => void;
  onNavigate: (tab: 'orders' | 'inventory' | 'receivables' | 'dealers') => void;
  notifyToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [range, setRange] = useState<'1m' | '3m' | '6m' | '1y' | 'custom'>('3m');
  const [startDate, setStartDate] = useState(() => new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [region, setRegion] = useState('');
  const [province, setProvince] = useState('');
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);

  // Quick care modal
  const [careTarget, setCareTarget] = useState<{ id: number; name: string } | null>(null);
  const [careSummary, setCareSummary] = useState('');
  const [careFollowUp, setCareFollowUp] = useState(() => new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10));
  const [savingCare, setSavingCare] = useState(false);

  const filteredProvinces = meta.provinceRegions.filter((p) => !region || p.region === region);

  useEffect(() => {
    setLoading(true);
    const params = new URLSearchParams({ range });
    if (region) params.set('region', region);
    if (province) params.set('province', province);
    if (range === 'custom') {
      params.set('startDate', startDate);
      params.set('endDate', endDate);
    }
    apiFetch<DashboardResponse>(`/api/dashboard/summary?${params.toString()}`)
      .then(setData)
      .catch((err) => notifyToast('error', err instanceof Error ? err.message : 'Không tải được dữ liệu tổng quan.'))
      .finally(() => setLoading(false));
  }, [range, region, province, startDate, endDate]);

  async function submitCare(e: React.FormEvent) {
    e.preventDefault();
    if (!careTarget || !careSummary.trim()) return;
    setSavingCare(true);
    try {
      await apiFetch(`/api/dealers/${careTarget.id}/care`, {
        method: 'POST',
        body: JSON.stringify({
          activity_type: 'Gọi điện',
          summary: careSummary,
          outcome: 'Đã tạo lịch nhắc chăm sóc lại',
          next_follow_up_date: careFollowUp,
        }),
      });
      notifyToast('success', `Đã lưu lịch chăm sóc cho ${careTarget.name}.`);
      setCareTarget(null);
      setCareSummary('');
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : 'Lỗi lưu chăm sóc.');
    } finally {
      setSavingCare(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header + Period & Region Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900" style={{ fontFamily: 'var(--font-display)' }}>
            Tổng quan điều hành LEDPRO
          </h1>
          <div className="flex items-center gap-2 text-xs text-slate-500 mt-1">
            <span>
              {user.role_id === 'sales_rep' ? 'Phạm vi: Đại lý phụ trách của bạn' : 'Phạm vi: Toàn hệ thống phân phối'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1" title="Doanh thu thuần = Tổng tiền hàng trước VAT, đã trừ các đơn đã hủy">
              <Info className="w-3.5 h-3.5 text-[#1E6BFF]" />
              Doanh thu tính trước VAT, không gồm đơn hủy
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Period Switcher */}
          <div className="inline-flex items-center p-1 bg-slate-200/70 rounded-lg">
            {[
              { key: '1m', label: '1 tháng' },
              { key: '3m', label: '3 tháng' },
              { key: '6m', label: '6 tháng' },
              { key: '1y', label: '1 năm' },
              { key: 'custom', label: 'Tùy chọn' },
            ].map((p) => (
              <button
                key={p.key}
                onClick={() => setRange(p.key as typeof range)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  range === p.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {range === 'custom' && (
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              />
              <span className="text-xs text-slate-400">–</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              />
            </div>
          )}

          <select
            value={region}
            onChange={(e) => {
              setRegion(e.target.value);
              setProvince('');
            }}
            className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg"
          >
            <option value="">Tất cả 3 miền</option>
            <option value="Nam">Miền Nam</option>
            <option value="Trung">Miền Trung</option>
            <option value="Bắc">Miền Bắc</option>
          </select>

          <select
            value={province}
            onChange={(e) => setProvince(e.target.value)}
            className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg max-w-[180px]"
          >
            <option value="">Tất cả tỉnh/thành</option>
            {filteredProvinces.map((p) => (
              <option key={p.province} value={p.province}>
                {p.province}
              </option>
            ))}
          </select>
        </div>
      </div>

      {loading || !data ? (
        <SkeletonRows rows={8} cols={4} />
      ) : (
        <>
          {/* KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
            <Card padding="p-4">
              <div className="text-xs font-medium text-slate-500">Doanh thu tháng này</div>
              <div className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">
                {formatShortVnd(data.kpis.revenueCurrentMonth)}
              </div>
              <div className="mt-1.5 flex items-center gap-1 text-xs tabular-nums">
                {data.kpis.monthDeltaPct >= 0 ? (
                  <span className="inline-flex items-center text-emerald-700 font-semibold">
                    <ArrowUpRight className="w-3.5 h-3.5" />+{data.kpis.monthDeltaPct}%
                  </span>
                ) : (
                  <span className="inline-flex items-center text-red-600 font-semibold">
                    <ArrowDownRight className="w-3.5 h-3.5" />{data.kpis.monthDeltaPct}%
                  </span>
                )}
                <span className="text-slate-400">so với tháng trước</span>
              </div>
            </Card>

            <Card padding="p-4">
              <div className="text-xs font-medium text-slate-500">
                Doanh thu kỳ ({range === '1m' ? '1T' : range === '3m' ? '3T' : range === '6m' ? '6T' : range === '1y' ? '1N' : 'Tùy chọn'})
              </div>
              <div className="mt-1.5 text-2xl font-bold text-[#1E6BFF] tabular-nums">
                {formatShortVnd(data.kpis.revenuePeriod)}
              </div>
              <div className="mt-1.5 text-xs text-slate-500 tabular-nums">
                {data.kpis.grossProfitPeriod !== null
                  ? `Lãi gộp: ${formatShortVnd(data.kpis.grossProfitPeriod)}`
                  : `3 tháng: ${formatShortVnd(data.kpis.revenue3Months)}`}
              </div>
            </Card>

            <Card padding="p-4">
              <div className="text-xs font-medium text-slate-500">Công nợ phải thu</div>
              <div className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">
                {data.kpis.totalReceivable !== null ? formatShortVnd(data.kpis.totalReceivable) : '—'}
              </div>
              <button
                onClick={() => onNavigate('receivables')}
                className="mt-1.5 text-xs font-medium text-[#1E6BFF] hover:underline cursor-pointer"
              >
                Xem chi tiết công nợ
              </button>
            </Card>

            <Card padding="p-4">
              <div className="text-xs font-medium text-slate-500">Nợ quá hạn</div>
              <div className="mt-1.5 text-2xl font-bold text-red-600 tabular-nums">
                {data.kpis.overdueDebt !== null ? formatShortVnd(data.kpis.overdueDebt) : '—'}
              </div>
              <div className="mt-1.5 text-xs text-slate-500 tabular-nums">
                {data.kpis.totalReceivable && data.kpis.overdueDebt
                  ? `Chiếm ${Math.round((data.kpis.overdueDebt / data.kpis.totalReceivable) * 100)}% tổng phải thu`
                  : 'Theo hạn thanh toán'}
              </div>
            </Card>

            <Card padding="p-4">
              <div className="text-xs font-medium text-slate-500">Đại lý đang hoạt động</div>
              <div className="mt-1.5 text-2xl font-bold text-emerald-700 tabular-nums">
                {data.kpis.activeDealersCount}
                <span className="text-sm font-normal text-slate-400"> / {data.kpis.totalDealersCount}</span>
              </div>
              <div className="mt-1.5 text-xs text-amber-700 tabular-nums">
                {data.kpis.coolingCount} đang nguội · {data.kpis.dormantCount} ngủ đông
              </div>
            </Card>

            <Card padding="p-4">
              <div className="text-xs font-medium text-slate-500">Đơn chờ xuất kho</div>
              <div className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">
                {data.kpis.pendingFulfillmentCount}
              </div>
              <div className="mt-1.5 flex items-center gap-2 text-xs">
                <button
                  onClick={() => onNavigate('orders')}
                  className="text-amber-700 font-medium hover:underline cursor-pointer tabular-nums"
                >
                  {data.kpis.waitingApprovalCount} chờ duyệt
                </button>
                <span className="text-slate-300">·</span>
                <button
                  onClick={() => onNavigate('inventory')}
                  className="text-red-600 font-medium hover:underline cursor-pointer tabular-nums"
                >
                  {data.kpis.lowStockCount} tồn thấp
                </button>
              </div>
            </Card>
          </div>

          {/* Primary Chart Row: Monthly Revenue by Region + Staff Performance */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
            <Card className="xl:col-span-2">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">Doanh thu theo tháng &amp; vùng miền</h2>
                  <p className="text-xs text-slate-500 mt-0.5">Biểu đồ xếp chồng Miền Nam – Miền Trung – Miền Bắc (12 tháng gần nhất)</p>
                </div>
              </div>
              <div className="h-[300px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.revenueByMonthRegion} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#64748b' }} />
                    <YAxis tickFormatter={(v) => formatShortVnd(Number(v))} tick={{ fontSize: 11, fill: '#64748b' }} width={64} />
                    <Tooltip
                      formatter={(val: unknown, name: unknown) => [formatVnd(Number(val)), String(name)]}
                      contentStyle={{ borderRadius: '10px', borderColor: '#cbd5e1', fontSize: '12px' }}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar dataKey="Nam" name="Miền Nam" stackId="a" fill="#1E6BFF" radius={[0, 0, 0, 0]} />
                    <Bar dataKey="Trung" name="Miền Trung" stackId="a" fill="#FFB020" radius={[0, 0, 0, 0]} />
                    <Bar dataKey="Bac" name="Miền Bắc" stackId="a" fill="#0B1933" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            {/* Orders Pipeline & Low Stock */}
            <Card className="flex flex-col justify-between gap-5">
              <div>
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-base font-semibold text-slate-900">Đơn hàng đang xử lý</h2>
                  <button onClick={() => onNavigate('orders')} className="text-xs font-medium text-[#1E6BFF] hover:underline cursor-pointer">
                    Mở bảng đơn
                  </button>
                </div>
                <div className="divide-y divide-slate-100">
                  {data.ordersByStatus.length === 0 ? (
                    <div className="py-4 text-xs text-slate-500">Không có đơn hàng đang mở.</div>
                  ) : (
                    data.ordersByStatus.map((st) => (
                      <div key={st.status} className="py-2 flex items-center justify-between text-xs">
                        <StatusBadge status={st.status} />
                        <div className="flex items-center gap-3 tabular-nums">
                          <span className="font-semibold text-slate-900">{st.count} đơn</span>
                          <span className="text-slate-500 w-20 text-right">{formatShortVnd(st.total_vnd)}</span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200">
                <div className="flex items-center justify-between mb-2.5">
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                    Cảnh báo tồn kho thấp
                  </h3>
                  <button onClick={() => onNavigate('inventory')} className="text-xs font-medium text-[#1E6BFF] hover:underline cursor-pointer">
                    Xem kho
                  </button>
                </div>
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {data.lowStockItems.slice(0, 5).map((ls, idx) => (
                    <div key={`${ls.id}-${idx}`} className="flex items-center justify-between text-xs py-1">
                      <div className="truncate pr-2">
                        <span className="font-medium text-slate-800">{ls.name}</span>
                        <span className="text-slate-400"> · {ls.warehouse_name.replace('Kho ', '')}</span>
                      </div>
                      <span className="font-semibold text-red-600 tabular-nums shrink-0">
                        Còn {ls.available} (Min {ls.min_level})
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </Card>
          </div>

          {/* Top 10 Dealers + Top Products */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-base font-semibold text-slate-900">Top 10 đại lý theo doanh thu</h2>
                <button onClick={() => onNavigate('dealers')} className="text-xs font-medium text-[#1E6BFF] hover:underline cursor-pointer">
                  Xem tất cả đại lý
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs text-slate-500 text-left">
                      <th className="pb-2 font-medium">Đại lý</th>
                      <th className="pb-2 font-medium">Khu vực</th>
                      <th className="pb-2 font-medium text-right">Số đơn</th>
                      <th className="pb-2 font-medium text-right">Doanh thu thuần</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.topDealers.map((d, i) => (
                      <tr key={d.id} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-2">
                          <button
                            onClick={() => onOpenDealer(d.id)}
                            className="text-left font-medium text-slate-900 hover:text-[#1E6BFF] cursor-pointer"
                          >
                            {i + 1}. {d.name}
                          </button>
                          <div className="text-xs text-slate-500">{d.dealer_code} · {d.tier_name}</div>
                        </td>
                        <td className="py-2.5">
                          <div className="flex items-center gap-1.5">
                            <RegionBadge region={d.region} />
                            <span className="text-xs text-slate-500 hidden sm:inline">{d.province}</span>
                          </div>
                        </td>
                        <td className="py-2.5 text-right tabular-nums text-slate-600">{d.order_count}</td>
                        <td className="py-2.5 text-right font-semibold text-slate-900 tabular-nums">
                          {formatVnd(d.revenue)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>

            <Card>
              <div className="mb-4">
                <h2 className="text-base font-semibold text-slate-900">Top sản phẩm bán chạy</h2>
                <p className="text-xs text-slate-500 mt-0.5">Xếp hạng theo doanh thu thuần trong kỳ đã chọn</p>
              </div>
              <div className="h-[260px] w-full mb-3">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.topProducts} layout="vertical" margin={{ top: 0, right: 20, left: 10, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                    <XAxis type="number" tickFormatter={(v) => formatShortVnd(Number(v))} tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={165}
                      tick={{ fontSize: 11, fill: '#334155' }}
                      tickFormatter={(v: string) => (v.length > 24 ? v.slice(0, 22) + '…' : v)}
                    />
                    <Tooltip formatter={(val: unknown) => [formatVnd(Number(val)), 'Doanh thu']} />
                    <Bar dataKey="revenue" fill="#1E6BFF" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="divide-y divide-slate-100 text-xs">
                {data.topProducts.slice(0, 4).map((p) => (
                  <div key={p.id} className="py-1.5 flex items-center justify-between">
                    <span className="text-slate-700 truncate">{p.sku} · {p.name}</span>
                    <span className="font-semibold tabular-nums text-slate-900 shrink-0 ml-2">
                      {p.qty_sold} bộ · {formatShortVnd(p.revenue)}
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          {/* Staff Performance + Cooling Dealers */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <Card>
              <h2 className="text-base font-semibold text-slate-900 mb-3">Doanh thu theo nhân viên kinh doanh</h2>
              <div className="h-[200px] w-full mb-4">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.staffPerformance}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#64748b' }} tickFormatter={(n: string) => n.split(' ').slice(-2).join(' ')} />
                    <YAxis tickFormatter={(v) => formatShortVnd(Number(v))} tick={{ fontSize: 11, fill: '#64748b' }} width={58} />
                    <Tooltip formatter={(val: unknown) => [formatVnd(Number(val)), 'Doanh thu kỳ']} />
                    <Bar dataKey="revenue_period" name="Doanh thu kỳ" fill="#0B1933" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 text-left">
                      <th className="pb-2 font-medium">Nhân viên</th>
                      <th className="pb-2 font-medium text-right">Mục tiêu tháng</th>
                      <th className="pb-2 font-medium text-right">Tháng này</th>
                      <th className="pb-2 font-medium text-right">Đạt %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.staffPerformance.map((sp) => (
                      <tr key={sp.id}>
                        <td className="py-2 font-medium text-slate-900">
                          {sp.name}
                          <div className="text-[11px] text-slate-500">{sp.title}</div>
                        </td>
                        <td className="py-2 text-right tabular-nums text-slate-600">{formatShortVnd(sp.monthly_target_vnd)}</td>
                        <td className="py-2 text-right tabular-nums font-semibold text-slate-900">{formatShortVnd(sp.revenue_month)}</td>
                        <td className="py-2 text-right tabular-nums">
                          <Badge tone={sp.target_pct >= 100 ? 'green' : sp.target_pct >= 70 ? 'blue' : 'amber'}>
                            {sp.target_pct}%
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>

            <Card>
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">Đại lý cần chăm sóc (Đang nguội / Ngủ đông)</h2>
                  <p className="text-xs text-slate-500 mt-0.5">Ưu tiên liên hệ kích hoạt lại đơn hàng</p>
                </div>
              </div>
              <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto">
                {data.coolingDealers.length === 0 ? (
                  <div className="py-8 text-center text-sm text-slate-500">Không có đại lý đang nguội trong bộ lọc này.</div>
                ) : (
                  data.coolingDealers.map((cd) => {
                    const zalo = getZaloUrl(cd.phone);
                    return (
                      <div key={cd.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => onOpenDealer(cd.id)}
                              className="text-sm font-semibold text-slate-900 hover:text-[#1E6BFF] truncate cursor-pointer"
                            >
                              {cd.name}
                            </button>
                            <StatusBadge status={cd.status} />
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                            {cd.province} · {cd.staff_name || 'Chưa phân công'} ·{' '}
                            <span className="font-medium text-red-600">
                              {cd.days_since_last_order !== null ? `${cd.days_since_last_order} ngày chưa nhập` : 'Chưa từng phát sinh đơn'}
                            </span>
                            {cd.last_order_date ? ` (${formatDateVi(cd.last_order_date)})` : ''}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {cd.phone && (
                            <a
                              href={`tel:${cd.phone}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50"
                              title={formatPhoneVi(cd.phone)}
                            >
                              <Phone className="w-3 h-3" />
                              Gọi
                            </a>
                          )}
                          {zalo && (
                            <a
                              href={zalo}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100"
                            >
                              <MessageSquare className="w-3 h-3" />
                              Zalo
                            </a>
                          )}
                          <button
                            onClick={() => {
                              setCareTarget({ id: cd.id, name: cd.name });
                              setCareSummary(`Liên hệ kích hoạt lại đại lý ${cd.name} (${cd.days_since_last_order ?? 'nhiều'} ngày chưa nhập hàng).`);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                            Tạo việc
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </Card>
          </div>

          {/* Province Density & Regional Coverage Gap */}
          <Card>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Phủ sóng đại lý theo tỉnh/thành</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Theo dõi mật độ đại lý theo địa bàn — nhận diện vùng trắng thị trường (đặc biệt khu vực Miền Bắc) để mở rộng hệ thống
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <RegionBadge region="Nam" />
                <RegionBadge region="Trung" />
                <RegionBadge region="Bắc" />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6 gap-2.5">
              {data.provinceDensity.slice(0, 24).map((pd) => (
                <div
                  key={pd.province}
                  className={`p-2.5 rounded-lg border text-xs ${
                    pd.dealer_count === 0
                      ? 'bg-red-50/60 border-red-200'
                      : pd.region === 'Bắc'
                        ? 'bg-indigo-50/50 border-indigo-200'
                        : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-semibold text-slate-900 truncate">{pd.province}</span>
                    <span className="text-[10px] text-slate-500 shrink-0">{pd.region}</span>
                  </div>
                  <div className="mt-1 flex items-center justify-between tabular-nums">
                    <span className={pd.dealer_count === 0 ? 'text-red-600 font-semibold' : 'text-slate-700 font-medium'}>
                      {pd.dealer_count} đại lý
                    </span>
                    <span className="text-slate-500">{formatShortVnd(pd.revenue_period)}</span>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </>
      )}

      {/* Quick Care Activity Modal */}
      <Modal open={Boolean(careTarget)} onClose={() => setCareTarget(null)} title={`Ghi nhận / Hẹn chăm sóc: ${careTarget?.name || ''}`}>
        <form onSubmit={submitCare} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Nội dung công việc / trao đổi</label>
            <textarea
              required
              rows={3}
              value={careSummary}
              onChange={(e) => setCareSummary(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1E6BFF]"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Ngày hẹn liên hệ lại</label>
            <input
              type="date"
              value={careFollowUp}
              onChange={(e) => setCareFollowUp(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCareTarget(null)}>
              Hủy
            </Button>
            <Button type="submit" disabled={savingCare}>
              {savingCare ? 'Đang lưu...' : 'Lưu việc chăm sóc'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
