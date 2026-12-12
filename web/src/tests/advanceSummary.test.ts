import { describe, expect, it } from 'vitest';
import type { AccountRecord } from '../types';
import { flowLabel, advanceEntry, advanceSummary, exceedsRemaining, pendingAmount, validPayment } from '../utils/advanceSummary';

function transfer(id: string, amount: string, overrides: Partial<AccountRecord> = {}): AccountRecord {
  return {
    id, title: '项目交通', amount, book_id: 'current', type: 'transfer', currency: 'CNY', date: '2026-12-09',
    account_id: 'rcc', to_account_id: 'system', tags: [], images: [], ...overrides,
  };
}
const advance = transfer('a', '80.03', { advance_party: '公司' });
const first = transfer('b', '40.01', { advance_id: 'a', account_id: 'system', to_account_id: 'bankcomm', date: '2026-12-10' });
const second = transfer('c', '40.02', { advance_id: 'a', account_id: 'system', to_account_id: 'wechat', date: '2026-12-11' });

describe('垫付待收', () => {
  it('从总额扣除自付部分，拒绝零待收、超额和不合法金额', () => {
    expect(pendingAmount('100.05', '20.02')).toBe('80.03');
    expect(pendingAmount('100.05', '')).toBe('100.05');
    expect(pendingAmount('100.05', '0.00')).toBe('100.05');
    for (const personal of ['100.05', '200', '-1', '.', 'a', '0.12345678901']) {
      expect(pendingAmount('100.05', personal)).toBeNull();
    }
    for (const amount of ['', '0', '0.00', '-20', '1e10', '1234567890123456789']) expect(validPayment(amount)).toBe(false);
  });

  it('分批收回到不同账户，保留每笔收款日期和到账账户', () => {
    const partial = advanceEntry(advance, [first]);
    expect(partial).toMatchObject({ received: '40.01', remaining: '40.02', settled: false });
    expect(exceedsRemaining('40.03', partial.remaining)).toBe(true);
    expect(exceedsRemaining('40.02', partial.remaining)).toBe(false);
    const final = advanceEntry(advance, [first, second]);
    expect(final).toMatchObject({ received: '80.03', remaining: '0', settled: true });
    expect(final.repayments.map(row => row.to_account_id)).toEqual(['wechat', 'bankcomm']);
  });

  it('区分账本和币种，排除普通划转、支出和错误关联', () => {
    const { entries, totals } = advanceSummary([first, advance, second, transfer('other', '7'),
      transfer('new', '3', { advance_party: '同事' }),
      transfer('usd', '2.20', { advance_party: '旅伴', currency: 'USD' }),
      transfer('foreign', '8', { advance_id: 'a', currency: 'USD' }),
      transfer('personal', '90', { type: 'expense', advance_id: 'a' }),
      transfer('else', '1', { advance_party: '客户', book_id: 'other' }),
      transfer('else2', '40', { advance_id: 'a', book_id: 'other' }),
    ], 'current');
    expect(entries).toHaveLength(3);
    expect(entries.filter(item => item.settled)).toHaveLength(1);
    expect(totals.get('CNY')).toEqual({ remaining: '3', received: '80.03' });
    expect(totals.get('USD')).toEqual({ remaining: '2.2', received: '0' });
  });

  it('保留服务端支持的十位小数与大额精度', () => {
    const large = '999999999999999999.1234567890';
    const part = '999999999999999999.1234567889';
    const left = pendingAmount(large, part);
    expect(left).toBe('0.0000000001');
    const item = advanceEntry({ ...advance, amount: large }, [{ ...first, amount: part }]);
    expect(item.remaining).toBe(left);
    expect(item.settled).toBe(false);
    expect(exceedsRemaining('0.0000000002', item.remaining)).toBe(true);
  });
});

describe('往来分账', () => {
  it('未填对方的垫付仍能收回，借款与借款消费合计，互不串账', () => {
    const a = transfer('1', '100', { advance_party:'', fund_flow:'advance' });
    const b = transfer('2', '80', { advance_party:'', fund_flow:'borrow' });
    const c = transfer('3', '30', { type:'expense', advance_party:'甲', fund_flow:'borrow_spend' });
    const d = transfer('4', '30', { advance_id:'3', fund_flow:'repay' });
    const rows = [a,b,c,d,transfer('5','40',{advance_id:'1'})];
    expect(advanceSummary(rows, 'current').totals.get('CNY')).toEqual({ remaining:'60', received:'40' });
    const loans = advanceSummary(rows, 'current', true);
    expect(loans.entries.map(e => e.settled)).toEqual([false,true]);
    expect(loans.totals.get('CNY')).toEqual({ remaining:'80', received:'30' });
    expect(rows.map(flowLabel)).toEqual(['垫付','借款','借款消费','归还借款','收回垫付']);
  });
});
