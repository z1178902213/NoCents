import type { GoldAccount, GoldDay } from '../types';
import { stepDay, stepMonth } from './calendar';
import { compareAmounts, subtractAmounts } from './money';

export type GoldMetric = 'balance' | 'profit';
export type GoldPeriod = 'week' | 'month' | 'halfYear' | 'year';
export type GoldPoint = { date: string; day?: GoldDay };

// The gold service uses a fixed +08:00 settlement boundary, even while travelling.
export function beijingDay(now = Date.now()) {
  return new Date(now + 8 * 3600_000).toISOString().slice(0, 10);
}

export function goldDays(account: GoldAccount, period: GoldPeriod, today = beijingDay()): GoldPoint[] {
  const months = { month: 1, halfYear: 6, year: 12 };
  const start = period === 'week' ? stepDay(today, -6) : stepDay(stepMonth(today, -months[period]), 1);
  const history = new Map(account.history.map(day => [day.date, day]));
  const points: GoldPoint[] = [];
  for (let date = start; date < today; date = stepDay(date, 1)) {
    points.push({ date, day: history.get(date) });
  }
  // Quote date and valuation date can differ. Position today's valuation at today,
  // leaving its stale flag intact. Changes in grams are not trading profits.
  points.push({ date: today, day: {
    date: today, balance: account.balance, profit: account.today_profit,
    grams: account.grams, price: account.price, stale: account.stale,
  } });
  return points;
}

// The chart already owns the exact Beijing date range, including today's open valuation.
export function goldHistory(points: GoldPoint[]): GoldDay[] {
  return points.flatMap(point => point.day ? [point.day] : []).reverse();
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
