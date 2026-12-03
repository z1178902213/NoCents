import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { BarChart3, CalendarDays, ChartLine, ChevronDown, ChevronLeft, ChevronRight, List, WalletCards } from 'lucide-react';
import { useApp } from '../AppContext';
import { useSummary } from '../api/useSummary';
import { BottomNav } from '../components/BottomNav';
import { Button, EmptyState, Field, IconButton, InlineNotice, Sheet } from '../components/ui';
import type { Category, RecordQuery } from '../types';
import { categoryTree } from '../utils/categoryTree';
import { currentMonth, formatDate, periodRange, shiftPeriod, todayISO } from '../utils/date';
import type { PeriodKey } from '../utils/date';
import { compareAmounts, formatMoney, numericAmount, sumAmounts } from '../utils/money';
import { accountTotals, filterRecords } from '../utils/records';

const periods: { key: PeriodKey; label: string }[] = [
  { key: 'week', label: '周' },
  { key: 'month', label: '月' },
  { key: 'quarter', label: '季度' },
  { key: 'halfYear', label: '半年' },
  { key: 'year', label: '年' },
  { key: 'all', label: '全部' },
  { key: 'custom', label: '自定义' },
];

interface PeriodSelection {
  period: PeriodKey;
  anchor: string;
  custom: { start: string; end: string };
}

function describePeriod({ period, anchor, custom }: PeriodSelection) {
  const year = anchor.slice(0, 4);
  const month = Number(anchor.slice(5, 7));
  switch (period) {
    case 'month': return `${year}年${month}月`;
    case 'year': return `${year}年`;
    case 'quarter': return `${year}年 第${Math.ceil(month / 3)}季度`;
    case 'halfYear': return `${year}年${month <= 6 ? '上' : '下'}半年`;
    case 'all': return '全部时间';
    case 'custom': return `${custom.start} 至 ${custom.end}`;
    case 'week': {
      const { start, end } = periodRange('week', anchor);
      return `${start!.replaceAll('-', '/')} – ${end!.slice(start!.slice(0, 4) === end!.slice(0, 4) ? 5 : 0).replaceAll('-', '/')}`;
    }
  }
}

