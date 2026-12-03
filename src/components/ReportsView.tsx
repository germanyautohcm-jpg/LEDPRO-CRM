import React, { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiFetch, type AuthUser } from '../lib/api';
import { exportToExcel } from '../lib/excel';
import { formatDateVi, formatShortVnd, formatVnd } from '../lib/format';
import { Badge, Button, Card, RegionBadge, SkeletonRows, StatusBadge } from './ui';

interface MetaData {
  provinceRegions: Array<{ province: string; region: string }>;
  staff: Array<{ id: number; name: string }>;
}

const REPORT_TYPES = [
  { key: 'dealer_revenue', label: '1. Doanh thu theo đại lý (1T / 3T / 6T / 1N)' },
  { key: 'region_province', label: '2. Doanh thu theo Miền / Tỉnh' },
  { key: 'staff_revenue', label: '3. Doanh thu theo NVKD & Đại lý đóng góp' },
  { key: 'product_revenue', label: '4. Doanh thu theo Sản phẩm / Nhóm SP' },
  { key: 'last_order', label: '5. Lần nhập hàng gần nhất của đại lý' },
  { key: 'debt_aging', label: '6. Công nợ và phân tuổi nợ' },
  { key: 'rfm_segments', label: '7. Phân khúc đại lý theo RFM' },
  { key: 'inventory_reorder', label: '8. Tồn kho và đề xuất nhập hàng' },
];

