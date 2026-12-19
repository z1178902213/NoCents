import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { RecordFields } from '../components/RecordForm';
import type { Candidate, Category } from '../types';
import {
  categoryChoices, categoryReviewField, mergeReceiptCategories, receiptCategoryText, recordCategories,
} from '../utils/recordCategories';
import { normalizeRecordInput } from '../utils/recordForm';
import { receiptInput } from '../utils/receiptImages';
import { choiceMatches } from '../utils/choiceMatches';

const categories: Category[] = [
  { id: 'coffee', name: '咖啡', parent_id: 'drink' },
  { id: 'food', name: '餐饮' },
  { id: 'drink', name: '饮品', parent_id: 'food' },
  { id: 'work', name: '工作' },
  { id: 'travel', name: '出差' },
];

vi.mock('../AppContext', () => ({
  useApp: () => ({ book: { categories, tags: ['早班'] }, accounts: [] }),
}));

function candidate(overrides: Partial<Candidate> = {}): Candidate {
  return {
    id: 'row', source_id: 'source', type: 'expense', title: '咖啡', amount: '26.00', currency: 'CNY',
    date: '2026-12-19', date_source: 'media', account_id: 'wallet', category_id: 'coffee',
    tags: ['早班'], items: [{ title: '拿铁', amount: '26.00', category_id: 'drink' }],
    uncertain: [], images: ['receipt'], ...overrides,
  };
}

describe('记录的主分类与关联分类', () => {
  it('共用表单可查看层级、独立移除各关联分类，标签仍可另选', () => {
    const value = candidate({ additional_category_ids: ['work', 'coffee', 'drink', 'work'], note: '出差' });
    const render = (row: Candidate) => renderToStaticMarkup(createElement(RecordFields, { value: row, onChange: vi.fn() }));
    const html = render(value);
    expect(html).toContain('aria-label="主分类 餐饮 / 饮品 / 咖啡"');
    expect(html).toContain('name="additional_category_ids"');
    expect(html.match(/aria-label="移除关联分类 [^"]+"/g)).toEqual([
      'aria-label="移除关联分类 工作"', 'aria-label="移除关联分类 餐饮 / 饮品"',
    ]);
    expect(html).toContain('早班');
    expect(render({ ...value, type: 'transfer' })).not.toContain('name="additional_category_ids"');
    expect(render({ ...value, fund_flow: 'advance' })).not.toContain('name="additional_category_ids"');
  });

  it('选项保留完整层级与同组顺序，兼容导入的独立循环', () => {
    const choices = categoryChoices([...categories,
      { id: 'x', name: '甲', parent_id: 'y' }, { id: 'y', name: '乙', parent_id: 'x' }]);
    expect(choices.map(item => item.value)).toEqual(['food', 'drink', 'coffee', 'work', 'travel', 'x', 'y']);
    expect(choices[2].label).toBe('餐饮 / 饮品 / 咖啡');
  });

  it('切换主分类时排除与主分类重复的项，保持其他项原顺序', () => {
    const requested = ['work', 'travel', 'work', 'food', '', 'travel'];
    expect(recordCategories({ category_id: 'travel', additional_category_ids: requested }))
      .toEqual({ category_id: 'travel', additional_category_ids: ['work', 'food'] });
    expect(requested).toHaveLength(6);
  });

  it('没有主分类时将第一项提升为主分类，清空时保留空数组以覆盖旧值', () => {
    expect(recordCategories({ additional_category_ids: ['work', 'travel'] }))
      .toEqual({ category_id: 'work', additional_category_ids: ['travel'] });
    expect(recordCategories({ category_id: null, additional_category_ids: [] }))
      .toEqual({ category_id: null, additional_category_ids: [] });
    const original = candidate({ additional_category_ids: ['work'] });
    const cleared = normalizeRecordInput({ ...receiptInput(original), additional_category_ids: [] }, original);
    expect(cleared.record.additional_category_ids).toEqual([]);
  });

  it('手动与候选提交均规范主次分类，不改商品金额分拆、标签、日期和账户', () => {
    const row = candidate({ category_id: null, additional_category_ids: ['coffee', 'work', 'coffee'] });
    const { record } = normalizeRecordInput(receiptInput(row), row);
    expect(record).toMatchObject({
      category_id: 'coffee', additional_category_ids: ['work'], items: row.items, tags: row.tags,
      amount: row.amount, date: row.date, account_id: row.account_id,
    });
    expect(row.additional_category_ids).toEqual(['coffee', 'work', 'coffee']);
    expect(record).not.toHaveProperty('date_source');
    expect(normalizeRecordInput(receiptInput(candidate())).record).not.toHaveProperty('additional_category_ids');
  });
});

describe('核对多分类候选', () => {
  it('合并冲突的主分类时保留首个主分类，其余主次分类按出现顺序去重并提示核对', () => {
    const first = candidate({ additional_category_ids: ['work', 'travel'] });
    const second = candidate({ category_id: 'travel', additional_category_ids: ['coffee', 'food'] });
    expect(mergeReceiptCategories([first, second])).toEqual({
      category_id: 'coffee', additional_category_ids: ['work', 'travel', 'food'], needsReview: true,
    });
    expect(mergeReceiptCategories([candidate({ category_id: null }), first]).category_id).toBe('coffee');
  });

  it('相同主分类可以合并不同关联分类，保留后续候选的分类核对提示', () => {
    const second = candidate({ additional_category_ids: ['work'] });
    expect(mergeReceiptCategories([candidate(), second])).toEqual({
      category_id: 'coffee', additional_category_ids: ['work'], needsReview: false,
    });
    expect(mergeReceiptCategories([candidate(), { ...second, uncertain: ['additional_category_ids'] }]).needsReview).toBe(true);
    expect(['category', 'category_id', 'additional_category_ids', 'category_ids', 'date', 'images', 'account_id', 'items']
      .filter(field => !categoryReviewField(field))).toEqual(['date', 'images', 'account_id', 'items']);
  });

  it('候选摘要优先显示类别名称，很多时收起计数', () => {
    expect(receiptCategoryText(candidate({ category_id: null }), categories)).toBe('未分类');
    expect(receiptCategoryText(candidate({ additional_category_ids: ['work'] }), categories)).toBe('咖啡、工作');
    expect(receiptCategoryText(candidate({ additional_category_ids: ['work', 'travel'] }), categories)).toBe('咖啡、工作等 3 类');
  });
});

it('长选项列表可跨层级搜索，原选项靠前但不重复', () => {
  const list = Array.from({ length: 250 }, (_, i) => ({ value: String(i), label: '购物 / 电脑硬件 / 配件' + i }));
  expect(choiceMatches(list, '购物 配件249', ['9']).map(x => x.value)).toEqual(['249']);
  const fresh = choiceMatches(list, '', ['248', '249']);
  expect(fresh.slice(0, 2).map(x => x.value)).toEqual(['248', '249']);
  expect(new Set(fresh).size).toBe(250);
  expect(fresh).toHaveLength(250);
});