export function ReportScreen() {
  const { book, records, accounts, navigate, preferences, connection } = useApp();
  const [selection, setSelection] = useState<PeriodSelection>(() => ({
    period: 'month', anchor: preferences.demoMode ? '2026-11-18' : todayISO(),
    custom: { start: `${currentMonth()}-01`, end: todayISO() },
  }));
  const { period, anchor, custom } = selection;
  const [draft, setDraft] = useState(selection);
  const [periodOpen, setPeriodOpen] = useState(false);
  const [view, setView] = useState<'category' | 'tag' | 'account'>('category');
  const [trendDisplay, setTrendDisplay] = useState<'chart' | 'list'>('chart');
  const [dimensionDisplay, setDimensionDisplay] = useState<'chart' | 'list'>('chart');
  const [categoryParent, setCategoryParent] = useState<string | null>(null);
  const range = useMemo(() => periodRange(period, anchor, custom), [anchor, custom, period]);
  const { summary, loading, error, reload } = useSummary(range.start, range.end, records);
  const visibleSummary = loading || error ? null : summary;
  const currency = visibleSummary?.currency || book?.currency || 'CNY';
  const queryFor = (extra: Partial<RecordQuery>): Partial<RecordQuery> => ({ start: range.start, end: range.end, ...extra });
  const rangeRecords = useMemo(() => filterRecords(records, book?.id || '', range, book?.categories || []).filter(record => record.currency === currency), [book, currency, range, records]);
  const accountRows = useMemo(() => {
    const rows = accountTotals(rangeRecords, book?.id || '');
    const known = new Set(rows.map((row) => row.id));
    const unassigned = rangeRecords.filter((record) => (record.type === 'expense' || record.type === 'refund') && (!record.account_id || !known.has(record.account_id)));
    if (unassigned.length) {
      const amount = sumAmounts(unassigned.map((record) => record.type === 'refund' ? `-${record.amount}` : record.amount));
      rows.push({ id: '', amount, count: unassigned.length });
    }
    return rows.sort((a, b) => compareAmounts(b.amount, a.amount));
  }, [book?.id, rangeRecords]);
  const hierarchy = useMemo(() => {
    const nodes = new Map<string, { category: Category; parent: string | null }>();
    const ancestors: string[] = [];
    for (const { category, depth } of categoryTree(book?.categories || []).rows) {
      nodes.set(category.id, { category, parent: depth ? ancestors[depth - 1] : null });
      ancestors[depth] = category.id;
    }
    return nodes;
  }, [book?.categories]);
  const categoryRows = useMemo(() => {
    const grouped = new Map<string, ChartRow>();
    for (const row of visibleSummary?.categories || []) {
      let id = row.id;
      let parent = hierarchy.get(id)?.parent ?? null;
      const direct = categoryParent !== null && id === categoryParent;
      while (!direct && parent !== null && parent !== categoryParent) {
        id = parent;
        parent = hierarchy.get(id)?.parent ?? null;
      }
      if (!direct && parent !== categoryParent) continue;
      const previous = grouped.get(id);
      const nested = id !== row.id || previous?.nested;
      grouped.set(id, {
        id, label: direct ? '直接归入本级' : hierarchy.get(id)?.category.name || row.name,
        amount: sumAmounts([previous?.amount, row.amount]),
        count: nested ? undefined : row.count,
        direct, nested,
      });
    }
    return [...grouped.values()].sort((a, b) => compareAmounts(b.amount, a.amount));
  }, [hierarchy, categoryParent, visibleSummary]);
  const applyPeriod = (next: PeriodSelection) => {
    setSelection(next);
    setCategoryParent(null);
    setPeriodOpen(false);
  };
  const validDraft = draft.period !== 'custom' || Boolean(draft.custom.start && draft.custom.end && draft.custom.start <= draft.custom.end);
  const moveDraft = (direction: number) => {
    const start = periodRange(draft.period, draft.anchor).start || draft.anchor;
    setDraft({ ...draft, anchor: shiftPeriod(draft.period, start, direction) });
  };
  const dataStatus = loading ? '正在更新统计' : error ? '统计暂时不可用，请重试' : '暂无可读取的统计';
  const dimensionRows = view === 'category'
    ? categoryRows
    : view === 'tag'
      ? (visibleSummary?.tags || []).map((row) => ({ id: row.name, label: row.name, amount: row.amount, count: row.count }))
      : accountRows.map((row) => ({ ...row, label: accounts.find((account) => account.id === row.id)?.name || '未指定' }));
  const selectDimension = (id: string) => {
    if (view === 'category') {
      if (categoryRows.find(row => row.id === id)?.nested) setCategoryParent(id);
      else navigate('records', undefined, queryFor({ category_id: id }));
    }
    else if (view === 'tag') navigate('records', undefined, queryFor({ tag: id }));
    else navigate('records', undefined, queryFor({ account_id: id || 'unassigned' }));
  };
  if (!book) {
    const offline = connection === 'offline';
    const checking = connection === 'checking';
    return (
      <main className="page report-page ro-report-page with-bottom-nav">
        <h1 className="visually-hidden">收支分析</h1>
        <section className="ro-card" aria-live="polite">
          <EmptyState icon={<BarChart3 size={26} />} title={offline ? '暂时无法读取统计' : checking ? '正在读取账本' : '还没有账本'}
            action={!checking && <Button onClick={() => offline ? navigate('server') : navigate('books', 'new')}>{offline ? '连接服务器' : '新建账本'}</Button>}>
            {offline ? '连接账本服务器后即可查看收支分析。' : !checking && '建立账本并记录收支后，这里就会显示统计。'}
          </EmptyState>
        </section>
        <BottomNav current="report" />
      </main>
    );
  }
  return (
    <main className="page report-page ro-report-page with-bottom-nav">
      <h1 className="visually-hidden">收支分析</h1>

      {error && <InlineNotice tone="error"><span>{error}</span><Button size="small" variant="ghost" onClick={reload}>重试</Button></InlineNotice>}

      <section className="ro-card ro-summary-card" aria-label="时段收支指标" aria-busy={loading}>
        <header className="ro-summary-heading">
          <button type="button" className="ro-period-trigger" aria-label={`选择统计时段，${describePeriod(selection)}`} aria-haspopup="dialog" onClick={() => { setDraft(selection); setPeriodOpen(true); }}>
            <CalendarDays size={19} aria-hidden="true" />{describePeriod(selection)}<ChevronDown size={16} aria-hidden="true" />
          </button>
          <span>{currency}</span>
        </header>
        <div><span>支出</span><strong>{visibleSummary ? formatMoney(visibleSummary.expense, currency) : '—'}</strong></div>
        <div><span>收入</span><strong>{visibleSummary ? formatMoney(visibleSummary.income, currency) : '—'}</strong></div>
        <div><span>结余</span><strong>{visibleSummary ? formatMoney(visibleSummary.balance, currency) : '—'}</strong></div>
      </section>

      {!visibleSummary && !error && <div className="ro-card ro-data-status" role="status">{dataStatus}</div>}
      {visibleSummary && (visibleSummary.count === 0 ? <section className="ro-card ro-report-empty"><EmptyState icon={<BarChart3 size={27} />} title="这个时段还没有收支" action={period !== 'all' ? <Button variant="secondary" onClick={() => applyPeriod({ ...selection, period: 'all' })}>查看全部时间</Button> : undefined}>有记录后，可以在这里查看每日支出和分类排行。</EmptyState></section> : <>
      <section className="ro-card ro-trend-card">
        <div className="ro-card-heading">
          <h2>每日支出趋势</h2>
          <button type="button" className="ro-chart-toggle" aria-label={trendDisplay === 'chart' ? '切换为每日数值列表' : '切换为每日折线图'} onClick={() => setTrendDisplay(value => value === 'chart' ? 'list' : 'chart')}>{trendDisplay === 'chart' ? <List size={16} /> : <ChartLine size={16} />}{trendDisplay === 'chart' ? '列表' : '折线'}</button>
        </div>
        {visibleSummary.trend.length ? trendDisplay === 'chart' ? (
          <TrendChart points={visibleSummary.trend} currency={currency} onSelect={(date) => navigate('records', undefined, { start: date, end: date })} />
        ) : (
          <ValueRows rows={visibleSummary.trend.map((point) => ({ id: point.date, label: formatDate(point.date, true), amount: point.expense, count: 0 }))} currency={currency} onSelect={(date) => navigate('records', undefined, { start: date, end: date })} />
        ) : <EmptyState icon={<BarChart3 size={26} />} title="所选时段暂无支出趋势" />}
      </section>

      <section className="ro-card ro-dimension-card">
        <div className="ro-dimension-toolbar">
          <div className="ro-dimension-segmented" role="group" aria-label="分析维度">
            <button type="button" className={view === 'category' ? 'selected' : ''} aria-pressed={view === 'category'} onClick={() => setView('category')}>分类层级</button>
            <button type="button" className={view === 'tag' ? 'selected' : ''} aria-pressed={view === 'tag'} onClick={() => setView('tag')}>标签关联</button>
            <button type="button" className={view === 'account' ? 'selected' : ''} aria-pressed={view === 'account'} onClick={() => setView('account')}>账户支出</button>
          </div>
          <div className="ro-dimension-actions">
            <IconButton label={dimensionDisplay === 'chart' ? '切换为排行数值列表' : '切换为排行图表'} onClick={() => setDimensionDisplay((value) => value === 'chart' ? 'list' : 'chart')}>{dimensionDisplay === 'chart' ? <List size={21} /> : <BarChart3 size={21} />}</IconButton>
          </div>
        </div>
        <h2 className="visually-hidden">{view === 'category' ? '分类层级支出' : view === 'tag' ? '标签关联支出' : '账户支出'}</h2>
        {view === 'category' && categoryParent ? <div className="ro-category-context">
          <button type="button" className="ro-drill-back" aria-label="返回上一级分类" onClick={() => setCategoryParent(hierarchy.get(categoryParent)?.parent ?? null)}><ChevronLeft size={17} aria-hidden="true"/>{hierarchy.get(categoryParent)?.category.name}</button>
          <button type="button" className="ro-category-records" onClick={() => navigate('records', undefined, queryFor({ category_id: categoryParent }))}>查看明细<ChevronRight size={15} aria-hidden="true"/></button>
        </div> : <p className="ro-dimension-caption">{view === 'tag' ? '一笔支出可对应多个标签' : `${visibleSummary.count} 笔账目`}</p>}
        {dimensionDisplay === 'chart' ? (
          <BarRows rows={dimensionRows} currency={currency} totalExpense={visibleSummary.expense} onSelect={selectDimension} />
        ) : (
          <ValueRows rows={dimensionRows} currency={currency} onSelect={selectDimension} />
        )}
      </section>
      </>)}
      {visibleSummary?.other_currencies?.length ? <InlineNotice><strong>其他币种未折算</strong>{visibleSummary.other_currencies.map((item) => <div key={item.currency}>{item.currency}：收入 {formatMoney(item.income, item.currency)}，支出 {formatMoney(item.expense, item.currency)}</div>)}</InlineNotice> : null}
      <BottomNav current="report" />
      <Sheet open={periodOpen} onClose={() => setPeriodOpen(false)} title="选择统计时段" footer={<Button size="large" disabled={!validDraft} onClick={() => applyPeriod(draft)}>应用时段</Button>}>
        <div className="ro-period-options" role="group" aria-label="时段类型">{periods.map(item => (
          <button type="button" key={item.key} aria-pressed={draft.period === item.key} onClick={() => setDraft({ ...draft, period: item.key })}>{item.label}</button>
        ))}</div>
        {draft.period === 'custom' ? <>
          <Field label="开始日期"><input type="date" value={draft.custom.start} onChange={event => setDraft({ ...draft, custom: { ...draft.custom, start: event.target.value } })} /></Field>
          <Field label="结束日期"><input type="date" value={draft.custom.end} onChange={event => setDraft({ ...draft, custom: { ...draft.custom, end: event.target.value } })} /></Field>
          {draft.custom.start && draft.custom.end && !validDraft && <p className="form-error" role="alert">开始日期不能晚于结束日期</p>}
        </> : draft.period !== 'all' && <>
          <div className="ro-period-nav">
            <IconButton label="上一时段" onClick={() => moveDraft(-1)}><ChevronLeft size={21} /></IconButton>
            <strong>{describePeriod(draft)}</strong>
            <IconButton label="下一时段" onClick={() => moveDraft(1)}><ChevronRight size={21} /></IconButton>
          </div>
          <Field label="所在日期"><input type="date" value={draft.anchor} onChange={event => { if (event.target.value) setDraft({ ...draft, anchor: event.target.value }); }} /></Field>
        </>}
      </Sheet>
    </main>
  );
}

