import type { GoldAccount, GoldDay } from '../types';
import { stepDay, stepMonth } from './calendar';
import { compareAmounts, formatMoney, isPositiveAmount, percentOf, subtractAmounts } from './money';

export type GoldMetric = 'balance' | 'profit';
export type GoldDisplayDay = GoldDay & { estimate?: 'opening' | 'implied' };
export type GoldPoint = { date: string; day?: GoldDisplayDay };

// The gold service uses a fixed +08:00 settlement boundary, even while travelling.
export function beijingDay(now = Date.now()) {
  return new Date(now + 8 * 3600_000).toISOString().slice(0, 10);
}

export const goldRangeTitle = (months: number) => months === 6 ? '半年' : months / 12 + '年';

function earliestDate(history: GoldDay[], today: string) {
  return history.reduce((first, day) => day.date < first ? day.date : first, today);
}

export function goldRanges(history: GoldDay[], today = beijingDay()) {
  const earliest = earliestDate(history, today);
  const result = [6];
  // The boundary itself belongs to the next longer interval. Always anchor
  // to today so an intervening leap year or short month cannot shift the range.
  for (let months = 6; ; months += 6) {
    const boundary = stepMonth(today, -months);
    if (boundary < earliest || boundary === '0001-01-01') break;
    result.push(months + 6);
  }
  return result;
}

// Old snapshots have P/L but no transaction journal. Only estimate their basis.
// Never use a change in account value as a substitute for a missing P/L.
function displayDay(day: GoldDay, previous: GoldDay | undefined, first: boolean): GoldDisplayDay {
  if (day.return_pct != null || day.return_base != null || day.trades_complete || day.trades?.length ||
      day.profit == null || day.balance == null || (!first && !previous)) return day;
  const implied = subtractAmounts(day.balance, day.profit);
  const opening = previous?.balance;
  let base: string;
  let estimate: 'opening' | 'implied';
  if (first || (previous && compareAmounts(day.grams, previous.grams) > 0)) {
    // With no known sale, closing value less reported P/L includes any new purchases.
    if (!isPositiveAmount(day.grams) || !isPositiveAmount(implied)) return day;
    if (opening && compareAmounts(implied, subtractAmounts(opening, '0.01')) < 0) return day;
    base = implied;
    estimate = 'implied';
  } else {
    if (!previous || !opening || !isPositiveAmount(opening) || !isPositiveAmount(previous.grams)) return day;
    // A sale must not reduce the starting capital. Allow one cent for rounding
    // of the two valuations and reported profit. Reject contradictory snapshots.
    const difference = subtractAmounts(implied, opening);
    if (compareAmounts(difference, '0.01') > 0 ||
        (compareAmounts(day.grams, previous.grams) === 0 && compareAmounts(difference, '-0.01') < 0)) return day;
    base = opening;
    estimate = 'opening';
  }
  return { ...day, return_base: base, return_pct: percentOf(day.profit, base), estimate };
}

export function goldDays(account: GoldAccount, months = 6, today = beijingDay()): GoldPoint[] {
  const start = stepDay(stepMonth(today, -months), 1);
  const first = earliestDate(account.history, today);
  const history = new Map(account.history.map(day => [day.date, day]));
  // Quote date and valuation date can differ. Today's valuation belongs to today.
  history.set(today, {
    date: today, balance: account.balance, profit: account.today_profit,
    grams: account.grams, price: account.price, stale: account.stale,
    return_pct: account.return_pct, return_base: account.return_base,
    trades: account.trades, trades_complete: account.trades_complete,
  });
  const points: GoldPoint[] = [];
  let previous = history.get(stepDay(start, -1));
  for (let date = start; date <= today; date = stepDay(date, 1)) {
    const record = history.get(date);
    points.push({ date, day: record && displayDay(record, previous, date === first) });
    if (date === today) break;
    previous = record;
  }
  return points;
}

export function goldRateStatus(day: GoldDay, today: string) {
  return day.date === today && day.profit == null && isPositiveAmount(day.grams) ? '待更新' : '暂无收益率';
}

// Only quantize the colour. Keep all significant digits for the readout.
export function goldRate(value?: string | null) {
  if (!value) return '—';
  const rate = subtractAmounts(value, '0');
  return formatMoney(rate, 'CNY', { symbol: false, sign: Number(rate) > 0 }) + '%';
}

export function goldHeat(value?: string | null) {
  if (!value) return null;
  const rate = Number(value);
  if (!rate) return 0;
  const magnitude = Math.abs(rate);
  const level = magnitude >= 10 ? 6 : magnitude >= 5 ? 5 : magnitude >= 2 ? 4
    : magnitude >= 1 ? 3 : magnitude >= .5 ? 2 : 1;
  return Math.sign(rate) * level;
}

export function goldMoney(value?: string | null) {
  return value == null ? '—' : formatMoney(value);
}

export function goldQuote(price: string | null, stale: boolean, day?: string | null) {
  return price == null ? '暂无报价' : `${goldMoney(price)}/克${stale ? ' · 旧价' + (day ? ' ' + day.slice(5) : '') : ''}`;
}

export function goldPlot(points: GoldPoint[], metric: GoldMetric) {
  const values = points.map(point => point.day?.[metric] ?? null);
  const known = values.filter((value): value is string => value !== null);
  if (!known.length) return null;
  const includeZero = metric === 'profit';
  let high = includeZero ? '0' : known[0];
  let low = high;
  for (const value of known) {
    if (compareAmounts(value, high) > 0) high = value;
    if (compareAmounts(value, low) < 0) low = value;
  }
  // Subtract the decimal strings before converting to pixel ratios to preserve cents.
  const spread = Number(subtractAmounts(high, low));
  const y = (value: string) => spread ? 6 + 88 * Number(subtractAmounts(high, value)) / spread : 50;
  const zero = includeZero ? y('0') : null;
  const ticks = spread ? [high, low] : [high];
  if (zero !== null && spread) {
    if (zero <= 23) ticks[0] = '0';
    else if (zero >= 77) ticks[1] = '0';
    else ticks.splice(1, 0, '0');
  }

  let solid = '', stale = '';
  const positions = values.map((value, index) => {
    const x = index * 100 / Math.max(points.length - 1, 1);
    return { x, y: value === null ? null : y(value), stale: !!points[index].day?.stale };
  });
  // Keep missing dates in the horizontal scale. Never connect across a gap.
  const dots: number[] = [];
  let previousStale: boolean | undefined;
  for (const [i, point] of positions.entries()) {
    if (point.y === null) continue;
    const prev = positions[i - 1];
    if (positions.length <= 7 || (prev?.y == null && positions[i + 1]?.y == null)) dots.push(i);
    if (prev?.y == null) continue;
    const old = point.stale || prev.stale;
    // Keep a continuous path so dashes stay visible even when days are less than a pixel apart.
    const start = previousStale !== old || positions[i - 2]?.y == null ? `M${prev.x},${prev.y}` : '';
    const segment = `${start}L${point.x},${point.y}`;
    if (old) stale += segment;
    else solid += segment;
    previousStale = old;
  }
  return {
    positions, dots, solid, stale, zero, count: known.length,
    ticks: ticks.map(value => ({ value, y: y(value) })),
  };
}
