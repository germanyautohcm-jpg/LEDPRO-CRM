import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FilePlus2,
  Kanban,
  List,
  Plus,
  Printer,
  Search,
  Trash2,
} from 'lucide-react';
import { apiFetch, type AuthUser } from '../lib/api';
import { exportToExcel } from '../lib/excel';
import { COMPANY_INFO, formatDateTimeVi, formatDateVi, formatShortVnd, formatVnd } from '../lib/format';
import {
  Badge,
  Button,
  Card,
  ConfirmModal,
  Drawer,
  EmptyState,
  LedproLogo,
  Modal,
  Pagination,
  RegionBadge,
  SkeletonRows,
  StatusBadge,
} from './ui';

interface MetaData {
  warehouses: Array<{ id: number; code: string; name: string; address: string }>;
  products: Array<{ id: number; sku: string; name: string; category: string; list_price_vnd: number; tech_highlights: string }>;
  provinceRegions: Array<{ province: string; region: string }>;
  staff: Array<{ id: number; name: string }>;
}

interface OrderRow {
  id: number;
  order_code: string;
  dealer_id: number;
  dealer_code: string;
  dealer_name: string;
  dealer_phone: string;
  dealer_province: string;
  dealer_region: string;
  staff_name: string | null;
  warehouse_id: number;
  warehouse_name: string;
  order_date: string;
  expected_delivery_date: string;
  delivered_date: string | null;
  status: string;
  approval_required: number;
  approval_reason: string;
  delivery_method: string;
  tracking_code: string;
  total_before_vat_vnd: number;
  vat_amount_vnd: number;
  total_after_vat_vnd: number;
  invoice_id: number | null;
  invoice_code: string | null;
  age_days: number;
}

interface OrderDetailResponse {
  order: OrderRow & {
    dealer_address: string;
    tier_name: string;
    discount_pct: number;
    effective_credit_limit: number;
    warehouse_address: string;
    notes: string;
    cancel_reason: string;
    approved_by: string | null;
    subtotal_before_vat_vnd: number;
    discount_vnd: number;
    vat_rate: number;
  };
  items: Array<{
    id: number;
    product_id: number;
    sku: string;
    product_name: string;
    category: string;
    quantity: number;
    delivered_quantity: number;
    list_price_vnd: number;
    discount_pct: number;
    unit_price_vnd: number;
    price_overridden: number;
    line_total_vnd: number;
  }>;
  history: Array<{ id: number; from_status: string; to_status: string; changed_by: string; note: string; changed_at: string }>;
  delivery: { delivery_code: string; shipped_at: string | null; received_at: string | null } | null;
  invoice: { id: number; invoice_code: string; status: string } | null;
}

interface DealerSearchChoice {
  id: number;
  dealer_code: string;
  name: string;
  province: string;
  tier_name: string;
  discount_pct: number;
  effective_credit_limit: number;
  current_debt: number | null;
}

const KANBAN_COLUMNS = [
  'Báo giá',
  'Chờ duyệt',
  'Đã xác nhận',
  'Đang chuẩn bị hàng',
  'Đã xuất kho',
  'Đang giao',
  'Đại lý đã nhận',
  'Đã thanh toán / Còn nợ',
];

