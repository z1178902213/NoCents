import type { Candidate, Category, RecordInput } from '../types';
import { categoryTree } from './categoryTree';
import type { BranchPart } from './taxonomyTree';

type Selection = Pick<RecordInput, 'category_id' | 'additional_category_ids'>;

export function categoryChoices(categories: Category[], separator = ' / ') {
  const path: BranchPart[] = [];
  return categoryTree(categories).rows.map(({ category, depth }) => {
    path.length = depth;
    path.push({ key: 'category:' + category.id, title: category.name, color: category.color });
    return { value: category.id, label: path.map(part => part.title).join(separator), trail: [...path] };
  });
}

// Only record-level categories belong here. Item splits and tags are independent.
function orderedIds(value: Selection) {
  return [value.category_id, ...(value.additional_category_ids ?? [])].filter((id): id is string => !!id);
}

export function recordCategories(value: Selection) {
  const [primary, ...others] = new Set(orderedIds(value));
  return { category_id: primary ?? null, additional_category_ids: others };
}

export function categoryReviewField(field: string) {
  return ['category', 'category_id', 'categories', 'category_ids', 'additional_category_ids'].includes(field);
}

export function mergeReceiptCategories(rows: Candidate[]) {
  const categories = recordCategories({ additional_category_ids: rows.flatMap(orderedIds) });
  const needsReview = rows.some(row => (row.category_id ?? null) !== categories.category_id
    || row.uncertain.some(categoryReviewField));
  return { ...categories, needsReview };
}

export function receiptCategoryText(value: Selection, categories: Category[]) {
  const ids = [...new Set(orderedIds(value))];
  if (!ids.length) return '未分类';
  const names = ids.slice(0, 2).map(id => categories.find(item => item.id === id)?.name || '原分类不可用');
  return names.join('、') + (ids.length > 2 ? `等 ${ids.length} 类` : '');
}
