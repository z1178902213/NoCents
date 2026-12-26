import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GoldTrend } from '../components/GoldTrend';
import type { GoldAccount, GoldDay } from '../types';
import { beijingDay, goldDays, goldHistory, goldPlot } from '../utils/goldTrend';

function day(date: string, profit: string | null, balance: string | null, stale = false): GoldDay {
  return { date, grams: '2', price: '500', profit, balance, stale };
}
const account: GoldAccount = {
  id: 'gold', name: '积存金', book_id: 'book', icon: 'gold',
  balance: '1500.00', today_profit: '7.24', price: '500', grams: '3',
  stale: true, source_day: '2024-05-30', fetched_at: '2024-05-30T19:12:00+08:00',
  history: [
    day('2024-05-30', '-3.51', '1000.00'), day('2024-05-27', null, '800', true),
    day('2024-05-25', '0.00', '802.30'), day('2024-05-28', '0', '800'),
    day('2024-06-01', '9', '999'), day('2024-05-31', '8', '888'),
  ],
};

describe('黄金趋势', () => {
  it('明细和曲线使用完全相同的时段，按新到旧显示今日估值和已有记录', () => {
    const held = { ...account, history: [...account.history, day('2024-05-24','3','803'), day('2024-02-14','8','790')] };
    const days = (period: Parameters<typeof goldDays>[1]) =>
      goldHistory(goldDays(held, period, '2024-05-31')).map(row => row.date);
    expect(days('week')).toEqual(['2024-05-31','2024-05-30','2024-05-28','2024-05-27','2024-05-25']);
    expect(days('month')).toEqual([...days('week'), '2024-05-24']);
    expect(days('halfYear')).toEqual([...days('month'), '2024-02-14']);
    expect(days('year')).toEqual(days('halfYear'));
    expect(goldHistory(goldDays(held, 'week', '2024-05-31'))[0].balance).toBe(account.balance);
  });
  it('以北京时间零点换日，时段含今天，按日历月处理闰年、月末和跨年', () => {
    expect(beijingDay(Date.parse('2024-05-30T15:59:59Z'))).toBe('2024-05-30');
    expect(beijingDay(Date.parse('2024-05-30T16:00Z'))).toBe('2024-05-31');
    expect(goldDays(account, 'week', '2024-05-31')).toHaveLength(7);
    expect(goldDays(account, 'month', '2024-03-31')[0].date).toBe('2024-03-01');
    expect(goldDays(account, 'halfYear', '2024-05-31')[0].date).toBe('2023-12-01');
    expect(goldDays(account, 'year', '2024-05-31')).toHaveLength(366);
  });
  it('只使用已结算历史和今日快照，旧行情日期与市值日期分开，不用持仓差额补盈亏', () => {
    const points = goldDays(account, 'week', '2024-05-31');
    expect(points.map(p => p.day?.profit)).toEqual(['0.00', undefined, null, '0', undefined, '-3.51', '7.24']);
    expect(points[6].day).toMatchObject({ date: '2024-05-31', stale: true, balance: '1500.00', grams: '3' });
    expect(points[5].day?.balance).toEqual('1000.00');
    const balance = goldPlot(points, 'balance')!;
    expect(balance.count).toBe(5);
    expect(balance.positions[1].y).toBeNull();
    expect(balance.positions[3].x).toBe(50);
    expect(balance.stale.match(/M/g)).toHaveLength(2);
    expect(balance.solid).toBe('');
    expect(goldPlot(points, 'profit')!.count).toBe(4);
  });
  it('缺少数据时不补零，孤立日期只标点，零值和恒定市值可见', () => {
    const empty = goldDays({ ...account, balance: null, history: [], today_profit: null }, 'week', '2024-05-31');
    expect(goldPlot(empty, 'balance')).toBeNull();
    expect(goldPlot(empty, 'profit')).toBeNull();
    const single = goldDays({ ...account, history: [], today_profit: '0' }, 'week', '2024-05-31');
    expect(goldPlot(single, 'profit')).toMatchObject({ zero: 50, dots: [6], solid: '', stale: '', count: 1 });
    expect(goldPlot(single, 'balance')?.ticks).toEqual([{ value: '1500.00', y: 50 }]);
  });
  it('上下界保留大额市值的分差，盈亏跨零时显示正确的零线', () => {
    const days = [day('2024-05-30', '-1', '99999999000000.01'), day('2024-05-31', '3', '99999999000000.02')];
    const points = days.map(day => ({ date: day.date, day }));
    expect(goldPlot(points, 'balance')!.positions.map(p => p.y)).toEqual([94, 6]);
    const profit = goldPlot(points, 'profit')!;
    expect(profit.zero).toBe(72);
    expect(profit.ticks.map(tick => tick.value)).toEqual(['3', '0', '-1']);
  });
  it('盈亏极不对称时仍显示零线，连续旧价用一条连续虚线，断档处不相连', () => {
    const days = [
      day('2024-05-25', '-0.01', '123.56'), day('2024-05-26', '20', '125.56', true),
      day('2024-05-27', '0', '125.56', true), day('2024-05-28', null, null),
      day('2024-05-29', '0', '125.56', true), day('2024-05-30', '0', '125.56', true),
    ];
    const points = days.map(day => ({ date: day.date, day }));
    const profit = goldPlot(points, 'profit')!;
    expect(profit.ticks.map(tick => tick.value)).toEqual(['20', '0']);
    expect(profit.stale.match(/M/g)).toHaveLength(2);
    expect(profit.stale.match(/L/g)).toHaveLength(3);
    expect(profit.positions[0].y).toBeGreaterThan(profit.zero!);
  });
  it('提供所选日期、金额和旧价提示，空缺日不显示虚构读数', () => {
    const points = goldDays(account, 'week', '2024-05-31');
    const render = (index: number) => renderToStaticMarkup(
      <GoldTrend points={points} index={index} metric="profit" select={() => {}} />,
    );
    expect(render(6)).toContain('2024年5月31日，¥7.24，沿用旧价');
    expect(render(2)).toContain('2024年5月27日，暂无数据');
    expect(render(1)).toContain('role="slider"');
    expect(render(1)).not.toContain('NaN');
  });
});
