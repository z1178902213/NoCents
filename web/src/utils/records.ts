import type { AccountRecord, Book, Category, RecordQuery, RecordType } from '../types';
import { categoryMatches, categorySums } from './categoryReport';
import { isDateInRange } from './date';
import { recordTime } from './transactionTime';
import { subtractAmounts, sumAmounts } from './money';

export { descendantCategoryIds } from './categoryReport';

// The service writes fixed-width ISO values with microseconds. Keep that precision
// and the server's insertion order for ties instead of sorting random UUIDs.
function newestEntry(a: AccountRecord, b: AccountRecord): number {
  const left = a.created_at || a.date;
  const right = b.created_at || b.date;
  return right > left ? 1 : right < left ? -1 : 0;
}

export function recentRecords(records: AccountRecord[], bookId: string) {
  return records.filter(row => row.book_id === bookId).sort(newestEntry).slice(0, 4);
}

export function compareTransactionDate(a: AccountRecord, b: AccountRecord): number {
  return b.date.slice(0, 10).localeCompare(a.date.slice(0, 10))
    || recordTime(b).localeCompare(recordTime(a)) || newestEntry(a, b);
}

export function groupRecordsByDay(records: AccountRecord[]) {
  const groups = new Map<string, AccountRecord[]>();
  for (const record of records) {
    const day = record.date.slice(0, 10);
    const group = groups.get(day);
    if (group) group.push(record);
    else groups.set(day, [record]);
  }
  return [...groups];
}

export function visibleRecentTags(widths: number[], available: number, gap: number, more: number): number[] {
  if (widths.length === 1) return widths[0] <= available ? [0] : [];
  if (widths.length === 2 && widths[0] + gap + widths[1] <= available) return [0, 1];

  // Some tags will be omitted. Reserve a single ellipsis and skip oversized chips.
  const visible: number[] = [];
  let used = more;
  for (let i = 0; i < widths.length && visible.length < 2; i++) {
    if (used + gap + widths[i] > available) continue;
    used += gap + widths[i];
    visible.push(i);
  }
  return visible;
}

export function filterRecords(
  records: AccountRecord[],
  bookId: string,
  query: RecordQuery = {},
  categories: Category[] = [],
  matches = categoryMatches(records, bookId, query, categories),
): AccountRecord[] {
  const needle = query.query?.trim().toLocaleLowerCase();
  return records
    .filter((record) => record.book_id === bookId)
    .filter((record) => isDateInRange(record.date, { start: query.start, end: query.end }))
    .filter((record) => !query.type || record.type === query.type)
    .filter((record) => {
      if (!query.account_id) return true;
      if (query.account_id === 'unassigned') return !record.account_id;
      return record.account_id === query.account_id || record.to_account_id === query.account_id;
    })
    .filter(record => !matches || matches.has(record.id))
    .filter((record) => !query.tag || record.tags.includes(query.tag) || record.items?.some((item) => item.tags?.includes(query.tag!)))
    .filter((record) => {
      if (!needle) return true;
      return [record.title, record.merchant, record.note, record.advance_party, ...record.tags]
        .filter(Boolean)
        .some((value) => value!.toLocaleLowerCase().includes(needle));
    })
    .sort(compareTransactionDate);
}

export function netExpense(records: AccountRecord[], allocations?: Map<string, string>): string {
  const amount = (row: AccountRecord) => allocations?.get(row.id) ?? row.amount;
  const expenses = records.filter((record) => record.type === 'expense').map(amount);
  const refunds = records.filter((record) => record.type === 'refund').map(amount);
  return subtractAmounts(sumAmounts(expenses), sumAmounts(refunds));
}

export function searchOverviewRecords(records: AccountRecord[], bookId: string, query: string, type: RecordType | ''): AccountRecord[] {
  const keyword = query.trim();
  if (!bookId || (!keyword && !type)) return [];
  return filterRecords(records, bookId, { query: keyword, type: type || undefined });
}

export function categoryTotals(records: AccountRecord[], book: Book, allRecords = records) {
  const totals = categorySums(records, book, allRecords);
  return [...totals.entries()].map(([id, value]) => {
    const category = book.categories.find((item) => item.id === id);
    return {
      id,
      name: category?.name || '其他',
      parent_id: category?.parent_id,
      amount: value.amount,
      count: value.count,
    };
  });
}

export function tagTotals(records: AccountRecord[], bookId: string) {
  const totals = new Map<string, { amount: string; count: number }>();
  for (const record of records) {
    if (record.book_id !== bookId || (record.type !== 'expense' && record.type !== 'refund')) continue;
    for (const tag of new Set(record.tags)) {
      const previous = totals.get(tag) || { amount: '0', count: 0 };
      totals.set(tag, {
        amount: sumAmounts([previous.amount, record.type === 'refund' ? `-${record.amount}` : record.amount]),
        count: previous.count + 1,
      });
    }
  }
  return [...totals.entries()].map(([name, value]) => ({ name, ...value }));
}

export function accountTotals(records: AccountRecord[], bookId: string) {
  const totals = new Map<string, { amount: string; count: number }>();
  for (const record of records) {
    if (record.book_id !== bookId || (record.type !== 'expense' && record.type !== 'refund') || !record.account_id) continue;
    const previous = totals.get(record.account_id) || { amount: '0', count: 0 };
    totals.set(record.account_id, {
      amount: sumAmounts([previous.amount, record.type === 'refund' ? `-${record.amount}` : record.amount]),
      count: previous.count + 1,
    });
  }
  return [...totals.entries()].map(([id, value]) => ({ id, ...value }));
}
