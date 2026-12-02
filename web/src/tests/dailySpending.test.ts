import {describe, expect, it} from 'vitest';
import {dailySpending} from '../utils/dailySpending';
import type {AccountRecord} from '../types';
const row = (overrides: Partial<AccountRecord>): AccountRecord => ({id:'a', book_id:'b',type:'expense',title:'午餐',amount:'0.10',currency:'CNY',date:'2026-12-02',tags:[],images:[],...overrides});
describe('首页每日支出', () => {
  it('精确计入退款，排除转账、收入、其他账本及币种', () => {
    const result=dailySpending([row({}),row({amount:'0.20'}),row({type:'refund',amount:'0.05'}),row({type:'income',amount:'100'}),row({type:'transfer',amount:'100'}),row({book_id:'other',amount:'100'}),row({currency:'USD',amount:'100'})], 'b','CNY','2026-12-02');
    expect(result.at(-1)?.amount).toBe('0.25');
    expect(result).toHaveLength(7);
  });
  it('跨月补齐七天，空数据保持零', () => {
    const result=dailySpending([], 'b','CNY','2026-12-02');
    expect(result[0].date).toBe('2026-11-26');
    expect(result.every(day=>day.amount==='0')).toBe(true);
  });
  it('到账日退款可以形成负支出', () => {
    expect(dailySpending([row({type:'refund',amount:'10.50'})], 'b','CNY','2026-12-02').at(-1)?.amount).toBe('-10.5');
  });
});
