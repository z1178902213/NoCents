import { describe, expect, it, vi } from 'vitest';
import { bookStartDate, isDateInRange, monthRange, periodRange, shiftMonth, shiftPeriod } from '../utils/date';

describe('时间边界', () => {
  it('月份结束日期包含闰日', () => {
    expect(monthRange('2028-02')).toEqual({ start: '2028-02-01', end: '2028-02-29' });
    expect(monthRange('2026-02')).toEqual({ start: '2026-02-01', end: '2026-02-28' });
  });

  it('周从周一开始并正确跨年', () => {
    expect(periodRange('week', '2027-01-01')).toEqual({ start: '2026-12-28', end: '2027-01-03' });
  });

  it('季度与半年使用正确边界', () => {
    expect(periodRange('quarter', '2026-11-18')).toEqual({ start: '2026-10-01', end: '2026-12-31' });
    expect(periodRange('halfYear', '2026-11-18')).toEqual({ start: '2026-07-01', end: '2026-12-31' });
  });

  it('月份前后移动不跳月', () => {
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
  });
});

describe('统计时段', () => {
  it('预设按本地今天计算，翻到上个时段后重选仍从今天开始', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2028, 2, 31, 0, 5));
      expect(periodRange('week')).toEqual({ start: '2028-03-27', end: '2028-04-02' });
      const lastMonth = shiftPeriod('month', periodRange('month').start, -1);
      expect(periodRange('month', lastMonth)).toEqual({ start: '2028-02-01', end: '2028-02-29' });
      expect(periodRange('month')).toEqual({ start: '2028-03-01', end: '2028-03-31' });
      expect(periodRange('quarter')).toEqual({ start: '2028-01-01', end: '2028-03-31' });
      expect(periodRange('halfYear')).toEqual({ start: '2028-01-01', end: '2028-06-30' });
      expect(periodRange('year')).toEqual({ start: '2028-01-01', end: '2028-12-31' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('全部包含本账本最早记录和今天的流水，排除其他账本与未来日期', () => {
    const today = '2026-12-12';
    const records = [
      { book_id: 'a', date: '2026-12-13' },
      { book_id: 'b', date: '2022-01-01' },
      { book_id: 'a', date: '2023-04-05T18:20:30' },
      { book_id: 'a', date: '2026-12-12T23:59:59' },
    ];
    const range = periodRange('all', today, undefined, bookStartDate(records, 'a', today));
    expect(range).toEqual({ start: '2023-04-05', end: today });
    expect(records.map(row => isDateInRange(row.date, range))).toEqual([false, false, true, true]);
  });

  it('空账本和只有未来记录的账本以今天为起止日期', () => {
    const today = '2026-12-12';
    for (const rows of [[], [{ book_id: 'a', date: '2027-01-01' }]]) {
      const first = bookStartDate(rows, 'a', today);
      expect(periodRange('all', today, undefined, first)).toEqual({ start: today, end: today });
    }
  });

  it('自定义起止日期独立于所选预设，允许同一天', () => {
    const custom = { start: '2026-10-20', end: '2026-10-20' };
    expect(periodRange('custom', '2026-12-12', custom)).toEqual(custom);
    expect(periodRange('all', '2026-12-12', custom, '2026-10-01')).toEqual({ start: '2026-10-01', end: '2026-12-12' });
  });
});
