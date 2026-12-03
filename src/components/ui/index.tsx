import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Info, X } from 'lucide-react';
import { COMPANY_INFO, getRegionLabel } from '../../lib/format';

export function LedproLogo({
  darkBg = true,
  compact = false,
  logoUrl = COMPANY_INFO.logoUrl,
}: {
  darkBg?: boolean;
  compact?: boolean;
  logoUrl?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div className="flex items-center gap-2.5 select-none">
      {!imgFailed && logoUrl ? (
        <img
          src={logoUrl}
          alt="LEDPRO Logo"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className={`${compact ? 'h-8 w-auto max-w-[110px]' : 'h-10 w-auto max-w-[150px]'} object-contain rounded`}
        />
      ) : (
        <div className="flex items-center gap-2">
          <svg
            viewBox="0 0 40 40"
            className={`${compact ? 'w-8 h-8' : 'w-9 h-9'} shrink-0`}
            aria-hidden="true"
          >
            <rect width="40" height="40" rx="8" fill={darkBg ? '#132648' : '#0B1933'} />
            <path d="M10 28V12h5v11.5h8.5V28H10z" fill="#1E6BFF" />
            <path d="M22 12h7.5c3.5 0 5.5 1.8 5.5 4.8s-2 4.8-5.5 4.8H26V28h-4V12zm4 6.2h2.8c1.3 0 2.1-.6 2.1-1.6s-.8-1.6-2.1-1.6H26v3.2z" fill="#FFFFFF" />
            <circle cx="32" cy="9" r="2.8" fill="#FFB020" />
          </svg>
          {!compact && (
            <div className="leading-none">
              <span
                className={`text-lg font-extrabold tracking-tight ${darkBg ? 'text-white' : 'text-slate-900'}`}
                style={{ fontFamily: 'var(--font-display)' }}
              >
                LED<span className="text-[#1E6BFF]">PRO</span>
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  className = '',
  disabled,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'amber';
  size?: 'sm' | 'md' | 'lg';
}) {
  const base =
    'inline-flex items-center justify-center gap-1.5 font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E6BFF] disabled:opacity-50 disabled:pointer-events-none cursor-pointer';
  const variants = {
    primary: 'bg-[#1E6BFF] text-white hover:bg-[#1557D6]',
    secondary: 'bg-slate-900 text-white hover:bg-slate-800',
    outline: 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50',
    ghost: 'bg-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900',
    danger: 'bg-red-600 text-white hover:bg-red-700',
    amber: 'bg-[#FFB020] text-slate-950 hover:bg-[#EDA012]',
  };
  const sizes = {
    sm: 'text-xs px-3 py-1.5 min-h-[32px]',
    md: 'text-sm px-4 py-2 min-h-[38px]',
    lg: 'text-sm px-5 py-2.5 min-h-[44px]',
  };
  return (
    <button className={`${base} ${variants[variant]} ${sizes[size]} ${className}`} disabled={disabled} {...props}>
      {children}
    </button>
  );
}

export function Card({
  children,
  className = '',
  padding = 'p-5',
}: {
  children: React.ReactNode;
  className?: string;
  padding?: string;
}) {
  return (
    <div className={`bg-white border border-slate-200 rounded-xl ${padding} ${className}`}>
      {children}
    </div>
  );
}

export function Badge({
  children,
  tone = 'neutral',
  className = '',
}: {
  children: React.ReactNode;
  tone?: 'neutral' | 'blue' | 'green' | 'amber' | 'red' | 'indigo';
  className?: string;
}) {
  const tones = {
    neutral: 'bg-slate-100 text-slate-700 border-slate-200',
    blue: 'bg-blue-50 text-blue-700 border-blue-200',
    green: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    amber: 'bg-amber-50 text-amber-800 border-amber-200',
    red: 'bg-red-50 text-red-700 border-red-200',
    indigo: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap ${tones[tone]} ${className}`}>
      {children}
    </span>
  );
}

export function RegionBadge({ region }: { region: string | null | undefined }) {
  if (region === 'Bắc') return <Badge tone="indigo">{getRegionLabel(region)}</Badge>;
  if (region === 'Trung') return <Badge tone="amber">{getRegionLabel(region)}</Badge>;
  if (region === 'Nam') return <Badge tone="blue">{getRegionLabel(region)}</Badge>;
  return <Badge tone="neutral">Chưa phân miền</Badge>;
}

export function StatusBadge({ status }: { status: string }) {
  const map: Record<string, 'green' | 'blue' | 'amber' | 'red' | 'neutral' | 'indigo'> = {
    'Hoạt động': 'green',
    'Mới': 'blue',
    'Đang nguội': 'amber',
    'Ngủ đông': 'red',
    'Báo giá': 'neutral',
    'Chờ duyệt': 'amber',
    'Đã xác nhận': 'blue',
    'Đang chuẩn bị hàng': 'indigo',
    'Đã xuất kho': 'blue',
    'Đang giao': 'indigo',
    'Đại lý đã nhận': 'green',
    'Đã thanh toán / Còn nợ': 'green',
    'Đã hủy': 'red',
    'Nháp': 'neutral',
    'Đã phát hành': 'blue',
    'Đã thanh toán': 'green',
    'Quá hạn': 'red',
    'Còn hạn': 'green',
    'Hết hạn': 'neutral',
    'Đang bảo hành': 'amber',
    'Đã đổi mới': 'blue',
    'Đang xử lý': 'blue',
    'Chờ phản hồi': 'amber',
    'Đã giải quyết': 'green',
  };
  return <Badge tone={map[status] || 'neutral'}>{status}</Badge>;
}

export function Modal({
  open,
  onClose,
  title,
  children,
  maxWidth = 'max-w-xl',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    if (open) window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 overflow-y-auto" role="dialog" aria-modal="true">
      <div className={`bg-white rounded-xl border border-slate-200 shadow-xl w-full ${maxWidth} max-h-[90vh] flex flex-col`}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 shrink-0">
          <h3 className="text-base font-semibold text-slate-900">{title}</h3>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            aria-label="Đóng"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmModal({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = 'Xác nhận',
  danger = true,
  loading = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  loading?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} maxWidth="max-w-md">
      <div className="space-y-4">
        <div className="flex items-start gap-3">
          <div className={`p-2 rounded-lg shrink-0 ${danger ? 'bg-red-50 text-red-600' : 'bg-amber-50 text-amber-600'}`}>
            <AlertTriangle className="w-5 h-5" />
          </div>
          <p className="text-sm text-slate-600 leading-relaxed">{message}</p>
        </div>
        {children}
        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
          <Button variant="outline" onClick={onClose} disabled={loading}>
            Hủy bỏ
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} disabled={loading}>
            {loading ? 'Đang xử lý...' : confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function Drawer({
  open,
  onClose,
  title,
  children,
  width = 'max-w-2xl',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  width?: string;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/45" role="dialog" aria-modal="true">
      <div className="flex-1" onClick={onClose} />
      <div className={`bg-white w-full ${width} h-full border-l border-slate-200 shadow-2xl flex flex-col`}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 shrink-0">
          <h3 className="text-base font-semibold text-slate-900 truncate">{title}</h3>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            aria-label="Đóng"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto flex-1">{children}</div>
      </div>
    </div>
  );
}

export function Tabs({
  tabs,
  active,
  onChange,
}: {
  tabs: Array<{ key: string; label: string; count?: number }>;
  active: string;
  onChange: (key: string) => void;
}) {
  return (
    <div className="flex items-center gap-1 border-b border-slate-200 overflow-x-auto">
      {tabs.map((t) => {
        const isActive = t.key === active;
        return (
          <button
            key={t.key}
            onClick={() => onChange(t.key)}
            className={`px-3.5 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isActive
                ? 'border-[#1E6BFF] text-[#1E6BFF]'
                : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
            }`}
          >
            {t.label}
            {t.count !== undefined && (
              <span className={`ml-1.5 text-xs tabular-nums ${isActive ? 'text-[#1E6BFF]' : 'text-slate-400'}`}>
                ({t.count})
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="py-12 px-6 text-center bg-white border border-slate-200 rounded-xl">
      <div className="mx-auto w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 mb-3">
        <Info className="w-5 h-5" />
      </div>
      <h4 className="text-sm font-semibold text-slate-900">{title}</h4>
      <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function SkeletonRows({ rows = 6, cols = 6 }: { rows?: number; cols?: number }) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="divide-y divide-slate-100">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="flex items-center gap-4 px-4 py-3.5 animate-pulse">
            {Array.from({ length: cols }).map((_, c) => (
              <div key={c} className="h-3.5 bg-slate-200 rounded flex-1" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function Pagination({
  page,
  totalPages,
  total,
  pageSize,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  total: number;
  pageSize: number;
  onPageChange: (next: number) => void;
}) {
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-white border-t border-slate-200 text-xs text-slate-600">
      <div className="tabular-nums">
        Hiển thị <span className="font-semibold text-slate-900">{from}–{to}</span> trên tổng số{' '}
        <span className="font-semibold text-slate-900">{total.toLocaleString('vi-VN')}</span> bản ghi
      </div>
      <div className="flex items-center gap-1.5">
        <Button
          variant="outline"
          size="sm"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          Trước
        </Button>
        <span className="px-2.5 font-medium tabular-nums">
          Trang {page} / {totalPages}
        </span>
        <Button
          variant="outline"
          size="sm"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Sau
          <ChevronRight className="w-3.5 h-3.5" />
        </Button>
      </div>
    </div>
  );
}

export interface ToastItem {
  id: number;
  type: 'success' | 'error' | 'info';
  message: string;
}

export function ToastContainer({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: number) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 max-w-sm w-full pointer-events-none">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto flex items-start gap-2.5 px-4 py-3 rounded-xl border shadow-lg text-sm ${
            t.type === 'success'
              ? 'bg-emerald-950 text-white border-emerald-800'
              : t.type === 'error'
                ? 'bg-red-950 text-white border-red-800'
                : 'bg-slate-900 text-white border-slate-700'
          }`}
        >
          {t.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          ) : t.type === 'error' ? (
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          ) : (
            <Info className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
          )}
          <span className="flex-1 leading-snug">{t.message}</span>
          <button onClick={() => onDismiss(t.id)} className="text-white/60 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
