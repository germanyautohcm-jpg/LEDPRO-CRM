export function formatVnd(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  const rounded = Math.round(value);
  return `${rounded.toLocaleString('vi-VN')} ₫`;
}

export function formatShortVnd(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000_000_000) {
    const num = (abs / 1_000_000_000).toFixed(2).replace(/\.?0+$/, '').replace('.', ',');
    return `${sign}${num} tỷ`;
  }
  if (abs >= 1_000_000) {
    const num = (abs / 1_000_000).toFixed(1).replace(/\.0$/, '').replace('.', ',');
    return `${sign}${num} tr`;
  }
  if (abs >= 1_000) {
    return `${sign}${Math.round(abs / 1_000)} nghìn`;
  }
  return `${sign}${Math.round(abs)} ₫`;
}

export function formatDateVi(iso: string | null | undefined): string {
  if (!iso) return 'Chưa có';
  const clean = iso.slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function formatDateTimeVi(iso: string | null | undefined): string {
  if (!iso) return '—';
  const datePart = formatDateVi(iso.slice(0, 10));
  const timePart = iso.length > 11 ? iso.slice(11, 16) : '';
  return timePart ? `${datePart} ${timePart}` : datePart;
}

export function formatMonthVi(ym: string): string {
  const parts = ym.split('-');
  if (parts.length !== 2) return ym;
  return `Tháng ${parts[1]}/${parts[0]}`;
}

export function formatPhoneVi(phone: string | null | undefined): string {
  if (!phone) return 'Chưa cập nhật';
  const digits = phone.replace(/\D+/g, '');
  if (digits.length === 10) {
    return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
  }
  if (digits.length === 11) {
    return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
  }
  return phone;
}

export function getZaloUrl(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D+/g, '');
  if (digits.length < 9) return null;
  return `https://zalo.me/${digits}`;
}

export function getRegionLabel(region: string | null | undefined): string {
  if (region === 'Bắc') return 'Miền Bắc';
  if (region === 'Trung') return 'Miền Trung';
  if (region === 'Nam') return 'Miền Nam';
  return 'Chưa phân miền';
}

export const ORDER_STATUS_FLOW = [
  'Báo giá',
  'Chờ duyệt',
  'Đã xác nhận',
  'Đang chuẩn bị hàng',
  'Đã xuất kho',
  'Đang giao',
  'Đại lý đã nhận',
  'Đã thanh toán / Còn nợ',
  'Đã hủy',
] as const;

export const COMPANY_INFO = {
  brand: 'LEDPRO',
  tagline: 'GIẢI PHÁP TĂNG SÁNG HÀNG ĐẦU THỊ TRƯỜNG',
  legalName: 'Công ty TNHH Thương Mại & Dịch Vụ Hưng Thịnh Car Accessories',
  headOffice: 'Số 47/11 Thạnh Lộc 8, Khu Phố 2, Phường An Phú Đông, TP.HCM',
  branchOffice: 'Số 87 Nguyễn Thị Nhung, Phường Hiệp Bình, TP.HCM',
  hotline: '0767.62.62.62',
  email: 'hungthinhcaraccessories@gmail.com',
  website: 'ledpro.com.vn',
  logoUrl: 'https://ledpro.com.vn/upload/photo/nh-post-34-6456.png',
};