export function OrdersView({
  user,
  meta,
  selectedOrderId,
  onSelectOrder,
  preselectedDealerId,
  onClearPreselectedDealer,
  onOpenInvoice,
  notifyToast,
}: {
  user: AuthUser;
  meta: MetaData;
  selectedOrderId: number | null;
  onSelectOrder: (id: number | null) => void;
  preselectedDealerId: number | null;
  onClearPreselectedDealer: () => void;
  onOpenInvoice: (invoiceId: number) => void;
  notifyToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [viewMode, setViewMode] = useState<'table' | 'kanban'>('kanban');
  const [quickTab, setQuickTab] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [regionFilter, setRegionFilter] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);

  const [items, setItems] = useState<OrderRow[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [quickCounts, setQuickCounts] = useState({ waiting_pickup: 0, shipped_unconfirmed: 0, late_3_days: 0, waiting_approval: 0 });
  const [loading, setLoading] = useState(true);

  // Order Detail Drawer
  const [detail, setDetail] = useState<OrderDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [printDeliveryOpen, setPrintDeliveryOpen] = useState(false);

  // Confirm Cancel Modal
  const [cancelOrderTarget, setCancelOrderTarget] = useState<{ id: number; order_code: string } | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  // Confirm Received Modal
  const [receiveModalOpen, setReceiveModalOpen] = useState(false);
  const [receiveDate, setReceiveDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [receiveNote, setReceiveNote] = useState('Đại lý đã kiểm tra và nhận đủ hàng nguyên đai kiện.');

  // Create Order Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [dealerQuery, setDealerQuery] = useState('');
  const [dealerChoices, setDealerChoices] = useState<DealerSearchChoice[]>([]);
  const [chosenDealer, setChosenDealer] = useState<DealerSearchChoice | null>(null);
  const [warehouseId, setWarehouseId] = useState<number>(meta.warehouses[0]?.id || 1);
  const [deliveryMethod, setDeliveryMethod] = useState<'Giao hàng' | 'Chuyển xe' | 'Đại lý tự lấy'>('Giao hàng');
  const [trackingCode, setTrackingCode] = useState('');
  const [orderNotes, setOrderNotes] = useState('');
  const [isQuote, setIsQuote] = useState(false);
  const [stockMap, setStockMap] = useState<Record<number, number>>({});
  const [orderLines, setOrderLines] = useState<Array<{ product_id: number; quantity: number; unit_price_vnd: number }>>([]);
  const [submittingOrder, setSubmittingOrder] = useState(false);

  const canCreateOrder = user.role_id === 'owner' || user.role_id === 'sales_manager' || user.role_id === 'sales_rep';
  const canOverridePrice = user.role_id === 'owner' || user.role_id === 'sales_manager';
  const canIssueInvoice = user.role_id === 'owner' || user.role_id === 'accountant' || user.role_id === 'sales_manager';

  function loadOrders(targetPage = page) {
    setLoading(true);
    const params = new URLSearchParams({
      view: viewMode,
      page: String(targetPage),
      pageSize: '20',
    });
    if (quickTab) params.set('quickTab', quickTab);
    if (statusFilter) params.set('status', statusFilter);
    if (regionFilter) params.set('region', regionFilter);
    if (q.trim()) params.set('q', q.trim());

    apiFetch<{ items: OrderRow[]; total: number; totalPages: number; quickCounts: typeof quickCounts }>(`/api/orders?${params.toString()}`)
      .then((res) => {
        setItems(res.items);
        setTotal(res.total);
        setTotalPages(res.totalPages);
        if (res.quickCounts) setQuickCounts(res.quickCounts);
      })
      .catch((err) => notifyToast('error', err instanceof Error ? err.message : 'Lỗi tải danh sách đơn hàng.'))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    loadOrders(page);
  }, [viewMode, quickTab, statusFilter, regionFilter, page]);

  useEffect(() => {
    const t = setTimeout(() => {
      if (page !== 1) setPage(1);
      else loadOrders(1);
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    if (!selectedOrderId) {
      setDetail(null);
      return;
    }
    setDetailLoading(true);
    apiFetch<OrderDetailResponse>(`/api/orders/${selectedOrderId}`)
      .then(setDetail)
      .catch((err) => {
        notifyToast('error', err instanceof Error ? err.message : 'Không tải được chi tiết đơn hàng.');
        onSelectOrder(null);
      })
      .finally(() => setDetailLoading(false));
  }, [selectedOrderId]);

  // Preselected dealer from DealersView
  useEffect(() => {
    if (preselectedDealerId) {
      apiFetch<{ dealer: DealerSearchChoice }>(`/api/dealers/${preselectedDealerId}`)
        .then((res) => {
          openCreateOrderModal(res.dealer);
          onClearPreselectedDealer();
        })
        .catch(() => onClearPreselectedDealer());
    }
  }, [preselectedDealerId]);

  // Stock lookup when warehouse changes in Create Order Modal
  useEffect(() => {
    if (!createOpen) return;
    apiFetch<{ items: Array<{ product_id: number; available: number }> }>(`/api/inventory/levels?warehouseId=${warehouseId}`)
      .then((res) => {
        const m: Record<number, number> = {};
        for (const r of res.items) m[r.product_id] = r.available;
        setStockMap(m);
      })
      .catch(() => {});
  }, [createOpen, warehouseId]);

  // Autocomplete dealer search
  useEffect(() => {
    if (!createOpen || dealerQuery.trim().length < 1) {
      setDealerChoices([]);
      return;
    }
    const timer = setTimeout(() => {
      apiFetch<{ items: DealerSearchChoice[] }>(`/api/dealers?q=${encodeURIComponent(dealerQuery.trim())}&pageSize=8`)
        .then((res) => setDealerChoices(res.items))
        .catch(() => {});
    }, 200);
    return () => clearTimeout(timer);
  }, [createOpen, dealerQuery]);

  function openCreateOrderModal(preDealer?: DealerSearchChoice) {
    const firstProd = meta.products[0];
    setChosenDealer(preDealer || null);
    setDealerQuery(preDealer ? `${preDealer.dealer_code} - ${preDealer.name}` : '');
    setDeliveryMethod('Giao hàng');
    setTrackingCode('');
    setOrderNotes('');
    setIsQuote(false);
    const discount = preDealer?.discount_pct ?? 25;
    setOrderLines(
      firstProd
        ? [{ product_id: firstProd.id, quantity: 2, unit_price_vnd: Math.round(firstProd.list_price_vnd * (1 - discount / 100)) }]
        : []
    );
    setCreateOpen(true);
  }

  function applyDealerToOrder(d: DealerSearchChoice) {
    setChosenDealer(d);
    setDealerQuery(`${d.dealer_code} - ${d.name}`);
    setDealerChoices([]);
    setOrderLines((lines) =>
      lines.map((l) => {
        const prod = meta.products.find((p) => p.id === l.product_id);
        return prod ? { ...l, unit_price_vnd: Math.round(prod.list_price_vnd * (1 - d.discount_pct / 100)) } : l;
      })
    );
  }

  async function submitNewOrder(e: React.FormEvent) {
    e.preventDefault();
    if (!chosenDealer) {
      notifyToast('error', 'Vui lòng chọn đại lý cho đơn hàng.');
      return;
    }
    if (orderLines.length === 0) {
      notifyToast('error', 'Vui lòng thêm ít nhất 1 sản phẩm.');
      return;
    }
    setSubmittingOrder(true);
    try {
      const res = await apiFetch<{ id: number; order_code: string; status: string; approval_required: number; approval_reason: string }>('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          dealer_id: chosenDealer.id,
          warehouse_id: warehouseId,
          delivery_method: deliveryMethod,
          tracking_code: trackingCode,
          is_quote: isQuote,
          notes: orderNotes,
          items: orderLines,
        }),
      });
      if (res.approval_required) {
        notifyToast('info', `Đơn ${res.order_code} đã chuyển sang "Chờ duyệt": ${res.approval_reason}`);
      } else {
        notifyToast('success', `Đã tạo đơn hàng ${res.order_code} (${res.status}).`);
      }
      setCreateOpen(false);
      loadOrders(1);
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : 'Không thể tạo đơn hàng.');
    } finally {
      setSubmittingOrder(false);
    }
  }

  async function transitionStatus(orderId: number, toStatus: string, extra?: { note?: string; cancel_reason?: string; received_date?: string }) {
    try {
      await apiFetch(`/api/orders/${orderId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ to_status: toStatus, ...extra }),
      });
      notifyToast('success', `Đã chuyển đơn hàng sang "${toStatus}".`);
      loadOrders(page);
      if (selectedOrderId === orderId) {
        const refreshed = await apiFetch<OrderDetailResponse>(`/api/orders/${orderId}`);
        setDetail(refreshed);
      }
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : 'Không thể cập nhật trạng thái đơn.');
    }
  }

  async function handleCreateInvoice(orderId: number) {
    try {
      const res = await apiFetch<{ id: number; invoice_code: string }>(`/api/invoices/from-order/${orderId}`, {
        method: 'POST',
      });
      notifyToast('success', `Đã phát hành hóa đơn ${res.invoice_code}.`);
      loadOrders(page);
      if (selectedOrderId === orderId) {
        const refreshed = await apiFetch<OrderDetailResponse>(`/api/orders/${orderId}`);
        setDetail(refreshed);
      }
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : 'Không thể xuất hóa đơn.');
    }
  }

  async function handleExportExcel() {
    const rows = items.map((o) => ({
      'Mã đơn': o.order_code,
      'Ngày đặt': formatDateVi(o.order_date),
      'Mã đại lý': o.dealer_code,
      'Tên đại lý': o.dealer_name,
      'Tỉnh/Thành': o.dealer_province,
      'Miền': o.dealer_region,
      'NV phụ trách': o.staff_name || '',
      'Kho xuất': o.warehouse_name,
      'Hình thức giao': o.delivery_method,
      'Mã vận đơn': o.tracking_code,
      'Trước VAT': o.total_before_vat_vnd,
      'VAT': o.vat_amount_vnd,
      'Tổng cộng': o.total_after_vat_vnd,
      'Trạng thái': o.status,
    }));
    await exportToExcel(rows, 'DonHang_LEDPRO', `LEDPRO_DonHang_${new Date().toISOString().slice(0, 10)}`, 'Đơn hàng');
    notifyToast('success', `Đã xuất ${rows.length} đơn hàng ra Excel.`);
  }

  // Compute live totals for Create Order Modal
  const orderSubtotalBeforeVat = orderLines.reduce((sum, l) => sum + l.quantity * l.unit_price_vnd, 0);
  const orderVat = Math.round(orderSubtotalBeforeVat * 0.08);
  const orderAfterVat = orderSubtotalBeforeVat + orderVat;
  const projectedDebt = (chosenDealer?.current_debt || 0) + orderAfterVat;
  const exceedsLimit = chosenDealer && !isQuote && projectedDebt > chosenDealer.effective_credit_limit;

  const getNextLinearStatus = (current: string): string | null => {
    const flow: Record<string, string> = {
      'Báo giá': 'Đã xác nhận',
      'Chờ duyệt': 'Đã xác nhận',
      'Đã xác nhận': 'Đang chuẩn bị hàng',
      'Đang chuẩn bị hàng': 'Đã xuất kho',
      'Đã xuất kho': 'Đang giao',
      'Đang giao': 'Đại lý đã nhận',
    };
    return flow[current] || null;
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900" style={{ fontFamily: 'var(--font-display)' }}>
            Đơn hàng &amp; Giao nhận ({total.toLocaleString('vi-VN')})
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Theo dõi luồng đơn từ báo giá đến giao nhận, kiểm soát giữ kho và duyệt hạn mức công nợ
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-1 bg-slate-200/70 rounded-lg">
            <button
              onClick={() => setViewMode('kanban')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                viewMode === 'kanban' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              <Kanban className="w-3.5 h-3.5" />
              Bảng Kanban
            </button>
            <button
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                viewMode === 'table' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              Dạng bảng
            </button>
          </div>
          <Button variant="outline" size="sm" onClick={() => void handleExportExcel()}>
            <Download className="w-3.5 h-3.5" />
            Xuất Excel
          </Button>
          {canCreateOrder && (
            <Button size="sm" onClick={() => openCreateOrderModal()}>
              <Plus className="w-3.5 h-3.5" />
              Tạo đơn hàng
            </Button>
          )}
        </div>
      </div>

      {/* Quick Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={() => { setQuickTab(''); setPage(1); }}
          className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
            quickTab === '' ? 'bg-[#1E6BFF] text-white border-[#1E6BFF]' : 'bg-white text-slate-700 border-slate-200'
          }`}
        >
          Tất cả đơn
        </button>
        <button
          onClick={() => { setQuickTab('waiting_pickup'); setPage(1); }}
          className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer tabular-nums ${
            quickTab === 'waiting_pickup' ? 'bg-[#1E6BFF] text-white border-[#1E6BFF]' : 'bg-white text-slate-700 border-slate-200'
          }`}
        >
          Đại lý đang chờ lấy hàng ({quickCounts.waiting_pickup})
        </button>
        <button
          onClick={() => { setQuickTab('shipped_unconfirmed'); setPage(1); }}
          className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer tabular-nums ${
            quickTab === 'shipped_unconfirmed' ? 'bg-[#1E6BFF] text-white border-[#1E6BFF]' : 'bg-white text-slate-700 border-slate-200'
          }`}
        >
          Đã xuất nhưng chưa xác nhận nhận hàng ({quickCounts.shipped_unconfirmed})
        </button>
        <button
          onClick={() => { setQuickTab('late_3_days'); setPage(1); }}
          className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer tabular-nums ${
            quickTab === 'late_3_days'
              ? 'bg-red-600 text-white border-red-600'
              : 'bg-red-50 text-red-700 border-red-200 hover:bg-red-100'
          }`}
        >
          Đơn trễ &gt; 3 ngày ({quickCounts.late_3_days})
        </button>
        <button
          onClick={() => { setQuickTab('waiting_approval'); setPage(1); }}
          className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer tabular-nums ${
            quickTab === 'waiting_approval'
              ? 'bg-amber-600 text-white border-amber-600'
              : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
          }`}
        >
          Chờ duyệt hạn mức ({quickCounts.waiting_approval})
        </button>
      </div>

      {/* Search & Filter Bar */}
      <Card padding="p-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
          <div className="relative sm:col-span-2">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Tìm mã đơn, tên đại lý, mã vận đơn..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <select
            value={regionFilter}
            onChange={(e) => { setRegionFilter(e.target.value); setPage(1); }}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="">Tất cả 3 miền</option>
            <option value="Nam">Miền Nam</option>
            <option value="Trung">Miền Trung</option>
            <option value="Bắc">Miền Bắc</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="">Tất cả trạng thái</option>
            {KANBAN_COLUMNS.map((st) => (
              <option key={st} value={st}>{st}</option>
            ))}
            <option value="Đã hủy">Đã hủy</option>
          </select>
        </div>
      </Card>

      {/* Kanban or Table View */}
      {loading ? (
        <SkeletonRows rows={8} cols={6} />
      ) : items.length === 0 ? (
        <EmptyState
          title="Không có đơn hàng nào khớp bộ lọc"
          description="Thử chọn bộ lọc khác hoặc tạo đơn hàng mới cho đại lý."
        />
      ) : viewMode === 'kanban' ? (
        <div className="flex gap-3 overflow-x-auto pb-4">
          {KANBAN_COLUMNS.map((colStatus) => {
            const colOrders = items.filter((o) => o.status === colStatus);
            const colTotal = colOrders.reduce((s, o) => s + o.total_after_vat_vnd, 0);
            return (
              <div
                key={colStatus}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const oid = Number(e.dataTransfer.getData('text/orderId'));
                  if (oid) void transitionStatus(oid, colStatus);
                }}
                className="w-[290px] shrink-0 bg-slate-100/90 border border-slate-200 rounded-xl flex flex-col max-h-[680px]"
              >
                <div className="p-3 border-b border-slate-200 bg-white rounded-t-xl">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 truncate">{colStatus}</span>
                    <Badge tone="neutral">{colOrders.length}</Badge>
                  </div>
                  <div className="text-xs text-slate-500 mt-1 tabular-nums">{formatShortVnd(colTotal)}</div>
                </div>
                <div className="p-2.5 space-y-2 overflow-y-auto flex-1">
                  {colOrders.slice(0, 20).map((o) => {
                    const isLate = !['Đại lý đã nhận', 'Đã thanh toán / Còn nợ', 'Đã hủy'].includes(o.status) && o.age_days >= 3;
                    return (
                      <div
                        key={o.id}
                        draggable
                        onDragStart={(e) => e.dataTransfer.setData('text/orderId', String(o.id))}
                        onClick={() => onSelectOrder(o.id)}
                        className="bg-white border border-slate-200 rounded-lg p-3 hover:border-[#1E6BFF] transition-colors cursor-pointer space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono text-xs font-semibold text-[#1E6BFF]">{o.order_code}</span>
                          {isLate && <Badge tone="red">Trễ {o.age_days} ngày</Badge>}
                        </div>
                        <div className="text-sm font-semibold text-slate-900 leading-snug">{o.dealer_name}</div>
                        <div className="text-xs text-slate-500">
                          {o.dealer_province} · {o.delivery_method}
                        </div>
                        <div className="pt-1.5 border-t border-slate-100 flex items-center justify-between text-xs tabular-nums">
                          <span className="text-slate-400">{formatDateVi(o.order_date)}</span>
                          <span className="font-bold text-slate-900">{formatVnd(o.total_after_vat_vnd)}</span>
                        </div>
                      </div>
                    );
                  })}
                  {colOrders.length > 20 && (
                    <div className="text-center text-xs text-slate-500 py-1">
                      +{colOrders.length - 20} đơn khác (xem dạng bảng)
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="p-3 text-left font-semibold">Mã đơn</th>
                  <th className="p-3 text-left font-semibold">Ngày đặt</th>
                  <th className="p-3 text-left font-semibold">Đại lý</th>
                  <th className="p-3 text-left font-semibold">Miền</th>
                  <th className="p-3 text-left font-semibold">Kho &amp; Giao nhận</th>
                  <th className="p-3 text-right font-semibold">Tổng sau VAT</th>
                  <th className="p-3 text-left font-semibold">Trạng thái</th>
                  <th className="p-3 text-left font-semibold">Hóa đơn</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50">
                    <td className="p-3 whitespace-nowrap">
                      <button
                        onClick={() => onSelectOrder(o.id)}
                        className="font-mono text-xs font-semibold text-[#1E6BFF] hover:underline cursor-pointer"
                      >
                        {o.order_code}
                      </button>
                    </td>
                    <td className="p-3 text-xs tabular-nums whitespace-nowrap">{formatDateVi(o.order_date)}</td>
                    <td className="p-3">
                      <div className="font-medium text-slate-900">{o.dealer_name}</div>
                      <div className="text-xs text-slate-500">{o.dealer_code} · {o.dealer_province}</div>
                    </td>
                    <td className="p-3 whitespace-nowrap"><RegionBadge region={o.dealer_region} /></td>
                    <td className="p-3 text-xs">
                      <div className="text-slate-800">{o.warehouse_name}</div>
                      <div className="text-slate-500">{o.delivery_method} {o.tracking_code ? `(${o.tracking_code})` : ''}</div>
                    </td>
                    <td className="p-3 text-right font-semibold tabular-nums whitespace-nowrap">
                      {formatVnd(o.total_after_vat_vnd)}
                    </td>
                    <td className="p-3 whitespace-nowrap">
                      <StatusBadge status={o.status} />
                    </td>
                    <td className="p-3 whitespace-nowrap text-xs">
                      {o.invoice_id && user.role_id !== 'warehouse' ? (
                        <button
                          onClick={() => onOpenInvoice(o.invoice_id!)}
                          className="font-mono text-[#1E6BFF] hover:underline cursor-pointer"
                        >
                          {o.invoice_code}
                        </button>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} totalPages={totalPages} total={total} pageSize={20} onPageChange={setPage} />
        </div>
      )}

      {/* Order Detail Drawer */}
      <Drawer
        open={Boolean(selectedOrderId)}
        onClose={() => onSelectOrder(null)}
        title={detail ? `Đơn hàng ${detail.order.order_code}` : 'Chi tiết đơn hàng'}
        width="max-w-3xl"
      >
        {detailLoading || !detail ? (
          <SkeletonRows rows={6} cols={3} />
        ) : (
          <div className="space-y-5">
            {detail.order.status === 'Chờ duyệt' && (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">Đơn hàng cần Chủ doanh nghiệp / Trưởng kinh doanh duyệt</div>
                  <div className="mt-0.5">{detail.order.approval_reason}</div>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <StatusBadge status={detail.order.status} />
                  <span className="text-xs text-slate-500">Ngày đặt: {formatDateVi(detail.order.order_date)}</span>
                </div>
                <div className="text-sm font-semibold text-slate-900">{detail.order.dealer_name} ({detail.order.dealer_code})</div>
                <div className="text-xs text-slate-500">{detail.order.dealer_address} · {detail.order.dealer_phone}</div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => setPrintDeliveryOpen(true)}>
                  <Printer className="w-3.5 h-3.5" />
                  In phiếu giao hàng
                </Button>

                {detail.order.status === 'Đang giao' && (
                  <Button size="sm" onClick={() => setReceiveModalOpen(true)}>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Xác nhận đại lý đã nhận
                  </Button>
                )}

                {getNextLinearStatus(detail.order.status) && detail.order.status !== 'Đang giao' && (
                  <Button
                    size="sm"
                    onClick={() => void transitionStatus(detail.order.id, getNextLinearStatus(detail.order.status)!)}
                  >
                    Chuyển: {getNextLinearStatus(detail.order.status)}
                  </Button>
                )}

                {canIssueInvoice && !detail.invoice && ['Đã xuất kho', 'Đang giao', 'Đại lý đã nhận', 'Đã thanh toán / Còn nợ'].includes(detail.order.status) && (
                  <Button variant="secondary" size="sm" onClick={() => void handleCreateInvoice(detail.order.id)}>
                    <FilePlus2 className="w-3.5 h-3.5" />
                    Xuất hóa đơn ngay
                  </Button>
                )}

                {detail.invoice && user.role_id !== 'warehouse' && (
                  <Button variant="outline" size="sm" onClick={() => onOpenInvoice(detail.invoice!.id)}>
                    Xem HĐ {detail.invoice.invoice_code}
                  </Button>
                )}

                {detail.order.status !== 'Đã hủy' && detail.order.status !== 'Đã thanh toán / Còn nợ' && (
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => {
                      setCancelOrderTarget({ id: detail.order.id, order_code: detail.order.order_code });
                      setCancelReason('');
                    }}
                  >
                    Hủy đơn
                  </Button>
                )}
              </div>
            </div>

            {/* Line Items */}
            <div className="border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="p-2.5 text-left">SKU / Sản phẩm</th>
                    <th className="p-2.5 text-right">SL</th>
                    <th className="p-2.5 text-right">Giá niêm yết</th>
                    <th className="p-2.5 text-right">CK</th>
                    <th className="p-2.5 text-right">Đơn giá đại lý</th>
                    <th className="p-2.5 text-right">Thành tiền</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {detail.items.map((it) => (
                    <tr key={it.id}>
                      <td className="p-2.5">
                        <div className="font-medium text-slate-900">{it.product_name}</div>
                        <div className="text-[11px] font-mono text-slate-400">{it.sku}</div>
                      </td>
                      <td className="p-2.5 text-right tabular-nums font-medium">{it.quantity}</td>
                      <td className="p-2.5 text-right tabular-nums text-slate-500">{formatVnd(it.list_price_vnd)}</td>
                      <td className="p-2.5 text-right tabular-nums">{it.discount_pct}%</td>
                      <td className="p-2.5 text-right tabular-nums">
                        {formatVnd(it.unit_price_vnd)}
                        {it.price_overridden === 1 && <span className="ml-1 text-[10px] text-amber-700">(Sửa giá)</span>}
                      </td>
                      <td className="p-2.5 text-right tabular-nums font-semibold">{formatVnd(it.line_total_vnd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="bg-slate-50 px-4 py-3 border-t border-slate-200 space-y-1 text-xs text-right">
                <div>Tiền hàng trước VAT: <strong className="tabular-nums">{formatVnd(detail.order.total_before_vat_vnd)}</strong></div>
                <div>Thuế GTGT ({detail.order.vat_rate}%): <strong className="tabular-nums">{formatVnd(detail.order.vat_amount_vnd)}</strong></div>
                <div className="text-sm text-[#1E6BFF]">
                  Tổng thanh toán: <strong className="tabular-nums">{formatVnd(detail.order.total_after_vat_vnd)}</strong>
                </div>
              </div>
            </div>

            {/* Timeline */}
            <Card padding="p-4">
              <h4 className="text-sm font-semibold text-slate-900 mb-3">Lịch sử xử lý đơn hàng</h4>
              <div className="space-y-2.5 text-xs">
                {detail.history.map((h) => (
                  <div key={h.id} className="flex items-start justify-between gap-2 pb-2 border-b border-slate-100 last:border-0">
                    <div>
                      <div className="font-medium text-slate-900">
                        {h.from_status ? `${h.from_status} → ` : ''}<span className="text-[#1E6BFF]">{h.to_status}</span>
                      </div>
                      <div className="text-slate-500">{h.note} · Thực hiện: {h.changed_by}</div>
                    </div>
                    <span className="text-slate-400 tabular-nums shrink-0">{formatDateTimeVi(h.changed_at)}</span>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        )}
      </Drawer>

      {/* Create Order Modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Tạo đơn hàng mới" maxWidth="max-w-3xl">
        <form onSubmit={submitNewOrder} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
            <div className="relative md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Chọn đại lý *</label>
              <input
                type="text"
                value={dealerQuery}
                onChange={(e) => {
                  setDealerQuery(e.target.value);
                  setChosenDealer(null);
                }}
                placeholder="Gõ tên, mã đại lý hoặc số điện thoại..."
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
              {dealerChoices.length > 0 && !chosenDealer && (
                <div className="absolute left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl z-20 max-h-52 overflow-y-auto divide-y divide-slate-100">
                  {dealerChoices.map((dc) => (
                    <button
                      key={dc.id}
                      type="button"
                      onClick={() => applyDealerToOrder(dc)}
                      className="w-full text-left px-3 py-2 hover:bg-slate-50 text-xs flex justify-between items-center cursor-pointer"
                    >
                      <span>
                        <strong>{dc.dealer_code} · {dc.name}</strong> ({dc.province})
                      </span>
                      <span className="text-slate-500">{dc.tier_name} · CK {dc.discount_pct}%</span>
                    </button>
                  ))}
                </div>
              )}
              {chosenDealer && (
                <div className="mt-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs flex flex-wrap gap-x-4 gap-y-1">
                  <span>Cấp: <strong>{chosenDealer.tier_name} (CK {chosenDealer.discount_pct}%)</strong></span>
                  <span>Hạn mức: <strong className="tabular-nums">{formatVnd(chosenDealer.effective_credit_limit)}</strong></span>
                  <span>Nợ hiện tại: <strong className="tabular-nums">{formatVnd(chosenDealer.current_debt || 0)}</strong></span>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Kho xuất hàng</label>
              <select
                value={warehouseId}
                onChange={(e) => setWarehouseId(Number(e.target.value))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                {meta.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Hình thức giao nhận</label>
              <select
                value={deliveryMethod}
                onChange={(e) => setDeliveryMethod(e.target.value as typeof deliveryMethod)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="Giao hàng">Giao hàng (GHN / GHTK / Nội bộ)</option>
                <option value="Chuyển xe">Chuyển chành xe</option>
                <option value="Đại lý tự lấy">Đại lý tự lấy tại kho</option>
              </select>
            </div>
          </div>

          {/* Lines */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-800">Danh sách sản phẩm</label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  const p = meta.products[0];
                  const disc = chosenDealer?.discount_pct ?? 25;
                  setOrderLines((prev) => [
                    ...prev,
                    { product_id: p.id, quantity: 1, unit_price_vnd: Math.round(p.list_price_vnd * (1 - disc / 100)) },
                  ]);
                }}
              >
                <Plus className="w-3.5 h-3.5" />
                Thêm dòng
              </Button>
            </div>

            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {orderLines.map((line, idx) => {
                const prod = meta.products.find((p) => p.id === line.product_id);
                const avail = stockMap[line.product_id] ?? 0;
                return (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center p-2 bg-slate-50 rounded-lg border border-slate-200 text-xs">
                    <div className="col-span-5">
                      <select
                        value={line.product_id}
                        onChange={(e) => {
                          const pid = Number(e.target.value);
                          const p = meta.products.find((x) => x.id === pid);
                          const disc = chosenDealer?.discount_pct ?? 25;
                          setOrderLines((prev) =>
                            prev.map((l, i) =>
                              i === idx
                                ? { ...l, product_id: pid, unit_price_vnd: p ? Math.round(p.list_price_vnd * (1 - disc / 100)) : 0 }
                                : l
                            )
                          );
                        }}
                        className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded"
                      >
                        {meta.products.map((p) => (
                          <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>
                        ))}
                      </select>
                      <div className={`text-[11px] mt-0.5 tabular-nums ${avail < line.quantity ? 'text-red-600 font-semibold' : 'text-slate-500'}`}>
                        Có thể bán tại kho: {avail} {prod ? `(Niêm yết ${formatShortVnd(prod.list_price_vnd)})` : ''}
                      </div>
                    </div>
                    <div className="col-span-2">
                      <input
                        type="number"
                        min={1}
                        value={line.quantity}
                        onChange={(e) => {
                          const qty = Math.max(1, Number(e.target.value));
                          setOrderLines((prev) => prev.map((l, i) => (i === idx ? { ...l, quantity: qty } : l)));
                        }}
                        className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded text-right tabular-nums"
                      />
                    </div>
                    <div className="col-span-3">
                      <input
                        type="number"
                        disabled={!canOverridePrice}
                        value={line.unit_price_vnd}
                        onChange={(e) => {
                          const up = Math.max(0, Number(e.target.value));
                          setOrderLines((prev) => prev.map((l, i) => (i === idx ? { ...l, unit_price_vnd: up } : l)));
                        }}
                        title={canOverridePrice ? 'Có thể điều chỉnh giá (sẽ ghi log)' : 'Giá tự động theo cấp đại lý'}
                        className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded text-right tabular-nums disabled:bg-slate-100"
                      />
                    </div>
                    <div className="col-span-2 flex items-center justify-end gap-1">
                      <span className="font-semibold tabular-nums">{formatShortVnd(line.quantity * line.unit_price_vnd)}</span>
                      {orderLines.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setOrderLines((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-1 text-red-500 hover:bg-red-50 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {exceedsLimit && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-300 text-xs text-red-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <div>
                <strong>Cảnh báo vượt hạn mức công nợ:</strong> Tổng nợ dự kiến ({formatVnd(projectedDebt)}) vượt hạn mức ({formatVnd(chosenDealer!.effective_credit_limit)}). Đơn hàng sẽ vào trạng thái <strong>"Chờ duyệt"</strong> để Chủ doanh nghiệp / Trưởng kinh doanh phê duyệt.
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <input
              type="text"
              value={trackingCode}
              onChange={(e) => setTrackingCode(e.target.value)}
              placeholder="Mã vận đơn / Biển số xe (nếu có)"
              className="px-3 py-2 border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              value={orderNotes}
              onChange={(e) => setOrderNotes(e.target.value)}
              placeholder="Ghi chú đơn hàng..."
              className="px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input type="checkbox" checked={isQuote} onChange={(e) => setIsQuote(e.target.checked)} />
              Lưu dưới dạng Báo giá (chưa giữ tồn kho)
            </label>
            <div className="text-right text-xs">
              <div>Trước VAT: <strong className="tabular-nums">{formatVnd(orderSubtotalBeforeVat)}</strong> · VAT 8%: <strong className="tabular-nums">{formatVnd(orderVat)}</strong></div>
              <div className="text-base font-bold text-[#1E6BFF] tabular-nums">Tổng cộng: {formatVnd(orderAfterVat)}</div>
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Hủy</Button>
            <Button type="submit" disabled={submittingOrder}>
              {submittingOrder ? 'Đang tạo đơn...' : isQuote ? 'Lưu báo giá' : 'Xác nhận tạo đơn'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Cancel Order Confirm Modal */}
      <ConfirmModal
        open={Boolean(cancelOrderTarget)}
        onClose={() => setCancelOrderTarget(null)}
        onConfirm={() => {
          if (!cancelReason.trim()) {
            notifyToast('error', 'Vui lòng nhập lý do hủy đơn.');
            return;
          }
          if (cancelOrderTarget) {
            void transitionStatus(cancelOrderTarget.id, 'Đã hủy', { cancel_reason: cancelReason });
            setCancelOrderTarget(null);
          }
        }}
        title={`Hủy đơn hàng ${cancelOrderTarget?.order_code || ''}`}
        message="Nếu đơn đã xuất kho, hệ thống sẽ tự động hoàn trả số lượng tồn kho. Vui lòng ghi rõ lý do hủy đơn."
        confirmLabel="Xác nhận hủy đơn"
      >
        <input
          type="text"
          value={cancelReason}
          onChange={(e) => setCancelReason(e.target.value)}
          placeholder="Nhập lý do hủy đơn..."
          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
        />
      </ConfirmModal>

      {/* Confirm Dealer Received Modal */}
      <Modal open={receiveModalOpen} onClose={() => setReceiveModalOpen(false)} title="Xác nhận đại lý đã nhận hàng" maxWidth="max-w-md">
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Ngày đại lý nhận hàng</label>
            <input
              type="date"
              value={receiveDate}
              onChange={(e) => setReceiveDate(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Ghi chú nhận hàng</label>
            <input
              type="text"
              value={receiveNote}
              onChange={(e) => setReceiveNote(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setReceiveModalOpen(false)}>Hủy</Button>
            <Button
              onClick={() => {
                if (detail) {
                  void transitionStatus(detail.order.id, 'Đại lý đã nhận', { received_date: receiveDate, note: receiveNote });
                  setReceiveModalOpen(false);
                }
              }}
            >
              Xác nhận đã nhận
            </Button>
          </div>
        </div>
      </Modal>

      {/* Printable Delivery Note Modal */}
      <Modal open={printDeliveryOpen} onClose={() => setPrintDeliveryOpen(false)} title="Phiếu giao hàng / Xuất kho" maxWidth="max-w-2xl">
        {detail && (
          <div className="space-y-4 text-xs">
            <div className="flex justify-between items-start border-b border-slate-200 pb-3">
              <div>
                <LedproLogo darkBg={false} compact />
                <div className="font-bold text-slate-900 mt-1">{COMPANY_INFO.legalName}</div>
                <div className="text-slate-500">{COMPANY_INFO.headOffice} · Hotline: {COMPANY_INFO.hotline}</div>
              </div>
              <div className="text-right">
                <div className="text-base font-bold text-slate-900">PHIẾU GIAO HÀNG</div>
                <div className="font-mono font-semibold">{detail.order.order_code}</div>
                <div>Ngày: {formatDateVi(detail.order.order_date)}</div>
              </div>
            </div>
            <div>
              <div><strong>Đại lý nhận:</strong> {detail.order.dealer_name} ({detail.order.dealer_code})</div>
              <div><strong>Địa chỉ:</strong> {detail.order.dealer_address}</div>
              <div><strong>Điện thoại:</strong> {detail.order.dealer_phone} · <strong>Hình thức:</strong> {detail.order.delivery_method} {detail.order.tracking_code}</div>
            </div>
            <table className="w-full border border-slate-300">
              <thead className="bg-slate-100">
                <tr>
                  <th className="p-2 border border-slate-300 text-left">STT</th>
                  <th className="p-2 border border-slate-300 text-left">Sản phẩm</th>
                  <th className="p-2 border border-slate-300 text-right">SL</th>
                  <th className="p-2 border border-slate-300 text-right">Đơn giá</th>
                  <th className="p-2 border border-slate-300 text-right">Thành tiền</th>
                </tr>
              </thead>
              <tbody>
                {detail.items.map((it, idx) => (
                  <tr key={it.id}>
                    <td className="p-2 border border-slate-300">{idx + 1}</td>
                    <td className="p-2 border border-slate-300">{it.product_name} ({it.sku})</td>
                    <td className="p-2 border border-slate-300 text-right tabular-nums">{it.quantity}</td>
                    <td className="p-2 border border-slate-300 text-right tabular-nums">{formatVnd(it.unit_price_vnd)}</td>
                    <td className="p-2 border border-slate-300 text-right tabular-nums">{formatVnd(it.line_total_vnd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="text-right font-bold text-sm">Tổng thanh toán (gồm VAT): {formatVnd(detail.order.total_after_vat_vnd)}</div>
            <div className="no-print flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setPrintDeliveryOpen(false)}>Đóng</Button>
              <Button onClick={() => window.print()}>
                <Printer className="w-4 h-4" />
                In phiếu giao hàng
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
