import { ChoiceField } from './ChoiceField';
import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { BarChart3, ChevronLeft, ChevronRight, List } from 'lucide-react';
import { useApp } from '../AppContext';
import { formatDate } from '../utils/date';
import { formatMoney } from '../utils/money';
import { chartHeight, dailyExpenses, dayIndex, peakExpenseIndex, trendPeriods, trendPlot } from '../utils/trend';
import type { DailyPoint, TrendPeriod } from '../utils/trend';

interface ChartProps {
  days: DailyPoint[];
  currency: string;
  onSelect: (date: string) => void;
}

export function DailyTrend({ bookId, currency, today }: { bookId: string; currency: string; today: string }) {
  const { records, navigate } = useApp();
  const [period, setPeriod] = useState<TrendPeriod>('month');
  const [list, setList] = useState(false);
  const days = useMemo(() => dailyExpenses(records, bookId, currency, period, today), [records, bookId, currency, period, today]);
  const showDay = (date: string) => navigate('records', undefined, { start: date, end: date });
  return <section className="ro-trend-card">
    <div className="ro-trend-heading">
      <h2>每日支出趋势</h2>
      <button type="button" aria-label={list ? '切换为每日组合图' : '切换为每日数值列表'} onClick={() => setList(!list)}>
        {list ? <BarChart3 size={16} /> : <List size={16} />}
      </button>
      <ChoiceField label="趋势时段" value={period} onChange={next => setPeriod(next as TrendPeriod)}
        options={Object.entries(trendPeriods).map(([value, label]) => ({ value, label }))} />
    </div>
    {list ? <div className="value-list">
      {days.filter(day => day.hasRecords).reverse().map(day => <button type="button" key={day.date} className="ro-value-row" onClick={() => showDay(day.date)}>
        <span>{formatDate(day.date, true)}</span><strong>{formatMoney(day.expense, currency)}</strong><ChevronRight size={16} />
      </button>)}
      {!days.some(day => day.hasRecords) && <p className="ro-dimension-caption">暂无记录</p>}
    </div> : <TrendChart key={period + today} days={days} currency={currency} onSelect={showDay} />}
  </section>;
}

const Plot = memo(function Plot({ plot }: { plot: ReturnType<typeof trendPlot> }) {
  return <>
    <line x1="0" x2="100%" y1={plot.zero} y2={plot.zero} stroke="var(--line)" />
    <path d={plot.bars} stroke="currentColor" strokeWidth={plot.barWidth} opacity=".13" />
    <path d={plot.line} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" fill="none" />
    {plot.gaps && <path d={plot.gaps} stroke="currentColor" strokeWidth="1.2" strokeDasharray="3 3" opacity=".55" fill="none" />}
  </>;
});

