import React, { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Bell,
  ChevronDown,
  ClipboardList,
  CreditCard,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Search,
  Settings,
  ShieldAlert,
  Store,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { apiFetch, type AuthUser } from '../lib/api';
import { formatVnd } from '../lib/format';
import { Button, ConfirmModal, LedproLogo } from './ui';

export type NavKey =
  | 'dashboard'
  | 'dealers'
  | 'orders'
  | 'inventory'
  | 'invoices'
  | 'receivables'
  | 'staff'
  | 'reports'
  | 'warranty'
  | 'settings';

export interface NotificationSummary {
  total: number;
  overdueCount: number;
  waitingApproval: number;
  lowStock: number;
  lateOrders: number;
}

interface SearchResults {
  dealers: Array<{ id: number; dealer_code: string; name: string; phone: string; province: string }>;
  orders: Array<{ id: number; order_code: string; status: string; total_after_vat_vnd: number; dealer_name: string }>;
  serials: Array<{ serial_code: string; status: string; product_name: string; dealer_name: string }>;
}

const MENU_ITEMS: Array<{ key: NavKey; label: string; icon: React.ComponentType<{ className?: string }>; roles: string[] }> = [
  { key: 'dashboard', label: 'Tổng quan', icon: LayoutDashboard, roles: ['owner', 'accountant', 'sales_manager', 'sales_rep'] },
  { key: 'dealers', label: 'Đại lý', icon: Store, roles: ['owner', 'accountant', 'sales_manager', 'sales_rep', 'warehouse'] },
  { key: 'orders', label: 'Đơn hàng & Giao nhận', icon: ClipboardList, roles: ['owner', 'accountant', 'sales_manager', 'sales_rep', 'warehouse'] },
  { key: 'inventory', label: 'Kho', icon: Package, roles: ['owner', 'sales_manager', 'sales_rep', 'warehouse'] },
  { key: 'invoices', label: 'Hóa đơn', icon: FileText, roles: ['owner', 'accountant', 'sales_manager', 'sales_rep'] },
  { key: 'receivables', label: 'Công nợ', icon: CreditCard, roles: ['owner', 'accountant', 'sales_manager', 'sales_rep'] },
  { key: 'staff', label: 'Nhân viên kinh doanh', icon: Users, roles: ['owner', 'accountant', 'sales_manager', 'sales_rep'] },
  { key: 'reports', label: 'Báo cáo', icon: BarChart3, roles: ['owner', 'accountant', 'sales_manager', 'sales_rep'] },
  { key: 'warranty', label: 'Bảo hành & Hỗ trợ', icon: ShieldAlert, roles: ['owner', 'accountant', 'sales_manager', 'sales_rep', 'warehouse'] },
  { key: 'settings', label: 'Cài đặt', icon: Settings, roles: ['owner', 'sales_manager'] },
];

export function Layout({
  user,
  activeNav,
  onNavigate,
  onOpenDealer,
  onOpenOrder,
  onOpenWarranty,
  onLogout,
  onResetComplete,
  notifyToast,
  children,
}: {
  user: AuthUser;
  activeNav: NavKey;
  onNavigate: (key: NavKey) => void;
  onOpenDealer: (dealerId: number) => void;
  onOpenOrder: (orderId: number) => void;
  onOpenWarranty: (serial: string) => void;
  onLogout: () => void;
  onResetComplete: () => void;
  notifyToast: (type: 'success' | 'error' | 'info', msg: string) => void;
  children: React.ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchQ, setSearchQ] = useState('');
  const [searchRes, setSearchRes] = useState<SearchResults | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notif, setNotif] = useState<NotificationSummary>({ total: 0, overdueCount: 0, waitingApproval: 0, lowStock: 0, lateOrders: 0 });
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  const searchRef = useRef<HTMLDivElement>(null);

  const visibleMenu = MENU_ITEMS.filter((m) => m.roles.includes(user.role_id));

  useEffect(() => {
    apiFetch<NotificationSummary>('/api/notifications')
      .then(setNotif)
      .catch(() => {});
  }, [activeNav]);

  useEffect(() => {
    const q = searchQ.trim();
    if (q.length < 2) {
      setSearchRes(null);
      return;
    }
    const timer = setTimeout(() => {
      apiFetch<SearchResults>(`/api/search?q=${encodeURIComponent(q)}`)
        .then((res) => {
          setSearchRes(res);
          setSearchOpen(true);
        })
        .catch(() => {});
    }, 200);
    return () => clearTimeout(timer);
  }, [searchQ]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  async function handleResetDemo() {
    setResetting(true);
    try {
      await apiFetch('/api/seed/reset', { method: 'POST' });
      setResetModalOpen(false);
      notifyToast('success', 'Đã khôi phục toàn bộ dữ liệu mẫu ban đầu.');
      onResetComplete();
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : 'Lỗi đặt lại dữ liệu.');
    } finally {
      setResetting(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Demo Banner */}
      <div className="no-print bg-amber-100 border-b border-amber-300 px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
        <div className="font-medium">
          Bản demo – dữ liệu đơn hàng, công nợ, nhân viên là dữ liệu mẫu (Danh sách 488 đại lý &amp; 16 sản phẩm LEDPRO là dữ liệu thực tế)
        </div>
        <button
          onClick={() => setResetModalOpen(true)}
          className="inline-flex items-center gap-1 font-semibold px-2.5 py-1 rounded bg-amber-200 hover:bg-amber-300 text-amber-950 transition-colors cursor-pointer whitespace-nowrap"
        >
          <RotateCcw className="w-3 h-3" />
          Đặt lại dữ liệu mẫu
        </button>
      </div>

      <div className="flex flex-1 min-h-0">
        {/* Desktop Dark Navy Sidebar */}
        <aside
          className={`no-print hidden lg:flex flex-col bg-[#071124] text-slate-200 border-r border-slate-800 shrink-0 transition-all duration-200 ${
            collapsed ? 'w-[74px]' : 'w-[252px]'
          }`}
        >
          <div className="h-16 px-4 flex items-center justify-between border-b border-white/10">
            <LedproLogo darkBg compact={collapsed} />
            <button
              onClick={() => setCollapsed((c) => !c)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
              title={collapsed ? 'Mở rộng menu' : 'Thu gọn menu'}
            >
              {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
            </button>
          </div>

          <nav className="flex-1 py-3 px-2.5 space-y-0.5 overflow-y-auto">
            {visibleMenu.map((item) => {
              const Icon = item.icon;
              const active = activeNav === item.key;
              return (
                <button
                  key={item.key}
                  onClick={() => onNavigate(item.key)}
                  title={collapsed ? item.label : undefined}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#1E6BFF] text-white'
                      : 'text-slate-300 hover:text-white hover:bg-white/10'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </button>
              );
            })}
          </nav>

          {!collapsed && (
            <div className="p-4 border-t border-white/10 text-xs text-slate-400 space-y-1">
              <div className="font-semibold text-slate-200">LEDPRO Việt Nam</div>
              <div>Hotline: 0767.62.62.62</div>
              <div>ledpro.com.vn</div>
            </div>
          )}
        </aside>

        {/* Mobile Drawer Sidebar */}
        {mobileOpen && (
          <div className="no-print fixed inset-0 z-50 flex lg:hidden">
            <div className="w-72 bg-[#071124] text-slate-200 flex flex-col h-full">
              <div className="h-16 px-4 flex items-center justify-between border-b border-white/10">
                <LedproLogo darkBg />
                <button onClick={() => setMobileOpen(false)} className="p-1.5 text-slate-400 hover:text-white">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="flex-1 py-3 px-3 space-y-1 overflow-y-auto">
                {visibleMenu.map((item) => {
                  const Icon = item.icon;
                  const active = activeNav === item.key;
                  return (
                    <button
                      key={item.key}
                      onClick={() => {
                        onNavigate(item.key);
                        setMobileOpen(false);
                      }}
                      className={`w-full flex items-center gap-3 px-3 py-3 rounded-lg text-sm font-medium ${
                        active ? 'bg-[#1E6BFF] text-white' : 'text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>
            <div className="flex-1 bg-slate-950/60" onClick={() => setMobileOpen(false)} />
          </div>
        )}

        {/* Main Content Column */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* Top Header */}
          <header className="no-print h-16 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
            <div className="flex items-center gap-3 flex-1 max-w-xl" ref={searchRef}>
              <button
                onClick={() => setMobileOpen(true)}
                className="lg:hidden p-2 rounded-lg text-slate-600 hover:bg-slate-100"
                aria-label="Mở menu"
              >
                <Menu className="w-5 h-5" />
              </button>

              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQ}
                  onChange={(e) => setSearchQ(e.target.value)}
                  onFocus={() => searchRes && setSearchOpen(true)}
                  placeholder="Tìm đại lý, SĐT, mã đơn (DH-...), số serial..."
                  className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1E6BFF]"
                />
                {searchOpen && searchRes && (
                  <div className="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-xl z-40 max-h-96 overflow-y-auto divide-y divide-slate-100">
                    {searchRes.dealers.length === 0 && searchRes.orders.length === 0 && searchRes.serials.length === 0 ? (
                      <div className="p-4 text-sm text-slate-500 text-center">Không tìm thấy kết quả phù hợp.</div>
                    ) : (
                      <>
                        {searchRes.dealers.length > 0 && (
                          <div className="p-2">
                            <div className="px-2 py-1 text-xs font-semibold text-slate-500">Đại lý</div>
                            {searchRes.dealers.map((d) => (
                              <button
                                key={d.id}
                                onClick={() => {
                                  setSearchOpen(false);
                                  onOpenDealer(d.id);
                                }}
                                className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-slate-50 flex items-center justify-between gap-2 text-sm cursor-pointer"
                              >
                                <span className="font-medium text-slate-900 truncate">
                                  {d.dealer_code} · {d.name}
                                </span>
                                <span className="text-xs text-slate-500 whitespace-nowrap">{d.province}</span>
                              </button>
                            ))}
                          </div>
                        )}
                        {searchRes.orders.length > 0 && (
                          <div className="p-2">
                            <div className="px-2 py-1 text-xs font-semibold text-slate-500">Đơn hàng</div>
                            {searchRes.orders.map((o) => (
                              <button
                                key={o.id}
                                onClick={() => {
                                  setSearchOpen(false);
                                  onOpenOrder(o.id);
                                }}
                                className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-slate-50 flex items-center justify-between gap-2 text-sm cursor-pointer"
                              >
                                <span className="font-medium text-slate-900 truncate">
                                  {o.order_code} · {o.dealer_name}
                                </span>
                                <span className="text-xs text-slate-600 tabular-nums whitespace-nowrap">
                                  {formatVnd(o.total_after_vat_vnd)}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                        {searchRes.serials.length > 0 && (
                          <div className="p-2">
                            <div className="px-2 py-1 text-xs font-semibold text-slate-500">Số Serial bảo hành</div>
                            {searchRes.serials.map((s) => (
                              <button
                                key={s.serial_code}
                                onClick={() => {
                                  setSearchOpen(false);
                                  onOpenWarranty(s.serial_code);
                                }}
                                className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-slate-50 flex items-center justify-between gap-2 text-sm cursor-pointer"
                              >
                                <span className="font-mono text-xs font-semibold text-[#1E6BFF]">{s.serial_code}</span>
                                <span className="text-xs text-slate-500 truncate">{s.product_name}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Right Controls */}
            <div className="flex items-center gap-3 shrink-0">
              {/* Notification Bell */}
              <div className="relative">
                <button
                  onClick={() => {
                    setNotifOpen((o) => !o);
                    setUserMenuOpen(false);
                  }}
                  className="relative p-2 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
                  aria-label="Thông báo cảnh báo"
                >
                  <Bell className="w-5 h-5" />
                  {notif.total > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                      {notif.total > 99 ? '99+' : notif.total}
                    </span>
                  )}
                </button>
                {notifOpen && (
                  <div className="absolute right-0 mt-2 w-80 bg-white border border-slate-200 rounded-xl shadow-xl z-40 p-3 space-y-2">
                    <div className="text-sm font-semibold text-slate-900 px-1">Cảnh báo cần xử lý</div>
                    {user.role_id !== 'warehouse' && (
                      <button
                        onClick={() => {
                          setNotifOpen(false);
                          onNavigate('receivables');
                        }}
                        className="w-full text-left p-2.5 rounded-lg hover:bg-slate-50 flex items-center justify-between text-sm cursor-pointer"
                      >
                        <span>Đại lý có nợ quá hạn</span>
                        <span className="font-semibold text-red-600 tabular-nums">{notif.overdueCount}</span>
                      </button>
                    )}
                    <button
                      onClick={() => {
                        setNotifOpen(false);
                        onNavigate('orders');
                      }}
                      className="w-full text-left p-2.5 rounded-lg hover:bg-slate-50 flex items-center justify-between text-sm cursor-pointer"
                    >
                      <span>Đơn chờ duyệt hạn mức</span>
                      <span className="font-semibold text-amber-600 tabular-nums">{notif.waitingApproval}</span>
                    </button>
                    <button
                      onClick={() => {
                        setNotifOpen(false);
                        onNavigate('orders');
                      }}
                      className="w-full text-left p-2.5 rounded-lg hover:bg-slate-50 flex items-center justify-between text-sm cursor-pointer"
                    >
                      <span>Đơn hàng trễ &gt; 3 ngày</span>
                      <span className="font-semibold text-red-600 tabular-nums">{notif.lateOrders}</span>
                    </button>
                    <button
                      onClick={() => {
                        setNotifOpen(false);
                        onNavigate('inventory');
                      }}
                      className="w-full text-left p-2.5 rounded-lg hover:bg-slate-50 flex items-center justify-between text-sm cursor-pointer"
                    >
                      <span>Sản phẩm tồn kho thấp</span>
                      <span className="font-semibold text-amber-600 tabular-nums">{notif.lowStock}</span>
                    </button>
                  </div>
                )}
              </div>

              {/* User Menu */}
              <div className="relative">
                <button
                  onClick={() => {
                    setUserMenuOpen((o) => !o);
                    setNotifOpen(false);
                  }}
                  className="flex items-center gap-2 pl-2 pr-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer"
                >
                  <div className="w-7 h-7 rounded-full bg-[#0B1933] text-white flex items-center justify-center text-xs font-bold">
                    <UserCheck className="w-3.5 h-3.5" />
                  </div>
                  <div className="text-left hidden sm:block">
                    <div className="text-xs font-semibold text-slate-900 leading-tight max-w-[160px] truncate">
                      {user.full_name}
                    </div>
                    <div className="text-[11px] text-slate-500 leading-tight">{user.role_name}</div>
                  </div>
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                </button>
                {userMenuOpen && (
                  <div className="absolute right-0 mt-2 w-60 bg-white border border-slate-200 rounded-xl shadow-xl z-40 p-2 space-y-1">
                    <div className="px-3 py-2 border-b border-slate-100">
                      <div className="text-xs font-semibold text-slate-900">{user.full_name}</div>
                      <div className="text-xs text-slate-500">{user.email} · {user.role_name}</div>
                    </div>
                    <button
                      onClick={() => {
                        setUserMenuOpen(false);
                        onLogout();
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-sm text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" />
                      Đăng xuất / Đổi vai trò
                    </button>
                  </div>
                )}
              </div>
            </div>
          </header>

          {/* Main Workspace */}
          <main className="flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto">
            {children}
          </main>
        </div>
      </div>

      <ConfirmModal
        open={resetModalOpen}
        onClose={() => setResetModalOpen(false)}
        onConfirm={() => void handleResetDemo()}
        title="Đặt lại dữ liệu mẫu"
        message="Hệ thống sẽ khôi phục toàn bộ đơn hàng, công nợ, tồn kho, lịch sử chăm sóc và 488 đại lý về trạng thái demo ban đầu. Bạn có chắc chắn muốn thực hiện?"
        confirmLabel="Khôi phục dữ liệu mẫu"
        danger={false}
        loading={resetting}
      />
    </div>
  );
}
