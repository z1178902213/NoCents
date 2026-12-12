import type { AccountRecord, Book } from '../types';
import { numericAmount, sumAmounts } from './money';
import { advanceSummary } from './advanceSummary';
import { todayISO } from './date';

export const ranks = [
  [0, '初来乍到'], [1, '记账新手'], [10, '收支学徒'], [20, '小账房'], [30, '算盘能手'],
  [40, '账本管家'], [50, '预算达人'], [60, '金库掌柜'], [70, '理账高手'], [80, '首席账房'],
  [90, '账本宗师'], [100, '传奇掌柜'],
] as const;

// Text and background pairs, in the same order as the title thresholds.
const rankColors = [
  ['#50565f','#edf0f3'], ['#236447','#e3f4e9'], ['#0e6567','#d8f3ef'],
  ['#165b89','#deeffd'], ['#384e9a','#e6ebff'], ['#554193','#ede8ff'],
  ['#753a88','#f4e3fc'], ['#913760','#fbe4ef'], ['#963d34','#ffe6df'],
  ['#89430f','#ffebd3'], ['#775207','#f9ebbd'], ['#ffe3a0','#312a22'],
] as const;
export function rankTheme(level: number) {
  const index = ranks.reduce<number>((found, [start], i) => level >= start ? i : found, 0);
  const [color, backgroundColor] = rankColors[index];
  return { color, backgroundColor };
}

export const levelXP = (level: number) => level * (level + 9);
export function levelInfo(xp: number) {
  const level = Math.min(100, Math.floor((Math.sqrt(81 + 4 * xp) - 9) / 2));
  const next = levelXP(Math.min(100, level + 1));
  const floor = levelXP(level);
  const title = ranks.filter(([start]) => start <= level).at(-1)![1];
  return { xp, level, title, next, progress: level === 100 ? 1 : (xp - floor) / (next - floor) };
}

export const mealBands = [
  { min: 0, label: '精致品鉴家' },
  { min: 15, label: '烟火美食家' },
  { min: 30, label: '实惠饭搭子' },
  { min: 50, label: '能量魔术师' },
] as const;

export const mealTitle = (ratio: number) => mealBands.filter(b => ratio >= b.min).at(-1)?.label;

export function isFoodCategory(book: Book, id?: string | null) {
  const visited = new Set<string>();
  while (id && !visited.has(id)) {
    visited.add(id);
    const item = book.categories.find(c => c.id === id);
    if (!item) return false;
    if (/餐饮|饮食|食品|水果|吃饭|美食|早餐|午餐|晚餐|外卖|伙食|小吃|零食|饮品|茶饮|咖啡|food/i.test(item.name)) return true;
    id = item.parent_id;
  }
  return false;
}

// Gross purchases answer how spending was allocated. Refunds are separate cash flows.
// Calorie density only compares meals with a known estimate to their own cost.
export function mealStats(rows: AccountRecord[], book: Book) {
  const expenses = rows.filter(r => r.book_id === book.id && r.currency === book.currency && r.type === 'expense');
  const food: string[] = [];
  const meals: AccountRecord[] = [];
  const mealCosts: string[] = [];
  let kcal = 0;
  for (const row of expenses) {
    const parts = row.items?.filter(part => isFoodCategory(book, part.category_id || row.category_id));
    // A mixed receipt may include non-food goods. Only price its meal lines.
    const cost = parts?.length ? sumAmounts(parts.map(part => part.amount))
      : row.meal_kcal || (!row.items?.length && isFoodCategory(book, row.category_id)) ? row.amount : null;
    if (!cost) continue;
    food.push(cost);
    if (row.meal_kcal && row.meal_kcal > 0) {
      meals.push(row);
      mealCosts.push(cost);
      kcal += row.meal_kcal;
    }
  }
  const total = numericAmount(sumAmounts(expenses.map(r => r.amount)));
  const spent = sumAmounts(food);
  const sampled = sumAmounts(mealCosts);
  const perUnit = numericAmount(sampled) > 0 ? kcal / numericAmount(sampled) : null;
  return { spent, sampled, kcal, meals, share: total ? numericAmount(spent) / total : 0, perUnit,
    title: book.currency === 'CNY' && perUnit !== null ? mealTitle(perUnit) : undefined };
}

const series = [
  ['first', '开张大吉', '累计收支', '笔', [1, 10, 100, 1000, 10000]],
  ['week', '一日不落', '最长连续记账', '天', [7, 30, 100, 180, 365]],
  ['anniversary', '岁岁有账', '记账', '周年', [1, 2, 3, 5, 10]],
  ['days', '积少成多', '累计记账', '天', [10, 50, 100, 365, 1000]],
  ['months', '月月相见', '有收支的月份', '个月', [3, 6, 12, 24, 60]],
  ['full', '全勤掌柜', '整月每天都有收支', '个月', [1, 3, 6, 12, 24]],
  ['both', '有来有往', '同一天有收入和支出', '天', [1, 7, 30, 100, 365]],
  ['income', '细水长流', '累计记录收入', '笔', [5, 30, 100, 300, 1000]],
  ['money', '日入斗金', '单日最高人民币收入', '元', [10000, 20000, 50000, 100000, 1000000]],
  ['paper', '票据藏家', '带凭证的收支', '笔', [1, 10, 50, 100, 500]],
  ['category', '井井有条', '使用过的分类', '个', [3, 5, 8, 12, 20]],
  ['tag', '标签达人', '带标签的收支', '笔', [1, 10, 50, 100, 500]],
  ['taste', '舌尖手账', '记录有热量的餐食', '笔', [1, 10, 50, 100, 500]],
  ['mealDays', '人间烟火', '记录餐饮消费', '天', [7, 30, 90, 180, 365]],
  ['settled', '如数归来', '全额收回垫付', '笔', [1, 3, 10, 30, 100]],
] as const;
type BadgeKey = typeof series[number][0];
export type Badge = {
  key: BadgeKey; name: string; metric: string; unit: string; value: number; level: number;
  tiers: { goal: number; date?: string; anniversary?: string; elapsedDays?: number; daysToGoal?: number }[];
};

