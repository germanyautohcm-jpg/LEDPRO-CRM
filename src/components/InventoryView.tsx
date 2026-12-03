import React, { useEffect, useState } from 'react';
import { ArrowLeftRight, ClipboardCheck, Download, PackagePlus, Search, ShieldCheck } from 'lucide-react';
import { apiFetch, type AuthUser } from '../lib/api';
import { exportToExcel } from '../lib/excel';
import { formatDateTimeVi, formatDateVi, formatVnd } from '../lib/format';
import {
  Badge,
  Button,
  Card,
  Modal,
  Pagination,
  SkeletonRows,
  StatusBadge,
  Tabs,
} from './ui';

interface MetaData {
  warehouses: Array<{ id: number; code: string; name: string; address: string }>;
  products: Array<{ id: number; sku: string; name: string; category: string }>;
}

interface StockLevelItem {
  id: number;
  product_id: number;
  warehouse_id: number;
  on_hand: number;
  reserved: number;
  available: number;
  min_level: number;
  sku: string;
  product_name: string;
  category: string;
  list_price_vnd: number;
  cost_price_vnd?: number;
  stock_status_on_website: string;
  tech_highlights: string;
  warehouse_name: string;
  sold_90d: number;
  is_low_stock: boolean;
  daily_velocity: number;
  suggested_reorder_qty: number;
}