interface ChartRow { id: string; label: string; amount: string; count?: number; nested?: boolean; direct?: boolean }

function BarRows({ rows, currency, totalExpense, onSelect }: { rows: ChartRow[]; currency: string; totalExpense: string; onSelect: (id: string) => void }) {
  if (!rows.length) return <EmptyState icon={<WalletCards size={26} />} title="所选时段暂无数据" />;
  const total = numericAmount(totalExpense);
  const showShare = total > 0 && rows.every(row => numericAmount(row.amount) >= 0 && numericAmount(row.amount) <= total);
  const maximum = showShare ? total : Math.max(...rows.map(row => Math.abs(numericAmount(row.amount))), 1);
  return <div className="bar-list">{rows.map(row => {
    const value = numericAmount(row.amount);
    const percent = Math.abs(value) / maximum * 100;
    const share = percent > 0 && percent < 1 ? '<1%' : `${Math.round(percent)}%`;
    const Row = row.direct ? 'div' : 'button';
    return (
      <Row className="bar-row" key={row.id} {...(!row.direct && { type: 'button' as const, onClick: () => onSelect(row.id) })}>
        <span className="bar-row-label"><strong>{row.label}</strong>{row.nested ? <ChevronRight size={15} aria-label="下级分类" /> : row.count !== undefined && <span>{row.count} 笔</span>}</span>
        <strong>{formatMoney(row.amount, currency)}</strong>
        <span className="bar-track" aria-hidden="true"><span className={value < 0 ? 'negative' : ''} style={{ width: `${percent}%` }} /></span>
        {showShare && <span className="ro-bar-percent" aria-label={`占本期净支出 ${share}`}>{share}</span>}
      </Row>
    );
  })}</div>;
}