function TrendChart({ days, currency, onSelect }: ChartProps) {
  const { preferences } = useApp();
  const peak = useMemo(() => peakExpenseIndex(days), [days]);
  const chartRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  const [index, setIndex] = useState(days.length - 1);
  const plot = useMemo(() => trendPlot(days, width), [days, width]);
  const drag = useRef<{ id: number; left: number; width: number; x: number; y: number; initial: number; horizontal: boolean } | null>(null);
  const frame = useRef(0);
  useLayoutEffect(() => {
    const chart = chartRef.current!;
    const observer = new ResizeObserver(() => setWidth(Math.max(1, chart.clientWidth)));
    setWidth(Math.max(1, chart.clientWidth));
    observer.observe(chart);
    // Consume horizontal drags before Chromium starts a fling that swallows
    // the next tap. Vertical drags still belong to scrolling or refresh.
    const onTouchMove = (event: TouchEvent) => {
      if (event.cancelable && event.touches.length === 1 && drag.current?.horizontal) event.preventDefault();
    };
    chart.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => {
      chart.removeEventListener('touchmove', onTouchMove);
      observer.disconnect();
      cancelAnimationFrame(frame.current);
    };
  }, []);

  const begin = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    const { left, width } = event.currentTarget.getBoundingClientRect();
    drag.current = { id: event.pointerId, left, width, x: event.clientX, y: event.clientY, initial: index, horizontal: false };
    event.currentTarget.setPointerCapture(event.pointerId);
    setIndex(dayIndex(event.clientX - left, width, days.length));
  };
  const cancel = () => {
    if (drag.current) setIndex(drag.current.initial);
    drag.current = null;
    cancelAnimationFrame(frame.current);
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const track = drag.current;
    if (!track || track.id !== event.pointerId) return;
    if (!track.horizontal) {
      const dx = Math.abs(event.clientX - track.x);
      const dy = Math.abs(event.clientY - track.y);
      if (Math.max(dx, dy) < 7) return;
      if (dy > dx) return cancel();
      track.horizontal = true;
    }
    const next = dayIndex(event.clientX - track.left, track.width, days.length);
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => setIndex(next));
  };
  const end = (event: PointerEvent<HTMLDivElement>) => {
    const track = drag.current;
    if (!track || track.id !== event.pointerId) return;
    drag.current = null;
    cancelAnimationFrame(frame.current);
    setIndex(dayIndex(event.clientX - track.left, track.width, days.length));
  };
  const step = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = { ArrowLeft: index - 1, ArrowRight: index + 1, ArrowDown: index - 1, ArrowUp: index + 1, Home: 0, End: days.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setIndex(Math.max(0, Math.min(next, days.length - 1)));
  };
  const point = days[index];
  const { x, y } = plot.positions[index];
  const dateText = formatDate(point.date, point.date.slice(0, 4) !== days[days.length - 1].date.slice(0, 4));
  const value = formatMoney(point.expense, currency);
  const ticks = days.length < 3 ? days : [days[0], days[Math.floor((days.length - 1) / 2)], days[days.length - 1]];
  return <>
    <div className="ro-trend-selection">
      <button type="button" className={value.length > 12 ? 'ro-line-readout long-value' : 'ro-line-readout'} aria-label={`查看${dateText}明细，${value}`} onClick={() => onSelect(point.date)}>
        <span>{dateText}</span><strong>{value}</strong><ChevronRight size={14} />
      </button>
      {peak >= 0 && days.length > 1 && preferences.appearance !== 'classic' &&
        <button type="button" className="trend-peak" aria-pressed={index === peak}
          aria-label={`定位到支出峰值，${formatDate(days[peak].date, true)}，${formatMoney(days[peak].expense, currency)}`}
          onClick={() => setIndex(peak)}>峰值 <strong>{formatMoney(days[peak].expense, currency)}</strong></button>}
      {days.length > 31 && <div className="ro-trend-step">
        <button type="button" aria-label="前一天" disabled={index === 0} onClick={() => setIndex(index - 1)}><ChevronLeft size={16} /></button>
        <button type="button" aria-label="后一天" disabled={index === days.length - 1} onClick={() => setIndex(index + 1)}><ChevronRight size={16} /></button>
      </div>}
    </div>
    <div className="ro-trend-scrubber" role="slider" aria-label="每日净支出" ref={chartRef} tabIndex={0}
      aria-valuemin={1} aria-valuemax={days.length} aria-valuenow={index + 1} aria-valuetext={`${dateText}，${value}`}
      onPointerDown={begin} onPointerMove={move} onPointerUp={end} onPointerCancel={cancel} onKeyDown={step}>
      <svg width="100%" height={chartHeight} aria-hidden="true" focusable="false">
        <Plot plot={plot} />
        <line x1={x} x2={x} y1={plot.zero} y2={y} stroke="currentColor" strokeWidth={plot.barWidth} opacity=".55" />
        <line className="ro-trend-crosshair" x1={x} x2={x} y1="2" y2={chartHeight - 2} />
        <circle className="ro-trend-active" data-date={point.date} cx={x} cy={y} r="4.5" />
      </svg>
      <div className="ro-trend-axis" aria-hidden="true">
        {ticks.map(tick => <span key={tick.date}>{days.length > 31 ? tick.date.slice(5).replace('-', '/') : formatDate(tick.date)}</span>)}
      </div>
    </div>
  </>;
}
