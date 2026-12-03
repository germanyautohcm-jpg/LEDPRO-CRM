import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Download,
  ExternalLink,
  MapPin,
  MessageSquare,
  Phone,
  Plus,
  Search,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ApiError, apiFetch, type AuthUser } from '../lib/api';
import { exportToExcel } from '../lib/excel';
import {
  formatDateTimeVi,
  formatDateVi,
  formatPhoneVi,
  formatShortVnd,
  formatVnd,
  getZaloUrl,
} from '../lib/format';
import {
  Badge,
  Button,
  Card,
  Drawer,
  EmptyState,
  Modal,
  Pagination,
  RegionBadge,
  SkeletonRows,
  StatusBadge,
  Tabs,
} from './ui';

interface MetaData {
  tiers: Array<{ id: number; name: string; discount_pct: number; credit_limit_vnd: number; payment_terms_days: number }>;
  staff: Array<{ id: number; name: string; title: string; region_scope: string }>;
  provinceRegions: Array<{ province: string; region: string }>;
}

interface DealerItem {
  id: number;
  dealer_code: string;
  name: string;
  contact_name: string;
  phone: string;
  address: string;
  province: string;
  region: string;
  branches: number;
  tier_id: number;
  tier_name: string;
  discount_pct: number;
  effective_credit_limit: number;
  effective_payment_terms: number;
  staff_id: number | null;
  staff_name: string | null;
  rev_1m: number;
  rev_3m: number;
  rev_6m: number;
  rev_12m: number;
  rev_cur_month: number;
  current_debt: number | null;
  overdue_debt: number | null;
  last_order_date: string | null;
  days_since_last_order: number | null;
  computed_status: string;
  missing_info: number;
  achieved_bonus_pct: number;
  next_bonus_milestone: { minRevenueVnd: number; bonusPct: number; label: string; remainingVnd: number } | null;
}

interface DealerDetailResponse {
  dealer: DealerItem & { tier_description: string; staff_phone: string; staff_email: string; notes: string };
  contacts: Array<{ id: number; name: string; role: string; phone: string; zalo: string; is_primary: number }>;
  branches: Array<{ id: number; branch_name: string; address: string; province: string; phone: string }>;
  orders: Array<{ id: number; order_code: string; order_date: string; status: string; total_after_vat_vnd: number; warehouse_name: string }>;
  invoices: Array<{ id: number; invoice_code: string; invoice_date: string; due_date: string; total_vnd: number; paid_vnd: number; status: string }>;
  payments: Array<{ id: number; payment_code: string; payment_date: string; amount_vnd: number; payment_method: string; reference_no: string }>;
  careActivities: Array<{ id: number; activity_type: string; summary: string; outcome: string; next_follow_up_date: string | null; activity_date: string; staff_name: string | null }>;
  warrantyRecords: Array<{ id: number; serial_code: string; product_name: string; sale_date: string; warranty_expiry_date: string; status: string }>;
  supportItems: Array<{ id: number; item_name: string; quantity: number; delivered_date: string; note: string }>;
  assignmentHistory: Array<{ id: number; from_staff_name: string | null; to_staff_name: string | null; assigned_by: string; handover_note: string; assigned_at: string }>;
  revenue12m: Array<{ ym: string; revenue: number; orders_count: number }>;
  productMix: Array<{ category: string; qty: number; revenue: number }>;
  policy: string[];
}

