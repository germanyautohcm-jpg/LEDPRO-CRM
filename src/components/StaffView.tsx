import React, { useEffect, useState } from 'react';
import { CalendarCheck2, Download, MessageSquare, Phone, Plus, Users } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiFetch, type AuthUser } from '../lib/api';
import { exportToExcel } from '../lib/excel';
import { formatDateTimeVi, formatDateVi, formatShortVnd, formatVnd, getZaloUrl } from '../lib/format';
import { Badge, Button, Card, Drawer, SkeletonRows, StatusBadge, Tabs } from './ui';

interface StaffRow {
  id: number;
  code: string;
  name: string;
  title: string;
  phone: string;
  email: string;
  region_scope: string;
  province_scope: string;
  monthly_target_vnd: number;
  dealers_count: number;
  new_dealers_count: number;
  reactivated_dealers_count: number;
  care_30d_count: number;
  orders_count: number;
  rev_1m: number;
  rev_3m: number;
  rev_6m: number;
  rev_12m: number;
  rev_cur_month: number;
  overdue_debt: number | null;
  target_pct: number;
}

interface TodayTasksResponse {
  followUps: Array<{ id: number; dealer_id: number; dealer_code: string; dealer_name: string; dealer_phone: string; province: string; activity_type: string; summary: string; next_follow_up_date: string }>;
  openOrders: Array<{ id: number; order_code: string; order_date: string; status: string; total_after_vat_vnd: number; delivery_method: string; dealer_name: string }>;
  overdueDebts: Array<{ dealer_id: number; dealer_code: string; dealer_name: string; phone: string; province: string; overdue_vnd: number; oldest_due_date: string }>;
  coolingDealers: Array<{ id: number; dealer_code: string; name: string; phone: string; province: string; status: string; daysSinceLastOrder: number | null; last_order_date: string | null }>;
}

interface StaffDetailResponse {
  staff: StaffRow;
  topDealers: Array<{ id: number; dealer_code: string; name: string; province: string; tier_name: string; order_count: number; rev_1m: number; rev_3m: number; rev_12m: number; last_order_date: string | null }>;
  monthlyChart: Array<{ ym: string; revenue: number }>;
  activities: Array<{ id: number; dealer_code: string; dealer_name: string; activity_type: string; summary: string; activity_date: string }>;
}