function ValueRows({ rows, currency, onSelect }: { rows: ChartRow[]; currency: string; onSelect: (id: string) => void }) {
  if (!rows.length) return <EmptyState icon={<List size={26} />} title="所选时段暂无数据" />;
  return <div className="value-list">{rows.map(row => {
    const Row = row.direct ? 'div' : 'button';
    return <Row className="ro-value-row" key={row.id} {...(!row.direct && { type: 'button' as const, onClick: () => onSelect(row.id) })}>
      <span><strong>{row.label}</strong>{Boolean(row.count) && <span>{row.count} 笔</span>}</span>
      <strong>{formatMoney(row.amount, currency)}</strong>{!row.direct && <ChevronRight size={19} aria-hidden="true"/>}
    </Row>;
  })}</div>;
}

const dayMilliseconds = 86_400_000;
const axisNumber = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 });
const smallAxisNumber = new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 2 });
function axisText(value: number) {
  return Math.abs(value) < .1 ? smallAxisNumber.format(value) : axisNumber.format(value);
}
type TrendPoint = { date: string; income: string; expense: string };

function TrendChart({ points, currency, onSelect }: { points: TrendPoint[]; currency: string; onSelect: (date: string) => void }) {
  const chartRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  const [selectedDate, setSelectedDate] = useState('');
  const chartId = useId();
  const series = useMemo(() => points.map(point => ({
    ...point, day: Date.parse(`${point.date}T00:00:00Z`) / dayMilliseconds, value: numericAmount(point.expense),
  })).sort((a, b) => a.day - b.day), [points]);
  useLayoutEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const measure = () => setWidth(Math.max(1, chart.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(chart);
    return () => observer.disconnect();
  }, []);
  const found = series.findIndex(point => point.date === selectedDate);
  const selected = found === -1 ? series.length - 1 : found;
  const first = series[0];
  const last = series[series.length - 1];
  const point = series[selected];
  const height = 145, top = 12, bottom = 112;
  const { left, right, x, y, axisLabels, dates, paths, gapPath } = useMemo(() => {
    let minimum = 0, maximum = 0;
    for (const row of series) {
      minimum = Math.min(minimum, row.value);
      maximum = Math.max(maximum, row.value);
    }
    const axisLabels = [...new Set([maximum, 0, minimum])];
    const left = Math.max(26, ...axisLabels.map(value => axisText(value).length * 7 + 8));
    const right = Math.max(left + 1, width - 8);
    const x = (day: number) => last.day === first.day ? (left + right) / 2 : left + (day - first.day) / (last.day - first.day) * (right - left);
    const y = (value: number) => maximum === minimum ? (top + bottom) / 2 : bottom - (value - minimum) / (maximum - minimum) * (bottom - top);
    const dates = [...new Set([first.day, Math.round((first.day + last.day) / 2), last.day])];
    const runs: { startX: number; endX: number; positions: string[] }[] = [];
    const gaps: string[] = [];
    for (let i = 0; i < series.length; i++) {
      const row = series[i];
      const currentX = x(row.day);
      const position = `${currentX},${y(row.value)}`;
      const previous = series[i - 1];
      if (!previous || row.day - previous.day > 1) {
        if (previous) gaps.push(`M${x(previous.day)},${y(previous.value)} L${position}`);
        runs.push({ startX: currentX, endX: currentX, positions: [] });
      }
      const run = runs[runs.length - 1];
      run.positions.push(position);
      run.endX = currentX;
    }
    const paths = runs.filter(run => run.positions.length > 1).map(run => {
      const line = `M${run.positions.join(' L')}`;
      return { line, area: `${line} L${run.endX},${y(0)} L${run.startX},${y(0)} Z` };
    });
    return { left, right, x, y, axisLabels, dates, paths, gapPath: gaps.join(' ') };
  }, [first.day, last.day, series, width]);
  const selectAt = (event: PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const pointerX = (event.clientX - bounds.left) * width / bounds.width;
    const targetDay = first.day + (pointerX - left) / (right - left) * (last.day - first.day);
    let low = 0, high = series.length - 1;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (series[mid].day < targetDay) low = mid + 1;
      else high = mid;
    }
    const nearest = low > 0 && targetDay - series[low - 1].day < series[low].day - targetDay ? low - 1 : low;
    setSelectedDate(series[nearest].date);
  };
  const step = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = { ArrowLeft: selected - 1, ArrowRight: selected + 1, ArrowDown: selected - 1, ArrowUp: selected + 1, Home: 0, End: series.length - 1 }[event.key];
    if (index === undefined) return;
    event.preventDefault();
    setSelectedDate(series[Math.min(series.length - 1, Math.max(0, index))].date);
  };
  const dateText = formatDate(point.date, true);
  const valueText = formatMoney(point.expense, currency);
  return (
    <div className="ro-line-chart">
      <div className="ro-line-readout">
        <div><span>{dateText}</span><strong>{valueText}</strong></div>
        <button type="button" aria-label={`查看${dateText}明细`} onClick={() => onSelect(point.date)}>当日明细<ChevronRight size={15} aria-hidden="true" /></button>
      </div>
      <div ref={chartRef} className="ro-trend-scrubber" role="slider" tabIndex={0} aria-label="每日净支出"
        aria-describedby={`${chartId}-hint`} aria-valuemin={1} aria-valuemax={series.length} aria-valuenow={selected + 1} aria-valuetext={`${dateText}，${valueText}`}
        onKeyDown={step} onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return;
          event.currentTarget.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
          selectAt(event);
        }}
        onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) selectAt(event); }}
        onPointerUp={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) { selectAt(event); event.currentTarget.releasePointerCapture(event.pointerId); } }}>
        <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} aria-hidden="true" focusable="false">
          <defs><linearGradient id={chartId} x1="0" x2="0" y1="0" y2="1"><stop stopColor="currentColor" stopOpacity=".11" /><stop offset="1" stopColor="currentColor" stopOpacity=".015" /></linearGradient></defs>
          {axisLabels.map(value => <g key={value}>
            <line className={value === 0 ? 'ro-trend-zero' : 'ro-trend-grid'} x1={left} x2={right} y1={y(value)} y2={y(value)} />
            {(value === 0 || Math.abs(y(value) - y(0)) >= 16) && <text x={left - 6} y={y(value)} textAnchor="end" dominantBaseline="middle">{axisText(value)}</text>}
          </g>)}
          {paths.map((path, index) => <g key={index}>
            <path d={path.area} fill={`url(#${chartId})`} /><path className="ro-trend-line" d={path.line} />
          </g>)}
          {gapPath && <path className="ro-trend-gap" d={gapPath} />}
          {series.length <= 40 && series.map(row => <circle key={row.date} className="ro-trend-point" data-date={row.date} cx={x(row.day)} cy={y(row.value)} r="2.7" />)}
          <line className="ro-trend-crosshair" x1={x(point.day)} x2={x(point.day)} y1={top} y2={bottom} />
          <circle className="ro-trend-active" data-date={point.date} cx={x(point.day)} cy={y(point.value)} r="5.5" />
          {dates.map((day, i) => {
            const iso = new Date(day * dayMilliseconds).toISOString().slice(0, 10);
            const label = last.day - first.day > 365 ? iso.slice(0, 7) : iso.slice(5);
            return <text key={day} x={x(day)} y={height - 7} textAnchor={dates.length === 1 ? 'middle' : i === 0 ? 'start' : i === dates.length - 1 ? 'end' : 'middle'}>{label.replace('-', '/')}</text>;
          })}
        </svg>
      </div>
      <p className="ro-trend-hint" id={`${chartId}-hint`}>滑动查看日期<span className="visually-hidden">，也可使用左右方向键</span>{gapPath && ' · 虚线跨越无记录日期'}</p>
    </div>
  );
}
