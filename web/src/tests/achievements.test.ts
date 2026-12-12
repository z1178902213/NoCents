import { describe, expect, it } from 'vitest';
import type { AccountRecord, Book } from '../types';
import { achievements, levelInfo, levelXP, mealStats, mealTitle, ranks, rankTheme } from '../utils/achievements';

const book: Book = { id: 'a', currency: 'CNY', name: '模拟', tags: [], budget: '100',
  categories: [{ id: 'f', name: '餐饮' }, { id: 'n', name: '面馆', parent_id: 'f' }, { id: 's', name: '购物' }] };
function row(extra: Partial<AccountRecord> = {}): AccountRecord {
  return { id: '1', type: 'expense', title: '面', book_id: 'a', currency: 'CNY', date: '2026-01-01',
    amount: '20', category_id: 'n', images: [], tags: [], ...extra };
}

describe('记账成就', () => {
  it('等级头衔各有配色，跨档才换色', () => {
    expect(new Set(ranks.map(([start]) => rankTheme(start).color)).size).toBe(ranks.length);
    for (let i=1; i<ranks.length; i++) {
      expect(rankTheme(ranks[i][0] - 1)).toEqual(rankTheme(ranks[i-1][0]));
    }
  });
  it('逐级验证起点、临界点和满级上限', () => {
    for (let i = 0; i <= 100; i++) {
      expect(levelInfo(levelXP(i))).toMatchObject({ level: i, progress: i === 100 ? 1 : 0 });
      if (i) expect(levelInfo(levelXP(i) - 1).level).toBe(i - 1);
    }
    expect(levelInfo(999999)).toMatchObject({ level: 100, title: '传奇掌柜' });
  });
  it('同日多笔只积一次，其他账本、转账、退款和未来日期不计', () => {
    const stats = achievements([row(), row({ type: 'income' }), row({ book_id: 'b' }),
      row({ type: 'transfer' }), row({ type: 'refund' }), row({ date: '2026-01-05' })], book, '2026-01-03');
    expect(stats).toMatchObject({ days: 1, xp: 10, incomes: 1, expenses: 1, streak: 0, longest: 1 });
    expect(stats.badges.filter(b => b.level).map(b => b.key)).toEqual(['first', 'both']);
  });
  it('按日期排序，连续天数奖励在第七和第三十天生效，删账后重算', () => {
    const entries = Array.from({ length: 30 }, (_, i) => row({ date: '2026-01-' + String(i+1).padStart(2, '0') })).reverse();
    const info = achievements(entries, book, '2026-01-31');
    expect(info).toMatchObject({ xp: 10 + 5*12 + 23*15 + 18, streak: 30 });
    expect(info.badges.find(b => b.key === 'week')?.tiers[1].date).toBe('2026-01-30');
    expect(achievements(entries.slice(1), book, '2026-01-31').badges.find(b => b.key === 'week')?.tiers[1].date).toBeUndefined();
  });
  it('每个系列五级，周年按第一笔收支的日历日期计算，闰日顺延到平年二月底', () => {
    const old = [row({date:'2020-02-29'})];
    const info = achievements(old, book, '2023-02-28');
    expect(info.total).toBe(75);
    expect(info.badges.every(b => b.tiers.length === 5)).toBe(true);
    const years = info.badges.find(b => b.key === 'anniversary')!;
    expect(years.level).toBe(3);
    expect(years.tiers[0].date).toBe('2021-02-28');
    expect(years.tiers[3].date).toBeUndefined();
    expect(achievements(old, book, '2023-02-27').badges.find(b => b.key === 'anniversary')?.level).toBe(2);
    expect(achievements([], book).unlocked).toBe(0);
  });
  it('月全勤需要覆盖每天，垫付款全额收齐后只解锁收回徽章', () => {
    const m = Array.from({length:28}, (_,i) => row({date:'2026-02-' + String(i+1).padStart(2,'0')}));
    expect(achievements(m,book,'2026-03-01').badges.find(b=>b.key==='full')?.level).toBe(1);
    expect(achievements(m.slice(1),book,'2026-03-01').badges.find(b=>b.key==='full')?.level).toBe(0);
    const payment = row({type:'transfer',advance_party:'公司'});
    const result = achievements([payment,row({type:'transfer',advance_id:'1',id:'2'})],book,'2026-01-02');
    expect(result).toMatchObject({ days:0, xp:0, incomes:0, expenses:0, unlocked:1 });
    expect(result.badges.find(b=>b.key==='settled')?.level).toBe(1);
  });
  it('日入斗金只看同日人民币收入', () => {
    const earned = (more: Partial<AccountRecord>) => achievements([row({ type:'income', amount:'9999.99' }),
      row({ type:'income', amount:'0.01', ...more })], book, '2026-01-02').badges.find(b => b.key === 'money')?.tiers[0].date;
    expect(earned({})).toBe('2026-01-01');
    expect(earned({ currency:'USD' })).toBeUndefined();
    expect(earned({ date:'2026-01-02' })).toBeUndefined();
  });
});
describe('餐饮足迹', () => {
  it('未估算餐食只计入餐饮占比，跨币种、退款和垫付不计', () => {
    const entries = [row(), row({ meal_kcal:600 }), row({ category_id:'s', amount:'60' }),
      row({ type:'transfer' }), row({ type:'refund' }), row({ currency:'USD', meal_kcal:500 }), row({ book_id:'b' })];
    expect(mealStats(entries,book)).toMatchObject({ share:0.4, kcal:600, perUnit:30, title:'实惠饭搭子' });
    expect(mealStats([row()], book).perUnit).toBeNull();
    expect(mealStats([], book).share).toBe(0);
    expect(mealStats(entries, { ...book, currency:'USD' }).title).toBeUndefined();
  });
  it('混合小票只统计餐饮部分', () => {
    const r = row({ items:[{title:'面', category_id:'n', amount:'8'}, {title:'纸', category_id:'s', amount:'12'}] });
    expect(mealStats([r],book).share).toBe(0.4);
    expect(mealStats([{ ...r, meal_kcal:400 }],book)).toMatchObject({ share:0.4, perUnit:50 });
  });
  it('称号按区间切换', () => {
    expect([14.99,15,30,50].map(mealTitle)).toEqual(['精致品鉴家','烟火美食家','实惠饭搭子','能量魔术师']);
  });
});
