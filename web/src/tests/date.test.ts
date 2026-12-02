import { describe, expect, it } from 'vitest';
import { monthRange, periodRange, shiftMonth } from '../utils/date';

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
