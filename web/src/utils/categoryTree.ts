import type { Category } from '../types';

export function categoryTree(categories: Category[], editingId?: string) {
  const ids = new Set(categories.map(category => category.id));
  const children = new Map<string, Category[]>();
  for (const category of categories) {
    if (!category.parent_id) continue;
    const siblings = children.get(category.parent_id) || [];
    siblings.push(category);
    children.set(category.parent_id, siblings);
  }

  const rows: {category: Category; depth: number}[] = [];
  const seen = new Set<string>();
  const roots = categories.filter(category => !category.parent_id || !ids.has(category.parent_id));
  // The second pass also exposes disconnected cycles from imported books.
  for (const root of [...roots, ...categories]) {
    if (seen.has(root.id)) continue;
    const pending = [{category: root, depth: 0}];
    while (pending.length) {
      const row = pending.pop()!;
      if (seen.has(row.category.id)) continue;
      seen.add(row.category.id);
      rows.push(row);
      const nested = children.get(row.category.id) || [];
      for (let i = nested.length - 1; i >= 0; i--) {
        pending.push({ category: nested[i], depth: row.depth + 1 });
      }
    }
  }

  const blocked = new Set<string>();
  const pending = editingId ? [editingId] : [];
  while (pending.length) {
    const id = pending.pop()!;
    if (blocked.has(id)) continue;
    blocked.add(id);
    for (const child of children.get(id) || []) pending.push(child.id);
  }
  return { rows, parents: rows.filter(row => !blocked.has(row.category.id)) };
}
