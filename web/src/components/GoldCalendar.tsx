import { memo, useLayoutEffect, useMemo, useRef, type KeyboardEvent } from 'react';
import { MoveHorizontal } from 'lucide-react';
import { formatDate } from '../utils/date';
import { goldHeat, goldRate, goldRateStatus, type GoldPoint } from '../utils/goldTrend';
import { HelpBubble } from './HelpBubble';

const weekdays = ['一', '二', '三', '四', '五', '六', '日'];

function weeksIn(points: GoldPoint[]) {
  // Use civil weekdays even when the device is west of UTC.
  const offset = (new Date(points[0].date + 'T00:00:00Z').getUTCDay() + 6) % 7;
  const acrossYears = points[0].date.slice(0, 4) !== points.at(-1)!.date.slice(0, 4);
  const weeks = [];
  for (let start = -offset; start < points.length; start += 7) {
    const days = points.slice(Math.max(start, 0), start + 7);
    const first = days.find(({ date }) => date.endsWith('-01'))
      ?? (start <= 0 && Number(days[0].date.slice(8)) <= (acrossYears ? 7 : 16) ? days[0] : undefined);
    // Keep the year in view even when January has scrolled off screen.
    const label = !first ? '' : acrossYears ? first.date.slice(0, 7).replace('-', '/') : Number(first.date.slice(5, 7)) + '月';
    weeks.push({ days, offset: Math.max(0, -start), label });
  }
  return weeks;
}

type OpenDay = (date: string, anchor: HTMLButtonElement) => void;

// Moving the chart cursor only redraws the previous and current week.
const GoldWeek = memo(function GoldWeek({ week, selected, today, open, tipId }: {
  week: ReturnType<typeof weeksIn>[number];
  selected?: string;
  today: string;
  open: OpenDay;
  tipId?: string;
}) {
  return <div className="gold-week">
    <span aria-hidden>{week.label}</span>
    {week.days.map(({ date, day }, i) => {
      const label = [formatDate(date, true), date === today && '今日估值',
        !day ? '暂无持仓记录' : day.return_pct == null ? goldRateStatus(day, today) :
          (day.estimate ? '估算' : '') + goldRate(day.return_pct),
        day?.stale && day.price && '旧价', day?.trades?.length && '有交易'].filter(Boolean).join('，');
      return <button key={date} type="button" className="gold-cell" style={{ gridRow: i + week.offset + 2 }}
        tabIndex={date === selected ? 0 : -1} aria-current={date === selected ? 'date' : undefined}
        aria-label={label} aria-expanded={!!tipId && date === selected}
        aria-describedby={date === selected ? tipId : undefined} onClick={event => open(date, event.currentTarget)}>
        <span data-heat={goldHeat(day?.return_pct) ?? (day ? 'unknown' : 'missing')} />
      </button>;
    })}
  </div>;
});

function GoldLegend() {
  return <div className="gold-legend" aria-label="绿色为亏损，红色为盈利，灰色为零，斜线为缺收益率，空框为无记录">
    <span>−10%{[-6, -5, -4, -3, -2, -1].map(level => <i key={level} data-heat={level} />)}</span>
    <span><i data-heat="0" />0</span>
    <span>{[1, 2, 3, 4, 5, 6].map(level => <i key={level} data-heat={level} />)}+10%</span>
    <span><i data-heat="unknown" />缺收益率</span>
  </div>;
}

export function GoldCalendar({ points, index, today, select, open, rangeLabel, tipId }: {
  points: GoldPoint[];
  index: number;
  today: string;
  select: (i: number) => void;
  open: OpenDay;
  tipId?: string;
  rangeLabel?: string;
}) {
  const weeks = useMemo(() => weeksIn(points), [points]);
  const viewport = useRef<HTMLDivElement>(null);
  const start = points[0].date;
  const selected = points[index].date;
  useLayoutEffect(() => {
    // Hide partial month names at either edge, so a clipped “10月” never reads as “0月”.
    const root = viewport.current!;
    const months = new IntersectionObserver(entries => {
      for (const { target, intersectionRatio } of entries) {
        (target as HTMLElement).style.visibility = intersectionRatio < .98 ? 'hidden' : '';
      }
    }, { root, threshold: .98 });
    root.querySelectorAll('.gold-week > span:not(:empty)').forEach(label => months.observe(label));
    return () => months.disconnect();
  }, [weeks]);
  useLayoutEffect(() => {
    // Only scroll the calendar horizontally. The parent sheet and chart stay put.
    const element = viewport.current!;
    const week = element.querySelector<HTMLElement>('[aria-current="date"]')!.parentElement!;
    const left = week.offsetLeft;
    const right = left + week.offsetWidth;
    if (left < element.scrollLeft) element.scrollLeft = left;
    else if (right > element.scrollLeft + element.clientWidth) element.scrollLeft = right - element.clientWidth;
  }, [selected, start]);
  const step = (event: KeyboardEvent<HTMLDivElement>) => {
    const last = points.length - 1;
    const move = { ArrowUp: index - 1, ArrowDown: index + 1, ArrowLeft: index - 7,
      ArrowRight: index + 7, Home: 0, End: last }[event.key];
    if (move === undefined) return;
    event.preventDefault();
    const target = Math.min(last, Math.max(0, move));
    select(target);
    event.currentTarget.querySelectorAll('button')[target].focus({ preventScroll: true });
  };
  return <section className="gold-calendar" aria-label="收益日历">
    <div className="gold-calendar-heading">
      <h3>收益日历{rangeLabel && <span> · {rangeLabel}</span>}</h3>
      <HelpBubble label="收益日历怎么看">
        每列是一周，左右滑动看更多日期。点格子查看当天盈亏和交易，再点一下收起。
        红色表示盈利，绿色表示亏损。收益率按 0.5%、1%、2%、5%、10% 分档，达到 10% 后颜色不再加深。
        灰色是零收益，斜线格有持仓记录但缺少收益率，空框没有持仓记录。带「≈」的是按历史盈亏估算的收益率。
      </HelpBubble>
      <span className="gold-swipe-hint"><MoveHorizontal aria-hidden size={16} />左右滑动</span>
    </div>
    <div className="gold-calendar-body">
      <div className="gold-weekdays" aria-hidden><span />{weekdays.map(day => <span key={day}>{day}</span>)}</div>
      <div ref={viewport} className="gold-weeks" onKeyDown={step}>
        {weeks.map(week => {
          const active = week.days[0].date <= selected && selected <= week.days.at(-1)!.date;
          return <GoldWeek key={week.days[0].date} week={week} today={today} open={open}
            selected={active ? selected : undefined} tipId={active ? tipId : undefined} />;
        })}
      </div>
    </div>
    <GoldLegend />
  </section>;
}