export function ReportsView({
  user,
  meta,
  onOpenDealer,
  notifyToast,
}: {
  user: AuthUser;
  meta: MetaData;
  onOpenDealer: (id: number) => void;
  notifyToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const availableReports = REPORT_TYPES.filter((r) => !(user.role_id === 'warehouse' && r.key === 'debt_aging'));
  const [reportType, setReportType] = useState(availableReports[0].key);
  const [region, setRegion] = useState('');
  const [province, setProvince] = useState('');
  const [staffId, setStaffId] = useState('');
  const [range, setRange] = useState('3m');
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [rfmSummary, setRfmSummary] = useState<Array<{ segment: string; count: number; total_revenue: number }>>([]);
  const [loading, setLoading] = useState(true);

  const filteredProvinces = meta.provinceRegions.filter((p) => !region || p.region === region);

  useEffect(() => {
    setLoading(true);
    const params = new URLSearchParams({ range });
    if (region) params.set('region', region);
    if (province) params.set('province', province);
    if (staffId) params.set('staffId', staffId);

    apiFetch<{ rows: Array<Record<string, unknown>>; summary?: typeof rfmSummary }>(`/api/reports/${reportType}?${params.toString()}`)
      .then((res) => {
        setRows(res.rows || []);
        setRfmSummary(res.summary || []);
      })
      .catch((err) => notifyToast('error', err instanceof Error ? err.message : 'Lỗi tải báo cáo.'))
      .finally(() => setLoading(false));
  }, [reportType, region, province, staffId, range]);

  const chartData = (() => {
    if (reportType === 'rfm_segments') {
      return rfmSummary.map((s) => ({ name: s.segment, value: s.total_revenue, count: s.count }));
    }
    if (reportType === 'dealer_revenue') {
      return rows.slice(0, 10).map((r) => ({ name: String(r.name), value: Number(r.rev_3m || 0) }));
    }
    if (reportType === 'region_province') {
      return rows.slice(0, 12).map((r) => ({ name: String(r.province), value: Number(r.revenue || 0) }));
    }
    if (reportType === 'product_revenue') {
      return rows.slice(0, 10).map((r) => ({ name: String(r.sku), value: Number(r.revenue || 0) }));
    }
    if (reportType === 'debt_aging') {
      return rows.slice(0, 10).map((r) => ({ name: String(r.name), value: Number(r.current_debt || 0) }));
    }
    if (reportType === 'staff_revenue') {
      const byStaff = new Map<string, number>();
      for (const r of rows) {
        const sn = String(r.staff_name);
        byStaff.set(sn, (byStaff.get(sn) || 0) + Number(r.revenue || 0));
      }
      return Array.from(byStaff.entries()).map(([name, value]) => ({ name, value }));
    }
    return [];
  })();

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900" style={{ fontFamily: 'var(--font-display)' }}>
            Trung tâm Báo cáo Phân phối
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            8 bộ báo cáo chuyên sâu về doanh số đại lý, vùng miền, sản phẩm, công nợ và phân khúc RFM
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            void exportToExcel(rows, reportType, `LEDPRO_BaoCao_${reportType}_${new Date().toISOString().slice(0, 10)}`, 'Báo cáo')
          }
        >
          <Download className="w-3.5 h-3.5" />
          Xuất Excel ({rows.length} dòng)
        </Button>
      </div>

      {/* Report Selector Tabs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
        {availableReports.map((rt) => (
          <button
            key={rt.key}
            onClick={() => setReportType(rt.key)}
            className={`text-left px-3.5 py-2.5 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
              reportType === rt.key
                ? 'bg-[#0B1933] text-white border-[#0B1933]'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {rt.label}
          </button>
        ))}
      </div>

      {/* Filters */}
      <Card padding="p-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <select value={range} onChange={(e) => setRange(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
            <option value="1m">1 tháng gần nhất (30 ngày)</option>
            <option value="3m">3 tháng gần nhất (90 ngày)</option>
            <option value="6m">6 tháng gần nhất (180 ngày)</option>
            <option value="1y">1 năm gần nhất (365 ngày)</option>
          </select>
          <select
            value={region}
            onChange={(e) => { setRegion(e.target.value); setProvince(''); }}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
          >
            <option value="">Tất cả 3 miền</option>
            <option value="Nam">Miền Nam</option>
            <option value="Trung">Miền Trung</option>
            <option value="Bắc">Miền Bắc</option>
          </select>
          <select value={province} onChange={(e) => setProvince(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
            <option value="">Tất cả tỉnh/thành</option>
            {filteredProvinces.map((p) => (
              <option key={p.province} value={p.province}>{p.province}</option>
            ))}
          </select>
          {user.role_id !== 'sales_rep' && (
            <select value={staffId} onChange={(e) => setStaffId(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
              <option value="">Tất cả nhân viên</option>
              {meta.staff.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          )}
        </div>
      </Card>

      {loading ? (
        <SkeletonRows rows={10} cols={6} />
      ) : (
        <>
          {reportType === 'rfm_segments' && rfmSummary.length > 0 && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {rfmSummary.map((seg) => (
                <Card key={seg.segment} padding="p-4">
                  <div className="text-xs text-slate-500">Phân khúc {seg.segment}</div>
                  <div className="text-xl font-bold text-slate-900 tabular-nums mt-1">{seg.count} đại lý</div>
                  <div className="text-xs text-[#1E6BFF] font-medium tabular-nums mt-0.5">
                    Doanh thu 12T: {formatShortVnd(seg.total_revenue)}
                  </div>
                </Card>
              ))}
            </div>
          )}

          {chartData.length > 0 && (
            <Card padding="p-4">
              <h2 className="text-sm font-semibold text-slate-900 mb-3">Biểu đồ trực quan</h2>
              <div className="h-[240px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} tickFormatter={(n: string) => (n.length > 16 ? n.slice(0, 14) + '…' : n)} />
                    <YAxis tickFormatter={(v) => formatShortVnd(Number(v))} tick={{ fontSize: 11 }} width={58} />
                    <Tooltip formatter={(v: unknown) => [formatVnd(Number(v)), 'Giá trị']} />
                    <Bar dataKey="value" fill="#1E6BFF" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto max-h-[540px]">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 text-slate-600">
                {reportType === 'dealer_revenue' && (
                  <tr>
                    <th className="p-3 text-left">Đại lý</th>
                    <th className="p-3 text-left">Miền / Tỉnh</th>
                    <th className="p-3 text-right">1 tháng</th>
                    <th className="p-3 text-right">3 tháng</th>
                    <th className="p-3 text-right">6 tháng</th>
                    <th className="p-3 text-right">1 năm</th>
                    <th className="p-3 text-right">Tăng trưởng 1T</th>
                  </tr>
                )}
                {reportType === 'region_province' && (
                  <tr>
                    <th className="p-3 text-left">Miền</th>
                    <th className="p-3 text-left">Tỉnh / Thành phố</th>
                    <th className="p-3 text-right">Số đại lý</th>
                    <th className="p-3 text-right">Số đơn hàng</th>
                    <th className="p-3 text-right">Doanh thu kỳ</th>
                  </tr>
                )}
                {reportType === 'staff_revenue' && (
                  <tr>
                    <th className="p-3 text-left">Nhân viên</th>
                    <th className="p-3 text-left">Đại lý đóng góp</th>
                    <th className="p-3 text-left">Tỉnh</th>
                    <th className="p-3 text-right">Số đơn</th>
                    <th className="p-3 text-right">Doanh thu kỳ</th>
                  </tr>
                )}
                {reportType === 'product_revenue' && (
                  <tr>
                    <th className="p-3 text-left">SKU</th>
                    <th className="p-3 text-left">Sản phẩm</th>
                    <th className="p-3 text-left">Nhóm</th>
                    <th className="p-3 text-right">SL bán</th>
                    <th className="p-3 text-right">Doanh thu kỳ</th>
                  </tr>
                )}
                {reportType === 'last_order' && (
                  <tr>
                    <th className="p-3 text-left">Đại lý</th>
                    <th className="p-3 text-left">Miền / Tỉnh</th>
                    <th className="p-3 text-left">NV phụ trách</th>
                    <th className="p-3 text-left">Lần nhập gần nhất</th>
                    <th className="p-3 text-right">Số ngày chưa nhập</th>
                    <th className="p-3 text-left">Trạng thái</th>
                  </tr>
                )}
                {reportType === 'debt_aging' && (
                  <tr>
                    <th className="p-3 text-left">Đại lý</th>
                    <th className="p-3 text-right">Tổng nợ</th>
                    <th className="p-3 text-right">Trong hạn</th>
                    <th className="p-3 text-right">1–30 ngày</th>
                    <th className="p-3 text-right">31–60 ngày</th>
                    <th className="p-3 text-right">61–90 ngày</th>
                    <th className="p-3 text-right">&gt; 90 ngày</th>
                  </tr>
                )}
                {reportType === 'rfm_segments' && (
                  <tr>
                    <th className="p-3 text-left">Đại lý</th>
                    <th className="p-3 text-left">Phân khúc RFM</th>
                    <th className="p-3 text-right">Số ngày chưa mua (R)</th>
                    <th className="p-3 text-right">Tần suất 12T (F)</th>
                    <th className="p-3 text-right">Giá trị 12T (M)</th>
                  </tr>
                )}
                {reportType === 'inventory_reorder' && (
                  <tr>
                    <th className="p-3 text-left">SKU / Sản phẩm</th>
                    <th className="p-3 text-left">Kho</th>
                    <th className="p-3 text-right">Tồn thực</th>
                    <th className="p-3 text-right">Có thể bán</th>
                    <th className="p-3 text-right">Bán 90 ngày</th>
                    <th className="p-3 text-right">Đề xuất nhập</th>
                  </tr>
                )}
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.slice(0, 120).map((r, idx) => {
                  if (reportType === 'dealer_revenue') {
                    const g = Number(r.growth_1m_pct || 0);
                    return (
                      <tr key={idx} className="hover:bg-slate-50">
                        <td className="p-3">
                          <button onClick={() => onOpenDealer(Number(r.id))} className="font-medium text-slate-900 hover:text-[#1E6BFF] cursor-pointer">
                            {String(r.name)}
                          </button>
                          <div className="text-slate-400">{String(r.dealer_code)} · {String(r.tier_name)}</div>
                        </td>
                        <td className="p-3">{String(r.region)} · {String(r.province)}</td>
                        <td className="p-3 text-right tabular-nums">{formatShortVnd(Number(r.rev_1m))}</td>
                        <td className="p-3 text-right tabular-nums font-semibold">{formatShortVnd(Number(r.rev_3m))}</td>
                        <td className="p-3 text-right tabular-nums">{formatShortVnd(Number(r.rev_6m))}</td>
                        <td className="p-3 text-right tabular-nums">{formatShortVnd(Number(r.rev_1y))}</td>
                        <td className="p-3 text-right tabular-nums">
                          <Badge tone={g >= 0 ? 'green' : 'red'}>{g >= 0 ? `+${g}%` : `${g}%`}</Badge>
                        </td>
                      </tr>
                    );
                  }
                  if (reportType === 'region_province') {
                    return (
                      <tr key={idx}>
                        <td className="p-3"><RegionBadge region={String(r.region)} /></td>
                        <td className="p-3 font-medium text-slate-900">{String(r.province)}</td>
                        <td className="p-3 text-right tabular-nums">{Number(r.dealer_count)}</td>
                        <td className="p-3 text-right tabular-nums">{Number(r.orders_count)}</td>
                        <td className="p-3 text-right tabular-nums font-semibold">{formatVnd(Number(r.revenue))}</td>
                      </tr>
                    );
                  }
                  if (reportType === 'staff_revenue') {
                    return (
                      <tr key={idx}>
                        <td className="p-3 font-medium text-slate-900">{String(r.staff_name)}</td>
                        <td className="p-3">
                          <button onClick={() => onOpenDealer(Number(r.dealer_id))} className="text-[#1E6BFF] hover:underline cursor-pointer">
                            {String(r.dealer_name)}
                          </button>
                        </td>
                        <td className="p-3">{String(r.province)}</td>
                        <td className="p-3 text-right tabular-nums">{Number(r.orders_count)}</td>
                        <td className="p-3 text-right tabular-nums font-semibold">{formatVnd(Number(r.revenue))}</td>
                      </tr>
                    );
                  }
                  if (reportType === 'product_revenue') {
                    return (
                      <tr key={idx}>
                        <td className="p-3 font-mono">{String(r.sku)}</td>
                        <td className="p-3 font-medium text-slate-900">{String(r.name)}</td>
                        <td className="p-3">{String(r.category)}</td>
                        <td className="p-3 text-right tabular-nums font-medium">{Number(r.qty_sold)}</td>
                        <td className="p-3 text-right tabular-nums font-semibold">{formatVnd(Number(r.revenue))}</td>
                      </tr>
                    );
                  }
                  if (reportType === 'last_order') {
                    return (
                      <tr key={idx}>
                        <td className="p-3">
                          <button onClick={() => onOpenDealer(Number(r.id))} className="font-medium text-slate-900 hover:text-[#1E6BFF] cursor-pointer">
                            {String(r.name)}
                          </button>
                        </td>
                        <td className="p-3">{String(r.region)} · {String(r.province)}</td>
                        <td className="p-3">{String(r.staff_name || '—')}</td>
                        <td className="p-3 tabular-nums">{formatDateVi(r.last_order_date as string | null)}</td>
                        <td className="p-3 text-right tabular-nums font-semibold text-red-600">
                          {r.days_since_last_order !== null ? `${r.days_since_last_order} ngày` : 'Chưa mua'}
                        </td>
                        <td className="p-3"><StatusBadge status={String(r.computed_status)} /></td>
                      </tr>
                    );
                  }
                  if (reportType === 'debt_aging') {
                    return (
                      <tr key={idx}>
                        <td className="p-3 font-medium text-slate-900">{String(r.name)}</td>
                        <td className="p-3 text-right tabular-nums font-bold">{formatVnd(Number(r.current_debt))}</td>
                        <td className="p-3 text-right tabular-nums">{formatShortVnd(Number(r.in_term))}</td>
                        <td className="p-3 text-right tabular-nums">{formatShortVnd(Number(r.d_1_30))}</td>
                        <td className="p-3 text-right tabular-nums">{formatShortVnd(Number(r.d_31_60))}</td>
                        <td className="p-3 text-right tabular-nums">{formatShortVnd(Number(r.d_61_90))}</td>
                        <td className="p-3 text-right tabular-nums text-red-600 font-semibold">{formatShortVnd(Number(r.d_over_90))}</td>
                      </tr>
                    );
                  }
                  if (reportType === 'rfm_segments') {
                    return (
                      <tr key={idx}>
                        <td className="p-3 font-medium text-slate-900">{String(r.name)} ({String(r.province)})</td>
                        <td className="p-3"><Badge tone={r.segment === 'VIP' ? 'green' : r.segment === 'Có nguy cơ' ? 'amber' : r.segment === 'Ngủ đông' ? 'red' : 'blue'}>{String(r.segment)}</Badge></td>
                        <td className="p-3 text-right tabular-nums">{r.recency_days !== null ? `${r.recency_days} ngày` : '—'}</td>
                        <td className="p-3 text-right tabular-nums">{Number(r.freq_12m)} đơn</td>
                        <td className="p-3 text-right tabular-nums font-semibold">{formatVnd(Number(r.monetary_12m))}</td>
                      </tr>
                    );
                  }
                  return (
                    <tr key={idx}>
                      <td className="p-3 font-medium text-slate-900">{String(r.sku)} · {String(r.name)}</td>
                      <td className="p-3">{String(r.warehouse_name)}</td>
                      <td className="p-3 text-right tabular-nums">{Number(r.on_hand)}</td>
                      <td className="p-3 text-right tabular-nums font-semibold">{Number(r.available)}</td>
                      <td className="p-3 text-right tabular-nums">{Number(r.sold_90d)}</td>
                      <td className="p-3 text-right tabular-nums font-bold text-[#1E6BFF]">
                        {Number(r.suggested_reorder_qty) > 0 ? `+${r.suggested_reorder_qty}` : 'Đủ'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
