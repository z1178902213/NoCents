import { describe, expect, it, vi } from 'vitest';
import { DemoApi } from '../demo/demoApi';
import type { AccountRecord, Book, RecordQuery } from '../types';
import { categoryHierarchy, categoryMatches, inclusiveRanking } from '../utils/categoryReport';
import { categoryTotals, filterRecords, netExpense } from '../utils/records';

const book: Book = {
  id: 'b', currency: 'CNY', name: '测试', budget: '0', tags: [],
  categories: [
    { id: 'food', name: '餐饮' },
    { id: 'lunch', name: '午餐', parent_id: 'food' },
    { id: 'coffee', name: '咖啡', parent_id: 'food' },
    { id: 'trip', name: '旅行' },
    { id: 'work', name: '工作', parent_id: 'trip' },
    { id: 'taxi', name: '打车', parent_id: 'work' },
  ],
};
const hierarchy = categoryHierarchy(book.categories);
function entry(id: string, patch: Partial<AccountRecord> = {}): AccountRecord {
  return {
    id, book_id: book.id, date: '2026-12-10', type: 'expense', title: '差旅午餐', amount: '43.80',
    currency: 'CNY', category_id: 'lunch', tags: [], images: [], ...patch,
  };
}
const meal = entry('meal', { additional_category_ids: ['coffee', 'food', 'work', 'work', 'taxi'] });
const split = entry('split', {
  category_id: 'trip', additional_category_ids: ['work'],
  items: [
    { title: '水', amount: '1.20', category_id: 'lunch' },
    { title: '午餐', amount: '34.10', category_id: 'lunch' },
    { title: '其他', amount: '8.50' },
  ],
});
const primary = { mode: 'primary' as const, currency: 'CNY' };
const inclusive = { mode: 'inclusive' as const, currency: 'CNY' };
const ids = (records: AccountRecord[], query: RecordQuery) =>
  filterRecords(records, book.id, query, book.categories).map(row => row.id).sort();
const ranking = (records: AccountRecord[], parent: string | null = null, all = records) =>
  inclusiveRanking(records, book, all, hierarchy, parent);