export function DealersView({
  user,
  meta,
  selectedDealerId,
  onSelectDealer,
  onCreateOrderForDealer,
  notifyToast,
}: {
  user: AuthUser;
  meta: MetaData;
  selectedDealerId: number | null;
  onSelectDealer: (id: number | null) => void;
  onCreateOrderForDealer: (dealerId: number) => void;
  notifyToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [items, setItems] = useState<DealerItem[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);

  // Filters
  const [q, setQ] = useState('');
  const [region, setRegion] = useState('');
  const [province, setProvince] = useState('');
  const [tierId, setTierId] = useState('');
  const [staffId, setStaffId] = useState('');
  const [status, setStatus] = useState('');
  const [debtFilter, setDebtFilter] = useState('');
  const [missingInfo, setMissingInfo] = useState(false);
  const [sortBy, setSortBy] = useState('rev_3m');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  // Bulk selection
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkStaffId, setBulkStaffId] = useState<string>(String(meta.staff[1]?.id || ''));
  const [bulkNote, setBulkNote] = useState('Phân công lại địa bàn kinh doanh');

  // Add/Edit dealer modal
  const [formOpen, setFormOpen] = useState(false);
  const [editingDealer, setEditingDealer] = useState<DealerItem | null>(null);
  const [dupWarning, setDupWarning] = useState<{ id: number; dealer_code: string; name: string } | null>(null);
  const [formData, setFormData] = useState({
    name: '',
    contact_name: '',
    phone: '',
    address: '',
    province: 'TP. Hồ Chí Minh',
    region: 'Nam',
    branches: 1,
    tier_id: meta.tiers[meta.tiers.length - 1]?.id || 3,
    staff_id: user.staff_id || meta.staff[1]?.id || null,
    notes: '',
  });

  // Import CSV Modal
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('Tên đại lý,Người liên hệ,Số điện thoại,Địa chỉ,Tỉnh/Thành,Miền\nAuto Pro Demo,Anh Hải,0909888777,123 Phan Văn Trị Gò Vấp,TP. Hồ Chí Minh,Nam');
  const [importPreview, setImportPreview] = useState<{ totalRows: number; duplicateCount: number; validNewCount: number; preview: Array<{ rowIndex: number; name: string; phone: string; province: string; isDuplicate: boolean; duplicateInfo: string | null }> } | null>(null);

  // Detail Drawer
  const [detail, setDetail] = useState<DealerDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailTab, setDetailTab] = useState('overview');

  // Quick care & support inside drawer
  const [careType, setCareType] = useState<'Gọi điện' | 'Zalo' | 'Thăm trực tiếp' | 'Đào tạo' | 'Khiếu nại'>('Gọi điện');
  const [careSummary, setCareSummary] = useState('');
  const [careOutcome, setCareOutcome] = useState('');
  const [careFollowUp, setCareFollowUp] = useState('');
  const [supportName, setSupportName] = useState('Bảng hiệu LEDPRO mica hộp đèn (2.4m x 0.8m)');
  const [supportQty, setSupportQty] = useState(1);

  const filteredProvinces = meta.provinceRegions.filter((p) => !region || p.region === region);
  const canManageAll = user.role_id === 'owner' || user.role_id === 'sales_manager';

  function loadDealers(targetPage = page) {
    setLoading(true);
    const params = new URLSearchParams({
      page: String(targetPage),
      pageSize: '20',
      sortBy,
      sortDir,
    });
    if (q.trim()) params.set('q', q.trim());
    if (region) params.set('region', region);
    if (province) params.set('province', province);
    if (tierId) params.set('tierId', tierId);
    if (staffId) params.set('staffId', staffId);
    if (status) params.set('status', status);
    if (debtFilter) params.set('debtFilter', debtFilter);
    if (missingInfo) params.set('missingInfo', '1');

    apiFetch<{ items: DealerItem[]; total: number; totalPages: number }>(`/api/dealers?${params.toString()}`)
      .then((res) => {
        setItems(res.items);
        setTotal(res.total);
        setTotalPages(res.totalPages);
      })
      .catch((err) => notifyToast('error', err instanceof Error ? err.message : 'Lỗi tải danh sách đại lý.'))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    loadDealers(page);
  }, [page, region, province, tierId, staffId, status, debtFilter, missingInfo, sortBy, sortDir]);

  useEffect(() => {
    const t = setTimeout(() => {
      if (page !== 1) setPage(1);
      else loadDealers(1);
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    if (!selectedDealerId) {
      setDetail(null);
      return;
    }
    setDetailLoading(true);
    setDetailTab('overview');
    apiFetch<DealerDetailResponse>(`/api/dealers/${selectedDealerId}`)
      .then(setDetail)
      .catch((err) => {
        notifyToast('error', err instanceof Error ? err.message : 'Không tải được hồ sơ đại lý.');
        onSelectDealer(null);
      })
      .finally(() => setDetailLoading(false));
  }, [selectedDealerId]);

  function toggleSort(col: string) {
    if (sortBy === col) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(col);
      setSortDir('desc');
    }
  }

  async function handleExportExcel() {
    try {
      const params = new URLSearchParams({ exportAll: '1', sortBy, sortDir });
      if (q.trim()) params.set('q', q.trim());
      if (region) params.set('region', region);
      if (province) params.set('province', province);
      if (tierId) params.set('tierId', tierId);
      if (staffId) params.set('staffId', staffId);
      if (status) params.set('status', status);
      if (debtFilter) params.set('debtFilter', debtFilter);
      if (missingInfo) params.set('missingInfo', '1');

      const res = await apiFetch<{ items: DealerItem[] }>(`/api/dealers?${params.toString()}`);
      const rows = res.items.map((d) => ({
        'Mã đại lý': d.dealer_code,
        'Tên đại lý': d.name,
        'Liên hệ': d.contact_name || 'Chưa cập nhật',
        'Điện thoại': d.phone || 'Chưa cập nhật',
        'Tỉnh/Thành': d.province,
        'Miền': d.region,
        'Cấp đại lý': d.tier_name,
        'Nhân viên phụ trách': d.staff_name || 'Chưa phân công',
        'Doanh thu 1T (VND)': d.rev_1m,
        'Doanh thu 3T (VND)': d.rev_3m,
        'Doanh thu 6T (VND)': d.rev_6m,
        'Doanh thu 12T (VND)': d.rev_12m,
        'Công nợ (VND)': d.current_debt ?? 0,
        'Lần nhập gần nhất': formatDateVi(d.last_order_date),
        'Số ngày chưa nhập': d.days_since_last_order ?? '',
        'Trạng thái': d.computed_status,
      }));
      await exportToExcel(rows, 'DaiLy_LEDPRO', `LEDPRO_DaiLy_${new Date().toISOString().slice(0, 10)}`, 'Đại lý');
      notifyToast('success', `Đã xuất ${rows.length} đại lý ra tệp Excel.`);
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : 'Không thể xuất Excel.');
    }
  }

  function openCreateForm() {
    setEditingDealer(null);
    setDupWarning(null);
    setFormData({
      name: '',
      contact_name: '',
      phone: '',
      address: '',
      province: 'TP. Hồ Chí Minh',
      region: 'Nam',
      branches: 1,
      tier_id: meta.tiers[meta.tiers.length - 1]?.id || 3,
      staff_id: user.staff_id || meta.staff[1]?.id || null,
      notes: '',
    });
    setFormOpen(true);
  }

  function openEditForm(d: DealerItem) {
    setEditingDealer(d);
    setDupWarning(null);
    setFormData({
      name: d.name,
      contact_name: d.contact_name,
      phone: d.phone,
      address: d.address,
      province: d.province || 'TP. Hồ Chí Minh',
      region: d.region || 'Nam',
      branches: d.branches || 1,
      tier_id: d.tier_id,
      staff_id: d.staff_id,
      notes: '',
    });
    setFormOpen(true);
  }

  async function submitDealerForm(force = false) {
    try {
      if (editingDealer) {
        await apiFetch(`/api/dealers/${editingDealer.id}`, {
          method: 'PUT',
          body: JSON.stringify(formData),
        });
        notifyToast('success', 'Đã cập nhật hồ sơ đại lý.');
      } else {
        await apiFetch('/api/dealers', {
          method: 'POST',
          body: JSON.stringify({ ...formData, force }),
        });
        notifyToast('success', 'Đã thêm đại lý mới.');
      }
      setFormOpen(false);
      setDupWarning(null);
      loadDealers(page);
      if (selectedDealerId && editingDealer?.id === selectedDealerId) {
        onSelectDealer(selectedDealerId);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const dup = (err.data as { duplicateDealer?: { id: number; dealer_code: string; name: string } })?.duplicateDealer;
        if (dup) {
          setDupWarning(dup);
          return;
        }
      }
      notifyToast('error', err instanceof Error ? err.message : 'Lỗi lưu thông tin đại lý.');
    }
  }

  async function handleBulkAssign() {
    try {
      await apiFetch('/api/dealers/bulk-assign', {
        method: 'POST',
        body: JSON.stringify({
          dealerIds: selectedIds,
          toStaffId: Number(bulkStaffId),
          handoverNote: bulkNote,
        }),
      });
      notifyToast('success', `Đã gán ${selectedIds.length} đại lý cho nhân viên mới.`);
      setSelectedIds([]);
      setBulkModalOpen(false);
      loadDealers(page);
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : 'Không thể phân công đại lý.');
    }
  }

  async function handleImportPreview(commit = false) {
    const lines = importText.trim().split('\n').filter(Boolean);
    if (lines.length < 2) {
      notifyToast('error', 'Vui lòng nhập ít nhất 1 dòng tiêu đề và 1 dòng dữ liệu.');
      return;
    }
    const rows = lines.slice(1).map((line) => {
      const cols = line.split(',').map((c) => c.trim());
      return {
        name: cols[0] || '',
        contact_name: cols[1] || '',
        phone: cols[2] || '',
        address: cols[3] || '',
        province: cols[4] || '',
        region: cols[5] || '',
      };
    });
    try {
      const res = await apiFetch<typeof importPreview>('/api/dealers/import-preview', {
        method: 'POST',
        body: JSON.stringify({ rows, commit }),
      });
      setImportPreview(res);
      if (commit && res) {
        notifyToast('success', `Đã nhập thêm ${res.validNewCount} đại lý mới (bỏ qua ${res.duplicateCount} trùng lặp).`);
        setImportOpen(false);
        loadDealers(1);
      }
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : 'Lỗi kiểm tra tệp nhập.');
    }
  }

  async function handleAddCare(e: React.FormEvent) {
    e.preventDefault();
    if (!detail) return;
    try {
      await apiFetch(`/api/dealers/${detail.dealer.id}/care`, {
        method: 'POST',
        body: JSON.stringify({
          activity_type: careType,
          summary: careSummary,
          outcome: careOutcome,
          next_follow_up_date: careFollowUp || null,
        }),
      });
      notifyToast('success', 'Đã ghi nhận lịch sử chăm sóc.');
      setCareSummary('');
      setCareOutcome('');
      setCareFollowUp('');
      const refreshed = await apiFetch<DealerDetailResponse>(`/api/dealers/${detail.dealer.id}`);
      setDetail(refreshed);
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : 'Lỗi ghi nhận chăm sóc.');
    }
  }

  async function handleAddSupportItem(e: React.FormEvent) {
    e.preventDefault();
    if (!detail) return;
    try {
      await apiFetch(`/api/dealers/${detail.dealer.id}/support-items`, {
        method: 'POST',
        body: JSON.stringify({
          item_name: supportName,
          quantity: supportQty,
          delivered_date: new Date().toISOString().slice(0, 10),
        }),
      });
      notifyToast('success', 'Đã cập nhật vật phẩm hỗ trợ đại lý.');
      const refreshed = await apiFetch<DealerDetailResponse>(`/api/dealers/${detail.dealer.id}`);
      setDetail(refreshed);
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : 'Không thể lưu hỗ trợ.');
    }
  }

  const lastOrderColor = (days: number | null) => {
    if (days === null) return 'text-slate-400';
    if (days <= 45) return 'text-emerald-700 font-medium';
    if (days <= 120) return 'text-amber-700 font-medium';
    return 'text-red-600 font-semibold';
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900" style={{ fontFamily: 'var(--font-display)' }}>
            Hệ thống Đại lý ({total.toLocaleString('vi-VN')})
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Quản lý danh bạ gara, cửa hàng đồ chơi ô tô trên toàn quốc, lịch sử nhập hàng và chính sách chiết khấu
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canManageAll && (
            <Button variant="outline" size="sm" onClick={() => setImportOpen(true)}>
              <Upload className="w-3.5 h-3.5" />
              Nhập Excel/CSV
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => void handleExportExcel()}>
            <Download className="w-3.5 h-3.5" />
            Xuất Excel
          </Button>
          {user.role_id !== 'warehouse' && user.role_id !== 'accountant' && (
            <Button size="sm" onClick={openCreateForm}>
              <Plus className="w-3.5 h-3.5" />
              Thêm đại lý
            </Button>
          )}
        </div>
      </div>

      {/* Saved Filter Chips */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { label: 'Tất cả', active: !status && !debtFilter && !missingInfo, onClick: () => { setStatus(''); setDebtFilter(''); setMissingInfo(false); setPage(1); } },
          { label: 'Đang nguội (>45 ngày)', active: status === 'Đang nguội', onClick: () => { setStatus(status === 'Đang nguội' ? '' : 'Đang nguội'); setPage(1); } },
          { label: 'Ngủ đông (>120 ngày)', active: status === 'Ngủ đông', onClick: () => { setStatus(status === 'Ngủ đông' ? '' : 'Ngủ đông'); setPage(1); } },
          ...(user.role_id !== 'warehouse'
            ? [
                { label: 'Nợ quá hạn', active: debtFilter === 'overdue', onClick: () => { setDebtFilter(debtFilter === 'overdue' ? '' : 'overdue'); setPage(1); } },
                { label: 'Vượt hạn mức', active: debtFilter === 'over_limit', onClick: () => { setDebtFilter(debtFilter === 'over_limit' ? '' : 'over_limit'); setPage(1); } },
              ]
            : []),
          { label: 'Dữ liệu cần bổ sung', active: missingInfo, onClick: () => { setMissingInfo(!missingInfo); setPage(1); } },
        ].map((chip) => (
          <button
            key={chip.label}
            onClick={chip.onClick}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
              chip.active
                ? 'bg-[#1E6BFF] text-white border-[#1E6BFF]'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {chip.label}
          </button>
        ))}

        {canManageAll && selectedIds.length > 0 && (
          <Button size="sm" variant="amber" onClick={() => setBulkModalOpen(true)}>
            <Users className="w-3.5 h-3.5" />
            Gán nhân viên phụ trách ({selectedIds.length})
          </Button>
        )}
      </div>

      {/* Filter Bar */}
      <Card padding="p-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
          <div className="relative lg:col-span-2">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Tìm mã, tên đại lý, SĐT, người liên hệ..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1E6BFF]"
            />
          </div>

          <select
            value={region}
            onChange={(e) => {
              setRegion(e.target.value);
              setProvince('');
              setPage(1);
            }}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="">Tất cả miền</option>
            <option value="Nam">Miền Nam</option>
            <option value="Trung">Miền Trung</option>
            <option value="Bắc">Miền Bắc</option>
          </select>

          <select
            value={province}
            onChange={(e) => {
              setProvince(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="">Tất cả tỉnh/thành</option>
            {filteredProvinces.map((p) => (
              <option key={p.province} value={p.province}>
                {p.province}
              </option>
            ))}
          </select>

          <select
            value={tierId}
            onChange={(e) => {
              setTierId(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="">Tất cả cấp đại lý</option>
            {meta.tiers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.discount_pct}%)
              </option>
            ))}
          </select>

          {user.role_id !== 'sales_rep' ? (
            <select
              value={staffId}
              onChange={(e) => {
                setStaffId(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="">Tất cả nhân viên</option>
              {meta.staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          ) : (
            <select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="">Tất cả trạng thái</option>
              <option value="Hoạt động">Hoạt động</option>
              <option value="Đang nguội">Đang nguội</option>
              <option value="Ngủ đông">Ngủ đông</option>
              <option value="Mới">Mới</option>
            </select>
          )}
        </div>
      </Card>

      {/* Table */}
      {loading ? (
        <SkeletonRows rows={10} cols={8} />
      ) : items.length === 0 ? (
        <EmptyState
          title="Không tìm thấy đại lý phù hợp"
          description="Thử thay đổi bộ lọc khu vực, trạng thái hoặc từ khóa tìm kiếm."
          action={
            <Button
              variant="outline"
              onClick={() => {
                setQ('');
                setRegion('');
                setProvince('');
                setTierId('');
                setStaffId('');
                setStatus('');
                setDebtFilter('');
                setMissingInfo(false);
                setPage(1);
              }}
            >
              Xóa tất cả bộ lọc
            </Button>
          }
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto max-h-[640px]">
            <table className="w-full text-sm border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 z-10 text-xs text-slate-600">
                <tr>
                  {canManageAll && (
                    <th className="p-3 w-9 text-center">
                      <input
                        type="checkbox"
                        checked={items.length > 0 && items.every((i) => selectedIds.includes(i.id))}
                        onChange={(e) => {
                          if (e.target.checked) setSelectedIds(items.map((i) => i.id));
                          else setSelectedIds([]);
                        }}
                      />
                    </th>
                  )}
                  <th className="p-3 text-left font-semibold cursor-pointer" onClick={() => toggleSort('dealer_code')}>
                    Mã
                  </th>
                  <th className="p-3 text-left font-semibold cursor-pointer" onClick={() => toggleSort('name')}>
                    Tên đại lý
                  </th>
                  <th className="p-3 text-left font-semibold">Miền / Tỉnh</th>
                  <th className="p-3 text-left font-semibold">Cấp &amp; Phụ trách</th>
                  <th className="p-3 text-right font-semibold cursor-pointer" onClick={() => toggleSort('rev_1m')}>
                    DT 1T
                  </th>
                  <th className="p-3 text-right font-semibold cursor-pointer" onClick={() => toggleSort('rev_3m')}>
                    DT 3T
                  </th>
                  <th className="p-3 text-right font-semibold cursor-pointer" onClick={() => toggleSort('rev_6m')}>
                    DT 6T
                  </th>
                  <th className="p-3 text-right font-semibold cursor-pointer" onClick={() => toggleSort('rev_12m')}>
                    DT 12T
                  </th>
                  {user.role_id !== 'warehouse' && (
                    <th className="p-3 text-right font-semibold cursor-pointer" onClick={() => toggleSort('current_debt')}>
                      Công nợ
                    </th>
                  )}
                  <th className="p-3 text-left font-semibold cursor-pointer" onClick={() => toggleSort('last_order_date')}>
                    Nhập gần nhất
                  </th>
                  <th className="p-3 text-left font-semibold">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((d) => {
                  const zalo = getZaloUrl(d.phone);
                  return (
                    <tr key={d.id} className="hover:bg-slate-50/80 transition-colors">
                      {canManageAll && (
                        <td className="p-3 text-center">
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(d.id)}
                            onChange={(e) => {
                              if (e.target.checked) setSelectedIds((prev) => [...prev, d.id]);
                              else setSelectedIds((prev) => prev.filter((x) => x !== d.id));
                            }}
                          />
                        </td>
                      )}
                      <td className="p-3 font-mono text-xs text-slate-600 whitespace-nowrap">{d.dealer_code}</td>
                      <td className="p-3 min-w-[210px]">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            onClick={() => onSelectDealer(d.id)}
                            className="font-semibold text-slate-900 hover:text-[#1E6BFF] text-left cursor-pointer"
                          >
                            {d.name}
                          </button>
                          {d.missing_info === 1 && <Badge tone="amber">Thiếu thông tin</Badge>}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-2">
                          <span>{d.contact_name || 'Chưa cập nhật'}</span>
                          <span aria-hidden="true">·</span>
                          {d.phone ? (
                            <span className="inline-flex items-center gap-1.5">
                              <a href={`tel:${d.phone}`} className="hover:text-[#1E6BFF] tabular-nums">
                                {formatPhoneVi(d.phone)}
                              </a>
                              {zalo && (
                                <a href={zalo} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">
                                  Zalo
                                </a>
                              )}
                            </span>
                          ) : (
                            <span className="text-amber-700">Chưa cập nhật SĐT</span>
                          )}
                        </div>
                      </td>
                      <td className="p-3 whitespace-nowrap">
                        <div className="flex flex-col items-start gap-1">
                          <RegionBadge region={d.region} />
                          <span className="text-xs text-slate-600">{d.province || 'Chưa cập nhật'}</span>
                        </div>
                      </td>
                      <td className="p-3 whitespace-nowrap">
                        <div className="text-xs font-medium text-slate-900">{d.tier_name}</div>
                        <div className="text-xs text-slate-500">{d.staff_name || 'Chưa phân công'}</div>
                      </td>
                      <td className="p-3 text-right tabular-nums text-xs text-slate-700 whitespace-nowrap">{formatShortVnd(d.rev_1m)}</td>
                      <td className="p-3 text-right tabular-nums text-xs font-semibold text-slate-900 whitespace-nowrap">{formatShortVnd(d.rev_3m)}</td>
                      <td className="p-3 text-right tabular-nums text-xs text-slate-700 whitespace-nowrap">{formatShortVnd(d.rev_6m)}</td>
                      <td className="p-3 text-right tabular-nums text-xs text-slate-700 whitespace-nowrap">{formatShortVnd(d.rev_12m)}</td>
                      {user.role_id !== 'warehouse' && (
                        <td className="p-3 text-right tabular-nums text-xs whitespace-nowrap">
                          <div className={Number(d.overdue_debt) > 0 ? 'font-semibold text-red-600' : 'text-slate-800'}>
                            {formatShortVnd(d.current_debt)}
                          </div>
                          {Number(d.current_debt) > d.effective_credit_limit && (
                            <span className="text-[10px] text-red-600 font-semibold">Vượt hạn mức</span>
                          )}
                        </td>
                      )}
                      <td className="p-3 whitespace-nowrap text-xs">
                        {d.last_order_date ? (
                          <div>
                            <div className={lastOrderColor(d.days_since_last_order)}>
                              {d.days_since_last_order} ngày trước
                            </div>
                            <div className="text-slate-400 tabular-nums">{formatDateVi(d.last_order_date)}</div>
                          </div>
                        ) : (
                          <span className="text-slate-400">Chưa có đơn</span>
                        )}
                      </td>
                      <td className="p-3 whitespace-nowrap">
                        <StatusBadge status={d.computed_status} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination page={page} totalPages={totalPages} total={total} pageSize={20} onPageChange={setPage} />
        </div>
      )}

      {/* Dealer Detail Drawer */}
      <Drawer
        open={Boolean(selectedDealerId)}
        onClose={() => onSelectDealer(null)}
        title={detail ? `${detail.dealer.dealer_code} · ${detail.dealer.name}` : 'Hồ sơ đại lý'}
        width="max-w-4xl"
      >
        {detailLoading || !detail ? (
          <SkeletonRows rows={6} cols={3} />
        ) : (
          <div className="space-y-5">
            {/* Top Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <RegionBadge region={detail.dealer.region} />
                  <StatusBadge status={detail.dealer.computed_status} />
                  <Badge tone="neutral">{detail.dealer.tier_name} (CK {detail.dealer.discount_pct}%)</Badge>
                  {detail.dealer.missing_info === 1 && <Badge tone="amber">Thiếu thông tin</Badge>}
                </div>
                <div className="text-xs text-slate-500">
                  Phụ trách: <span className="font-medium text-slate-800">{detail.dealer.staff_name || 'Chưa phân công'}</span> ·{' '}
                  Chi nhánh: <span className="font-medium text-slate-800">{detail.dealer.branches}</span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {user.role_id !== 'warehouse' && user.role_id !== 'accountant' && (
                  <>
                    <Button variant="outline" size="sm" onClick={() => openEditForm(detail.dealer)}>
                      Chỉnh sửa
                    </Button>
                    <Button size="sm" onClick={() => onCreateOrderForDealer(detail.dealer.id)}>
                      <Plus className="w-3.5 h-3.5" />
                      Lên đơn hàng
                    </Button>
                  </>
                )}
              </div>
            </div>

            <Tabs
              active={detailTab}
              onChange={setDetailTab}
              tabs={[
                { key: 'overview', label: 'Tổng quan' },
                { key: 'orders', label: 'Đơn hàng', count: detail.orders.length },
                ...(user.role_id !== 'warehouse' ? [{ key: 'debt', label: 'Công nợ & Thanh toán', count: detail.invoices.length }] : []),
                { key: 'revenue', label: 'Doanh thu' },
                { key: 'care', label: 'Chăm sóc', count: detail.careActivities.length },
                { key: 'warranty', label: 'Bảo hành', count: detail.warrantyRecords.length },
                { key: 'support', label: 'Hỗ trợ đã nhận', count: detail.supportItems.length },
                { key: 'files', label: 'Phân công & Tệp' },
              ]}
            />

            {detailTab === 'overview' && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <Card padding="p-4" className="space-y-2.5 text-sm">
                    <h4 className="font-semibold text-slate-900">Thông tin liên hệ &amp; Địa chỉ</h4>
                    <div><span className="text-slate-500">Người liên hệ:</span> {detail.dealer.contact_name || 'Chưa cập nhật'}</div>
                    <div className="flex items-center gap-2">
                      <span className="text-slate-500">Điện thoại:</span>
                      {detail.dealer.phone ? (
                        <>
                          <a href={`tel:${detail.dealer.phone}`} className="font-medium text-[#1E6BFF] inline-flex items-center gap-1">
                            <Phone className="w-3.5 h-3.5" />
                            {formatPhoneVi(detail.dealer.phone)}
                          </a>
                          {getZaloUrl(detail.dealer.phone) && (
                            <a href={getZaloUrl(detail.dealer.phone)!} target="_blank" rel="noreferrer" className="text-xs px-2 py-0.5 rounded bg-blue-50 text-blue-700 inline-flex items-center gap-1">
                              <MessageSquare className="w-3 h-3" /> Zalo
                            </a>
                          )}
                        </>
                      ) : (
                        <span className="text-amber-700">Chưa cập nhật</span>
                      )}
                    </div>
                    <div><span className="text-slate-500">Địa chỉ:</span> {detail.dealer.address || 'Chưa cập nhật'}</div>
                    <div><span className="text-slate-500">Tỉnh/Thành:</span> {detail.dealer.province || 'Chưa cập nhật'}</div>
                    {detail.dealer.address && (
                      <a
                        href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${detail.dealer.name} ${detail.dealer.address}`)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#1E6BFF] hover:underline"
                      >
                        <MapPin className="w-3.5 h-3.5" />
                        Mở vị trí trên Google Maps
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </Card>

                  <Card padding="p-4" className="space-y-2.5 text-sm">
                    <h4 className="font-semibold text-slate-900">Hạn mức &amp; Thưởng doanh số tháng</h4>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Hạn mức công nợ:</span>
                      <span className="font-semibold tabular-nums">{formatVnd(detail.dealer.effective_credit_limit)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Thời hạn thanh toán:</span>
                      <span className="font-medium">{detail.dealer.effective_payment_terms} ngày</span>
                    </div>
                    {user.role_id !== 'warehouse' && (
                      <div className="flex justify-between">
                        <span className="text-slate-500">Công nợ hiện tại:</span>
                        <span className={`font-semibold tabular-nums ${Number(detail.dealer.overdue_debt) > 0 ? 'text-red-600' : 'text-slate-900'}`}>
                          {formatVnd(detail.dealer.current_debt)}
                        </span>
                      </div>
                    )}
                    <div className="pt-2 border-t border-slate-100">
                      <div className="flex justify-between text-xs mb-1">
                        <span>Doanh số tháng này: <strong>{formatVnd(detail.dealer.rev_cur_month)}</strong></span>
                        <span className="text-[#1E6BFF] font-semibold">Mức thưởng đạt: {detail.dealer.achieved_bonus_pct}%</span>
                      </div>
                      {detail.dealer.next_bonus_milestone && (
                        <>
                          <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-[#1E6BFF]"
                              style={{
                                width: `${Math.min(100, Math.round((detail.dealer.rev_cur_month / detail.dealer.next_bonus_milestone.minRevenueVnd) * 100))}%`,
                              }}
                            />
                          </div>
                          <div className="text-xs text-slate-500 mt-1 tabular-nums">
                            Còn thiếu <strong>{formatVnd(detail.dealer.next_bonus_milestone.remainingVnd)}</strong> để đạt {detail.dealer.next_bonus_milestone.label} ({detail.dealer.next_bonus_milestone.bonusPct}%)
                          </div>
                        </>
                      )}
                    </div>
                  </Card>
                </div>

                {detail.branches.length > 0 && (
                  <Card padding="p-4">
                    <h4 className="text-sm font-semibold text-slate-900 mb-2">Danh sách chi nhánh ({detail.branches.length})</h4>
                    <div className="divide-y divide-slate-100 text-xs">
                      {detail.branches.map((b) => (
                        <div key={b.id} className="py-2 flex justify-between gap-2">
                          <span className="font-medium text-slate-800">{b.branch_name}</span>
                          <span className="text-slate-500">{b.address}</span>
                        </div>
                      ))}
                    </div>
                  </Card>
                )}

                <Card padding="p-4">
                  <h4 className="text-sm font-semibold text-slate-900 mb-2">Chính sách đại lý chính hãng LEDPRO</h4>
                  <ul className="space-y-1.5 text-xs text-slate-600 list-disc pl-4">
                    {detail.policy.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                </Card>
              </div>
            )}

            {detailTab === 'orders' && (
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="p-2.5 text-left">Mã đơn</th>
                      <th className="p-2.5 text-left">Ngày đặt</th>
                      <th className="p-2.5 text-left">Kho xuất</th>
                      <th className="p-2.5 text-left">Trạng thái</th>
                      <th className="p-2.5 text-right">Tổng sau VAT</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {detail.orders.map((o) => (
                      <tr key={o.id}>
                        <td className="p-2.5 font-mono font-medium text-slate-900">{o.order_code}</td>
                        <td className="p-2.5 tabular-nums">{formatDateVi(o.order_date)}</td>
                        <td className="p-2.5">{o.warehouse_name}</td>
                        <td className="p-2.5"><StatusBadge status={o.status} /></td>
                        <td className="p-2.5 text-right font-semibold tabular-nums">{formatVnd(o.total_after_vat_vnd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {detailTab === 'debt' && user.role_id !== 'warehouse' && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <Card padding="p-3.5">
                    <div className="text-xs text-slate-500">Tổng công nợ phải thu</div>
                    <div className="text-lg font-bold text-slate-900 tabular-nums mt-1">{formatVnd(detail.dealer.current_debt)}</div>
                  </Card>
                  <Card padding="p-3.5">
                    <div className="text-xs text-slate-500">Nợ quá hạn</div>
                    <div className="text-lg font-bold text-red-600 tabular-nums mt-1">{formatVnd(detail.dealer.overdue_debt)}</div>
                  </Card>
                </div>
                <div className="border border-slate-200 rounded-xl overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="p-2.5 text-left">Số hóa đơn</th>
                        <th className="p-2.5 text-left">Ngày HĐ</th>
                        <th className="p-2.5 text-left">Hạn TT</th>
                        <th className="p-2.5 text-right">Tổng tiền</th>
                        <th className="p-2.5 text-right">Đã thu</th>
                        <th className="p-2.5 text-left">Trạng thái</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {detail.invoices.map((inv) => (
                        <tr key={inv.id}>
                          <td className="p-2.5 font-mono font-medium">{inv.invoice_code}</td>
                          <td className="p-2.5 tabular-nums">{formatDateVi(inv.invoice_date)}</td>
                          <td className="p-2.5 tabular-nums">{formatDateVi(inv.due_date)}</td>
                          <td className="p-2.5 text-right tabular-nums">{formatVnd(inv.total_vnd)}</td>
                          <td className="p-2.5 text-right tabular-nums text-emerald-700">{formatVnd(inv.paid_vnd)}</td>
                          <td className="p-2.5"><StatusBadge status={inv.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {detailTab === 'revenue' && (
              <div className="space-y-5">
                <Card padding="p-4">
                  <h4 className="text-sm font-semibold text-slate-900 mb-3">Doanh thu 12 tháng gần nhất</h4>
                  <div className="h-[220px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={detail.revenue12m}>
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
                  <h4 className="text-sm font-semibold text-slate-900 mb-2">Cơ cấu nhóm sản phẩm đã nhập</h4>
                  <div className="divide-y divide-slate-100 text-xs">
                    {detail.productMix.map((pm) => (
                      <div key={pm.category} className="py-2 flex justify-between">
                        <span className="font-medium text-slate-800">{pm.category}</span>
                        <span className="tabular-nums">{pm.qty} sản phẩm · <strong>{formatVnd(pm.revenue)}</strong></span>
                      </div>
                    ))}
                  </div>
                </Card>
              </div>
            )}

            {detailTab === 'care' && (
              <div className="space-y-4">
                {user.role_id !== 'warehouse' && user.role_id !== 'accountant' && (
                  <form onSubmit={handleAddCare} className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                    <div className="text-xs font-semibold text-slate-900">Ghi nhận chăm sóc nhanh</div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <select
                        value={careType}
                        onChange={(e) => setCareType(e.target.value as typeof careType)}
                        className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                      >
                        <option value="Gọi điện">Gọi điện</option>
                        <option value="Zalo">Zalo</option>
                        <option value="Thăm trực tiếp">Thăm trực tiếp</option>
                        <option value="Đào tạo">Đào tạo</option>
                        <option value="Khiếu nại">Khiếu nại</option>
                      </select>
                      <input
                        type="date"
                        value={careFollowUp}
                        onChange={(e) => setCareFollowUp(e.target.value)}
                        className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                        title="Ngày hẹn gọi lại"
                      />
                    </div>
                    <input
                      type="text"
                      required
                      value={careSummary}
                      onChange={(e) => setCareSummary(e.target.value)}
                      placeholder="Nội dung trao đổi với đại lý..."
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={careOutcome}
                        onChange={(e) => setCareOutcome(e.target.value)}
                        placeholder="Kết quả / Bước tiếp theo..."
                        className="flex-1 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                      />
                      <Button type="submit" size="sm">Lưu nhật ký</Button>
                    </div>
                  </form>
                )}

                <div className="divide-y divide-slate-100">
                  {detail.careActivities.map((ca) => (
                    <div key={ca.id} className="py-3 text-xs space-y-1">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Badge tone={ca.activity_type === 'Khiếu nại' ? 'red' : 'blue'}>{ca.activity_type}</Badge>
                          <span className="font-medium text-slate-800">{ca.staff_name || 'NVKD'}</span>
                        </div>
                        <span className="text-slate-400 tabular-nums">{formatDateTimeVi(ca.activity_date)}</span>
                      </div>
                      <p className="text-slate-700">{ca.summary}</p>
                      {ca.outcome && <p className="text-slate-500">Kết quả: {ca.outcome}</p>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {detailTab === 'warranty' && (
              <div className="border border-slate-200 rounded-xl overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="p-2.5 text-left">Số Serial</th>
                      <th className="p-2.5 text-left">Sản phẩm</th>
                      <th className="p-2.5 text-left">Ngày bán</th>
                      <th className="p-2.5 text-left">Hết hạn BH</th>
                      <th className="p-2.5 text-left">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {detail.warrantyRecords.length === 0 ? (
                      <tr><td colSpan={5} className="p-6 text-center text-slate-400">Chưa có mã serial bảo hành ghi nhận.</td></tr>
                    ) : (
                      detail.warrantyRecords.map((wr) => (
                        <tr key={wr.id}>
                          <td className="p-2.5 font-mono font-semibold text-[#1E6BFF]">{wr.serial_code}</td>
                          <td className="p-2.5">{wr.product_name}</td>
                          <td className="p-2.5 tabular-nums">{formatDateVi(wr.sale_date)}</td>
                          <td className="p-2.5 tabular-nums">{formatDateVi(wr.warranty_expiry_date)}</td>
                          <td className="p-2.5"><StatusBadge status={wr.status} /></td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {detailTab === 'support' && (
              <div className="space-y-4">
                {user.role_id !== 'warehouse' && user.role_id !== 'accountant' && (
                  <form onSubmit={handleAddSupportItem} className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex flex-wrap gap-2">
                    <select
                      value={supportName}
                      onChange={(e) => setSupportName(e.target.value)}
                      className="flex-1 min-w-[220px] px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                    >
                      <option value="Bảng hiệu LEDPRO mica hộp đèn (2.4m x 0.8m)">Bảng hiệu LEDPRO mica hộp đèn (2.4m x 0.8m)</option>
                      <option value="Áo đồng phục kỹ thuật viên LEDPRO">Áo đồng phục kỹ thuật viên LEDPRO</option>
                      <option value="Bảng căn chỉnh đèn laser chuyên dụng LEDPRO">Bảng căn chỉnh đèn laser chuyên dụng LEDPRO</option>
                      <option value="Bạt phủ capo bảo vệ xe LEDPRO">Bạt phủ capo bảo vệ xe LEDPRO</option>
                      <option value="Kệ trưng bày demo đèn tăng sáng + Bộ catalogue">Kệ trưng bày demo đèn tăng sáng + Bộ catalogue</option>
                    </select>
                    <input
                      type="number"
                      min={1}
                      value={supportQty}
                      onChange={(e) => setSupportQty(Number(e.target.value))}
                      className="w-20 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                    <Button type="submit" size="sm">Cấp vật phẩm</Button>
                  </form>
                )}

                <div className="divide-y divide-slate-100 text-xs">
                  {detail.supportItems.length === 0 ? (
                    <div className="py-6 text-center text-slate-400">Chưa ghi nhận vật phẩm hỗ trợ nào.</div>
                  ) : (
                    detail.supportItems.map((si) => (
                      <div key={si.id} className="py-2.5 flex justify-between gap-2">
                        <div>
                          <div className="font-medium text-slate-900">{si.item_name} (SL: {si.quantity})</div>
                          <div className="text-slate-500">{si.note}</div>
                        </div>
                        <span className="text-slate-500 tabular-nums shrink-0">{formatDateVi(si.delivered_date)}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {detailTab === 'files' && (
              <div className="space-y-4 text-xs">
                <Card padding="p-4">
                  <h4 className="font-semibold text-slate-900 mb-2">Lịch sử bàn giao nhân viên phụ trách</h4>
                  <div className="divide-y divide-slate-100">
                    {detail.assignmentHistory.map((ah) => (
                      <div key={ah.id} className="py-2 flex justify-between gap-2">
                        <div>
                          <span className="font-medium text-slate-800">
                            {ah.from_staff_name ? `${ah.from_staff_name} → ` : ''}{ah.to_staff_name || 'Chưa phân công'}
                          </span>
                          <div className="text-slate-500">{ah.handover_note} (bởi {ah.assigned_by})</div>
                        </div>
                        <span className="text-slate-400 tabular-nums shrink-0">{formatDateTimeVi(ah.assigned_at)}</span>
                      </div>
                    ))}
                  </div>
                </Card>

                <Card padding="p-4">
                  <h4 className="font-semibold text-slate-900 mb-2">Tệp đính kèm đại lý (Hợp đồng &amp; Ảnh bảng hiệu)</h4>
                  <div className="space-y-2 text-slate-600">
                    <div className="p-2.5 rounded-lg border border-slate-200 flex justify-between items-center">
                      <span>Hợp_đồng_đại_lý_{detail.dealer.dealer_code}.pdf</span>
                      <span className="text-slate-400">Đã ký điện tử</span>
                    </div>
                    <div className="p-2.5 rounded-lg border border-slate-200 flex justify-between items-center">
                      <span>Ảnh_nghiệm_thu_bảng_hiệu_{detail.dealer.dealer_code}.jpg</span>
                      <span className="text-slate-400">Đã duyệt</span>
                    </div>
                  </div>
                </Card>
              </div>
            )}
          </div>
        )}
      </Drawer>

      {/* Add / Edit Dealer Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingDealer ? `Chỉnh sửa: ${editingDealer.name}` : 'Thêm đại lý mới'}
        maxWidth="max-w-2xl"
      >
        <div className="space-y-4">
          {dupWarning && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 space-y-2">
              <div className="flex items-center gap-2 font-semibold">
                <AlertCircle className="w-4 h-4 text-amber-700" />
                Phát hiện đại lý có SĐT hoặc tên tương tự: {dupWarning.dealer_code} – {dupWarning.name}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setFormOpen(false);
                    onSelectDealer(dupWarning.id);
                  }}
                >
                  Mở đại lý hiện có
                </Button>
                <Button size="sm" variant="amber" onClick={() => void submitDealerForm(true)}>
                  Vẫn tạo mới
                </Button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Tên đại lý / Gara *</label>
              <input
                type="text"
                required
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Người liên hệ</label>
              <input
                type="text"
                value={formData.contact_name}
                onChange={(e) => setFormData({ ...formData, contact_name: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Số điện thoại</label>
              <input
                type="text"
                value={formData.phone}
                onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Địa chỉ</label>
              <input
                type="text"
                value={formData.address}
                onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Tỉnh / Thành phố</label>
              <select
                value={formData.province}
                onChange={(e) => {
                  const prov = e.target.value;
                  const found = meta.provinceRegions.find((p) => p.province === prov);
                  setFormData({ ...formData, province: prov, region: found?.region || formData.region });
                }}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                {meta.provinceRegions.map((p) => (
                  <option key={p.province} value={p.province}>
                    {p.province} ({p.region})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Cấp đại lý</label>
              <select
                value={formData.tier_id}
                onChange={(e) => setFormData({ ...formData, tier_id: Number(e.target.value) })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                {meta.tiers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} (CK {t.discount_pct}%)
                  </option>
                ))}
              </select>
            </div>
            {canManageAll && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nhân viên phụ trách</label>
                <select
                  value={formData.staff_id || ''}
                  onChange={(e) => setFormData({ ...formData, staff_id: e.target.value ? Number(e.target.value) : null })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">-- Chưa phân công --</option>
                  {meta.staff.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Số chi nhánh</label>
              <input
                type="number"
                min={1}
                value={formData.branches}
                onChange={(e) => setFormData({ ...formData, branches: Number(e.target.value) })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <Button variant="outline" onClick={() => setFormOpen(false)}>Hủy</Button>
            <Button onClick={() => void submitDealerForm(false)}>
              {editingDealer ? 'Lưu thay đổi' : 'Tạo đại lý'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Bulk Assign Staff Modal */}
      <Modal open={bulkModalOpen} onClose={() => setBulkModalOpen(false)} title={`Phân công nhân viên cho ${selectedIds.length} đại lý`}>
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Nhân viên nhận bàn giao</label>
            <select
              value={bulkStaffId}
              onChange={(e) => setBulkStaffId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {meta.staff.map((s) => (
                <option key={s.id} value={s.id}>{s.name} ({s.title})</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Ghi chú bàn giao</label>
            <input
              type="text"
              value={bulkNote}
              onChange={(e) => setBulkNote(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setBulkModalOpen(false)}>Hủy</Button>
            <Button onClick={() => void handleBulkAssign()}>
              <UserPlus className="w-4 h-4" />
              Xác nhận bàn giao
            </Button>
          </div>
        </div>
      </Modal>

      {/* Import Excel/CSV Preview Modal */}
      <Modal open={importOpen} onClose={() => setImportOpen(false)} title="Nhập danh sách đại lý từ CSV (Xem trước & Kiểm tra trùng)" maxWidth="max-w-2xl">
        <div className="space-y-4">
          <p className="text-xs text-slate-600">
            Dán dữ liệu CSV theo cột: <code className="font-mono bg-slate-100 px-1 rounded">Tên đại lý, Người liên hệ, Số điện thoại, Địa chỉ, Tỉnh/Thành, Miền</code>
          </p>
          <textarea
            rows={5}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            className="w-full p-3 text-xs font-mono border border-slate-300 rounded-lg"
          />
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => void handleImportPreview(false)}>
              Kiểm tra trùng lặp
            </Button>
            {importPreview && importPreview.validNewCount > 0 && (
              <Button size="sm" onClick={() => void handleImportPreview(true)}>
                Nhập {importPreview.validNewCount} đại lý hợp lệ
              </Button>
            )}
          </div>
          {importPreview && (
            <div className="border border-slate-200 rounded-xl overflow-hidden text-xs">
              <div className="bg-slate-50 px-3 py-2 border-b border-slate-200 font-medium">
                Tổng {importPreview.totalRows} dòng · Hợp lệ mới: {importPreview.validNewCount} · Trùng lặp: {importPreview.duplicateCount}
              </div>
              <div className="max-h-48 overflow-y-auto divide-y divide-slate-100">
                {importPreview.preview.map((r) => (
                  <div key={r.rowIndex} className="px-3 py-2 flex items-center justify-between">
                    <span>#{r.rowIndex} · {r.name} ({r.phone})</span>
                    {r.isDuplicate ? (
                      <Badge tone="amber">Trùng: {r.duplicateInfo}</Badge>
                    ) : (
                      <Badge tone="green">Mới hợp lệ</Badge>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
