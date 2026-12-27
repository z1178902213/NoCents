import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GoldTrend } from '../components/GoldTrend';
import { GoldCalendar } from '../components/GoldCalendar';
import { GoldDayDetails, GoldHistory } from '../components/GoldDay';
import type { GoldAccount, GoldDay } from '../types';
import { beijingDay, goldDays, goldHistory, goldPlot, goldRate, goldHeat } from '../utils/goldTrend';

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
  it('半年与一年按今天回推，翻到更早时段不漏日、不混入今日估值', () => {
    const held = { ...account, history: [day('2023-02-28', '4.21', '711.08')] };
    const previous = goldDays(held, 'year', '2024-02-29', 1);
    expect(previous[0].date).toBe('2022-03-01');
    expect(previous.at(-1)).toMatchObject({ date: '2023-02-28', day: { balance: '711.08' } });
    expect(goldDays(held, 'year', '2024-02-29')[0].date).toBe('2023-03-01');
    const half = goldDays(held, 'halfYear', '2024-08-31', 1);
    expect(half[0].date).toBe('2023-09-01');
    expect(half.at(-1)).toEqual({ date: '2024-02-29', day: undefined });
  });
  it('今日估值保留收益率、参考本金和逐笔交易，历史缺依据时不按市值推算', () => {
    const performance = {
      return_pct: '-1.5000', return_base: '10000.00', trades_complete: true,
      trades: [{ time: '10:35', before_grams: '10', after_grams: '5', price: '990.00', amount: '4950.00', stale: false, actual: true }],
    };
    const held = { ...account, ...performance, balance: '4900.00', today_profit: '-150.00', grams: '5', price: '980.00' };
    const entries = goldHistory(goldDays(held, 'week', '2024-05-31'));
    expect(entries[0]).toMatchObject(performance);
    expect(entries[1].return_pct).toBeUndefined();
    expect(entries[1].trades).toBeUndefined();
  });
  it('收益率分档保留小幅变动，零和未知分开，只有颜色在正负 10% 封顶', () => {
    expect([undefined, null, '0.0000', '-0.0000', '0.0001', '0.50', '1', '2', '5', '9.9999', '10', '13.3', '-12.5']
      .map(goldHeat)).toEqual([null, null, 0, 0, 1, 2, 3, 4, 5, 5, 6, 6, -6]);
    expect([undefined, null, '-0.0000', '-1.5000', '0.0001', '12.3400', '-115.4567']
      .map(goldRate)).toEqual(['—', '—', '0.00%', '-1.50%', '+0.0001%', '+12.34%', '-115.4567%']);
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
  it('长时段每天可打开，读屏区分缺持仓日、缺收益率和旧价，只有所选日进入 Tab 顺序', () => {
    const points = goldDays({ ...account, return_pct: '0.0000' }, 'year', '2024-05-31');
    const html = renderToStaticMarkup(<GoldCalendar points={points} index={365} today="2024-05-31"
      select={() => {}} open={() => {}} />);
    expect(html.match(/aria-haspopup="dialog"/g)).toHaveLength(366);
    expect(html.match(/tabindex="0"/gi)).toHaveLength(1);
    expect(html).toContain('2024年5月31日，今日估值，0.00%，旧价');
    expect(html).toContain('2024年5月30日，暂无收益率');
    expect(html).toContain('2024年5月29日，暂无持仓记录');
    expect(html).toContain('2024年2月29日');
  });
  it('短明细每行可打开，列出真实收益率和盈亏，缺失值不显示为 0%', () => {
    const points = goldDays({ ...account, return_pct: '11.5100' }, 'week', '2024-05-31');
    const html = renderToStaticMarkup(<GoldHistory history={goldHistory(points)} today="2024-05-31"
      selected="2024-05-31" open={() => {}} />);
    expect(html.match(/aria-haspopup="dialog"/g)).toHaveLength(5);
    expect(html).toContain('+11.51%');
    expect(html).toContain('+¥7.24');
    expect(html).not.toContain('0.00%');
  });
  it('逐笔列出实际成交、旧参考价和缺价，旧数据欠缺不等同于无交易', () => {
    const record = { ...day('2024-05-31', '-150.00', '4900.00'), return_pct: '-1.5000', return_base: '10000.00' };
    const render = (data: GoldDay) => renderToStaticMarkup(<GoldDayDetails day={data} />);
    expect(render(record)).not.toContain('当日无交易');
    expect(render({ ...record, trades: null, trades_complete: false })).toContain('交易记录缺失');
    expect(render({ ...record, trades: [], trades_complete: true })).toContain('当日无交易');
    const sale = { time: '10:35', before_grams: '10', after_grams: '5', price: '990.00', amount: '4950.00', stale: false, actual: true };
    const html = render({ ...record, trades_complete: false, trades: [sale,
      { ...sale, time: '11:00', before_grams: '5', after_grams: '7.001', stale: true, actual: false, price: '980', amount: '1960.98' },
      { ...sale, time: '12:28', before_grams: '7.001', after_grams: '2', price: null, amount: null, actual: false },
    ] });
    for (const text of ['-1.50%', '¥10,000.00', '-¥150.00', '¥4,900.00', '10:35', '减持 5 克', '成交价', '¥4,950.00',
      '11:00', '增持 2.001 克', '参考价', '旧价', '12:28', '暂无参考价', '部分交易']) expect(html).toContain(text);
    expect(html).not.toContain('当日无交易');
    const actual = render({ ...record, trades_complete: true, trades: [{ ...sale, stale: true }] });
    expect(actual).toContain('成交价');
    expect(actual).not.toContain('旧价');
  });
});
