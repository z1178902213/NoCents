import type { AccountRecord, Book, Category, RecordQuery, RecordType } from '../types';
import { isDateInRange } from './date';
import { subtractAmounts, sumAmounts } from './money';

export function descendantCategoryIds(categories: Category[], parentId: string): Set<string> {
  const ids = new Set<string>([parentId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const category of categories) {
      if (category.parent_id && ids.has(category.parent_id) && !ids.has(category.id)) {
        ids.add(category.id);
        changed = true;
      }
    }
  }
  return ids;
}

export function filterRecords(
  records: AccountRecord[],
  bookId: string,
  query: RecordQuery = {},
  categories: Category[] = [],
): AccountRecord[] {
  const categoryIds = query.category_id && query.category_id !== 'other' ? descendantCategoryIds(categories, query.category_id) : null;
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
    .filter((record) => {
      if (query.category_id === 'other') {
        return record.items?.length ? record.items.some(item => !item.category_id) : !record.category_id;
      }
      if (!categoryIds) return true;
      return Boolean(
        (record.category_id && categoryIds.has(record.category_id)) ||
          record.items?.some((item) => item.category_id && categoryIds.has(item.category_id)),
      );
    })
    .filter((record) => !query.tag || record.tags.includes(query.tag) || record.items?.some((item) => item.tags?.includes(query.tag!)))
    .filter((record) => {
      if (!needle) return true;
      return [record.title, record.merchant, record.note, record.advance_party, ...record.tags]
        .filter(Boolean)
        .some((value) => value!.toLocaleLowerCase().includes(needle));
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
}

export function netExpense(records: AccountRecord[]): string {
  const expenses = records.filter((record) => record.type === 'expense').map((record) => record.amount);
  const refunds = records.filter((record) => record.type === 'refund').map((record) => record.amount);
  return subtractAmounts(sumAmounts(expenses), sumAmounts(refunds));
}

export function searchOverviewRecords(records: AccountRecord[], bookId: string, query: string, type: RecordType | ''): AccountRecord[] {
  const keyword = query.trim();
  if (!bookId || (!keyword && !type)) return [];
  return filterRecords(records, bookId, { query: keyword, type: type || undefined });
}

export function categoryTotals(records: AccountRecord[], book: Book) {
  const totals = new Map<string, { amount: string; count: number }>();
  const relevant = records.filter((record) => record.book_id === book.id && (record.type === 'expense' || record.type === 'refund'));
  for (const record of relevant) {
    const splits = record.items?.length
      ? record.items.map((item) => ({ categoryId: item.category_id, amount: item.amount }))
      : [{ categoryId: record.category_id, amount: record.amount }];
    for (const split of splits) {
      const id = split.categoryId || 'other';
      const previous = totals.get(id) || { amount: '0', count: 0 };
      const signedAmount = record.type === 'refund' ? `-${split.amount || record.amount}` : split.amount || record.amount;
      totals.set(id, { amount: sumAmounts([previous.amount, signedAmount]), count: previous.count + 1 });
    }
  }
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
