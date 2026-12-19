import type { AccountRecord } from '../types';
import { fromISODate, toISODate } from './date';
import { compareAmounts, numericAmount, sumAmounts } from './money';

export const trendPeriods = {
  week: '本周', month: '本月', days30: '最近30天', days180: '最近半年',
};
export type TrendPeriod = keyof typeof trendPeriods;

type Entry = Pick<AccountRecord, 'book_id' | 'date' | 'currency' | 'type' | 'amount'>;
export interface DailyPoint {
  date: string;
  expense: string;
  hasRecords: boolean;
}

// listRecords returns the entire book. Match get_summary's base-currency net
// expense and retain empty dates so each position represents exactly one day.
export function dailyExpenses(records: readonly Entry[], bookId: string, currency: string, period: TrendPeriod, today: string): DailyPoint[] {
  const cursor = fromISODate(today);
  if (period === 'week') cursor.setDate(cursor.getDate() - (cursor.getDay() || 7) + 1);
  else if (period === 'month') cursor.setDate(1);
  else cursor.setDate(cursor.getDate() - (period === 'days30' ? 29 : 179));
  const days = new Map<string, string[]>();
  for (; toISODate(cursor) <= today; cursor.setDate(cursor.getDate() + 1)) days.set(toISODate(cursor), []);
  for (const record of records) {
    if (record.book_id !== bookId || record.currency !== currency || record.type === 'transfer') continue;
    const amounts = days.get(record.date.slice(0, 10));
    if (!amounts) continue;
    if (record.type === 'expense') amounts.push(record.amount);
    else if (record.type === 'refund') amounts.push(`-${record.amount}`);
    else amounts.push('0');
  }
  return Array.from(days, ([date, amounts]) => ({
    date, expense: sumAmounts(amounts), hasRecords: amounts.length > 0,
  }));
}

export function dayIndex(x: number, width: number, count: number) {
  return Math.max(0, Math.min(count - 1, Math.floor((x / width) * count)));
}

export const chartHeight = 90;

export function peakExpenseIndex(days: readonly DailyPoint[]) {
  return days.reduce((peak, day, i) =>
    day.hasRecords && compareAmounts(day.expense, '0') > 0 &&
    (peak < 0 || compareAmounts(day.expense, days[peak].expense) >= 0) ? i : peak, -1);
}

// Keep the SVG node count constant even for a six-month series. A drag moves
// the cursor only, leaving all three paths and the domain untouched.
export function trendPlot(days: DailyPoint[], width: number) {
  const amounts = days.map(point => numericAmount(point.expense));
  const low = Math.min(0, ...amounts);
  const high = Math.max(0, ...amounts) || (low === 0 ? 1 : 0);
  const step = width / days.length;
  const barWidth = Math.min(15, step * .62);
  const y = (amount: number) => Math.round((8 + (high - amount) * (chartHeight - 16) / (high - low)) * 10) / 10;
  const zero = y(0);
  const positions = amounts.map((value, i) => ({ x: Math.round((i + .5) * step * 10) / 10, y: y(value) }));
  let bars = '', line = '', gaps = '';
  for (const [i, point] of positions.entries()) {
    if (point.y !== zero) bars += `M${point.x},${zero}V${point.y}`;
    const previous = positions[i - 1];
    if (previous && (!days[i].hasRecords || !days[i - 1].hasRecords)) {
      gaps += `M${previous.x},${previous.y}L${point.x},${point.y}`;
    }
    line += `${!previous || !days[i].hasRecords || !days[i - 1].hasRecords ? 'M' : 'L'}${point.x},${point.y}`;
  }
  return { positions, zero, bars, barWidth, line, gaps };
}