export function InventoryView({
  user,
  meta,
  notifyToast,
}: {
  user: AuthUser;
  meta: MetaData;
  notifyToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [tab, setTab] = useState<'levels' | 'movements' | 'serials'>('levels');
  const [warehouseId, setWarehouseId] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  const [q, setQ] = useState('');

  const [levels, setLevels] = useState<StockLevelItem[]>([]);
  const [movements, setMovements] = useState<Array<{ id: number; movement_code: string; movement_type: string; sku: string; product_name: string; warehouse_name: string; target_warehouse_name: string | null; quantity: number; note: string; created_by: string; created_at: string }>>([]);
  const [moveTotal, setMoveTotal] = useState(0);
  const [movePage, setMovePage] = useState(1);
  const [movePages, setMovePages] = useState(1);

  const [serials, setSerials] = useState<Array<{ id: number; serial_code: string; sku: string; product_name: string; warehouse_name: string | null; dealer_name: string | null; order_code: string | null; status: string; sold_date: string | null; warranty_expiry_date: string | null }>>([]);
  const [serialQ, setSerialQ] = useState('');
  const [loading, setLoading] = useState(true);

  // Stock movement modal
  const [moveModalType, setMoveModalType] = useState<'Nhập kho' | 'Chuyển kho' | 'Kiểm kê' | null>(null);
  const [formProductId, setFormProductId] = useState<number>(meta.products[0]?.id || 1);
  const [formWhId, setFormWhId] = useState<number>(meta.warehouses[0]?.id || 1);
  const [formTargetWhId, setFormTargetWhId] = useState<number>(meta.warehouses[1]?.id || 2);
  const [formQty, setFormQty] = useState<number>(10);
  const [formNote, setFormNote] = useState('');

  const canModifyStock = user.role_id === 'owner' || user.role_id === 'warehouse';

  function loadLevels() {
    setLoading(true);
    const params = new URLSearchParams();
    if (warehouseId) params.set('warehouseId', warehouseId);
    if (lowOnly) params.set('lowOnly', '1');
    if (q.trim()) params.set('q', q.trim());
    apiFetch<{ items: StockLevelItem[] }>(`/api/inventory/levels?${params.toString()}`)
      .then((res) => setLevels(res.items))
      .catch((err) => notifyToast('error', err instanceof Error ? err.message : 'Lỗi tải tồn kho.'))
      .finally(() => setLoading(false));
  }

  function loadMovements(p = movePage) {
    setLoading(true);
    const params = new URLSearchParams({ page: String(p), pageSize: '20' });
    if (warehouseId) params.set('warehouseId', warehouseId);
    if (q.trim()) params.set('q', q.trim());
    apiFetch<{ items: typeof movements; total: number; totalPages: number }>(`/api/inventory/movements?${params.toString()}`)
      .then((res) => {
        setMovements(res.items);
        setMoveTotal(res.total);
        setMovePages(res.totalPages);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }

  function loadSerials() {
    setLoading(true);
    apiFetch<{ items: typeof serials }>(`/api/inventory/serials?q=${encodeURIComponent(serialQ)}`)
      .then((res) => setSerials(res.items))
      .catch(() => {})
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    if (tab === 'levels') loadLevels();
    else if (tab === 'movements') loadMovements(movePage);
    else loadSerials();
  }, [tab, warehouseId, lowOnly, movePage]);

  useEffect(() => {
    const t = setTimeout(() => {
      if (tab === 'levels') loadLevels();
      else if (tab === 'movements') loadMovements(1);
      else loadSerials();
    }, 250);
    return () => clearTimeout(t);
  }, [q, serialQ]);

  async function submitMovement(e: React.FormEvent) {
    e.preventDefault();
    if (!moveModalType) return;
    try {
      const res = await apiFetch<{ moveCode: string }>('/api/inventory/movements', {
        method: 'POST',
        body: JSON.stringify({
          movement_type: moveModalType,
          product_id: formProductId,
          warehouse_id: formWhId,
          target_warehouse_id: moveModalType === 'Chuyển kho' ? formTargetWhId : null,
          quantity: formQty,
          note: formNote || `${moveModalType} trực tiếp trên hệ thống`,
        }),
      });
      notifyToast('success', `Đã tạo phiếu ${res.moveCode} (${moveModalType}).`);
      setMoveModalType(null);
      setFormNote('');
      loadLevels();
      if (tab === 'movements') loadMovements(1);
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : 'Lỗi xử lý phiếu kho.');
    }
  }

  const reorderSuggestions = levels.filter((l) => l.suggested_reorder_qty > 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900" style={{ fontFamily: 'var(--font-display)' }}>
            Quản lý Kho &amp; Số Serial
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Theo dõi tồn kho tại Kho Trụ sở (Thạnh Lộc) và Kho Chi nhánh (Nguyễn Thị Nhung) · Công nghệ thấu kính TIR · Chip LED OSRAM
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void exportToExcel(
                levels.map((l) => ({
                  SKU: l.sku,
                  'Sản phẩm': l.product_name,
                  Kho: l.warehouse_name,
                  'Tồn thực tế': l.on_hand,
                  'Đang giữ đơn': l.reserved,
                  'Có thể bán': l.available,
                  'Mức tối thiểu': l.min_level,
                  'Bán 90 ngày': l.sold_90d,
                  'Đề xuất nhập': l.suggested_reorder_qty,
                })),
                'TonKho_LEDPRO',
                `LEDPRO_TonKho_${new Date().toISOString().slice(0, 10)}`,
                'Kho'
              )
            }
          >
            <Download className="w-3.5 h-3.5" />
            Xuất Excel
          </Button>
          {canModifyStock && (
            <>
              <Button size="sm" onClick={() => setMoveModalType('Nhập kho')}>
                <PackagePlus className="w-3.5 h-3.5" />
                Nhập kho
              </Button>
              <Button variant="outline" size="sm" onClick={() => setMoveModalType('Chuyển kho')}>
                <ArrowLeftRight className="w-3.5 h-3.5" />
                Chuyển kho
              </Button>
              <Button variant="outline" size="sm" onClick={() => setMoveModalType('Kiểm kê')}>
                <ClipboardCheck className="w-3.5 h-3.5" />
                Kiểm kê
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Reorder Suggestion Banner Widget */}
      {reorderSuggestions.length > 0 && (
        <Card padding="p-4" className="bg-amber-50/50 border-amber-200">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 mb-2">
            <div>
              <h2 className="text-sm font-semibold text-amber-950">
                Đề xuất nhập hàng ({reorderSuggestions.length} mã cần bổ sung theo tốc độ bán 90 ngày)
              </h2>
              <p className="text-xs text-amber-800">
                Hệ thống tính toán lượng tồn an toàn cho 45 ngày bán hàng dựa trên tốc độ xuất kho thực tế
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 mt-2">
            {reorderSuggestions.slice(0, 4).map((rs) => (
              <div key={`${rs.product_id}-${rs.warehouse_id}`} className="bg-white border border-amber-200 rounded-lg p-2.5 text-xs">
                <div className="font-semibold text-slate-900 truncate">{rs.product_name}</div>
                <div className="text-slate-500 mt-0.5">{rs.warehouse_name.replace('Kho ', '')}</div>
                <div className="mt-1.5 flex items-center justify-between tabular-nums">
                  <span className="text-red-600 font-medium">Có thể bán: {rs.available}</span>
                  <span className="font-bold text-[#1E6BFF]">Đề xuất +{rs.suggested_reorder_qty}</span>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Tabs
        active={tab}
        onChange={(k) => setTab(k as typeof tab)}
        tabs={[
          { key: 'levels', label: 'Tồn kho hiện tại', count: levels.length },
          { key: 'movements', label: 'Lịch sử nhập xuất chuyển kho' },
          { key: 'serials', label: 'Quản lý số Serial' },
        ]}
      />

      {tab === 'levels' && (
        <>
          <Card padding="p-3.5">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Tìm mã SKU hoặc tên sản phẩm..."
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <select
                value={warehouseId}
                onChange={(e) => setWarehouseId(e.target.value)}
                className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Tất cả 2 kho</option>
                {meta.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
              <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} />
                Chỉ hiện tồn thấp / sắp hết
              </label>
            </div>
          </Card>

          {loading ? (
            <SkeletonRows rows={8} cols={7} />
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="p-3 text-left font-semibold">SKU &amp; Sản phẩm</th>
                    <th className="p-3 text-left font-semibold">Kho</th>
                    <th className="p-3 text-right font-semibold">Giá niêm yết</th>
                    {user.role_id === 'owner' && <th className="p-3 text-right font-semibold">Giá vốn</th>}
                    <th className="p-3 text-right font-semibold">Tồn thực tế</th>
                    <th className="p-3 text-right font-semibold">Đang giữ</th>
                    <th className="p-3 text-right font-semibold">Có thể bán</th>
                    <th className="p-3 text-right font-semibold">Mức tối thiểu</th>
                    <th className="p-3 text-right font-semibold">Bán 90 ngày</th>
                    <th className="p-3 text-right font-semibold">Đề xuất nhập</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {levels.map((l) => (
                    <tr key={l.id} className={l.is_low_stock ? 'bg-red-50/40' : 'hover:bg-slate-50'}>
                      <td className="p-3">
                        <div className="font-semibold text-slate-900">{l.product_name}</div>
                        <div className="text-xs text-slate-500">
                          <span className="font-mono">{l.sku}</span> · {l.category}
                        </div>
                      </td>
                      <td className="p-3 text-xs text-slate-700">{l.warehouse_name}</td>
                      <td className="p-3 text-right tabular-nums text-xs">{formatVnd(l.list_price_vnd)}</td>
                      {user.role_id === 'owner' && (
                        <td className="p-3 text-right tabular-nums text-xs text-slate-600">{formatVnd(l.cost_price_vnd)}</td>
                      )}
                      <td className="p-3 text-right tabular-nums font-medium">{l.on_hand}</td>
                      <td className="p-3 text-right tabular-nums text-amber-700">{l.reserved}</td>
                      <td className="p-3 text-right tabular-nums font-bold">
                        <span className={l.is_low_stock ? 'text-red-600' : 'text-emerald-700'}>{l.available}</span>
                      </td>
                      <td className="p-3 text-right tabular-nums text-slate-500">{l.min_level}</td>
                      <td className="p-3 text-right tabular-nums text-slate-700">{l.sold_90d}</td>
                      <td className="p-3 text-right tabular-nums">
                        {l.suggested_reorder_qty > 0 ? (
                          <Badge tone="amber">+{l.suggested_reorder_qty}</Badge>
                        ) : (
                          <span className="text-xs text-slate-400">Đủ bán</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {tab === 'movements' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="p-3 text-left font-semibold">Mã phiếu</th>
                  <th className="p-3 text-left font-semibold">Loại</th>
                  <th className="p-3 text-left font-semibold">Sản phẩm</th>
                  <th className="p-3 text-left font-semibold">Kho</th>
                  <th className="p-3 text-right font-semibold">Số lượng</th>
                  <th className="p-3 text-left font-semibold">Ghi chú</th>
                  <th className="p-3 text-left font-semibold">Người lập / Thời gian</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {movements.map((m) => (
                  <tr key={m.id}>
                    <td className="p-3 font-mono font-semibold">{m.movement_code}</td>
                    <td className="p-3">
                      <Badge tone={m.movement_type === 'Nhập kho' ? 'green' : m.movement_type === 'Chuyển kho' ? 'blue' : 'amber'}>
                        {m.movement_type}
                      </Badge>
                    </td>
                    <td className="p-3">{m.sku} · {m.product_name}</td>
                    <td className="p-3">
                      {m.warehouse_name}
                      {m.target_warehouse_name ? ` → ${m.target_warehouse_name}` : ''}
                    </td>
                    <td className="p-3 text-right font-bold tabular-nums">{m.quantity}</td>
                    <td className="p-3 text-slate-600">{m.note}</td>
                    <td className="p-3 text-slate-500 tabular-nums">
                      {m.created_by} · {formatDateTimeVi(m.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={movePage} totalPages={movePages} total={moveTotal} pageSize={20} onPageChange={setMovePage} />
        </div>
      )}

      {tab === 'serials' && (
        <div className="space-y-4">
          <Card padding="p-3.5">
            <div className="relative max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={serialQ}
                onChange={(e) => setSerialQ(e.target.value)}
                placeholder="Nhập mã serial (vd: LP-A9N-2605-000123) hoặc tên đại lý..."
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </Card>

          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="p-3 text-left font-semibold">Số Serial</th>
                  <th className="p-3 text-left font-semibold">Sản phẩm</th>
                  <th className="p-3 text-left font-semibold">Trạng thái</th>
                  <th className="p-3 text-left font-semibold">Vị trí / Đại lý</th>
                  <th className="p-3 text-left font-semibold">Ngày bán</th>
                  <th className="p-3 text-left font-semibold">Hết hạn BH</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {serials.map((s) => (
                  <tr key={s.id}>
                    <td className="p-3 font-mono font-semibold text-[#1E6BFF] inline-flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      {s.serial_code}
                    </td>
                    <td className="p-3">{s.sku} · {s.product_name}</td>
                    <td className="p-3"><StatusBadge status={s.status} /></td>
                    <td className="p-3">{s.dealer_name ? `${s.dealer_name} (${s.order_code || ''})` : s.warehouse_name}</td>
                    <td className="p-3 tabular-nums">{formatDateVi(s.sold_date)}</td>
                    <td className="p-3 tabular-nums">{formatDateVi(s.warranty_expiry_date)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Stock Movement Modal */}
      <Modal open={Boolean(moveModalType)} onClose={() => setMoveModalType(null)} title={`Lập phiếu ${moveModalType || ''}`}>
        <form onSubmit={submitMovement} className="space-y-4 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Sản phẩm</label>
            <select
              value={formProductId}
              onChange={(e) => setFormProductId(Number(e.target.value))}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
            >
              {meta.products.map((p) => (
                <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {moveModalType === 'Chuyển kho' ? 'Kho xuất' : 'Kho thực hiện'}
            </label>
            <select
              value={formWhId}
              onChange={(e) => setFormWhId(Number(e.target.value))}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
            >
              {meta.warehouses.map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          </div>
          {moveModalType === 'Chuyển kho' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Kho nhận</label>
              <select
                value={formTargetWhId}
                onChange={(e) => setFormTargetWhId(Number(e.target.value))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                {meta.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {moveModalType === 'Kiểm kê' ? 'Số lượng tồn thực tế kiểm đếm' : 'Số lượng'}
            </label>
            <input
              type="number"
              min={moveModalType === 'Kiểm kê' ? 0 : 1}
              required
              value={formQty}
              onChange={(e) => setFormQty(Number(e.target.value))}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Ghi chú</label>
            <input
              type="text"
              value={formNote}
              onChange={(e) => setFormNote(e.target.value)}
              placeholder="Lý do nhập / chuyển / điều chỉnh kiểm kê..."
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setMoveModalType(null)}>Hủy</Button>
            <Button type="submit">Xác nhận {moveModalType}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
