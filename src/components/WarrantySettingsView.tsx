import React, { useEffect, useState } from 'react';
import { Plus, Save, Search, ShieldCheck } from 'lucide-react';
import { apiFetch, type AuthUser } from '../lib/api';
import { COMPANY_INFO, formatDateTimeVi, formatDateVi, formatVnd } from '../lib/format';
import { Badge, Button, Card, Modal, RegionBadge, SkeletonRows, StatusBadge, Tabs } from './ui';

export function WarrantyView({
  initialSerial,
  notifyToast,
}: {
  initialSerial?: string;
  notifyToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [tab, setTab] = useState<'lookup' | 'tickets'>('lookup');
  const [serialInput, setSerialInput] = useState(initialSerial || 'LP-A9N-2605-000123');
  const [lookupResult, setLookupResult] = useState<{
    serial_code: string;
    product_name: string;
    sku: string;
    category: string;
    tech_highlights: string;
    dealer_code: string;
    dealer_name: string;
    dealer_phone: string;
    dealer_province: string;
    order_code: string;
    sale_date: string;
    warranty_expiry_date: string;
    status: string;
    last_claim_note: string;
  } | null>(null);
  const [lookupError, setLookupError] = useState('');
  const [warrantyList, setWarrantyList] = useState<Array<{ id: number; serial_code: string; product_name: string; dealer_name: string; province: string; sale_date: string; warranty_expiry_date: string; status: string }>>([]);

  const [tickets, setTickets] = useState<Array<{ id: number; ticket_code: string; dealer_name: string; province: string; category: string; priority: string; subject: string; status: string; response_hours: number; created_at: string }>>([]);
  const [ticketModalOpen, setTicketModalOpen] = useState(false);
  const [dealersChoice, setDealersChoice] = useState<Array<{ id: number; dealer_code: string; name: string }>>([]);
  const [tDealerId, setTDealerId] = useState(1);
  const [tCategory, setTCategory] = useState<'Kỹ thuật' | 'Bảo hành' | 'Đổi trả' | 'Giao nhận'>('Kỹ thuật');
  const [tPriority, setTPriority] = useState<'Thấp' | 'Trung bình' | 'Cao'>('Trung bình');
  const [tSubject, setTSubject] = useState('');
  const [tDesc, setTDesc] = useState('');

  function doLookup(serial: string) {
    if (!serial.trim()) return;
    setLookupError('');
    apiFetch<{ record: typeof lookupResult }>(`/api/warranty/${encodeURIComponent(serial.trim())}`)
      .then((res) => setLookupResult(res.record))
      .catch((err) => {
        setLookupResult(null);
        setLookupError(err instanceof Error ? err.message : 'Không tìm thấy số serial.');
      });
  }

  function loadTickets() {
    apiFetch<{ items: typeof tickets }>('/api/support-tickets')
      .then((res) => setTickets(res.items))
      .catch(() => {});
  }

  useEffect(() => {
    if (initialSerial) {
      setSerialInput(initialSerial);
      doLookup(initialSerial);
    } else {
      doLookup('LP-A9N-2605-000123');
    }
    apiFetch<{ items: typeof warrantyList }>('/api/warranty')
      .then((res) => setWarrantyList(res.items))
      .catch(() => {});
    loadTickets();
    apiFetch<{ items: Array<{ id: number; dealer_code: string; name: string }> }>('/api/dealers?pageSize=30')
      .then((res) => {
        setDealersChoice(res.items);
        if (res.items[0]) setTDealerId(res.items[0].id);
      })
      .catch(() => {});
  }, [initialSerial]);

  async function submitTicket(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch<{ ticket_code: string }>('/api/support-tickets', {
        method: 'POST',
        body: JSON.stringify({
          dealer_id: tDealerId,
          category: tCategory,
          priority: tPriority,
          subject: tSubject,
          description: tDesc,
        }),
      });
      notifyToast('success', `Đã tạo phiếu hỗ trợ ${res.ticket_code}.`);
      setTicketModalOpen(false);
      setTSubject('');
      setTDesc('');
      loadTickets();
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : 'Không thể tạo phiếu hỗ trợ.');
    }
  }

  async function updateTicketStatus(id: number, status: string) {
    try {
      await apiFetch(`/api/support-tickets/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      notifyToast('success', 'Đã cập nhật trạng thái phiếu hỗ trợ.');
      loadTickets();
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : 'Lỗi cập nhật phiếu.');
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900" style={{ fontFamily: 'var(--font-display)' }}>
            Tra cứu Bảo hành &amp; Hỗ trợ Đại lý
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Kiểm tra bảo hành điện tử 12 tháng theo số Serial sản phẩm LEDPRO và xử lý yêu cầu kỹ thuật / đổi trả
          </p>
        </div>
        <Button size="sm" onClick={() => setTicketModalOpen(true)}>
          <Plus className="w-3.5 h-3.5" />
          Tạo phiếu hỗ trợ
        </Button>
      </div>

      <Tabs
        active={tab}
        onChange={(k) => setTab(k as typeof tab)}
        tabs={[
          { key: 'lookup', label: 'Tra cứu bảo hành Serial', count: warrantyList.length },
          { key: 'tickets', label: 'Phiếu hỗ trợ đại lý', count: tickets.length },
        ]}
      />

      {tab === 'lookup' ? (
        <div className="space-y-5">
          <Card padding="p-5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                doLookup(serialInput);
              }}
              className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center"
            >
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={serialInput}
                  onChange={(e) => setSerialInput(e.target.value)}
                  placeholder="Nhập mã serial (vd: LP-A9N-2605-000123 hoặc LP-A11U-2605-000124)..."
                  className="w-full pl-9 pr-3 py-2.5 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <Button type="submit" size="lg">
                <ShieldCheck className="w-4 h-4" />
                Tra cứu bảo hành
              </Button>
            </form>

            {lookupError && (
              <div className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">{lookupError}</div>
            )}

            {lookupResult && (
              <div className="mt-5 p-4 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-base text-[#1E6BFF]">{lookupResult.serial_code}</span>
                    <StatusBadge status={lookupResult.status} />
                  </div>
                  <div className="font-semibold text-slate-900">{lookupResult.product_name} ({lookupResult.sku})</div>
                  <div className="text-xs text-slate-600">{lookupResult.tech_highlights}</div>
                </div>
                <div className="space-y-1 text-xs">
                  <div><strong>Đại lý phân phối:</strong> {lookupResult.dealer_name} ({lookupResult.dealer_code})</div>
                  <div><strong>Tỉnh/Thành:</strong> {lookupResult.dealer_province} · <strong>Đơn hàng:</strong> {lookupResult.order_code}</div>
                  <div><strong>Ngày bán:</strong> <span className="tabular-nums">{formatDateVi(lookupResult.sale_date)}</span></div>
                  <div><strong>Hết hạn bảo hành:</strong> <span className="tabular-nums font-bold text-emerald-700">{formatDateVi(lookupResult.warranty_expiry_date)}</span></div>
                  {lookupResult.last_claim_note && <div className="text-amber-800">Ghi chú BH: {lookupResult.last_claim_note}</div>}
                </div>
              </div>
            )}
          </Card>

          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="p-3 text-left">Số Serial</th>
                  <th className="p-3 text-left">Sản phẩm</th>
                  <th className="p-3 text-left">Đại lý</th>
                  <th className="p-3 text-left">Ngày bán</th>
                  <th className="p-3 text-left">Hết hạn BH</th>
                  <th className="p-3 text-left">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {warrantyList.map((w) => (
                  <tr key={w.id} className="hover:bg-slate-50">
                    <td className="p-3">
                      <button
                        onClick={() => { setSerialInput(w.serial_code); doLookup(w.serial_code); }}
                        className="font-mono font-semibold text-[#1E6BFF] hover:underline cursor-pointer"
                      >
                        {w.serial_code}
                      </button>
                    </td>
                    <td className="p-3">{w.product_name}</td>
                    <td className="p-3">{w.dealer_name} ({w.province})</td>
                    <td className="p-3 tabular-nums">{formatDateVi(w.sale_date)}</td>
                    <td className="p-3 tabular-nums">{formatDateVi(w.warranty_expiry_date)}</td>
                    <td className="p-3"><StatusBadge status={w.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="p-3 text-left">Mã phiếu</th>
                <th className="p-3 text-left">Đại lý</th>
                <th className="p-3 text-left">Loại / Mức độ</th>
                <th className="p-3 text-left">Nội dung yêu cầu</th>
                <th className="p-3 text-right">Phản hồi</th>
                <th className="p-3 text-left">Trạng thái</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {tickets.map((t) => (
                <tr key={t.id} className="hover:bg-slate-50">
                  <td className="p-3 font-mono font-semibold">{t.ticket_code}</td>
                  <td className="p-3">
                    <div className="font-medium text-slate-900">{t.dealer_name}</div>
                    <div className="text-slate-400">{t.province}</div>
                  </td>
                  <td className="p-3">
                    <Badge tone="neutral">{t.category}</Badge>
                    <span className="ml-1 text-slate-500">{t.priority}</span>
                  </td>
                  <td className="p-3 font-medium text-slate-800">{t.subject}</td>
                  <td className="p-3 text-right tabular-nums text-slate-500">{t.response_hours} giờ</td>
                  <td className="p-3">
                    <select
                      value={t.status}
                      onChange={(e) => void updateTicketStatus(t.id, e.target.value)}
                      className="px-2 py-1 border border-slate-300 rounded bg-white text-xs"
                    >
                      <option value="Mới">Mới</option>
                      <option value="Đang xử lý">Đang xử lý</option>
                      <option value="Chờ phản hồi">Chờ phản hồi</option>
                      <option value="Đã giải quyết">Đã giải quyết</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={ticketModalOpen} onClose={() => setTicketModalOpen(false)} title="Tạo phiếu hỗ trợ đại lý">
        <form onSubmit={submitTicket} className="space-y-4 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Đại lý yêu cầu</label>
            <select value={tDealerId} onChange={(e) => setTDealerId(Number(e.target.value))} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
              {dealersChoice.map((d) => (
                <option key={d.id} value={d.id}>{d.dealer_code} · {d.name}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Phân loại</label>
              <select value={tCategory} onChange={(e) => setTCategory(e.target.value as typeof tCategory)} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                <option value="Kỹ thuật">Kỹ thuật</option>
                <option value="Bảo hành">Bảo hành</option>
                <option value="Đổi trả">Đổi trả</option>
                <option value="Giao nhận">Giao nhận</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Độ ưu tiên</label>
              <select value={tPriority} onChange={(e) => setTPriority(e.target.value as typeof tPriority)} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                <option value="Thấp">Thấp</option>
                <option value="Trung bình">Trung bình</option>
                <option value="Cao">Cao</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Tiêu đề *</label>
            <input type="text" required value={tSubject} onChange={(e) => setTSubject(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Mô tả chi tiết *</label>
            <textarea rows={3} required value={tDesc} onChange={(e) => setTDesc(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setTicketModalOpen(false)}>Hủy</Button>
            <Button type="submit">Tạo phiếu</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function SettingsView({
  user,
  onSettingsUpdated,
  notifyToast,
}: {
  user: AuthUser;
  onSettingsUpdated: () => void;
  notifyToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [tab, setTab] = useState<'general' | 'tiers' | 'products' | 'provinces' | 'audit'>('general');
  const [loading, setLoading] = useState(true);
  const [company, setCompany] = useState<typeof COMPANY_INFO & { taxCode?: string }>({ ...COMPANY_INFO, taxCode: '0317894512' });
  const [thresholds, setThresholds] = useState({ coolingDays: 45, dormantDays: 120, newDealerDays: 60, defaultVatRate: 8, overdueBlockDays: 30 });
  const [policy, setPolicy] = useState<string[]>([]);
  const [tiers, setTiers] = useState<Array<{ id: number; name: string; discount_pct: number; credit_limit_vnd: number; payment_terms_days: number }>>([]);
  const [warehouses, setWarehouses] = useState<Array<{ id: number; code: string; name: string; address: string }>>([]);
  const [products, setProducts] = useState<Array<{ id: number; sku: string; name: string; category: string; list_price_vnd: number; sale_price_vnd: number | null; cost_price_vnd?: number; min_stock_level: number }>>([]);
  const [provinces, setProvinces] = useState<Array<{ province: string; region: string }>>([]);
  const [users, setUsers] = useState<Array<{ id: number; email: string; full_name: string; role_name: string; active: number }>>([]);
  const [auditLogs, setAuditLogs] = useState<Array<{ id: number; user_name: string; role_id: string; action: string; entity_type: string; entity_id: string; detail: string; created_at: string }>>([]);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      apiFetch<{ settings: { company: typeof company; thresholds: typeof thresholds; dealer_policy: string[] }; tiers: typeof tiers; warehouses: typeof warehouses; products: typeof products; provinceRegions: typeof provinces; users: typeof users }>('/api/settings'),
      apiFetch<{ items: typeof auditLogs }>('/api/audit-logs'),
    ])
      .then(([sRes, aRes]) => {
        if (sRes.settings.company) setCompany(sRes.settings.company);
        if (sRes.settings.thresholds) setThresholds(sRes.settings.thresholds);
        if (sRes.settings.dealer_policy) setPolicy(sRes.settings.dealer_policy);
        setTiers(sRes.tiers);
        setWarehouses(sRes.warehouses);
        setProducts(sRes.products);
        setProvinces(sRes.provinceRegions);
        setUsers(sRes.users);
        setAuditLogs(aRes.items);
      })
      .catch((err) => notifyToast('error', err instanceof Error ? err.message : 'Lỗi tải cấu hình.'))
      .finally(() => setLoading(false));
  }, []);

  async function saveAll() {
    try {
      await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ company, thresholds, tiers, products }),
      });
      notifyToast('success', 'Đã lưu cấu hình hệ thống.');
      onSettingsUpdated();
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : 'Không thể lưu cấu hình.');
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900" style={{ fontFamily: 'var(--font-display)' }}>
            Cài đặt Hệ thống &amp; Nhật ký Audit
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Quản lý thông tin công ty, ngưỡng cảnh báo đại lý nguội, bảng giá sản phẩm và phân quyền tài khoản
          </p>
        </div>
        <Button size="sm" onClick={() => void saveAll()}>
          <Save className="w-3.5 h-3.5" />
          Lưu cài đặt
        </Button>
      </div>

      <Tabs
        active={tab}
        onChange={(k) => setTab(k as typeof tab)}
        tabs={[
          { key: 'general', label: 'Công ty & Ngưỡng cảnh báo' },
          { key: 'tiers', label: 'Cấp đại lý & Chiết khấu' },
          { key: 'products', label: 'Danh mục & Bảng giá (16 SKU)' },
          { key: 'provinces', label: 'Phân vùng Miền – Tỉnh' },
          { key: 'audit', label: 'Nhật ký thao tác (Audit Log)', count: auditLogs.length },
        ]}
      />

      {loading ? (
        <SkeletonRows rows={6} cols={4} />
      ) : tab === 'general' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-sm">
          <Card padding="p-5" className="space-y-3">
            <h2 className="text-base font-semibold text-slate-900">Thông tin doanh nghiệp</h2>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Tên pháp nhân</label>
              <input type="text" value={company.legalName} onChange={(e) => setCompany({ ...company, legalName: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Trụ sở chính</label>
              <input type="text" value={company.headOffice} onChange={(e) => setCompany({ ...company, headOffice: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Chi nhánh</label>
              <input type="text" value={company.branchOffice} onChange={(e) => setCompany({ ...company, branchOffice: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Hotline</label>
                <input type="text" value={company.hotline} onChange={(e) => setCompany({ ...company, hotline: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Email</label>
                <input type="text" value={company.email} onChange={(e) => setCompany({ ...company, email: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs" />
              </div>
            </div>
            <div className="pt-2 border-t border-slate-100">
              <div className="text-xs font-semibold text-slate-800 mb-1">Kho hàng thực tế ({warehouses.length})</div>
              {warehouses.map((w) => (
                <div key={w.id} className="text-xs text-slate-600 py-1">
                  <strong>{w.name}</strong>: {w.address}
                </div>
              ))}
            </div>
          </Card>

          <div className="space-y-5">
            <Card padding="p-5" className="space-y-3">
              <h2 className="text-base font-semibold text-slate-900">Ngưỡng cảnh báo &amp; Thuế VAT</h2>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Ngưỡng đại lý đang nguội (ngày)</label>
                  <input type="number" value={thresholds.coolingDays} onChange={(e) => setThresholds({ ...thresholds, coolingDays: Number(e.target.value) })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Ngưỡng đại lý ngủ đông (ngày)</label>
                  <input type="number" value={thresholds.dormantDays} onChange={(e) => setThresholds({ ...thresholds, dormantDays: Number(e.target.value) })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Thuế suất VAT mặc định (%)</label>
                  <input type="number" value={thresholds.defaultVatRate} onChange={(e) => setThresholds({ ...thresholds, defaultVatRate: Number(e.target.value) })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Chặn tự duyệt khi quá hạn (&gt; ngày)</label>
                  <input type="number" value={thresholds.overdueBlockDays} onChange={(e) => setThresholds({ ...thresholds, overdueBlockDays: Number(e.target.value) })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
              </div>
            </Card>

            <Card padding="p-5">
              <h2 className="text-base font-semibold text-slate-900 mb-2">Chính sách đại lý LEDPRO</h2>
              <ul className="list-disc pl-4 space-y-1 text-xs text-slate-600">
                {policy.map((p, i) => <li key={i}>{p}</li>)}
              </ul>
            </Card>

            <Card padding="p-5">
              <h2 className="text-base font-semibold text-slate-900 mb-2">Tài khoản &amp; Phân quyền ({users.length})</h2>
              <div className="divide-y divide-slate-100 text-xs">
                {users.map((u) => (
                  <div key={u.id} className="py-2 flex justify-between">
                    <span><strong>{u.full_name}</strong> ({u.email})</span>
                    <Badge tone="blue">{u.role_name}</Badge>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      ) : tab === 'tiers' ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
              <tr>
                <th className="p-3 text-left">Cấp đại lý</th>
                <th className="p-3 text-right">Chiết khấu (%)</th>
                <th className="p-3 text-right">Hạn mức công nợ (VNĐ)</th>
                <th className="p-3 text-right">Thời hạn thanh toán (ngày)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {tiers.map((t, idx) => (
                <tr key={t.id}>
                  <td className="p-3 font-semibold text-slate-900">{t.name}</td>
                  <td className="p-3 text-right">
                    <input
                      type="number"
                      value={t.discount_pct}
                      onChange={(e) => setTiers((prev) => prev.map((x, i) => (i === idx ? { ...x, discount_pct: Number(e.target.value) } : x)))}
                      className="w-24 px-2 py-1 border border-slate-300 rounded text-right tabular-nums"
                    />
                  </td>
                  <td className="p-3 text-right">
                    <input
                      type="number"
                      value={t.credit_limit_vnd}
                      onChange={(e) => setTiers((prev) => prev.map((x, i) => (i === idx ? { ...x, credit_limit_vnd: Number(e.target.value) } : x)))}
                      className="w-36 px-2 py-1 border border-slate-300 rounded text-right tabular-nums"
                    />
                  </td>
                  <td className="p-3 text-right">
                    <input
                      type="number"
                      value={t.payment_terms_days}
                      onChange={(e) => setTiers((prev) => prev.map((x, i) => (i === idx ? { ...x, payment_terms_days: Number(e.target.value) } : x)))}
                      className="w-24 px-2 py-1 border border-slate-300 rounded text-right tabular-nums"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : tab === 'products' ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="p-3 text-left">SKU</th>
                <th className="p-3 text-left">Tên sản phẩm</th>
                <th className="p-3 text-left">Nhóm</th>
                <th className="p-3 text-right">Giá niêm yết (VNĐ)</th>
                {user.role_id === 'owner' && <th className="p-3 text-right">Giá vốn tham khảo</th>}
                <th className="p-3 text-right">Tồn tối thiểu</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {products.map((p, idx) => (
                <tr key={p.id}>
                  <td className="p-3 font-mono font-semibold">{p.sku}</td>
                  <td className="p-3 font-medium text-slate-900">{p.name}</td>
                  <td className="p-3">{p.category}</td>
                  <td className="p-3 text-right">
                    <input
                      type="number"
                      value={p.list_price_vnd}
                      onChange={(e) => setProducts((prev) => prev.map((x, i) => (i === idx ? { ...x, list_price_vnd: Number(e.target.value) } : x)))}
                      className="w-32 px-2 py-1 border border-slate-300 rounded text-right tabular-nums"
                    />
                  </td>
                  {user.role_id === 'owner' && (
                    <td className="p-3 text-right tabular-nums text-slate-500">{formatVnd(p.cost_price_vnd)}</td>
                  )}
                  <td className="p-3 text-right">
                    <input
                      type="number"
                      value={p.min_stock_level}
                      onChange={(e) => setProducts((prev) => prev.map((x, i) => (i === idx ? { ...x, min_stock_level: Number(e.target.value) } : x)))}
                      className="w-20 px-2 py-1 border border-slate-300 rounded text-right tabular-nums"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : tab === 'provinces' ? (
        <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 text-xs">
          {provinces.map((pr) => (
            <div key={pr.province} className="p-2.5 rounded-lg border border-slate-200 flex items-center justify-between">
              <span className="font-medium text-slate-800">{pr.province}</span>
              <RegionBadge region={pr.region} />
            </div>
          ))}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto max-h-[560px]">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 text-slate-600">
              <tr>
                <th className="p-3 text-left">Thời gian</th>
                <th className="p-3 text-left">Người thực hiện</th>
                <th className="p-3 text-left">Hành động</th>
                <th className="p-3 text-left">Đối tượng</th>
                <th className="p-3 text-left">Chi tiết</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {auditLogs.map((al) => (
                <tr key={al.id}>
                  <td className="p-3 tabular-nums text-slate-500 whitespace-nowrap">{formatDateTimeVi(al.created_at)}</td>
                  <td className="p-3 font-medium text-slate-900">{al.user_name}</td>
                  <td className="p-3"><Badge tone="neutral">{al.action}</Badge></td>
                  <td className="p-3 font-mono">{al.entity_type}:{al.entity_id}</td>
                  <td className="p-3 text-slate-600">{al.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
