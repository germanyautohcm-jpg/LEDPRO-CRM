import { getDb } from './db.ts';

export interface ThresholdSettings {
  coolingDays: number;
  dormantDays: number;
  newDealerDays: number;
  defaultVatRate: number;
  overdueBlockDays: number;
}

export function getThresholds(): ThresholdSettings {
  const db = getDb();
  const row = db.prepare(`SELECT value_json FROM settings WHERE key = 'thresholds'`).get() as { value_json: string } | undefined;
  if (!row) {
    return {
      coolingDays: 45,
      dormantDays: 120,
      newDealerDays: 60,
      defaultVatRate: 8,
      overdueBlockDays: 30,
    };
  }
  return JSON.parse(row.value_json) as ThresholdSettings;
}

export function getDateBounds(range: string, startDate?: string, endDate?: string): { start: string; end: string; prevStart: string; prevEnd: string; days: number } {
  const now = new Date();
  const endObj = endDate ? new Date(endDate) : now;
  let days = 90;
  let startObj: Date;

  if (range === '1m') days = 30;
  else if (range === '3m') days = 90;
  else if (range === '6m') days = 180;
  else if (range === '1y') days = 365;

  if (range === 'custom' && startDate && endDate) {
    startObj = new Date(startDate);
    days = Math.max(1, Math.round((endObj.getTime() - startObj.getTime()) / (1000 * 60 * 60 * 24)));
  } else {
    startObj = new Date(endObj.getTime());
    startObj.setDate(startObj.getDate() - days);
  }

  const prevEndObj = new Date(startObj.getTime());
  prevEndObj.setDate(prevEndObj.getDate() - 1);
  const prevStartObj = new Date(prevEndObj.getTime());
  prevStartObj.setDate(prevStartObj.getDate() - days);

  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  return {
    start: fmt(startObj),
    end: fmt(endObj),
    prevStart: fmt(prevStartObj),
    prevEnd: fmt(prevEndObj),
    days,
  };
}

export function computeDealerStatus(
  firstOrderDate: string | null,
  lastOrderDate: string | null,
  createdAt: string,
  thresholds: ThresholdSettings
): { status: 'Mới' | 'Hoạt động' | 'Đang nguội' | 'Ngủ đông'; daysSinceLastOrder: number | null } {
  const now = new Date();
  now.setHours(0, 0, 0, 0);

  if (!lastOrderDate) {
    const created = new Date(createdAt);
    const daysCreated = Math.floor((now.getTime() - created.getTime()) / 86400000);
    if (daysCreated <= thresholds.newDealerDays) {
      return { status: 'Mới', daysSinceLastOrder: null };
    }
    return { status: 'Ngủ đông', daysSinceLastOrder: null };
  }

  const last = new Date(lastOrderDate);
  const daysSince = Math.max(0, Math.floor((now.getTime() - last.getTime()) / 86400000));

  if (daysSince > thresholds.dormantDays) {
    return { status: 'Ngủ đông', daysSinceLastOrder: daysSince };
  }
  if (daysSince > thresholds.coolingDays) {
    return { status: 'Đang nguội', daysSinceLastOrder: daysSince };
  }

  if (firstOrderDate) {
    const first = new Date(firstOrderDate);
    const daysSinceFirst = Math.floor((now.getTime() - first.getTime()) / 86400000);
    if (daysSinceFirst < thresholds.newDealerDays) {
      return { status: 'Mới', daysSinceLastOrder: daysSince };
    }
  }

  return { status: 'Hoạt động', daysSinceLastOrder: daysSince };
}

const DIGITS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];

function readThreeDigits(num: number, showZeroHundreds: boolean): string {
  const hundreds = Math.floor(num / 100);
  const tens = Math.floor((num % 100) / 10);
  const units = num % 10;
  let result = '';

  if (hundreds > 0 || showZeroHundreds) {
    result += DIGITS[hundreds] + ' trăm ';
    if (tens === 0 && units > 0) result += 'lẻ ';
  }

  if (tens > 1) {
    result += DIGITS[tens] + ' mươi ';
    if (units === 1) result += 'mốt';
    else if (units === 5) result += 'lăm';
    else if (units > 0) result += DIGITS[units];
  } else if (tens === 1) {
    result += 'mười ';
    if (units === 5) result += 'lăm';
    else if (units > 0) result += DIGITS[units];
  } else if (units > 0) {
    result += DIGITS[units];
  }

  return result.trim();
}

export function vndToVietnameseWords(amount: number): string {
  const n = Math.round(Math.abs(amount));
  if (n === 0) return 'Không đồng';

  const units = ['', 'nghìn', 'triệu', 'tỷ', 'nghìn tỷ', 'triệu tỷ'];
  const groups: number[] = [];
  let temp = n;
  while (temp > 0) {
    groups.push(temp % 1000);
    temp = Math.floor(temp / 1000);
  }

  const parts: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i];
    if (g === 0) continue;
    const showZeroHundreds = i < groups.length - 1;
    const words = readThreeDigits(g, showZeroHundreds);
    parts.push(`${words} ${units[i]}`.trim());
  }

  const joined = parts.join(' ').replace(/\s+/g, ' ').trim();
  return joined.charAt(0).toUpperCase() + joined.slice(1) + ' đồng';
}
