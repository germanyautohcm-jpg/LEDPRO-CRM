import React, { useEffect, useState } from 'react';
import { Download, FileCheck2, Info, Printer, Search } from 'lucide-react';
import { apiFetch, type AuthUser } from '../lib/api';
import { exportToExcel } from '../lib/excel';
import { COMPANY_INFO, formatDateVi, formatVnd } from '../lib/format';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  LedproLogo,
  Modal,
  Pagination,
  SkeletonRows,
  StatusBadge,
} from './ui';

interface InvoiceRow {
  id: number;
  invoice_code: string;
  order_id: number;
  order_code: string;
  dealer_id: number;
  dealer_code: string;
  dealer_name: string;
  dealer_province: string;
  staff_name: string | null;
  invoice_date: string;
  due_date: string;
  subtotal_vnd: number;
  vat_rate: number;
  vat_amount_vnd: number;
  total_vnd: number;
  paid_vnd: number;
  remaining_vnd: number;
  status: string;
  effective_status: string;
}

interface InvoiceDetailResponse {
  invoice: InvoiceRow & {
    dealer_address: string;
    dealer_phone: string;
    contact_name: string;
    delivery_method: string;
    amount_in_words: string;
  };
  items: Array<{ id: number; sku: string; description: string; quantity: number; unit_price_vnd: number; line_total_vnd: number }>;
  allocations: Array<{ allocated_vnd: number; payment_code: string; payment_date: string; payment_method: string; reference_no: string }>;
  company: typeof COMPANY_INFO & { taxCode?: string };
}

