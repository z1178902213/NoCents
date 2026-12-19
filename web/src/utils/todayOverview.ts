import type { AccountRecord, RecordType } from '../types';
import { fromISODate, toISODate } from './date';
import { sumAmounts } from './money';
import { netExpense } from './records';

// The book snapshot includes all dates even when the monthly card is showing history.
export function dayOverview(records: AccountRecord[], bookId: string, currency: string, day: string) {
  const today = records.filter(record =>
    record.book_id === bookId && record.currency === currency && record.date.slice(0, 10) === day);
  const income = sumAmounts(today.filter(record => record.type === 'income').map(record => record.amount));
  // A single type filter would hide the refunds that offset this day's expenses.
  let expenseType: RecordType | undefined = 'expense';
  if (today.some(record => record.type === 'refund')) {
    expenseType = today.some(record => record.type === 'expense') ? undefined : 'refund';
  }
  return { income, expense: netExpense(today), expenseType };
}

export function recentWeek(records: AccountRecord[], bookId: string, currency: string, today: string) {
  const cursor = fromISODate(today);
  cursor.setDate(cursor.getDate() - 6);
  const first = toISODate(cursor);
  const week = records.filter(record => record.date >= first && record.date.slice(0, 10) <= today);
  return Array.from({ length: 7 }, () => {
    const date = toISODate(cursor);
    cursor.setDate(cursor.getDate() + 1);
    return { date, ...dayOverview(week, bookId, currency, date) };
  });
}

export function watchLocalDay(change: (day: string) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const update = () => {
    clearTimeout(timer);
    if (document.hidden) return;
    const now = new Date();
    change(toISODate(now));
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    timer = setTimeout(update, midnight.getTime() - now.getTime());
  };
  update();
  document.addEventListener('visibilitychange', update);
  window.addEventListener('focus', update);
  window.addEventListener('pageshow', update);
  return () => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', update);
    window.removeEventListener('focus', update);
    window.removeEventListener('pageshow', update);
  };
}