export function StaffView({
  user,
  onOpenDealer,
  onOpenOrder,
  onCreateOrderForDealer,
  notifyToast,
}: {
  user: AuthUser;
  onOpenDealer: (id: number) => void;
  onOpenOrder: (id: number) => void;
  onCreateOrderForDealer: (dealerId: number) => void;
  notifyToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [tab, setTab] = useState<'today' | 'performance'>(user.role_id === 'sales_rep' ? 'today' : 'performance');
  const [staffList, setStaffList] = useState<StaffRow[]>([]);
  const [todayTasks, setTodayTasks] = useState<TodayTasksResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const [selectedStaffId, setSelectedStaffId] = useState<number | null>(null);
  const [staffDetail, setStaffDetail] = useState<StaffDetailResponse | null>(null);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      apiFetch<{ items: StaffRow[] }>('/api/staff'),
      apiFetch<TodayTasksResponse>('/api/staff/today-tasks'),
    ])
      .then(([sRes, tRes]) => {
        setStaffList(sRes.items);
        setTodayTasks(tRes);
      })
      .catch((err) => notifyToast('error', err instanceof Error ? err.message : 'Lỗi tải dữ liệu nhân viên.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!selectedStaffId) {
      setStaffDetail(null);
      return;
    }
    apiFetch<StaffDetailResponse>(`/api/staff/${selectedStaffId}`)
      .then(setStaffDetail)
      .catch((err) => notifyToast('error', err instanceof Error ? err.message : 'Lỗi tải chi tiết nhân viên.'));
  }, [selectedStaffId]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900" style={{ fontFamily: 'var(--font-display)' }}>
            Nhân viên kinh doanh &amp; Việc hôm nay
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Theo dõi KPI doanh số theo nhân viên, danh sách đại lý đóng góp và công việc chăm sóc hằng ngày
          </p>
        </div>
        {staffList.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void exportToExcel(
                staffList.map((s) => ({
                  'Mã NV': s.code,
                  'Họ tên': s.name,
                  'Vai trò / Địa bàn': s.title,
                  'Số đại lý': s.dealers_count,
                  'DT 1 tháng': s.rev_1m,
                  'DT 3 tháng': s.rev_3m,
                  'DT 6 tháng': s.rev_6m,
                  'DT 12 tháng': s.rev_12m,
                  'Mục tiêu tháng': s.monthly_target_vnd,
                  '% Đạt mục tiêu': s.target_pct,
                  'Số đơn (3T)': s.orders_count,
                  'Chăm sóc (30 ngày)': s.care_30d_count,
                })),
                'NhanVien_LEDPRO',
                `LEDPRO_NhanVien_${new Date().toISOString().slice(0, 10)}`,
                'Nhân viên kinh doanh'
              )
            }
          >
            <Download className="w-3.5 h-3.5" />
            Xuất Excel
          </Button>
        )}
      </div>

      <Tabs
        active={tab}
        onChange={(k) => setTab(k as typeof tab)}
        tabs={[
          { key: 'today', label: 'Việc hôm nay' },
          { key: 'performance', label: 'Hiệu suất đội ngũ kinh doanh', count: staffList.length },
        ]}
      />

      {loading ? (
        <SkeletonRows rows={7} cols={6} />
      ) : tab === 'today' && todayTasks ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Dealers to call back */}
          <Card padding="p-4">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2 mb-3">
              <CalendarCheck2 className="w-4 h-4 text-[#1E6BFF]" />
              Đại lý đến lịch gọi lại ({todayTasks.followUps.length})
            </h2>
            <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
              {todayTasks.followUps.map((f) => (
                <div key={f.id} className="py-2.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <button onClick={() => onOpenDealer(f.dealer_id)} className="font-semibold text-slate-900 hover:text-[#1E6BFF] cursor-pointer">
                      {f.dealer_name} ({f.province})
                    </button>
                    <div className="text-slate-600 mt-0.5">{f.summary}</div>
                    <div className="text-slate-400 tabular-nums mt-0.5">Hẹn: {formatDateVi(f.next_follow_up_date)}</div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {f.dealer_phone && (
                      <a href={`tel:${f.dealer_phone}`} className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1">
                        <Phone className="w-3 h-3" /> Gọi
                      </a>
                    )}
                    {getZaloUrl(f.dealer_phone) && (
                      <a href={getZaloUrl(f.dealer_phone)!} target="_blank" rel="noreferrer" className="px-2.5 py-1.5 rounded-lg bg-blue-50 text-blue-700 border border-blue-200 inline-flex items-center gap-1">
                        <MessageSquare className="w-3 h-3" /> Zalo
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Card>

          {/* Open orders to follow up */}
          <Card padding="p-4">
            <h2 className="text-sm font-semibold text-slate-900 mb-3">
              Đơn hàng đang xử lý cần theo dõi ({todayTasks.openOrders.length})
            </h2>
            <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto text-xs">
              {todayTasks.openOrders.map((o) => (
                <div key={o.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <button onClick={() => onOpenOrder(o.id)} className="font-mono font-semibold text-[#1E6BFF] hover:underline cursor-pointer">
                      {o.order_code}
                    </button>
                    <span className="ml-2 font-medium text-slate-900">{o.dealer_name}</span>
                    <div className="text-slate-500 mt-0.5 tabular-nums">{formatDateVi(o.order_date)} · {o.delivery_method}</div>
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <StatusBadge status={o.status} />
                    <div className="font-semibold tabular-nums">{formatShortVnd(o.total_after_vat_vnd)}</div>
                  </div>
                </div>
              ))}
            </div>
          </Card>

          {/* Cooling dealers to reactivate */}
          <Card padding="p-4">
            <h2 className="text-sm font-semibold text-slate-900 mb-3">
              Đại lý đang nguội cần kích hoạt lại ({todayTasks.coolingDealers.length})
            </h2>
            <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto text-xs">
              {todayTasks.coolingDealers.map((cd) => (
                <div key={cd.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <button onClick={() => onOpenDealer(cd.id)} className="font-semibold text-slate-900 hover:text-[#1E6BFF] cursor-pointer">
                      {cd.name}
                    </button>
                    <div className="text-slate-500 mt-0.5 tabular-nums">
                      {cd.province} · {cd.daysSinceLastOrder !== null ? `${cd.daysSinceLastOrder} ngày chưa nhập` : 'Chưa phát sinh đơn'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button size="sm" variant="outline" onClick={() => onCreateOrderForDealer(cd.id)}>
                      <Plus className="w-3 h-3" /> Lên đơn
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </Card>

          {/* Overdue debts to chase */}
          {user.role_id !== 'warehouse' && (
            <Card padding="p-4">
              <h2 className="text-sm font-semibold text-slate-900 mb-3">
                Công nợ quá hạn cần đôn đốc ({todayTasks.overdueDebts.length})
              </h2>
              <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto text-xs">
                {todayTasks.overdueDebts.map((od) => (
                  <div key={od.dealer_id} className="py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <button onClick={() => onOpenDealer(od.dealer_id)} className="font-semibold text-slate-900 hover:text-[#1E6BFF] cursor-pointer">
                        {od.dealer_name}
                      </button>
                      <div className="text-slate-500 mt-0.5 tabular-nums">
                        {od.province} · Hạn cũ nhất: {formatDateVi(od.oldest_due_date)}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-bold text-red-600 tabular-nums">{formatVnd(od.overdue_vnd)}</div>
                      {od.phone && (
                        <a href={`tel:${od.phone}`} className="text-[#1E6BFF] hover:underline">Gọi nhắc nợ</a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="p-3 text-left font-semibold">Nhân viên</th>
                <th className="p-3 text-right font-semibold">Đại lý QL</th>
                <th className="p-3 text-right font-semibold">DT 1T</th>
                <th className="p-3 text-right font-semibold">DT 3T</th>
                <th className="p-3 text-right font-semibold">DT 6T</th>
                <th className="p-3 text-right font-semibold">DT 12T</th>
                <th className="p-3 text-right font-semibold">Mục tiêu tháng (% đạt)</th>
                <th className="p-3 text-right font-semibold">Đơn (3T)</th>
                <th className="p-3 text-right font-semibold">Mới / Kích hoạt</th>
                {user.role_id !== 'warehouse' && <th className="p-3 text-right font-semibold">Nợ quá hạn</th>}
                <th className="p-3 text-right font-semibold">Chăm sóc (30n)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {staffList.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50">
                  <td className="p-3">
                    <button onClick={() => setSelectedStaffId(s.id)} className="font-semibold text-[#1E6BFF] hover:underline text-left cursor-pointer">
                      {s.name}
                    </button>
                    <div className="text-slate-500">{s.code} · {s.title}</div>
                  </td>
                  <td className="p-3 text-right tabular-nums font-medium">{s.dealers_count}</td>
                  <td className="p-3 text-right tabular-nums">{formatShortVnd(s.rev_1m)}</td>
                  <td className="p-3 text-right tabular-nums font-semibold text-slate-900">{formatShortVnd(s.rev_3m)}</td>
                  <td className="p-3 text-right tabular-nums">{formatShortVnd(s.rev_6m)}</td>
                  <td className="p-3 text-right tabular-nums">{formatShortVnd(s.rev_12m)}</td>
                  <td className="p-3 text-right tabular-nums">
                    <div>{formatShortVnd(s.monthly_target_vnd)}</div>
                    <Badge tone={s.target_pct >= 100 ? 'green' : s.target_pct >= 70 ? 'blue' : 'amber'}>{s.target_pct}%</Badge>
                  </td>
                  <td className="p-3 text-right tabular-nums">{s.orders_count}</td>
                  <td className="p-3 text-right tabular-nums">{s.new_dealers_count} / {s.reactivated_dealers_count}</td>
                  {user.role_id !== 'warehouse' && (
                    <td className="p-3 text-right tabular-nums text-red-600 font-medium">{formatShortVnd(s.overdue_debt)}</td>
                  )}
                  <td className="p-3 text-right tabular-nums">{s.care_30d_count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Staff Detail Drawer */}
      <Drawer
        open={Boolean(selectedStaffId)}
        onClose={() => setSelectedStaffId(null)}
        title={staffDetail ? `Chi tiết NVKD: ${staffDetail.staff.name}` : 'Chi tiết nhân viên'}
        width="max-w-3xl"
      >
        {!staffDetail ? (
          <SkeletonRows rows={6} cols={3} />
        ) : (
          <div className="space-y-5 text-xs">
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap justify-between gap-3">
              <div>
                <div className="text-base font-bold text-slate-900">{staffDetail.staff.name}</div>
                <div className="text-slate-600">{staffDetail.staff.title} · Địa bàn: {staffDetail.staff.province_scope}</div>
              </div>
              <div className="text-right tabular-nums">
                <div>Mục tiêu tháng: <strong>{formatVnd(staffDetail.staff.monthly_target_vnd)}</strong></div>
              </div>
            </div>

            <Card padding="p-4">
              <h4 className="text-sm font-semibold text-slate-900 mb-3">Doanh số 12 tháng</h4>
              <div className="h-[200px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={staffDetail.monthlyChart}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis dataKey="ym" tick={{ fontSize: 11 }} />
                    <YAxis tickFormatter={(v) => formatShortVnd(Number(v))} tick={{ fontSize: 11 }} width={56} />
                    <Tooltip formatter={(v: unknown) => [formatVnd(Number(v)), 'Doanh thu']} />
                    <Bar dataKey="revenue" fill="#1E6BFF" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card padding="p-4">
              <h4 className="text-sm font-semibold text-slate-900 mb-2 flex items-center gap-2">
                <Users className="w-4 h-4 text-[#1E6BFF]" />
                Doanh thu theo từng đại lý đóng góp ({staffDetail.topDealers.length} đại lý)
              </h4>
              <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 sticky top-0">
                    <tr>
                      <th className="p-2 text-left">Đại lý</th>
                      <th className="p-2 text-right">Đơn</th>
                      <th className="p-2 text-right">DT 1T</th>
                      <th className="p-2 text-right">DT 3T</th>
                      <th className="p-2 text-right">DT 12T</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {staffDetail.topDealers.map((d) => (
                      <tr key={d.id}>
                        <td className="p-2">
                          <button
                            onClick={() => { setSelectedStaffId(null); onOpenDealer(d.id); }}
                            className="font-medium text-slate-900 hover:text-[#1E6BFF] text-left cursor-pointer"
                          >
                            {d.name}
                          </button>
                          <div className="text-slate-400">{d.province} · {d.tier_name}</div>
                        </td>
                        <td className="p-2 text-right tabular-nums">{d.order_count}</td>
                        <td className="p-2 text-right tabular-nums">{formatShortVnd(d.rev_1m)}</td>
                        <td className="p-2 text-right tabular-nums font-semibold">{formatShortVnd(d.rev_3m)}</td>
                        <td className="p-2 text-right tabular-nums">{formatShortVnd(d.rev_12m)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>

            <Card padding="p-4">
              <h4 className="text-sm font-semibold text-slate-900 mb-2">Nhật ký chăm sóc gần đây</h4>
              <div className="divide-y divide-slate-100 max-h-48 overflow-y-auto">
                {staffDetail.activities.map((a) => (
                  <div key={a.id} className="py-2 flex justify-between gap-2">
                    <div>
                      <strong>{a.dealer_name}</strong> ({a.activity_type}) — {a.summary}
                    </div>
                    <span className="text-slate-400 tabular-nums shrink-0">{formatDateTimeVi(a.activity_date)}</span>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        )}
      </Drawer>
    </div>
  );
}
