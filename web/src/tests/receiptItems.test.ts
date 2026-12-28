import { describe, expect, it } from 'vitest';
import type { Candidate } from '../types';
import { receiptPosting } from '../utils/receiptAccounts';
import { receiptItems } from '../utils/receiptItems';

const item = { title: '示例商品', amount: '27.00', category_id: 'lunch', tags: ['午餐'] };
const row: Candidate = { id: 'row', source_id: 'task:0', type: 'expense', amount: '26.80',
  title: '超市', date: '2026-12-20', currency: 'CNY', tags: ['周末'], images: ['a'], uncertain: [], items: [item] };

describe('识图明细按入账金额结算', () => {
  it('旧候选单件合计不符时只将这件商品计为实付，原图、分类、标签和原始候选保留', () => {
    expect(receiptItems(row)).toMatchObject({ mode: 'single', total: '27', difference: '0.2' });
    expect(receiptPosting(row, [])).toMatchObject({
      amount: '26.80', tags: ['周末'], images: ['a'], items: [{ ...item, amount: row.amount }],
    });
    expect(row.items?.[0].amount).toBe('27.00');
  });
  it('多项无法对齐时只记总额，不猜优惠如何分配，修正后保留完整明细', () => {
    const items = [{ ...item, amount: '11.7' }, { ...item, amount: '15.00' }];
    expect(receiptItems({ ...row, items })).toMatchObject({ mode: 'omit', total: '26.7', difference: '-0.1' });
    expect(receiptPosting({ ...row, items }, []).items).toEqual([]);
    const edited = [{ ...item, amount: '11.80' }, items[1]];
    expect(receiptPosting({ ...row, items: edited }, []).items).toEqual(edited);
  });
  it('金额使用精确十进制运算，缺少标题或非法商品小计不拦截整笔入账', () => {
    const items = [{ ...item, amount: '0.1' }, { ...item, amount: '0.20' }];
    expect(receiptItems({ ...row, items, amount: '0.30' }).mode).toBe('matched');
    expect(receiptItems({ items, amount: '0.300000001' }).mode).toBe('omit');
    for (const invalid of [{ amount: '0' }, { amount: '' }, { title: '  ' }, { amount: 'NaN' }]) {
      expect(receiptPosting({ ...row, items: [{ ...item, ...invalid }] }, []).items).toEqual([]);
    }
    expect(receiptPosting({ ...row, items: [] }, []).items).toEqual([]);
  });
});
