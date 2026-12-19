import { describe, expect, it } from 'vitest';
import { dailyExpenses, dayIndex, peakExpenseIndex, trendPlot, type TrendPeriod } from '../utils/trend';

const makeSeries = (period: TrendPeriod, today = '2024-03-01') => dailyExpenses([], 'book', 'CNY', period, today);

describe('daily net expense chart', () => {
  it('峰值只取正净支出，等额取最近一天，退款和空日不生成虚假峰值', () => {
    const days = (values: string[]) => values.map((expense, i) => ({ expense, date: String(i), hasRecords: expense !== '0' }));
    expect(peakExpenseIndex(days(['-500', '12', '9', '12.00', '0']))).toBe(3);
    expect(peakExpenseIndex(days(['-30', '0']))).toBe(-1);
    expect(peakExpenseIndex([])).toBe(-1);
  });
  it('uses the current calendar week or month, and rolling inclusive 30/180 day windows', () => {
    expect(makeSeries('week').map(day => day.date)).toEqual(['2024-02-26', '2024-02-27', '2024-02-28', '2024-02-29', '2024-03-01']);
    expect(makeSeries('week', '2024-03-03')).toHaveLength(7);
    expect(makeSeries('month')).toHaveLength(1);
    expect(makeSeries('month', '2024-02-29')).toHaveLength(29);
    expect(makeSeries('days30')[0].date).toBe('2024-02-01');
    const months = makeSeries('days180');
    expect(months).toHaveLength(180);
    expect(months[0].date).toBe('2023-09-04');
    expect(months.at(-1)?.date).toBe('2024-03-01');
  });

  it('matches net spending including partial refunds, preserving gaps and negative days', () => {
    const expense = { book_id: 'book', currency: 'CNY', date: '2024-03-01', type: 'expense' as const, amount: '0.30' };
    const days = dailyExpenses([
      expense, { ...expense, type: 'refund', amount: '0.10' },
      { ...expense, date: '2024-03-02T12:00:00', type: 'refund' },
      { ...expense, date: '2024-03-03', type: 'transfer' },
      { ...expense, date: '2024-03-04', type: 'income' },
      { ...expense, date: '2024-03-05' },
      { ...expense, currency: 'USD' }, { ...expense, book_id: 'other' },
    ], 'book', 'CNY', 'month', '2024-03-04');
    expect(days.map(day => day.expense)).toEqual(['0.2', '-0.3', '0', '0']);
    expect(days.map(day => day.hasRecords)).toEqual([true, true, false, true]);
    const plot = trendPlot(days, 300);
    expect(plot.positions[0].y).toBeLessThan(plot.zero);
    expect(plot.positions[1].y).toBeGreaterThan(plot.zero);
    expect(plot.gaps).toContain('L');
  });

  it('retains every date at compact widths, including the first and last pixels', () => {
    const plot = trendPlot(makeSeries('days180'), 240);
    expect(plot.positions).toHaveLength(180);
    for (const [index, point] of plot.positions.entries()) {
      expect(dayIndex(point.x, 240, 180)).toBe(index);
      expect(point.y).toBe(plot.zero);
    }
    expect(dayIndex(-20, 240, 180)).toBe(0);
    expect(dayIndex(240, 240, 180)).toBe(179);
    expect(dayIndex(200, 240, 1)).toBe(0);
  });
});
