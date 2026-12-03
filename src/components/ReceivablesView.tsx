import React, { useEffect, useState } from 'react';
import { BellRing, Check, Copy, CreditCard, Download, FileSpreadsheet, MessageSquare, Printer, Search } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiFetch, type AuthUser } from '../lib/api';
import { exportToExcel } from '../lib/excel';
import { COMPANY_INFO, formatDateTimeVi, formatDateVi, formatShortVnd, formatVnd, getZaloUrl } from '../lib/format';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  LedproLogo,
  Modal,
  RegionBadge,
  SkeletonRows,
} from './ui';

interface MetaData {
  staff: Array<{ id: number; name: string }>;
}

interface DealerDebtRow {
  dealer_id: number;
  dealer_code: string;
  dealer_name: string;
  phone: string;
  province: string;
  region: string;
  tier_name: string;
  credit_limit_vnd: number;
  staff_name: string | null;
  total_invoiced: number;
  total_paid: number;
  current_debt: number;
  overdue_debt: number;
  bucket_current: number;
  bucket_1_30: number;
  bucket_31_60: number;
  bucket_61_90: number;
  bucket_over_90: number;
  limit_usage_pct: number;
  is_over_limit: boolean;
}

interface AgingResponse {
  summary: {
    totalReceivable: number;
    inTerm: number;
    overdue: number;
    b1_30: number;
    b31_60: number;
    b61_90: number;
    bOver90: number;
    overLimitCount: number;
  };
  agingChart: Array<{ bucket: string; amount: number; key: string }>;
  dealers: DealerDebtRow[];
}

interface ReconcileData {
  dealer: { dealer_code: string; name: string; address: string; phone: string; contact_name: string };
  company: typeof COMPANY_INFO;
  startDate: string;
  endDate: string;
  openingDebt: number;
  periodInvoicedSum: number;
  periodPaidSum: number;
  closingDebt: number;
  closingDebtWords: string;
  periodInvoices: Array<{ invoice_code: string; invoice_date: string; due_date: string; total_vnd: number; paid_vnd: number; remaining_vnd: number }>;
  periodPayments: Array<{ payment_code: string; payment_date: string; payment_method: string; amount_vnd: number; reference_no: string }>;
}

