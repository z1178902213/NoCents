import type { AccountRecord, Book, Category, RecordQuery } from '../types';
import { categoryTree } from './categoryTree';
import { compareAmounts, sumAmounts } from './money';

export function categoryHierarchy(categories: Category[]) {
  const nodes = new Map<string, { category: Category; parent: string | null }>();
  const ancestors: string[] = [];
  for (const { category, depth } of categoryTree(categories).rows) {
    nodes.set(category.id, { category, parent: depth ? ancestors[depth - 1] : null });
    ancestors[depth] = category.id;
  }
  return nodes;
}

type Hierarchy = ReturnType<typeof categoryHierarchy>;

export function descendantCategoryIds(categories: Category[], parentId: string) {
  const ids = new Set([parentId]);
  for (const [id, node] of categoryHierarchy(categories)) {
    if (node.parent && ids.has(node.parent)) ids.add(id);
  }
  return ids;
}

// The tree also normalizes missing parents and cycles in imported books.
export function categoryAtLevel(id: string, hierarchy: Hierarchy, parent: string | null) {
  if (id === parent) return id;
  let ancestor = hierarchy.get(id)?.parent ?? null;
  while (ancestor !== null && ancestor !== parent) {
    id = ancestor;
    ancestor = hierarchy.get(id)?.parent ?? null;
  }
  return ancestor === parent ? id : undefined;
}

function originalsById(records: AccountRecord[], bookId: string) {
  return new Map(records.filter(row => row.book_id === bookId && row.type === 'expense').map(row => [row.id, row]));
}

function categorySource(row: AccountRecord, originals: Map<string, AccountRecord>) {
  if (row.type !== 'refund' || !row.refund_of || row.category_id || row.items?.length) return row;
  return originals.get(row.refund_of) ?? row;
}

type Group = (id: string) => string | undefined;
type Allocation = { amount: string; nested: boolean };

// Project each payment into the visible groups before summing. A linked category
// covers the whole payment, including any items already assigned to the group.
function allocations(row: AccountRecord, source: AccountRecord, includeLinked: boolean, group: Group) {
  // Only a full refund can reproduce the original item allocations.
  const items = source === row || compareAmounts(source.amount, row.amount) === 0 ? source.items : undefined;
  const result = new Map<string, Allocation>();
  const add = (id: string, amount: string, whole = false) => {
    const key = group(id);
    if (key === undefined) return;
    const previous = result.get(key);
    result.set(key, {
      amount: previous && !whole ? sumAmounts([previous.amount, amount]) : amount,
      nested: key !== id || !!previous?.nested,
    });
  };
  if (items?.length) {
    for (const item of items) add(item.category_id || 'other', item.amount);
  } else add(source.category_id || 'other', row.amount);
  if (includeLinked) {
    for (const id of source.additional_category_ids || []) add(id, row.amount, true);
  }
  return result;
}

export function categoryMatches(records: AccountRecord[], bookId: string, query: RecordQuery, categories: Category[]) {
  const { category_id: id, categoryReport: report } = query;
  if (!id) return;
  const selected = report?.direct ? new Set([id]) : descendantCategoryIds(categories, id);
  const group: Group = value => selected.has(value) ? id : undefined;
  const originals = originalsById(records, bookId);
  const matches = new Map<string, string>();
  for (const row of records) {
    if (row.book_id !== bookId) continue;
    if (report && (row.currency !== report.currency || (row.type !== 'expense' && row.type !== 'refund'))) continue;
    const source = categorySource(row, originals);
    // General search also matches the payment's own category when its items
    // have been allocated elsewhere. A report only shows contributing rows.
    if (!report && source.category_id && selected.has(source.category_id)) {
      matches.set(row.id, row.amount);
      continue;
    }
    const amount = allocations(row, source, report?.mode !== 'primary', group).get(id)?.amount;
    if (amount !== undefined) matches.set(row.id, amount);
  }
  return matches;
}

export function categorySums(records: AccountRecord[], book: Book, allRecords: AccountRecord[], linkedGroup?: Group) {
  const originals = originalsById(allRecords, book.id);
  const totals = new Map<string, Allocation & { count: number }>();
  const group = linkedGroup ?? (id => id);
  for (const row of records) {
    if (row.book_id !== book.id || row.currency !== book.currency || (row.type !== 'expense' && row.type !== 'refund')) continue;
    for (const [id, item] of allocations(row, categorySource(row, originals), !!linkedGroup, group)) {
      const previous = totals.get(id);
      totals.set(id, {
        amount: sumAmounts([previous?.amount, row.type === 'refund' ? `-${item.amount}` : item.amount]),
        nested: item.nested || !!previous?.nested,
        count: (previous?.count ?? 0) + 1,
      });
    }
  }
  return totals;
}

export function inclusiveRanking(
  records: AccountRecord[], book: Book, allRecords: AccountRecord[], hierarchy: Hierarchy, parent: string | null,
) {
  const totals = categorySums(records, book, allRecords, id => categoryAtLevel(id, hierarchy, parent));
  return [...totals].map(([id, value]) => ({
    id, ...value, direct: id === parent,
    label: id === parent ? '直接归入本级' : hierarchy.get(id)?.category.name || '其他',
  })).sort((a, b) => compareAmounts(b.amount, a.amount));
}