describe('关联分类分析和流水', () => {
  it('分类筛选默认包含关联及下级，主分类排行跳转只匹配主分类或拆分项目', () => {
    const records = [meal, split, entry('old'), entry('taxi', { category_id: 'taxi' })];
    expect(ids(records, { category_id: 'trip' })).toEqual(['meal', 'split', 'taxi']);
    expect(ids(records, { category_id: 'trip', categoryReport: primary })).toEqual(['taxi']);
    expect(ids(records, { category_id: 'trip', categoryReport: inclusive })).toEqual(['meal', 'split', 'taxi']);
    expect(ids(records, { category_id: 'food', categoryReport: primary })).toEqual(['meal', 'old', 'split']);
    expect(ids(records, { category_id: 'food', categoryReport: { ...inclusive, direct: true } })).toEqual(['meal']);
  });

  it('同类的父子和多项命中只计一次，不更改真实净支出或主分类汇总', () => {
    expect(ranking([meal])).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'food', amount: '43.8', count: 1, nested: true }),
      expect.objectContaining({ id: 'trip', amount: '43.8', count: 1, nested: true }),
    ]));
    expect(ranking([meal], 'trip')).toMatchObject([{ id: 'work', amount: '43.8', count: 1, nested: true }]);
    expect(ranking([meal], 'work')).toMatchObject([
      { id: 'work', amount: '43.8', count: 1, direct: true },
      { id: 'taxi', amount: '43.8', count: 1 },
    ]);
    expect(categoryTotals([meal], book)).toMatchObject([{ id: 'lunch', amount: '43.8', count: 1 }]);
    expect(netExpense([meal])).toBe('43.8');
  });

  it('商品拆分按分项计金额，关联分类按整笔计，明细金额一致', () => {
    const rows = [split, entry('mix', { ...split, id: 'mix', additional_category_ids: ['coffee'] })];
    const category_id = 'food';
    expect(categoryTotals(rows, book)).toMatchObject([
      { id: 'lunch', amount: '70.6', count: 2 }, { id: 'other', amount: '17', count: 2 },
    ]);
    expect(ranking(rows)).toMatchObject([
      { id: 'food', amount: '79.1', count: 2 }, { id: 'trip', amount: '43.8', count: 1 },
      { id: 'other', amount: '17', count: 2 },
    ]);
    expect(categoryMatches(rows, book.id, { category_id, categoryReport: inclusive }, book.categories))
      .toEqual(new Map([['split', '35.3'], ['mix', split.amount]]));
    expect(ids(rows, { category_id: 'other', categoryReport: primary })).toEqual(['mix', 'split']);
    expect(ids([entry('other', { category_id: 'other' })], { category_id: 'other' })).toEqual(['other']);
  });

  it('跨时段退款按原单继承，整笔退款复用商品拆分，自选分类的退款独立归类', () => {
    const refunds = [
      entry('partial', { type: 'refund', amount: '3.80', refund_of: meal.id, category_id: null }),
      entry('full', { type: 'refund', amount: '43.8', refund_of: split.id, category_id: null }),
      entry('manual', { type: 'refund', amount: '5.50', refund_of: meal.id, category_id: 'coffee' }),
    ];
    const all = [...refunds, { ...meal, date: '2026-11-20' }, { ...split, date: '2026-11-24' }];
    const period = { start: '2026-12-01', end: '2026-12-31' };
    expect(ids(all, { ...period, category_id: 'trip', categoryReport: inclusive })).toEqual(['full', 'partial']);
    expect(ids(all, { ...period, category_id: 'lunch', categoryReport: primary })).toEqual(['full', 'partial']);
    expect(ids(all, { ...period, category_id: 'other' })).toEqual(['full']);
    expect(ranking(refunds, null, all)).toMatchObject([
      { id: 'other', amount: '-8.5', count: 1 }, { id: 'food', amount: '-44.6', count: 3 },
      { id: 'trip', amount: '-47.6', count: 2 },
    ]);
    expect(categoryTotals(refunds, book, all).find(row => row.id === 'lunch')).toMatchObject({ amount: '-39.1', count: 2 });
  });

  it('普通分类筛选可找到原单主分类的退款，统计明细只显示计入该类的实际金额', () => {
    const original = { ...split, additional_category_ids: [] };
    const returned = entry('returned', { type: 'refund', amount: '43.8', refund_of: split.id, category_id: null });
    const rows = [original, returned];
    expect(ids(rows, { category_id: 'trip' })).toEqual(['returned', 'split']);
    expect(ids(rows, { category_id: 'trip', categoryReport: primary })).toEqual([]);
    const matches = categoryMatches(rows, book.id, { category_id: 'food', categoryReport: primary }, book.categories);
    expect(netExpense([original], matches)).toBe('35.3');
    expect(netExpense([returned], matches)).toBe('-35.3');
    expect(netExpense(rows, matches)).toBe('0');
  });

  it('演示账本可按关联上级分类筛选，转为垫付只将本人承担部分计入分类', async ({ onTestFinished }) => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key), setItem: (key: string, value: string) => store.set(key, value) });
    onTestFinished(() => { vi.unstubAllGlobals(); });
    const demo = new DemoApi();
    demo.enable();
    const id = 'demo-book';
    const original = await demo.createRecord(id, {
      ...entry('added'), account_id: 'demo-bank', category_id: 'food', additional_category_ids: ['shoes'],
    });
    const query = { category_id: 'clothes', start: '2026-12-01' };
    expect(await demo.listRecords(id, query)).toMatchObject([{ id: original.id }]);
    expect(await demo.listRecords(id, { ...query, categoryReport: primary })).toEqual([]);
    await demo.createAdvance(id, {
      id: 'advance', date: original.date, title: original.title, party: '同行', amount: original.amount,
      record_id: original.id, account_id: 'demo-bank', personal_amount: '21.90',
    });
    expect(await demo.listRecords(id, { ...query, categoryReport: inclusive }))
      .toMatchObject([{ type: 'expense', amount: '21.90', additional_category_ids: ['shoes'] }]);
    expect((await demo.getSummary(id, query.start)).categories).toMatchObject([{ id: 'food', amount: '21.9', count: 1 }]);
  });

  it('排行和对应明细排除转账、收入、外币和其他账本，普通筛选保留同账本其他币种', () => {
    const rows = [
      meal, entry('fx', { currency: 'USD' }), entry('income', { type: 'income' }),
      entry('transfer', { type: 'transfer' }), entry('foreign', { book_id: 'b2' }),
    ];
    expect(ranking(rows)).toEqual(ranking([meal]));
    for (const categoryReport of [primary, inclusive]) {
      expect(ids(rows, { category_id: 'food', categoryReport })).toEqual(['meal']);
    }
    expect(ids(rows, { category_id: 'food' })).toEqual(['fx', 'income', 'meal', 'transfer']);
    expect(ranking([])).toEqual([]);
  });

  it('每一级含关联排行和点击后的明细笔数、净支出一致', () => {
    const all = [
      meal, split, entry('refund', { type: 'refund', refund_of: 'meal', category_id: null, amount: '10.50' }),
      entry('local', { category_id: 'food', additional_category_ids: ['taxi'] }),
      entry('misc', { category_id: null }), entry('gift', { type: 'income' }),
      entry('fx', { currency: 'USD' }), entry('past', { date: '2026-11-11' }),
    ];
    const range = { start: '2026-12-01', end: '2026-12-31' };
    const records = filterRecords(all, book.id, range);
    for (const parent of [null, 'food', 'trip', 'work']) {
      for (const row of ranking(records, parent, all)) {
        const query = { ...range, category_id: row.id, categoryReport: { ...inclusive, direct: row.direct } };
        const matches = categoryMatches(all, book.id, query, book.categories);
        const details = filterRecords(all, book.id, query, book.categories, matches);
        expect(details).toHaveLength(row.count);
        expect(netExpense(details, matches)).toBe(row.amount);
      }
    }
  });
});