function anniversary(first: string, years: number) {
  const year = Number(first.slice(0, 4)) + years;
  const date = year + first.slice(4);
  return first.endsWith('-02-29') && new Date(date).getUTCMonth() !== 1 ? year + '-02-28' : date;
}

export function achievements(records: AccountRecord[], book: Book, today = todayISO()) {
  const days = new Map<string, AccountRecord[]>();
  const transfers: AccountRecord[] = [];
  for (const record of records) {
    if (record.book_id !== book.id) continue;
    const date = record.date.slice(0, 10);
    if (date > today || !Number.isFinite(Date.parse(date))) continue;
    if (record.type === 'transfer' && (record.advance_id || record.advance_party != null)) transfers.push(record);
    if (record.type !== 'expense' && record.type !== 'income') continue;
    if (!days.has(date)) days.set(date, []);
    days.get(date)!.push(record);
  }
  const dates = [...days.keys()].sort();
  const badges: Badge[] = series.map(([key, name, metric, unit, goals]) => ({
    key, name, metric, unit, value: 0, level: 0, tiers: goals.map(goal => ({ goal })),
  }));
  const byKey = new Map(badges.map(b => [b.key, b]));
  const update = (key: BadgeKey, value: number, date: string) => {
    const badge = byKey.get(key)!;
    badge.value = Math.max(badge.value, value);
    while (badge.level < badge.tiers.length && badge.tiers[badge.level].goal <= value) {
      badge.tiers[badge.level++].date = date;
    }
  };
  let xp = 0, streak = 0, longest = 0, previous = 0;
  let incomes = 0, expenses = 0, receipts = 0, meals = 0, tagged = 0, both = 0, mealDays = 0, full = 0;
  const categories = new Set<string>();
  const months = new Map<string, number>();
  for (const [i, date] of dates.entries()) {
    const rows = days.get(date)!;
    const stamp = Date.parse(date);
    streak = stamp - previous === 86400000 ? streak + 1 : 1;
    longest = Math.max(longest, streak);
    previous = stamp;
    xp += streak >= 30 ? 18 : streak >= 7 ? 15 : streak >= 2 ? 12 : 10;
    const month = date.slice(0, 7);
    const count = (months.get(month) || 0) + 1;
    months.set(month, count);
    if (count === Number(date.slice(-2)) && new Date(stamp + 86400000).getUTCDate() === 1) full++;
    const dailyIncome = rows.filter(r => r.type === 'income');
    incomes += dailyIncome.length;
    expenses += rows.length - dailyIncome.length;
    if (dailyIncome.length && dailyIncome.length < rows.length) both++;
    let ate = false;
    for (const r of rows) {
      if (r.images?.length) receipts++;
      if (r.tags?.length || r.items?.some(item => item.tags?.length)) tagged++;
      if (r.category_id) categories.add(r.category_id);
      for (const item of r.items || []) if (item.category_id) categories.add(item.category_id);
      if (r.type !== 'expense') continue;
      if (r.meal_kcal && r.meal_kcal > 0) meals++;
      if (r.meal_kcal || isFoodCategory(book, r.category_id) || r.items?.some(p => isFoodCategory(book, p.category_id))) ate = true;
    }
    if (ate) mealDays++;
    update('first', expenses + incomes, date);
    update('days', i + 1, date);
    update('week', longest, date);
    update('months', months.size, date);
    update('full', full, date);
    update('both', both, date);
    update('money', numericAmount(sumAmounts(dailyIncome.filter(r => r.currency === 'CNY').map(r => r.amount))), date);
    update('income', incomes, date);
    update('paper', receipts, date);
    update('category', categories.size, date);
    update('tag', tagged, date);
    update('taste', meals, date);
    update('mealDays', mealDays, date);
  }
  if (dates.length) {
    const first = dates[0];
    const years = Number(today.slice(0,4)) - Number(first.slice(0,4));
    const birthday = byKey.get('anniversary')!;
    birthday.value = years - Number(anniversary(first, years) > today);
    for (const tier of birthday.tiers) {
      tier.anniversary = anniversary(first, tier.goal);
      tier.elapsedDays = (Date.parse(today) - Date.parse(first)) / 86400000;
      tier.daysToGoal = (Date.parse(tier.anniversary) - Date.parse(first)) / 86400000;
      if (tier.anniversary <= today) {
        tier.date = tier.anniversary;
        birthday.level++;
      }
    }
  }
  const paid = advanceSummary(transfers, book.id).entries.filter(e => e.settled)
    .map(e => e.repayments[0].date.slice(0, 10)).sort();
  paid.forEach((date, i) => update('settled', i + 1, date));
  if (Date.parse(today) - previous > 86400000) streak = 0;
  const unlocked = badges.reduce((sum, b) => sum + b.level, 0);
  const total = badges.reduce((sum, b) => sum + b.tiers.length, 0);
  return { ...levelInfo(xp), days: dates.length, streak, longest, incomes, expenses, unlocked, total, badges };
}
