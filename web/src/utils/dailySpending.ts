import type { AccountRecord } from '../types';
import { fromISODate, toISODate } from './date';
import { netExpense } from './records';

export interface SpendingDay { date: string; amount: string }

export function dailySpending(records: AccountRecord[], bookId: string, currency: string, end: string): SpendingDay[] {
  const relevant = records.filter(record => record.book_id === bookId && record.currency === currency);
  return Array.from({ length: 7 }, (_, index) => {
    const day = fromISODate(end);
    day.setDate(day.getDate() - 6 + index);
    const date = toISODate(day);
    return { date, amount: netExpense(relevant.filter(record => record.date.slice(0, 10) === date)) };
  });
}
