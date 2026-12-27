import { useId, useMemo, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { formatDate } from '../utils/date';
import { goldPlot, type GoldMetric, type GoldPoint } from '../utils/goldTrend';
import { formatMoney } from '../utils/money';

const titles = { balance: '总市值', profit: '每日盈亏' };

export function GoldTrend({ points, metric, index, select }: {
  points: GoldPoint[];
  metric: GoldMetric;
  index: number;
  select: (value: number) => void;
}) {
  const plot = useMemo(() => goldPlot(points, metric), [points, metric]);
  const id = useId();
  const track = useRef<{ id: number; left: number; width: number; initial: number } | null>(null);
  const last = points.length - 1;
  const dates = [...new Set([points[0].date, points[Math.floor(last / 2)].date, points[last].date])];
  const crossYear = points[0].date.slice(0, 4) !== points[last].date.slice(0, 4);
  const title = titles[metric];
  if (!plot) return (
    <div className="gold-no-trend" role="status">
      {metric === 'profit' ? '这段时间暂无盈亏数据' : '这段时间暂无市值数据'}
    </div>
  );

  const { x, y } = plot.positions[index];
  const current = points[index];
  const value = current.day?.[metric] ?? null;
  const spokenValue = [formatDate(current.date, true), value === null ? '暂无数据' : formatMoney(value),
    current.day?.stale && current.day.price && '沿用旧价'].filter(Boolean).join('，');
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const active = track.current;
    if (!active || active.id !== event.pointerId) return;
    const ratio = (event.clientX - active.left) / active.width;
    select(Math.round(Math.max(0, Math.min(1, ratio)) * last));
  };
  const begin = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    const { left, width } = event.currentTarget.getBoundingClientRect();
    track.current = { id: event.pointerId, left, width, initial: index };
    event.currentTarget.setPointerCapture(event.pointerId);
    move(event);
  };
  const finish = (event: PointerEvent<HTMLDivElement>) => {
    if (track.current?.id !== event.pointerId) return;
    if (event.type === 'pointercancel') select(track.current.initial);
    else move(event);
    track.current = null;
  };
  const step = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = { Home: 0, End: last, ArrowLeft: index - 1, ArrowRight: index + 1,
      ArrowUp: index + 1, ArrowDown: index - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    select(Math.min(last, Math.max(0, next)));
  };
  const { zero } = plot;
  const stroke = zero === null ? 'var(--gold-stroke)' : plot.ticks.length === 1 ? 'var(--text)' : `url(#${id})`;
  const pointColor = (position: number | null) => zero === null ? 'var(--gold-stroke)'
    : position === zero || position === null ? 'var(--text)' : position < zero ? 'var(--income-tone)' : 'var(--expense-tone)';
  return <>
    <div className="gold-chart" data-single={plot.count === 1}>
      <div className="gold-chart-track" role="slider" tabIndex={0} aria-label={`${title}折线图，按日期查看，单位元`}
        aria-valuetext={spokenValue} aria-valuenow={index + 1} aria-valuemin={1} aria-valuemax={last + 1}
        onPointerDown={begin} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onKeyDown={step}>
        <svg aria-hidden width="100%" height="100%" focusable="false">
          {plot.ticks.map(tick => <line key={tick.value} x1="0" x2="100%" y1={`${tick.y}%`} y2={`${tick.y}%`}
            className={zero === tick.y ? 'gold-zero' : 'gold-grid'} />)}
          <svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
            {zero !== null && <defs>
              <linearGradient id={id} x1="0" y1="0" x2="0" y2="100" gradientUnits="userSpaceOnUse">
                <stop offset={zero / 100} stopColor="var(--income-tone)" />
                <stop offset={zero / 100} stopColor="var(--expense-tone)" />
              </linearGradient>
            </defs>}
            <g fill="none" stroke={stroke} strokeWidth={last > 60 ? 1.35 : 2.25} strokeLinecap="round" strokeLinejoin="round">
              <path vectorEffect="non-scaling-stroke" d={plot.solid} />
              <path vectorEffect="non-scaling-stroke" d={plot.stale} strokeDasharray="4 5" />
            </g>
          </svg>
          {plot.dots.map(i => {
            const dot = plot.positions[i];
            return <circle key={i} cx={`${dot.x}%`} cy={`${dot.y}%`} r="3" fill={pointColor(dot.y)} />;
          })}
          <line className="gold-cursor" x1={`${x}%`} x2={`${x}%`} y1="0" y2="100%" />
          {y !== null && <circle cx={`${x}%`} cy={`${y}%`} r="4.3" stroke={pointColor(y)} strokeWidth="2.5"
            fill="var(--popup-surface)" />}
        </svg>
      </div>
      <div className="gold-chart-scale" aria-hidden>
        {plot.ticks.map(tick => <span key={tick.value} style={{ top: `${tick.y}%` }}>
          {formatMoney(tick.value, 'CNY', { symbol: false, minimumFractionDigits: 0 }).replaceAll(',', ',\u200b')}
        </span>)}
      </div>
      <div className="gold-chart-dates" aria-hidden>
        {dates.map(day => <span key={day}>
          {crossYear && <span className="gold-tick-year">{day.slice(0, 4)}</span>}{day.slice(5).replace('-', '/')}
        </span>)}
      </div>
      {plot.stale && <span className="gold-stale-key" aria-label="虚线表示沿用旧价">旧价</span>}
    </div>
    {(plot.stale || plot.count === 1) && <div className="gold-chart-note">
      {plot.count === 1 ? '此时段仅有一天数据' : '虚线表示沿用旧价'}
    </div>}
  </>;
}
