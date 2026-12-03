import React, { useCallback, useEffect, useState } from 'react';
import { DashboardView } from './components/DashboardView';
import { DealersView } from './components/DealersView';
import { InventoryView } from './components/InventoryView';
import { InvoicesView } from './components/InvoicesView';
import { Layout, type NavKey } from './components/Layout';
import { LoginPage } from './components/LoginPage';
import { OrdersView } from './components/OrdersView';
import { ReceivablesView } from './components/ReceivablesView';
import { ReportsView } from './components/ReportsView';
import { StaffView } from './components/StaffView';
import { LedproLogo, ToastContainer, type ToastItem } from './components/ui';
import { SettingsView, WarrantyView } from './components/WarrantySettingsView';
import { apiFetch, setAuthToken, setUnauthorizedHandler, type AuthUser } from './lib/api';

interface AppMeta {
  tiers: Array<{ id: number; name: string; discount_pct: number; credit_limit_vnd: number; payment_terms_days: number }>;
  warehouses: Array<{ id: number; code: string; name: string; address: string }>;
  staff: Array<{ id: number; code: string; name: string; title: string; phone: string; region_scope: string; is_manager: number }>;
  provinceRegions: Array<{ province: string; region: string }>;
  products: Array<{
    id: number;
    sku: string;
    name: string;
    category: string;
    list_price_vnd: number;
    sale_price_vnd: number | null;
    cost_price_vnd?: number;
    stock_status_on_website: string;
    tech_highlights: string;
  }>;
  settings: Record<string, unknown>;
}

