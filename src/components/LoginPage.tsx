import React, { useState } from 'react';
import { Lock, Mail, ShieldCheck } from 'lucide-react';
import { apiFetch, type AuthUser, setAuthToken } from '../lib/api';
import { COMPANY_INFO } from '../lib/format';
import { Button, LedproLogo } from './ui';

const DEMO_ACCOUNTS = [
  { role: 'Chủ doanh nghiệp', email: 'chu@ledpro.demo', desc: 'Xem tất cả, duyệt đơn, giá vốn & lợi nhuận' },
  { role: 'Kế toán', email: 'ketoan@ledpro.demo', desc: 'Hóa đơn, công nợ, thanh toán, báo cáo' },
  { role: 'Trưởng kinh doanh', email: 'truongkd@ledpro.demo', desc: 'Toàn bộ đại lý, nhân viên, duyệt giá' },
  { role: 'Nhân viên kinh doanh', email: 'kinhdoanh@ledpro.demo', desc: 'Chỉ đại lý phụ trách, lên đơn, chăm sóc' },
  { role: 'Thủ kho', email: 'thukho@ledpro.demo', desc: 'Nhập xuất kiểm kê kho, không xem công nợ' },
];

export function LoginPage({ onLoggedIn }: { onLoggedIn: (user: AuthUser) => void }) {
  const [email, setEmail] = useState('chu@ledpro.demo');
  const [password, setPassword] = useState('Demo@123');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function doLogin(targetEmail: string, targetPassword: string) {
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: targetEmail, password: targetPassword }),
      });
      setAuthToken(res.token);
      onLoggedIn(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đăng nhập.');
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    void doLogin(email, password);
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Left Brand Panel */}
      <div className="lg:w-[46%] bg-[#071124] text-white p-8 lg:p-14 flex flex-col justify-between">
        <div>
          <LedproLogo darkBg />
          <p className="mt-4 text-xs font-semibold tracking-widest text-[#FFB020] uppercase">
            {COMPANY_INFO.tagline}
          </p>
          <h1
            className="mt-6 text-3xl lg:text-4xl font-bold leading-tight text-white"
            style={{ fontFamily: 'var(--font-display)', textWrap: 'balance' }}
          >
            Hệ thống Quản lý Đại lý &amp; Phân phối LEDPRO
          </h1>
          <p className="mt-4 text-slate-300 text-sm leading-relaxed max-w-lg">
            Nền tảng điều hành tập trung dành cho ban giám đốc, kế toán, kinh doanh và kho vận — theo dõi 488 đại lý toàn quốc, doanh số theo vùng miền, công nợ và tồn kho theo thời gian thực.
          </p>
        </div>

        <div className="mt-10 pt-6 border-t border-white/10 space-y-2 text-xs text-slate-300">
          <div className="font-semibold text-white">{COMPANY_INFO.legalName}</div>
          <div>Trụ sở: {COMPANY_INFO.headOffice}</div>
          <div>Chi nhánh: {COMPANY_INFO.branchOffice}</div>
          <div>
            Hotline: {COMPANY_INFO.hotline} · Email: {COMPANY_INFO.email} · {COMPANY_INFO.website}
          </div>
        </div>
      </div>

      {/* Right Form Panel */}
      <div className="flex-1 flex items-center justify-center p-6 lg:p-12">
        <div className="w-full max-w-lg space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
            <h2 className="text-xl font-bold text-slate-900">Đăng nhập hệ thống</h2>
            <p className="text-sm text-slate-500 mt-1">
              Sử dụng tài khoản nội bộ hoặc chọn vai trò demo bên dưới.
            </p>

            {error && (
              <div className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Email đăng nhập</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="vd: chu@ledpro.demo"
                    className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1E6BFF]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Mật khẩu</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1E6BFF]"
                  />
                </div>
              </div>

              <Button type="submit" className="w-full" size="lg" disabled={loading}>
                {loading ? 'Đang đăng nhập...' : 'Đăng nhập'}
              </Button>
            </form>
          </div>

          {/* Quick Demo Login */}
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <ShieldCheck className="w-4 h-4 text-[#1E6BFF]" />
                Đăng nhập nhanh theo vai trò (Mật khẩu: Demo@123)
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    setEmail(acc.email);
                    setPassword('Demo@123');
                    void doLogin(acc.email, 'Demo@123');
                  }}
                  className="text-left p-2.5 rounded-lg border border-slate-200 hover:border-[#1E6BFF] hover:bg-blue-50/40 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <div className="text-sm font-semibold text-slate-900">{acc.role}</div>
                  <div className="text-xs text-slate-500 mt-0.5">{acc.desc}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