export function InvoicesView({
  user,
  selectedInvoiceId,
  onSelectInvoice,
  notifyToast,
}: {
  user: AuthUser;
  selectedInvoiceId: number | null;
  onSelectInvoice: (id: number | null) => void;
  notifyToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [items, setItems] = useState<InvoiceRow[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);

  const [detail, setDetail] = useState<InvoiceDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  function loadInvoices(p = page) {
    setLoading(true);
    const params = new URLSearchParams({ page: String(p), pageSize: '20' });
    if (status) params.set('status', status);
    if (q.trim()) params.set('q', q.trim());
    apiFetch<{ items: InvoiceRow[]; total: number; totalPages: number }>(`/api/invoices?${params.toString()}`)
      .then((res) => {
        setItems(res.items);
        setTotal(res.total);
        setTotalPages(res.totalPages);
      })
      .catch((err) => notifyToast('error', err instanceof Error ? err.message : 'Lỗi tải danh sách hóa đơn.'))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    loadInvoices(page);
  }, [page, status]);

  useEffect(() => {
    const t = setTimeout(() => {
      if (page !== 1) setPage(1);
      else loadInvoices(1);
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    if (!selectedInvoiceId) {
      setDetail(null);
      return;
    }
    setDetailLoading(true);
    apiFetch<InvoiceDetailResponse>(`/api/invoices/${selectedInvoiceId}`)
      .then(setDetail)
      .catch((err) => {
        notifyToast('error', err instanceof Error ? err.message : 'Không tải được hóa đơn.');
        onSelectInvoice(null);
      })
      .finally(() => setDetailLoading(false));
  }, [selectedInvoiceId]);

  async function updateStatus(invId: number, nextStatus: 'Đã phát hành' | 'Đã hủy') {
    try {
      await apiFetch(`/api/invoices/${invId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      notifyToast('success', `Đã chuyển hóa đơn sang "${nextStatus}".`);
      loadInvoices(page);
      if (selectedInvoiceId === invId) {
        const ref = await apiFetch<InvoiceDetailResponse>(`/api/invoices/${invId}`);
        setDetail(ref);
      }
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : 'Không thể cập nhật hóa đơn.');
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900" style={{ fontFamily: 'var(--font-display)' }}>
            Hóa đơn bán hàng ({total.toLocaleString('vi-VN')})
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Phát hành từ đơn hàng đã xuất kho chỉ với 1 chạm, xem trước bản in chuẩn Việt Nam và theo dõi thanh toán
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void exportToExcel(
                items.map((i) => ({
                  'Số hóa đơn': i.invoice_code,
                  'Mã đơn hàng': i.order_code,
                  'Ngày lập': formatDateVi(i.invoice_date),
                  'Hạn thanh toán': formatDateVi(i.due_date),
                  'Đại lý': i.dealer_name,
                  'Trước VAT': i.subtotal_vnd,
                  VAT: i.vat_amount_vnd,
                  'Tổng cộng': i.total_vnd,
                  'Đã thu': i.paid_vnd,
                  'Còn nợ': i.remaining_vnd,
                  'Trạng thái': i.effective_status,
                })),
                'HoaDon_LEDPRO',
                `LEDPRO_HoaDon_${new Date().toISOString().slice(0, 10)}`,
                'Hóa đơn'
              )
            }
          >
            <Download className="w-3.5 h-3.5" />
            Xuất Excel
          </Button>
        </div>
      </div>

      {/* E-invoice Future Phase Notice */}
      <div className="p-3.5 rounded-xl bg-slate-100 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
        <div className="flex items-center gap-2">
          <Info className="w-4 h-4 text-[#1E6BFF] shrink-0" />
          <span>
            <strong>Kết nối hóa đơn điện tử (VNPT / Viettel / MISA):</strong> Sẽ tích hợp ở giai đoạn sau. Hiện hỗ trợ xuất phiếu bán hàng và bản in PDF đầy đủ.
          </span>
        </div>
        <Badge tone="neutral">Sắp ra mắt</Badge>
      </div>

      {/* Filter Bar */}
      <Card padding="p-3.5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Tìm số hóa đơn (INV-...), mã đơn hoặc tên đại lý..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <select
            value={status}
            onChange={(e) => { setStatus(e.target.value); setPage(1); }}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="">Tất cả trạng thái</option>
            <option value="Nháp">Nháp</option>
            <option value="Đã phát hành">Đã phát hành</option>
            <option value="Đã thanh toán">Đã thanh toán</option>
            <option value="Quá hạn">Quá hạn</option>
            <option value="Đã hủy">Đã hủy</option>
          </select>
        </div>
      </Card>

      {loading ? (
        <SkeletonRows rows={8} cols={7} />
      ) : items.length === 0 ? (
        <EmptyState title="Chưa có hóa đơn phù hợp" description="Hãy tạo hóa đơn trực tiếp từ chi tiết đơn hàng đã xuất kho." />
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="p-3 text-left font-semibold">Số hóa đơn</th>
                  <th className="p-3 text-left font-semibold">Đơn hàng</th>
                  <th className="p-3 text-left font-semibold">Đại lý</th>
                  <th className="p-3 text-left font-semibold">Ngày HĐ / Hạn TT</th>
                  <th className="p-3 text-right font-semibold">Tổng tiền</th>
                  <th className="p-3 text-right font-semibold">Đã thu</th>
                  <th className="p-3 text-right font-semibold">Còn lại</th>
                  <th className="p-3 text-left font-semibold">Trạng thái</th>
                  <th className="p-3 text-right font-semibold">In / Xem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((inv) => (
                  <tr key={inv.id} className="hover:bg-slate-50">
                    <td className="p-3 font-mono text-xs font-semibold text-[#1E6BFF]">{inv.invoice_code}</td>
                    <td className="p-3 font-mono text-xs text-slate-600">{inv.order_code}</td>
                    <td className="p-3">
                      <div className="font-medium text-slate-900">{inv.dealer_name}</div>
                      <div className="text-xs text-slate-500">{inv.dealer_code} · {inv.dealer_province}</div>
                    </td>
                    <td className="p-3 text-xs tabular-nums">
                      <div>{formatDateVi(inv.invoice_date)}</div>
                      <div className="text-slate-500">Hạn: {formatDateVi(inv.due_date)}</div>
                    </td>
                    <td className="p-3 text-right tabular-nums font-semibold">{formatVnd(inv.total_vnd)}</td>
                    <td className="p-3 text-right tabular-nums text-emerald-700">{formatVnd(inv.paid_vnd)}</td>
                    <td className="p-3 text-right tabular-nums font-medium text-red-600">
                      {inv.remaining_vnd > 0 ? formatVnd(inv.remaining_vnd) : '0 ₫'}
                    </td>
                    <td className="p-3"><StatusBadge status={inv.effective_status} /></td>
                    <td className="p-3 text-right">
                      <Button variant="outline" size="sm" onClick={() => onSelectInvoice(inv.id)}>
                        <Printer className="w-3.5 h-3.5" />
                        Xem &amp; In
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} totalPages={totalPages} total={total} pageSize={20} onPageChange={setPage} />
        </div>
      )}

      {/* Invoice Print Preview Modal */}
      <Modal
        open={Boolean(selectedInvoiceId)}
        onClose={() => onSelectInvoice(null)}
        title={detail ? `Hóa đơn ${detail.invoice.invoice_code}` : 'Xem trước hóa đơn'}
        maxWidth="max-w-3xl"
      >
        {detailLoading || !detail ? (
          <SkeletonRows rows={6} cols={4} />
        ) : (
          <div className="space-y-5">
            <div className="no-print flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <StatusBadge status={detail.invoice.effective_status} />
                <span className="text-xs text-slate-500">Đơn hàng gốc: {detail.invoice.order_code}</span>
              </div>
              <div className="flex items-center gap-2">
                {(user.role_id === 'owner' || user.role_id === 'accountant') && detail.invoice.status === 'Nháp' && (
                  <Button size="sm" variant="outline" onClick={() => void updateStatus(detail.invoice.id, 'Đã phát hành')}>
                    <FileCheck2 className="w-3.5 h-3.5" />
                    Phát hành
                  </Button>
                )}
                <Button size="sm" onClick={() => window.print()}>
                  <Printer className="w-3.5 h-3.5" />
                  In / Tải PDF
                </Button>
              </div>
            </div>

            {/* Formal Vietnamese Sales Invoice Layout */}
            <div className="print-container bg-white border border-slate-300 rounded-lg p-6 space-y-5 text-xs text-slate-900">
              <div className="flex justify-between items-start gap-4 border-b border-slate-300 pb-4">
                <div className="space-y-1">
                  <LedproLogo darkBg={false} logoUrl={detail.company.logoUrl || COMPANY_INFO.logoUrl} />
                  <div className="font-bold text-sm mt-2">{detail.company.legalName || COMPANY_INFO.legalName}</div>
                  <div>Mã số thuế: <span className="font-mono">{detail.company.taxCode || '0317894512'}</span></div>
                  <div>Trụ sở: {detail.company.headOffice || COMPANY_INFO.headOffice}</div>
                  <div>Chi nhánh: {detail.company.branchOffice || COMPANY_INFO.branchOffice}</div>
                  <div>Hotline: {detail.company.hotline || COMPANY_INFO.hotline} · Website: {detail.company.website || COMPANY_INFO.website}</div>
                </div>
                <div className="text-right shrink-0 space-y-1">
                  <div className="text-lg font-bold text-[#0B1933]">HÓA ĐƠN BÁN HÀNG</div>
                  <div>Số: <strong className="font-mono text-sm">{detail.invoice.invoice_code}</strong></div>
                  <div>Ngày lập: <span className="tabular-nums">{formatDateVi(detail.invoice.invoice_date)}</span></div>
                  <div>Hạn thanh toán: <span className="tabular-nums font-semibold">{formatDateVi(detail.invoice.due_date)}</span></div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-3 rounded border border-slate-200">
                <div>
                  <div><strong>Đơn vị mua hàng:</strong> {detail.invoice.dealer_name}</div>
                  <div><strong>Mã đại lý:</strong> {detail.invoice.dealer_code}</div>
                  <div><strong>Người nhận:</strong> {detail.invoice.contact_name || 'Chưa cập nhật'}</div>
                </div>
                <div>
                  <div><strong>Điện thoại:</strong> {detail.invoice.dealer_phone || 'Chưa cập nhật'}</div>
                  <div><strong>Địa chỉ:</strong> {detail.invoice.dealer_address || detail.invoice.dealer_province}</div>
                  <div><strong>Nhân viên phụ trách:</strong> {detail.invoice.staff_name || '—'}</div>
                </div>
              </div>

              <table className="w-full border-collapse border border-slate-300">
                <thead className="bg-slate-100">
                  <tr>
                    <th className="p-2 border border-slate-300 text-center w-10">STT</th>
                    <th className="p-2 border border-slate-300 text-left">Mã SKU</th>
                    <th className="p-2 border border-slate-300 text-left">Tên hàng hóa / Quy cách</th>
                    <th className="p-2 border border-slate-300 text-right">SL</th>
                    <th className="p-2 border border-slate-300 text-right">Đơn giá</th>
                    <th className="p-2 border border-slate-300 text-right">Thành tiền</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.items.map((it, idx) => (
                    <tr key={it.id}>
                      <td className="p-2 border border-slate-300 text-center">{idx + 1}</td>
                      <td className="p-2 border border-slate-300 font-mono">{it.sku}</td>
                      <td className="p-2 border border-slate-300">{it.description}</td>
                      <td className="p-2 border border-slate-300 text-right tabular-nums">{it.quantity}</td>
                      <td className="p-2 border border-slate-300 text-right tabular-nums">{formatVnd(it.unit_price_vnd)}</td>
                      <td className="p-2 border border-slate-300 text-right tabular-nums font-medium">{formatVnd(it.line_total_vnd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="space-y-1.5 text-right">
                <div>Cộng tiền hàng (chưa VAT): <strong className="tabular-nums">{formatVnd(detail.invoice.subtotal_vnd)}</strong></div>
                <div>Thuế suất GTGT ({detail.invoice.vat_rate}%): <strong className="tabular-nums">{formatVnd(detail.invoice.vat_amount_vnd)}</strong></div>
                <div className="text-sm font-bold text-[#0B1933]">
                  Tổng cộng tiền thanh toán: <span className="tabular-nums">{formatVnd(detail.invoice.total_vnd)}</span>
                </div>
                <div className="italic text-slate-700">
                  Bằng chữ: <strong>{detail.invoice.amount_in_words}</strong>
                </div>
              </div>

              {detail.allocations.length > 0 && (
                <div className="pt-3 border-t border-slate-200">
                  <div className="font-semibold mb-1">Lịch sử thanh toán đã đối trừ:</div>
                  {detail.allocations.map((a, idx) => (
                    <div key={idx} className="flex justify-between text-slate-600">
                      <span>{a.payment_code} · {formatDateVi(a.payment_date)} · {a.payment_method} {a.reference_no}</span>
                      <span className="font-semibold text-emerald-700 tabular-nums">{formatVnd(a.allocated_vnd)}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-3 gap-4 pt-6 text-center">
                <div>
                  <div className="font-semibold">Người mua hàng</div>
                  <div className="text-slate-400 mt-10">(Ký, ghi rõ họ tên)</div>
                </div>
                <div>
                  <div className="font-semibold">Người lập phiếu</div>
                  <div className="text-slate-400 mt-10">(Ký, ghi rõ họ tên)</div>
                </div>
                <div>
                  <div className="font-semibold">Thủ trưởng đơn vị</div>
                  <div className="text-slate-400 mt-10">(Ký, đóng dấu)</div>
                </div>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
