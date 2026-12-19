import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../types';
import { dayOverview, recentWeek, watchLocalDay } from '../utils/todayOverview';

const day = '2026-12-31';
const record = (fields: Partial<AccountRecord>): AccountRecord => ({
  id: 'r', book_id: 'daily', type: 'expense', title: '午饭', amount: '0.10',
  date: day, currency: 'CNY', images: [], tags: [], ...fields,
});

describe('概览的今日收支', () => {
  it('跨年七日图和今日的币种及退款口径相同，不填补不存在的金额', () => {
    const points = recentWeek([
      record({ type: 'income', amount: '50' }),
      record({ date: '2026-12-31T12:00:00', amount: '6' }),
      record({ type: 'refund', amount: '8' }),
      record({ date: '2026-12-26', amount: '42' }),
      record({ date: '2027-01-01', currency: 'USD', amount: '71' }),
      record({ date: '2027-01-01', book_id: 'other', amount: '12' }),
      record({ date: '2027-01-01', type: 'transfer', amount: '10' }),
    ], 'daily', 'CNY', '2027-01-01');
    expect(points.map(p => p.expense)).toEqual(['42','0','0','0','0','-2','0']);
    expect(points.map(p => p.income)).toEqual(['0','0','0','0','0','50','0']);
    expect(points[6].date).toBe('2027-01-01');
  });
  it('按记账日和本币算收入、退款抵扣和借款消费，不计借入、垫付和归还', () => {
    const rows = [
      record({ type: 'income', amount: '300' }), record({ date: day + 'T23:59:00+08:00' }),
      record({ type: 'expense', amount: '0.20', fund_flow: 'borrow_spend' }),
      record({ type: 'refund', amount: '0.05' }), record({ currency: 'USD' }), record({ book_id: 'other' }),
      record({ date: '2027-01-01' }), record({ date: '2026-12-30', type: 'income' }),
      record({ type: 'transfer', fund_flow: 'borrow' }), record({ type: 'transfer', fund_flow: 'advance' }),
      record({ type: 'transfer', fund_flow: 'repay' }),
    ];
    expect(dayOverview(rows, 'daily', 'CNY', day)).toMatchObject({ income: '300', expense: '0.25' });
    expect(dayOverview(rows, 'daily', 'USD', day)).toMatchObject({ income: '0', expense: '0.1' });
    expect(dayOverview(rows, 'other', 'CNY', day)).toMatchObject({ income: '0', expense: '0.1' });
  });

  it('无流水显示零，净退款不当作收入，点击时可查看实际退款记录', () => {
    expect(dayOverview([], 'daily', 'CNY', day)).toMatchObject({ income: '0', expense: '0', expenseType: 'expense' });
    const refund = record({ type: 'refund', amount: '28.50' });
    expect(dayOverview([refund], 'daily', 'CNY', day))
      .toMatchObject({ income: '0', expense: '-28.5', expenseType: 'refund' });
    expect(dayOverview([refund, record({ amount: '48' })], 'daily', 'CNY', day).expenseType).toBeUndefined();
  });
});

describe('手机本地日切换', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  it('跨年驻留、唤醒、切回前台都重新取当地日期，离开后取消计时和监听', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 59, 500));
    const doc = Object.assign(new EventTarget(), { hidden: false });
    vi.stubGlobal('document', doc);
    vi.stubGlobal('window', new EventTarget());
    const changed = vi.fn();
    const stop = watchLocalDay(changed);
    expect(changed).toHaveBeenLastCalledWith('2026-12-31');
    vi.advanceTimersByTime(500);
    expect(changed).toHaveBeenLastCalledWith('2027-01-01');
    doc.hidden = true;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(vi.getTimerCount()).toBe(0);
    vi.setSystemTime(new Date(2027, 0, 3, 0, 4));
    doc.hidden = false;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(changed).toHaveBeenLastCalledWith('2027-01-03');
    vi.setSystemTime(new Date(2027, 0, 4, 7));
    window.dispatchEvent(new Event('focus'));
    expect(changed).toHaveBeenLastCalledWith('2027-01-04');
    expect(vi.getTimerCount()).toBe(1);
    stop();
    window.dispatchEvent(new Event('pageshow'));
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(vi.getTimerCount()).toBe(0);
  });
});
