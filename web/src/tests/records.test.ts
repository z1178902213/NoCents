import { describe, expect, it } from 'vitest';
import type { AccountRecord, Book } from '../types';
import { categoryTotals, filterRecords, recentRecords, searchOverviewRecords, tagTotals, visibleRecentTags } from '../utils/records';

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

describe('最近入账', () => {
  it('标签能全部放下时不用给省略号留位，有更多标签时最多显示两个', () => {
    expect(visibleRecentTags([40], 40, 4, 10)).toEqual([0]);
    expect(visibleRecentTags([40, 50], 94, 4, 10)).toEqual([0, 1]);
    expect(visibleRecentTags([40, 50, 60], 107, 4, 10)).toEqual([0]);
    expect(visibleRecentTags([40, 50, 60], 108, 4, 10)).toEqual([0, 1]);
    expect(visibleRecentTags([40, 50, 60], 300, 4, 10)).toEqual([0, 1]);
  });
  it('跳过放不下的长标签，后续标签保持顺序，全都过长时不单独展示省略号', () => {
    expect(visibleRecentTags([300, 50, 40], 108, 4, 10)).toEqual([1, 2]);
    expect(visibleRecentTags([40, 300, 50], 108, 4, 10)).toEqual([0, 2]);
    expect(visibleRecentTags([300, 50], 64, 4, 10)).toEqual([1]);
    expect(visibleRecentTags([300, 250], 120, 4, 10)).toEqual([]);
    expect(visibleRecentTags([300], 120, 4, 10)).toEqual([]);
  });
  it('以实际保存的时间排序，补记旧账也在最前，同毫秒内保留先后，不改变流水日期分组', () => {
    const entries = [
      record({ id: 'zz', created_at: '2026-12-19T14:00:00.000003' }),
      record({ id: 'aa', created_at: '2026-12-19T14:00:00.000099' }),
      record({ id: 'extra', date: '2026-12-16', created_at: '2026-12-18T19:00:00.000000' }),
      record({ id: 'backfill', date: '2026-09-01', created_at: '2026-12-19T15:00:00.000001' }),
      record({ id: 'old', created_at: '2026-12-01T18:30:00.000000' }),
      record({ id: 'other', book_id: 'b', created_at: '2026-12-20T17:00:00.000000' }),
    ];
    expect(recentRecords(entries, book.id).map(r => r.id)).toEqual(['backfill', 'aa', 'zz', 'extra']);
    expect(filterRecords(entries, book.id).map(r => r.id)).toEqual(['extra', 'aa', 'zz', 'old', 'backfill']);
    expect(entries[0].id).toBe('zz');
  });
  it('旧服务没有创建时间，按交易日期并保留同日返回顺序，避免按随机 ID 重排', () => {
    const entries = [record({ id:'a' }), record({ id:'z' }), record({ id:'later', date:'2026-11-19' })];
    expect(recentRecords(entries, book.id).map(r => r.id)).toEqual(['later','a','z']);
    expect(filterRecords(entries, book.id).map(r => r.id)).toEqual(['later','a','z']);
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