function getDefaultNavForRole(roleId: AuthUser['role_id']): NavKey {
  if (roleId === 'warehouse') return 'inventory';
  if (roleId === 'sales_rep') return 'staff';
  return 'dashboard';
}

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [meta, setMeta] = useState<AppMeta | null>(null);
  const [activeNav, setActiveNav] = useState<NavKey>('dashboard');
  const [refreshNonce, setRefreshNonce] = useState(0);

  // Cross-module deep linking state
  const [selectedDealerId, setSelectedDealerId] = useState<number | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<number | null>(null);
  const [preselectedDealerId, setPreselectedDealerId] = useState<number | null>(null);
  const [warrantySerial, setWarrantySerial] = useState<string>('');

  // Toast notifications
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notifyToast = useCallback((type: 'success' | 'error' | 'info', message: string) => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const loadMeta = useCallback(async () => {
    try {
      const m = await apiFetch<AppMeta>('/api/meta');
      setMeta(m);
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : 'Không tải được dữ liệu danh mục.');
    }
  }, [notifyToast]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthToken(null);
      setUser(null);
      setMeta(null);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    apiFetch<{ user: AuthUser }>('/api/auth/me')
      .then((res) => {
        setUser(res.user);
        setActiveNav(getDefaultNavForRole(res.user.role_id));
      })
      .catch(() => {
        setUser(null);
      })
      .finally(() => setCheckingAuth(false));
  }, []);

  useEffect(() => {
    if (user) {
      void loadMeta();
    } else {
      setMeta(null);
    }
  }, [user, loadMeta]);

  function handleLoggedIn(loggedUser: AuthUser) {
    setUser(loggedUser);
    setActiveNav(getDefaultNavForRole(loggedUser.role_id));
    setSelectedDealerId(null);
    setSelectedOrderId(null);
    setSelectedInvoiceId(null);
    setPreselectedDealerId(null);
    notifyToast('success', `Xin chào ${loggedUser.full_name} (${loggedUser.role_name})`);
  }

  async function handleLogout() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore network errors on logout
    }
    setAuthToken(null);
    setUser(null);
    setMeta(null);
  }

  function handleNavigate(nav: NavKey) {
    setActiveNav(nav);
    if (nav !== 'dealers') setSelectedDealerId(null);
    if (nav !== 'orders') setSelectedOrderId(null);
    if (nav !== 'invoices') setSelectedInvoiceId(null);
  }

  function handleOpenDealer(dealerId: number) {
    setSelectedDealerId(dealerId);
    setActiveNav('dealers');
  }

  function handleOpenOrder(orderId: number) {
    setSelectedOrderId(orderId);
    setActiveNav('orders');
  }

  function handleOpenInvoice(invoiceId: number) {
    setSelectedInvoiceId(invoiceId);
    setActiveNav('invoices');
  }

  function handleOpenWarranty(serial: string) {
    setWarrantySerial(serial);
    setActiveNav('warranty');
  }

  function handleCreateOrderForDealer(dealerId: number) {
    setPreselectedDealerId(dealerId);
    setSelectedOrderId(null);
    setActiveNav('orders');
  }

  function handleResetComplete() {
    setSelectedDealerId(null);
    setSelectedOrderId(null);
    setSelectedInvoiceId(null);
    setPreselectedDealerId(null);
    setRefreshNonce((n) => n + 1);
    void loadMeta();
  }

  if (checkingAuth) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-4">
        <LedproLogo darkBg={false} />
        <p className="text-sm text-slate-500">Đang khởi tạo hệ thống LEDPRO DMS...</p>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <LoginPage onLoggedIn={handleLoggedIn} />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  if (!meta) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-4">
        <LedproLogo darkBg={false} />
        <p className="text-sm text-slate-500">Đang tải danh mục đại lý và sản phẩm...</p>
      </div>
    );
  }

  return (
    <>
      <Layout
        user={user}
        activeNav={activeNav}
        onNavigate={handleNavigate}
        onOpenDealer={handleOpenDealer}
        onOpenOrder={handleOpenOrder}
        onOpenWarranty={handleOpenWarranty}
        onLogout={() => void handleLogout()}
        onResetComplete={handleResetComplete}
        notifyToast={notifyToast}
      >
        <div key={`${activeNav}-${refreshNonce}`}>
          {activeNav === 'dashboard' && (
            <DashboardView
              user={user}
              meta={meta}
              onOpenDealer={handleOpenDealer}
              onNavigate={(tab) => handleNavigate(tab)}
              notifyToast={notifyToast}
            />
          )}

          {activeNav === 'dealers' && (
            <DealersView
              user={user}
              meta={meta}
              selectedDealerId={selectedDealerId}
              onSelectDealer={setSelectedDealerId}
              onCreateOrderForDealer={handleCreateOrderForDealer}
              notifyToast={notifyToast}
            />
          )}

          {activeNav === 'orders' && (
            <OrdersView
              user={user}
              meta={meta}
              selectedOrderId={selectedOrderId}
              onSelectOrder={setSelectedOrderId}
              preselectedDealerId={preselectedDealerId}
              onClearPreselectedDealer={() => setPreselectedDealerId(null)}
              onOpenInvoice={handleOpenInvoice}
              notifyToast={notifyToast}
            />
          )}

          {activeNav === 'inventory' && (
            <InventoryView
              user={user}
              meta={meta}
              notifyToast={notifyToast}
            />
          )}

          {activeNav === 'invoices' && (
            <InvoicesView
              user={user}
              selectedInvoiceId={selectedInvoiceId}
              onSelectInvoice={setSelectedInvoiceId}
              notifyToast={notifyToast}
            />
          )}

          {activeNav === 'receivables' && (
            <ReceivablesView
              user={user}
              meta={meta}
              onOpenDealer={handleOpenDealer}
              notifyToast={notifyToast}
            />
          )}

          {activeNav === 'staff' && (
            <StaffView
              user={user}
              onOpenDealer={handleOpenDealer}
              onOpenOrder={handleOpenOrder}
              onCreateOrderForDealer={handleCreateOrderForDealer}
              notifyToast={notifyToast}
            />
          )}

          {activeNav === 'reports' && (
            <ReportsView
              user={user}
              meta={meta}
              onOpenDealer={handleOpenDealer}
              notifyToast={notifyToast}
            />
          )}

          {activeNav === 'warranty' && (
            <WarrantyView
              initialSerial={warrantySerial}
              notifyToast={notifyToast}
            />
          )}

          {activeNav === 'settings' && (
            <SettingsView
              user={user}
              onSettingsUpdated={() => void loadMeta()}
              notifyToast={notifyToast}
            />
          )}
        </div>
      </Layout>

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}
