import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GoldTrend } from '../components/GoldTrend';
import { GoldCalendar } from '../components/GoldCalendar';
import { GoldDayDetails } from '../components/GoldDay';
import type { GoldAccount, GoldDay } from '../types';
import { beijingDay, goldDays, goldRangeTitle, goldRanges, goldPlot, goldRate, goldHeat } from '../utils/goldTrend';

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
  it('以北京时间零点换日，默认展示连续半年，月末和闰日不漂移', () => {
    expect(beijingDay(Date.parse('2024-05-30T15:59:59Z'))).toBe('2024-05-30');
    expect(beijingDay(Date.parse('2024-05-30T16:00Z'))).toBe('2024-05-31');
    expect(goldDays(account, undefined, '2024-05-31')[0].date).toBe('2023-12-01');
    expect(goldDays(account, 6, '2024-08-31')[0].date).toBe('2024-03-01');
    expect(goldDays(account, 12, '2024-05-31')).toHaveLength(366);
    const longer = goldDays(account, 18, '2024-08-31');
    expect(longer[0].date).toBe('2023-03-01');
    expect(longer.slice(-184)).toEqual(goldDays(account, 6, '2024-08-31'));
  });
  it('仅在有更早记录时逐级提供半年选项，包含分界日与没有历史的账户', () => {
    const ranges = (date: string) => goldRanges([day(date, '0', '600')], '2024-08-31');
    expect(goldRanges([], '2024-08-31')).toEqual([6]);
    expect(ranges('2024-03-01')).toEqual([6]);
    expect(ranges('2024-02-29')).toEqual([6,12]);
    expect(ranges('2023-08-31')).toEqual([6,12,18]);
    expect(ranges('2023-02-28')).toEqual([6,12,18,24]);
    expect(ranges('2021-02-28')).toEqual([6,12,18,24,30,36,42,48]);
    expect([6,12,18,24,30].map(goldRangeTitle)).toEqual(['半年','1年','1.5年','2年','2.5年']);
  });
  it('用旧账每日盈亏匹配前一天市值，首日从日末市值扣除已记盈亏估算，不改写原记录', () => {
    const history = [day('2024-05-30','-20.00','990.00'), day('2024-05-29','10.00','1010.00')];
    const snapshot = structuredClone(history);
    const points = goldDays({ ...account, history }, 6, '2024-05-31').slice(-3);
    expect(points[0].day).toMatchObject({ return_pct: '1.0000', return_base: '1000', estimate: 'implied' });
    expect(points[1].day).toMatchObject({ return_pct: '-1.9802', return_base: '1010.00', estimate: 'opening' });
    expect(history).toEqual(snapshot);
    expect(renderToStaticMarkup(<GoldDayDetails date={points[0].date} day={points[0].day} />)).toContain('估算');
  });
  it('跨展示范围也读取前日，减持用日初本金，增持计入投入，净值变化不能充作盈亏', () => {
    const history = [day('2023-11-30','0.00','10000.00'),
      { ...day('2023-12-01','-150.00','4900.00'), grams: '1' },
      { ...day('2023-12-02','20.00','5010.00'), grams: '1.2' },
      { ...day('2023-12-03',null,'2500.00'), grams: '0.5' }];
    const points = goldDays({ ...account, history }, 6, '2024-05-31');
    expect(points[0].day).toMatchObject({ return_base: '10000.00', return_pct: '-1.5000' });
    expect(points[1].day).toMatchObject({ return_base: '4990', return_pct: '0.4008' });
    expect(points[2].day?.return_pct).toBeUndefined();
  });
  it('有精确值时直接使用。断档、持仓不符、缺盈亏或已启用逐笔记录的空值不冒充零收益', () => {
    const history = [day('2024-05-21','0','100'),day('2024-05-23','1','101'),
      day('2024-05-24','0.00','101.00'),day('2024-05-25','1','1000'),
      { ...day('2024-05-26','2','1002'), trades_complete:true, return_pct:null },
      day('2024-05-27',null,'1002',true), { ...day('2024-05-28','3','1005'), return_pct:'0.2989',return_base:'1003.71' },
      { ...day('2024-05-29','1','1006'), trades_complete:false, trades:[{ time:'16:20',before_grams:'1',after_grams:'2',price:null,amount:null,stale:true,actual:false }] },
      { ...day('2024-05-30','1','1007'), trades_complete:false,return_base:null,return_pct:null,trades:null }];
    const pts = goldDays({ ...account, history, today_profit:null }, 6, '2024-05-31').slice(-11);
    expect(pts.map(p=>p.day?.return_pct)).toEqual(['0.0000',undefined,undefined,'0.0000',undefined,null,undefined,'0.2989',undefined,'0.0994',undefined]);
    expect(pts[7].day?.estimate).toBeUndefined();
    expect(pts[10].day?.profit).toBeNull();
  });
  it('历史金额使用十进制除法，保留万分之一个百分点，零持仓和无效本金不算', () => {
    const rate = (profit:string, balance:string, grams='2') => goldDays({ ...account, history:[{ ...day('2024-05-30',profit,balance), grams }] }, 6, '2024-05-31').at(-2)?.day?.return_pct;
    expect(rate('0.01','20000.01')).toBe('0.0001');
    expect(rate('-0.01','19999.99')).toBe('-0.0001');
    expect(rate('0.00','0.00','0')).toBeUndefined();
    expect(rate('1.00','0.25')).toBeUndefined();
  });
  it('今日估值保留收益率、参考本金和逐笔交易，历史缺依据时不按市值推算', () => {
    const performance = {
      return_pct: '-1.5000', return_base: '10000.00', trades_complete: true,
      trades: [{ time: '10:35', before_grams: '10', after_grams: '5', price: '990.00', amount: '4950.00', stale: false, actual: true }],
    };
    const held = { ...account, ...performance, balance: '4900.00', today_profit: '-150.00', grams: '5', price: '980.00' };
    const entries = goldDays(held, 6, '2024-05-31').slice(-2).map(p=>p.day!).reverse();
    expect(entries[0]).toMatchObject(performance);
    expect(entries[1].estimate).toBeUndefined();
    expect(entries[1].trades).toBeUndefined();
  });
  it('收益率分档保留小幅变动，零和未知分开，只有颜色在正负 10% 封顶', () => {
    expect([undefined, null, '0.0000', '-0.0000', '0.0001', '0.50', '1', '2', '5', '9.9999', '10', '13.3', '-12.5']
      .map(goldHeat)).toEqual([null, null, 0, 0, 1, 2, 3, 4, 5, 5, 6, 6, -6]);
    expect([undefined, null, '-0.0000', '-1.5000', '0.0001', '12.3400', '-115.4567']
      .map(goldRate)).toEqual(['—', '—', '0.00%', '-1.50%', '+0.0001%', '+12.34%', '-115.4567%']);
  });
  it('只使用已结算历史和今日快照，旧行情日期与市值日期分开，不用持仓差额补盈亏', () => {
    const points = goldDays(account, 6, '2024-05-31').slice(-7);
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
    const empty = goldDays({ ...account, balance: null, history: [], today_profit: null }, 6, '2024-05-31').slice(-7);
    expect(goldPlot(empty, 'balance')).toBeNull();
    expect(goldPlot(empty, 'profit')).toBeNull();
    const single = goldDays({ ...account, history: [], today_profit: '0' }, 6, '2024-05-31').slice(-7);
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
    const points = goldDays(account, 6, '2024-05-31').slice(-7);
    const render = (index: number) => renderToStaticMarkup(
      <GoldTrend points={points} index={index} metric="profit" select={() => {}} />,
    );
    expect(render(6)).toContain('2024年5月31日，¥7.24，沿用旧价');
    expect(render(2)).toContain('2024年5月27日，暂无数据');
    expect(render(1)).toContain('role="slider"');
    expect(render(1)).not.toContain('NaN');
  });
  it('每天可打开小提示，读屏区分缺持仓日、缺收益率和旧价，只有所选日关联提示', () => {
    const points = goldDays({ ...account, return_pct: '0.0000' }, 12, '2024-05-31');
    const html = renderToStaticMarkup(<GoldCalendar points={points} index={365} today="2024-05-31" tipId="day-tip"
      select={() => {}} open={() => {}} />);
    expect(html.match(/class="gold-cell"/g)).toHaveLength(366);
    expect(html).not.toContain('aria-haspopup="dialog"');
    expect(html.match(/aria-describedby="day-tip"/g)).toHaveLength(1);
    expect(html.match(/aria-expanded="true"/g)).toHaveLength(1);
    expect(html).not.toContain('title="2024年');
    expect(html.match(/tabindex="0"/gi)).toHaveLength(1);
    expect(html).toContain('2024年5月31日，今日估值，0.00%，旧价');
    expect(html).toContain('2024年5月30日，暂无收益率');
    expect(html).toContain('2024年5月29日，暂无持仓记录');
    expect(html).toContain('2024年2月29日');
    expect(html).toContain('2023/12');
    expect(html).toContain('2024/02');
  });
  it('没有有效盈亏的日期仍可打开，空框、待更新和估算有单独标识', () => {
    const history = [day('2024-05-29', '5', '505'), day('2024-05-30', null, '505', true)];
    const points = goldDays({ ...account, today_profit:null, history }, 6, '2024-05-31');
    const html = renderToStaticMarkup(<GoldCalendar points={points} index={points.length - 1} today="2024-05-31" select={() => {}} open={() => {}} />);
    expect(html).toContain('估算');
    expect(html).toContain('待更新');
    expect(html).toContain('data-heat="unknown"');
    expect(html).toContain('data-heat="missing"');
    expect(html).not.toContain('历史明细');
    expect(html).not.toContain('aria-describedby=');
  });
  it('空仓或已有盈亏但缺少本金的今天不会误报行情等待中', () => {
    for (const data of [{ grams: '0', today_profit: null }, { grams: '2', today_profit: '0.01' }]) {
      const points = goldDays({ ...account, ...data, trades_complete:true, return_pct:null }, 6, '2024-05-31');
      const html = renderToStaticMarkup(<GoldCalendar points={points} index={points.length - 1} today="2024-05-31"
        select={() => {}} open={() => {}} />);
      expect(html).toContain('今日估值，暂无收益率');
    }
  });
  it('收益小提示显示所点日期和估算依据，空白格只有日期与缺失提示', () => {
    const record = { ...day('2024-05-30', '1', '101'), return_pct: '1.00', return_base: '100' };
    const html = renderToStaticMarkup(<GoldDayDetails date={record.date} day={{...record, estimate:'opening'}} />);
    expect(html).toContain('2024年5月30日');
    expect(html).toContain('≈');
    expect(html).toContain('前日市值');
    expect(html).toContain('+¥1.00');
    expect(html).not.toContain('role="dialog"');
    const blank = renderToStaticMarkup(<GoldDayDetails date="2024-05-29" />);
    expect(blank).toContain('2024年5月29日');
    expect(blank).toContain('当天暂无持仓记录');
    expect(blank).not.toContain('当日盈亏');
  });
  it('逐笔列出实际成交、旧参考价和缺价，旧数据欠缺不等同于无交易', () => {
    const record = { ...day('2024-05-31', '-150.00', '4900.00'), return_pct: '-1.5000', return_base: '10000.00' };
    const render = (data: GoldDay) => renderToStaticMarkup(<GoldDayDetails date={data.date} day={data} />);
    expect(render(record)).not.toContain('当日无交易');
    expect(render({ ...record, trades: null, trades_complete: false })).toContain('旧版未保存逐笔交易');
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
