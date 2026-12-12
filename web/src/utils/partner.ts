import { todayISO } from './date';

// Only transaction dates are available. A backfilled entry is not evidence of when the user opened the app.
export function partnerStatus(records: readonly { book_id: string; date: string }[], bookId: string, today = todayISO()) {
  let last = '';
  let count = 0;
  for (const record of records) {
    if (record.book_id !== bookId) continue;
    const date = record.date.slice(0, 10);
    if (date === today) count++;
    if (date < today && date > last && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date))) last = date;
  }
  if (count) return `今天有 ${count} 笔流水`;
  if (!last) return '今天有想记的一笔吗？';
  const gap = (Date.parse(today) - Date.parse(last)) / 86_400_000;
  return gap === 1 ? '最近一笔在昨天' : `最近一笔在 ${gap} 天前`;
}
