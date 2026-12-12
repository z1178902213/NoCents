import { describe, expect, it } from 'vitest';
import type { AccountRecord, Book } from '../types';
import { categoryTotals, filterRecords, searchOverviewRecords, tagTotals } from '../utils/records';

const book: Book = {
  id: 'book-a',
  name: '测试',
  currency: 'CNY',
  budget: '0',
  tags: ['日常'],
  categories: [
    { id: 'parent', name: '服饰' },
    { id: 'child', name: '鞋靴', parent_id: 'parent' },
  ],
};

function record(partial: Partial<AccountRecord>): AccountRecord {
  return {
    id: partial.id || 'r1',
    book_id: 'book-a',
    type: 'expense',
    title: '运动鞋',
    amount: '500',
    currency: 'CNY',
    date: '2026-11-18',
    tags: [],
    images: [],
    ...partial,
  };
}

describe('账本与分类隔离', () => {
  const records = [
    record({ id: 'a1', category_id: 'child', tags: ['日常'] }),
    record({ id: 'a2', book_id: 'book-b', category_id: 'child', tags: ['日常'] }),
  ];

  it('筛选绝不串入其他账本', () => {
    expect(filterRecords(records, 'book-a', {}, book.categories).map((item) => item.id)).toEqual(['a1']);
    expect(filterRecords(records, 'book-b', {}, book.categories).map((item) => item.id)).toEqual(['a2']);
  });

  it('父分类下钻包含子类但不会重复累加', () => {
    expect(filterRecords(records, 'book-a', { category_id: 'parent' }, book.categories)).toHaveLength(1);
    expect(categoryTotals([records[0]], book)[0].amount).toBe('500');
  });

  it('一笔多标签只贡献一次真实支出', () => {
    const tagged = record({ tags: ['日常', '运动'] });
    expect(tagTotals([tagged], 'book-a')).toHaveLength(2);
    expect(categoryTotals([tagged], book)[0].amount).toBe('500');
  });

  it('其他分类匹配未分类的商品拆分，父记录分类不覆盖商品分配', () => {
    const known = { title: '鞋带', amount: '12', category_id: 'child' };
    const other = { title: '包装', amount: '3' };
    const split = [
      record({ id: 'mixed', items: [known, other] }),
      record({ id: 'classified-parent', category_id: 'parent', items: [known, other] }),
      record({ id: 'all-known', items: [known] }),
      record({ id: 'unsplit', items: [] }),
      record({ id: 'unsplit-known', category_id: 'child' }),
    ];
    const matches = filterRecords(split, book.id, { category_id: 'other' }, book.categories);
    expect(matches.map(item => item.id).sort()).toEqual(['classified-parent', 'mixed', 'unsplit']);
  });
});

describe('概览快速搜索', () => {
  const entries = [
    record({ id: 'new', title: '咖啡', date: '2026-12-01' }),
    record({ id: 'old', title: '咖啡豆退款', type: 'refund', date: '2026-10-01' }),
    record({ id: 'tagged', title: '早餐', tags: ['咖啡'], date: '2026-11-15' }),
    record({ id: 'other-book', book_id: 'book-b', title: '咖啡' }),
  ];

  it('未输入或选择类型时不展示整本流水', () => {
    expect(searchOverviewRecords(entries, book.id, '  ', '')).toEqual([]);
  });

  it('跨月份检索当前账本，并可叠加类型筛选', () => {
    expect(searchOverviewRecords(entries, book.id, '咖啡', '').map(item => item.id)).toEqual(['new', 'tagged', 'old']);
    expect(searchOverviewRecords(entries, book.id, '咖啡', 'refund').map(item => item.id)).toEqual(['old']);
    expect(searchOverviewRecords(entries, book.id, '', 'expense').map(item => item.id)).toEqual(['new', 'tagged']);
  });
});