export function ReceivablesView({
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
  const [data, setData] = useState<AgingResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [region, setRegion] = useState('');
  const [staffId, setStaffId] = useState('');
  const [bucket, setBucket] = useState('');
  const [overLimitOnly, setOverLimitOnly] = useState(false);
  const [q, setQ] = useState('');

  // Payment modal
  const [payTarget, setPayTarget] = useState<DealerDebtRow | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<'Chuyển khoản' | 'Tiền mặt'>('Chuyển khoản');
  const [payDate, setPayDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [payRef, setPayRef] = useState('');
  const [payNote, setPayNote] = useState('');
  const [unpaidInvoices, setUnpaidInvoices] = useState<Array<{ id: number; invoice_code: string; due_date: string; remaining_vnd: number }>>([]);
  const [selectedInvIds, setSelectedInvIds] = useState<number[]>([]);

  // Debt reminder modal
  const [remindTarget, setRemindTarget] = useState<DealerDebtRow | null>(null);
  const [remindMsg, setRemindMsg] = useState('');
  const [promiseDate, setPromiseDate] = useState('');
  const [copied, setCopied] = useState(false);
  const [remindersLog, setRemindersLog] = useState<Array<{ id: number; dealer_name: string; channel: string; message_content: string; promise_to_pay_date: string | null; reminded_by: string; reminded_at: string }>>([]);

  // Reconciliation statement modal
  const [reconcileData, setReconcileData] = useState<ReconcileData | null>(null);

  const canRecordPayment = user.role_id === 'owner' || user.role_id === 'accountant' || user.role_id === 'sales_manager';

  function loadAging() {
    setLoading(true);
    const params = new URLSearchParams();
    if (region) params.set('region', region);
    if (staffId) params.set('staffId', staffId);
    if (bucket) params.set('bucket', bucket);
    if (overLimitOnly) params.set('overLimitOnly', '1');
    if (q.trim()) params.set('q', q.trim());

    apiFetch<AgingResponse>(`/api/debts/aging?${params.toString()}`)
      .then(setData)
      .catch((err) => notifyToast('error', err instanceof Error ? err.message : 'Lỗi tải dữ liệu công nợ.'))
      .finally(() => setLoading(false));
  }

  function loadReminders() {
    apiFetch<{ items: typeof remindersLog }>('/api/debts/reminders')
      .then((res) => setRemindersLog(res.items))
      .catch(() => {});
  }

  useEffect(() => {
    loadAging();
    loadReminders();
  }, [region, staffId, bucket, overLimitOnly]);

  useEffect(() => {
    const t = setTimeout(loadAging, 250);
    return () => clearTimeout(t);
  }, [q]);

  async function openPaymentModal(row: DealerDebtRow) {
    setPayTarget(row);
    setPayAmount(String(row.current_debt));
    setPayRef('');
    setPayNote('');
    setSelectedInvIds([]);
    try {
      const res = await apiFetch<{ items: Array<{ id: number; invoice_code: string; due_date: string; remaining_vnd: number }> }>(
        `/api/invoices?dealerId=${row.dealer_id}&pageSize=50`
      );
      setUnpaidInvoices(res.items.filter((i) => i.remaining_vnd > 0));
    } catch {
      setUnpaidInvoices([]);
    }
  }

  async function submitPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!payTarget) return;
    try {
      const res = await apiFetch<{ payment_code: string }>('/api/payments', {
        method: 'POST',
        body: JSON.stringify({
          dealer_id: payTarget.dealer_id,
          amount_vnd: Number(payAmount),
          payment_method: payMethod,
          payment_date: payDate,
          reference_no: payRef,
          note: payNote,
          invoice_ids: selectedInvIds.length > 0 ? selectedInvIds : undefined,
        }),
      });
      notifyToast('success', `Đã ghi nhận phiếu thu ${res.payment_code} (${formatVnd(Number(payAmount))}).`);
      setPayTarget(null);
      loadAging();
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : 'Không thể ghi nhận thanh toán.');
    }
  }

  function openReminderModal(row: DealerDebtRow) {
    setRemindTarget(row);
    setCopied(false);
    setPromiseDate(new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10));
    setRemindMsg(
      `Kính gửi Quý đại lý ${row.dealer_name}, LEDPRO (Công ty Hưng Thịnh Car Accessories) xin thông báo tổng công nợ hiện tại là ${formatVnd(row.current_debt)}${
        row.overdue_debt > 0 ? ` (trong đó nợ quá hạn ${formatVnd(row.overdue_debt)})` : ''
      }. Kính mong Quý đại lý sắp xếp thanh toán theo thỏa thuận. Trân trọng cảm ơn!`
    );
  }

  async function submitReminder(e: React.FormEvent) {
    e.preventDefault();
    if (!remindTarget) return;
    try {
      await apiFetch('/api/debts/reminders', {
        method: 'POST',
        body: JSON.stringify({
          dealer_id: remindTarget.dealer_id,
          channel: 'Zalo',
          message_content: remindMsg,
          promise_to_pay_date: promiseDate || null,
        }),
      });
      notifyToast('success', `Đã lưu lịch sử nhắc nợ cho ${remindTarget.dealer_name}.`);
      setRemindTarget(null);
      loadReminders();
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : 'Lỗi lưu nhắc nợ.');
    }
  }

  async function openReconcile(dealerId: number) {
    try {
      const res = await apiFetch<ReconcileData>(`/api/debts/reconcile/${dealerId}`);
      setReconcileData(res);
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : 'Không tạo được biên bản đối chiếu.');
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900" style={{ fontFamily: 'var(--font-display)' }}>
            Quản lý Công nợ &amp; Tuổi nợ
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Theo dõi nợ trong hạn, phân tuổi nợ quá hạn, hạn mức tín dụng và ghi nhận thu tiền
          </p>
        </div>
        {data && (
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void exportToExcel(
                data.dealers.map((d) => ({
                  'Mã ĐL': d.dealer_code,
                  'Tên đại lý': d.dealer_name,
                  Miền: d.region,
                  Tỉnh: d.province,
                  'Phụ trách': d.staff_name || '',
                  'Phát sinh': d.total_invoiced,
                  'Đã thu': d.total_paid,
                  'Còn nợ': d.current_debt,
                  'Trong hạn': d.bucket_current,
                  '1-30 ngày': d.bucket_1_30,
                  '31-60 ngày': d.bucket_31_60,
                  '61-90 ngày': d.bucket_61_90,
                  '> 90 ngày': d.bucket_over_90,
                  'Hạn mức': d.credit_limit_vnd,
                })),
                'CongNo_LEDPRO',
                `LEDPRO_CongNo_${new Date().toISOString().slice(0, 10)}`,
                'Công nợ'
              )
            }
          >
            <Download className="w-3.5 h-3.5" />
            Xuất Excel
          </Button>
        )}
      </div>

      {loading || !data ? (
        <SkeletonRows rows={8} cols={6} />
      ) : (
        <>
          {/* Summary KPIs + Aging Chart */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="grid grid-cols-2 gap-3">
              <Card padding="p-4">
                <div className="text-xs text-slate-500">Tổng phải thu</div>
                <div className="text-xl font-bold text-slate-900 tabular-nums mt-1">{formatShortVnd(data.summary.totalReceivable)}</div>
                <div className="text-xs text-slate-400 mt-1 tabular-nums">{data.dealers.length} đại lý đang có dư nợ</div>
              </Card>
              <Card padding="p-4">
                <div className="text-xs text-slate-500">Trong hạn</div>
                <div className="text-xl font-bold text-emerald-700 tabular-nums mt-1">{formatShortVnd(data.summary.inTerm)}</div>
                <div className="text-xs text-slate-400 mt-1">Chưa đến hạn thanh toán</div>
              </Card>
              <Card padding="p-4">
                <div className="text-xs text-slate-500">Nợ quá hạn</div>
                <div className="text-xl font-bold text-red-600 tabular-nums mt-1">{formatShortVnd(data.summary.overdue)}</div>
                <div className="text-xs text-red-600 mt-1">Cần ưu tiên thu hồi</div>
              </Card>
              <Card padding="p-4">
                <div className="text-xs text-slate-500">Vượt hạn mức</div>
                <div className="text-xl font-bold text-amber-700 tabular-nums mt-1">{data.summary.overLimitCount} đại lý</div>
                <button
                  onClick={() => setOverLimitOnly(!overLimitOnly)}
                  className="text-xs font-medium text-[#1E6BFF] hover:underline mt-1 cursor-pointer"
                >
                  {overLimitOnly ? 'Hiện tất cả' : 'Lọc đại lý vượt hạn mức'}
                </button>
              </Card>
            </div>

            <Card className="lg:col-span-2" padding="p-4">
              <div className="flex items-center justify-between mb-2">
                <h2 className="text-sm font-semibold text-slate-900">Biểu đồ phân tuổi nợ</h2>
                <span className="text-xs text-slate-500">Tính theo ngày đến hạn trên hóa đơn</span>
              </div>
              <div className="h-[190px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.agingChart}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis dataKey="bucket" tick={{ fontSize: 12 }} />
                    <YAxis tickFormatter={(v) => formatShortVnd(Number(v))} tick={{ fontSize: 11 }} width={58} />
                    <Tooltip formatter={(v: unknown) => [formatVnd(Number(v)), 'Số tiền']} />
                    <Bar dataKey="amount" fill="#1E6BFF" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>

          {/* Filters */}
          <Card padding="p-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              <div className="relative lg:col-span-2">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Tìm mã hoặc tên đại lý..."
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <select value={region} onChange={(e) => setRegion(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
                <option value="">Tất cả 3 miền</option>
                <option value="Nam">Miền Nam</option>
                <option value="Trung">Miền Trung</option>
                <option value="Bắc">Miền Bắc</option>
              </select>
              {user.role_id !== 'sales_rep' && (
                <select value={staffId} onChange={(e) => setStaffId(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
                  <option value="">Tất cả nhân viên</option>
                  {meta.staff.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              )}
              <select value={bucket} onChange={(e) => setBucket(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
                <option value="">Tất cả nhóm tuổi nợ</option>
                <option value="current">Trong hạn</option>
                <option value="1_30">Quá hạn 1–30 ngày</option>
                <option value="31_60">Quá hạn 31–60 ngày</option>
                <option value="61_90">Quá hạn 61–90 ngày</option>
                <option value="over_90">Quá hạn &gt; 90 ngày</option>
              </select>
            </div>
          </Card>

          {/* Table */}
          {data.dealers.length === 0 ? (
            <EmptyState title="Không có đại lý còn công nợ khớp bộ lọc" description="Thử chọn bộ lọc khác hoặc xem tất cả đại lý." />
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="p-3 text-left font-semibold">Đại lý</th>
                    <th className="p-3 text-left font-semibold">Miền / Phụ trách</th>
                    <th className="p-3 text-right font-semibold">Phát sinh</th>
                    <th className="p-3 text-right font-semibold">Đã thu</th>
                    <th className="p-3 text-right font-semibold">Còn nợ</th>
                    <th className="p-3 text-right font-semibold">Quá hạn</th>
                    <th className="p-3 text-right font-semibold">Hạn mức (% dùng)</th>
                    <th className="p-3 text-right font-semibold">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.dealers.map((d) => (
                    <tr key={d.dealer_id} className={d.is_over_limit ? 'bg-red-50/40' : 'hover:bg-slate-50'}>
                      <td className="p-3">
                        <button
                          onClick={() => onOpenDealer(d.dealer_id)}
                          className="font-semibold text-slate-900 hover:text-[#1E6BFF] text-left cursor-pointer"
                        >
                          {d.dealer_name}
                        </button>
                        <div className="text-slate-500">{d.dealer_code} · {d.province}</div>
                      </td>
                      <td className="p-3">
                        <div className="flex items-center gap-1.5">
                          <RegionBadge region={d.region} />
                        </div>
                        <div className="text-slate-500 mt-1">{d.staff_name || '—'}</div>
                      </td>
                      <td className="p-3 text-right tabular-nums text-slate-700">{formatShortVnd(d.total_invoiced)}</td>
                      <td className="p-3 text-right tabular-nums text-emerald-700">{formatShortVnd(d.total_paid)}</td>
                      <td className="p-3 text-right tabular-nums font-bold text-slate-900">{formatVnd(d.current_debt)}</td>
                      <td className="p-3 text-right tabular-nums font-semibold text-red-600">
                        {d.overdue_debt > 0 ? formatVnd(d.overdue_debt) : '0 ₫'}
                      </td>
                      <td className="p-3 text-right tabular-nums">
                        <div>{formatShortVnd(d.credit_limit_vnd)}</div>
                        <Badge tone={d.is_over_limit ? 'red' : d.limit_usage_pct >= 80 ? 'amber' : 'neutral'}>
                          {d.limit_usage_pct}%
                        </Badge>
                      </td>
                      <td className="p-3 text-right whitespace-nowrap space-x-1">
                        {canRecordPayment && (
                          <Button size="sm" onClick={() => void openPaymentModal(d)}>
                            <CreditCard className="w-3 h-3" />
                            Thu tiền
                          </Button>
                        )}
                        <Button size="sm" variant="outline" onClick={() => openReminderModal(d)}>
                          <BellRing className="w-3 h-3" />
                          Nhắc nợ
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => void openReconcile(d.dealer_id)} title="Biên bản đối chiếu công nợ">
                          <FileSpreadsheet className="w-3.5 h-3.5" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Reminder Log */}
          {remindersLog.length > 0 && (
            <Card padding="p-4">
              <h3 className="text-sm font-semibold text-slate-900 mb-2">Nhật ký nhắc nợ gần đây</h3>
              <div className="divide-y divide-slate-100 text-xs max-h-52 overflow-y-auto">
                {remindersLog.slice(0, 10).map((r) => (
                  <div key={r.id} className="py-2 flex flex-wrap justify-between gap-2">
                    <div>
                      <strong className="text-slate-900">{r.dealer_name}</strong> ({r.channel}) — {r.message_content}
                      {r.promise_to_pay_date && (
                        <span className="ml-2 text-[#1E6BFF] font-medium">Hẹn trả: {formatDateVi(r.promise_to_pay_date)}</span>
                      )}
                    </div>
                    <span className="text-slate-400 tabular-nums">{r.reminded_by} · {formatDateTimeVi(r.reminded_at)}</span>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </>
      )}

      {/* Record Payment Modal */}
      <Modal open={Boolean(payTarget)} onClose={() => setPayTarget(null)} title={`Ghi nhận thanh toán: ${payTarget?.dealer_name || ''}`} maxWidth="max-w-xl">
        <form onSubmit={submitPayment} className="space-y-4 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Số tiền thu (VNĐ) *</label>
              <input
                type="number"
                required
                min={1000}
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg tabular-nums font-semibold"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Hình thức thanh toán</label>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value as typeof payMethod)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="Chuyển khoản">Chuyển khoản ngân hàng</option>
                <option value="Tiền mặt">Tiền mặt</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Ngày thanh toán</label>
              <input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Mã giao dịch / Chứng từ</label>
              <input type="text" value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder="VD: FT26123456" className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
            </div>
          </div>

          {unpaidInvoices.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-slate-700">Chọn hóa đơn đối trừ (mặc định trừ từ hóa đơn cũ nhất):</div>
              <div className="max-h-36 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs">
                {unpaidInvoices.map((inv) => (
                  <label key={inv.id} className="flex items-center justify-between px-3 py-2 hover:bg-slate-50 cursor-pointer">
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={selectedInvIds.includes(inv.id)}
                        onChange={(e) => {
                          if (e.target.checked) setSelectedInvIds((p) => [...p, inv.id]);
                          else setSelectedInvIds((p) => p.filter((x) => x !== inv.id));
                        }}
                      />
                      <span className="font-mono font-semibold">{inv.invoice_code}</span>
                      <span className="text-slate-400">Hạn {formatDateVi(inv.due_date)}</span>
                    </span>
                    <span className="font-semibold text-red-600 tabular-nums">{formatVnd(inv.remaining_vnd)}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Ghi chú</label>
            <input type="text" value={payNote} onChange={(e) => setPayNote(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setPayTarget(null)}>Hủy</Button>
            <Button type="submit">Xác nhận thu tiền</Button>
          </div>
        </form>
      </Modal>

      {/* Debt Reminder Modal */}
      <Modal open={Boolean(remindTarget)} onClose={() => setRemindTarget(null)} title={`Nhắc nợ: ${remindTarget?.dealer_name || ''}`}>
        <form onSubmit={submitReminder} className="space-y-4 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Mẫu tin nhắn nhắc nợ (tiếng Việt)</label>
            <textarea
              rows={4}
              required
              value={remindMsg}
              onChange={(e) => setRemindMsg(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                void navigator.clipboard.writeText(remindMsg);
                setCopied(true);
              }}
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Đã sao chép' : 'Sao chép nội dung'}
            </Button>
            {remindTarget && getZaloUrl(remindTarget.phone) && (
              <a
                href={getZaloUrl(remindTarget.phone)!}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                Mở Zalo đại lý
              </a>
            )}
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Ngày đại lý hẹn thanh toán</label>
            <input type="date" value={promiseDate} onChange={(e) => setPromiseDate(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setRemindTarget(null)}>Đóng</Button>
            <Button type="submit">Lưu nhật ký nhắc nợ</Button>
          </div>
        </form>
      </Modal>

      {/* Reconciliation Print Modal */}
      <Modal open={Boolean(reconcileData)} onClose={() => setReconcileData(null)} title="Biên bản đối chiếu công nợ" maxWidth="max-w-3xl">
        {reconcileData && (
          <div className="space-y-4">
            <div className="no-print flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setReconcileData(null)}>Đóng</Button>
              <Button size="sm" onClick={() => window.print()}>
                <Printer className="w-3.5 h-3.5" />
                In biên bản đối chiếu
              </Button>
            </div>
            <div className="print-container bg-white border border-slate-300 rounded-lg p-6 space-y-4 text-xs">
              <div className="flex justify-between items-start border-b border-slate-300 pb-3">
                <div>
                  <LedproLogo darkBg={false} compact />
                  <div className="font-bold mt-1">{COMPANY_INFO.legalName}</div>
                  <div>{COMPANY_INFO.headOffice}</div>
                </div>
                <div className="text-right">
                  <div className="text-base font-bold">BIÊN BẢN ĐỐI CHIẾU CÔNG NỢ</div>
                  <div>Kỳ: {formatDateVi(reconcileData.startDate)} – {formatDateVi(reconcileData.endDate)}</div>
                </div>
              </div>
              <div>
                <div><strong>Bên B (Đại lý):</strong> {reconcileData.dealer.name} ({reconcileData.dealer.dealer_code})</div>
                <div><strong>Địa chỉ:</strong> {reconcileData.dealer.address} · <strong>SĐT:</strong> {reconcileData.dealer.phone}</div>
              </div>
              <div className="grid grid-cols-4 gap-2 bg-slate-50 p-3 rounded border border-slate-200 tabular-nums">
                <div><div className="text-slate-500">Nợ đầu kỳ</div><strong>{formatVnd(reconcileData.openingDebt)}</strong></div>
                <div><div className="text-slate-500">Phát sinh tăng</div><strong>{formatVnd(reconcileData.periodInvoicedSum)}</strong></div>
                <div><div className="text-slate-500">Đã thanh toán</div><strong className="text-emerald-700">{formatVnd(reconcileData.periodPaidSum)}</strong></div>
                <div><div className="text-slate-500">Còn nợ cuối kỳ</div><strong className="text-red-600">{formatVnd(reconcileData.closingDebt)}</strong></div>
              </div>
              <div className="italic">Bằng chữ: <strong>{reconcileData.closingDebtWords}</strong></div>

              <div className="font-semibold">Chi tiết hóa đơn phát sinh trong kỳ ({reconcileData.periodInvoices.length}):</div>
              <table className="w-full border border-slate-300">
                <thead className="bg-slate-100">
                  <tr>
                    <th className="p-1.5 border border-slate-300 text-left">Số HĐ</th>
                    <th className="p-1.5 border border-slate-300 text-left">Ngày HĐ</th>
                    <th className="p-1.5 border border-slate-300 text-right">Tổng tiền</th>
                    <th className="p-1.5 border border-slate-300 text-right">Đã thu</th>
                    <th className="p-1.5 border border-slate-300 text-right">Còn lại</th>
                  </tr>
                </thead>
                <tbody>
                  {reconcileData.periodInvoices.map((pi) => (
                    <tr key={pi.invoice_code}>
                      <td className="p-1.5 border border-slate-300 font-mono">{pi.invoice_code}</td>
                      <td className="p-1.5 border border-slate-300 tabular-nums">{formatDateVi(pi.invoice_date)}</td>
                      <td className="p-1.5 border border-slate-300 text-right tabular-nums">{formatVnd(pi.total_vnd)}</td>
                      <td className="p-1.5 border border-slate-300 text-right tabular-nums">{formatVnd(pi.paid_vnd)}</td>
                      <td className="p-1.5 border border-slate-300 text-right tabular-nums">{formatVnd(pi.remaining_vnd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="grid grid-cols-2 gap-6 pt-6 text-center">
                <div><strong>ĐẠI DIỆN BÊN A (LEDPRO)</strong><div className="text-slate-400 mt-10">(Ký, đóng dấu)</div></div>
                <div><strong>ĐẠI DIỆN BÊN B (ĐẠI LÝ)</strong><div className="text-slate-400 mt-10">(Ký, ghi rõ họ tên)</div></div>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
