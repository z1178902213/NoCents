import { describe, expect, it } from 'vitest';
import type { RecordInput } from '../types';
import { changeRecordAmount, normalizeRecordInput } from '../utils/recordForm';

function input(partial: Partial<RecordInput> = {}): RecordInput {
  return {
    id: 'record-1',
    type: 'expense',
    title: '测试记录',
    amount: '500.00',
    currency: 'CNY',
    date: '2026-11-18',
    account_id: 'account-a',
    category_id: 'food',
    tags: [],
    items: [{ title: '商品', amount: '500.00', category_id: 'food' }],
    images: [],
    ...partial,
  };
}

describe('金额修改与商品拆分', () => {
  it('金额实际变化时立即取消旧拆分并给出提示状态', () => {
    const result = changeRecordAmount(input(), '480.00');
    expect(result.record.amount).toBe('480.00');
    expect(result.record.items).toEqual([]);
    expect(result.splitsCanceled).toBe(true);
  });

  it('只改变金额格式不算实际变化，保留拆分', () => {
    const result = changeRecordAmount(input(), '500');
    expect(result.record.items).toHaveLength(1);
    expect(result.splitsCanceled).toBe(false);
  });

  it('提交规范化也防止旧拆分随新金额残留', () => {
    const original = input();
    const edited = { ...original, amount: '499.00' };
    const result = normalizeRecordInput(edited, original);
    expect(result.record.items).toEqual([]);
    expect(result.splitsCanceled).toBe(true);
  });
});

describe('记录类型切换规范化', () => {
  it('转账改支出时用 null 覆盖转入账户和转入金额', () => {
    const result = normalizeRecordInput(input({
      type: 'expense',
      to_account_id: 'account-b',
      to_amount: '500.00',
      items: [],
    }));
    expect(result.record).toHaveProperty('to_account_id', null);
    expect(result.record).toHaveProperty('to_amount', null);
  });

  it('退款改支出时用 null 覆盖原退款关联', () => {
    const result = normalizeRecordInput(input({ type: 'expense', refund_of: 'original-expense', items: [] }));
    expect(result.record).toHaveProperty('refund_of', null);
  });

  it('非退款类型也不会遗留退款关联，且合法字段不变', () => {
    const result = normalizeRecordInput(input({ type: 'income', refund_of: 'original-expense', items: [] }));
    expect(result.record.refund_of).toBeNull();
    expect(result.record.type).toBe('income');
    expect(result.record.amount).toBe('500.00');
  });
});
