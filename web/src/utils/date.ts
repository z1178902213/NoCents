import { stepDay, stepMonth } from './calendar';

export type PeriodKey = 'week' | 'month' | 'quarter' | 'halfYear' | 'year' | 'all' | 'custom';

export interface DateRange {
  start?: string;
  end?: string;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

export function toISODate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function fromISODate(value: string): Date {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day, 12, 0, 0, 0);
}

export function todayISO(): string {
  return toISODate(new Date());
}

export type RecentPeriod = 'days7' | 'days30' | 'months3';

export function recentRange(period: RecentPeriod, today = todayISO()): Required<DateRange> {
  // Include today. The day three calendar months ago is the exclusive boundary.
  const start = period === 'months3' ? stepDay(stepMonth(today, -3), 1)
    : stepDay(today, period === 'days7' ? -6 : -29);
  return { start, end: today };
}

export function currentMonth(): string {
  return todayISO().slice(0, 7);
}

export function monthRange(month: string): Required<DateRange> {
  const [year, monthNumber] = month.split('-').map(Number);
  const start = new Date(year, monthNumber - 1, 1, 12);
  const end = new Date(year, monthNumber, 0, 12);
  return { start: toISODate(start), end: toISODate(end) };
}

export function shiftMonth(month: string, delta: number): string {
  const [year, monthNumber] = month.split('-').map(Number);
  const shifted = new Date(year, monthNumber - 1 + delta, 1, 12);
  return `${shifted.getFullYear()}-${pad(shifted.getMonth() + 1)}`;
}

/** Include every currency and record type. Empty and future-only books start today. */
export function bookStartDate(records: readonly { book_id: string; date: string }[], bookId: string, today = todayISO()): string {
  let first = today;
  for (const record of records) {
    if (record.book_id !== bookId) continue;
    const day = record.date.slice(0, 10);
    if (day && day < first) first = day;
  }
  return first;
}

export function periodRange(period: PeriodKey, anchor = todayISO(), custom?: Required<DateRange>, bookStart = anchor): Required<DateRange> {
  const date = fromISODate(anchor);
  const year = date.getFullYear();
  const month = date.getMonth();
  switch (period) {
    case 'week': {
      const day = date.getDay() || 7;
      const start = new Date(date);
      start.setDate(date.getDate() - day + 1);
      const end = new Date(start);
      end.setDate(start.getDate() + 6);
      return { start: toISODate(start), end: toISODate(end) };
    }
    case 'month':
      return monthRange(anchor.slice(0, 7));
    case 'quarter': {
      const firstMonth = Math.floor(month / 3) * 3;
      return {
        start: toISODate(new Date(year, firstMonth, 1, 12)),
        end: toISODate(new Date(year, firstMonth + 3, 0, 12)),
      };
    }
    case 'halfYear': {
      const firstMonth = month < 6 ? 0 : 6;
      return {
        start: toISODate(new Date(year, firstMonth, 1, 12)),
        end: toISODate(new Date(year, firstMonth + 6, 0, 12)),
      };
    }
    case 'year':
      return { start: `${year}-01-01`, end: `${year}-12-31` };
    case 'custom':
      return custom ?? { start: anchor, end: anchor };
    case 'all':
      return { start: bookStart, end: anchor };
  }
}

export function shiftPeriod(period: PeriodKey, anchor: string, delta: number): string {
  const date = fromISODate(anchor);
  switch (period) {
    case 'week':
      date.setDate(date.getDate() + delta * 7);
      break;
    case 'month':
      date.setMonth(date.getMonth() + delta);
      break;
    case 'quarter':
      date.setMonth(date.getMonth() + delta * 3);
      break;
    case 'halfYear':
      date.setMonth(date.getMonth() + delta * 6);
      break;
    case 'year':
      date.setFullYear(date.getFullYear() + delta);
      break;
    default:
      return anchor;
  }
  return toISODate(date);
}

export function formatMonth(month: string): string {
  const [year, monthNumber] = month.split('-');
  return `${year}年${Number(monthNumber)}月`;
}

export function formatDate(value: string, includeYear = false): string {
  const date = fromISODate(value.slice(0, 10));
  if (includeYear) return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

export function dateGroupLabel(value: string): string {
  const date = value.slice(0, 10);
  if (date === todayISO()) return `今天 · ${formatDate(date)}`;
  const yesterday = fromISODate(todayISO());
  yesterday.setDate(yesterday.getDate() - 1);
  if (date === toISODate(yesterday)) return `昨天 · ${formatDate(date)}`;
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const parsed = fromISODate(date);
  return `${formatDate(date, parsed.getFullYear() !== new Date().getFullYear())} · ${weekdays[parsed.getDay()]}`;
}

export function isDateInRange(value: string, range: DateRange): boolean {
  const date = value.slice(0, 10);
  return (!range.start || date >= range.start) && (!range.end || date <= range.end);
}
