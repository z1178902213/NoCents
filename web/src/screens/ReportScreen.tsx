import { useMemo, useState } from 'react';
import { BarChart3, ChevronLeft, ChevronRight, List, WalletCards } from 'lucide-react';
import { useApp } from '../AppContext';
import { useSummary } from '../api/useSummary';
import { BottomNav } from '../components/BottomNav';
import { Button, EmptyState, Field, IconButton, InlineNotice, Sheet, TopBar } from '../components/ui';
import type { CategorySummary, RecordQuery } from '../types';
import { currentMonth, formatDate, periodRange, shiftPeriod, todayISO } from '../utils/date';
import type { PeriodKey } from '../utils/date';
import { compareAmounts, formatMoney, numericAmount, sumAmounts } from '../utils/money';
import { accountTotals, filterRecords } from '../utils/records';

const periods: { key: PeriodKey; label: string }[] = [
  { key: 'week', label: '周' },
  { key: 'month', label: '月' },
  { key: 'quarter', label: '季' },
  { key: 'halfYear', label: '半年' },
  { key: 'year', label: '年' },
  { key: 'all', label: '全部' },
  { key: 'custom', label: '自选' },
];

export function ReportScreen() {
  const { book, records, accounts, navigate, preferences } = useApp();
  const [period, setPeriod] = useState<PeriodKey>('month');
  const [anchor, setAnchor] = useState(preferences.demoMode ? '2026-11-18' : todayISO());
  const [custom, setCustom] = useState({ start: `${currentMonth()}-01`, end: todayISO() });
  const [customOpen, setCustomOpen] = useState(false);
  const [view, setView] = useState<'category' | 'tag' | 'account'>('category');
  const [display, setDisplay] = useState<'chart' | 'list'>('chart');
  const [categoryParent, setCategoryParent] = useState<string | null>(null);
  const range = useMemo(() => periodRange(period, anchor, custom), [anchor, custom, period]);
  const { summary, loading, error, reload } = useSummary(range.start, range.end, records);
  const currency = summary?.currency || book?.currency || 'CNY';
  const queryFor = (extra: Partial<RecordQuery>): Partial<RecordQuery> => ({ start: range.start, end: range.end, ...extra });
  const rangeRecords = useMemo(() => filterRecords(records, book?.id || '', range, book?.categories || []), [book, range, records]);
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
  const categoryRows = useMemo(() => {
    if (!summary || !book) return [] as CategorySummary[];
    if (categoryParent) return summary.categories.filter((row) => book.categories.find((category) => category.id === row.id)?.parent_id === categoryParent);
    const grouped = new Map<string, CategorySummary>();
    for (const row of summary.categories) {
      const category = book.categories.find((item) => item.id === row.id);
      const root = category?.parent_id ? book.categories.find((item) => item.id === category.parent_id) : category;
      const id = root?.id || row.id;
      const previous = grouped.get(id);
      grouped.set(id, {
        id,
        name: root?.name || row.name,
        amount: sumAmounts([previous?.amount || '0', row.amount]),
        count: (previous?.count || 0) + row.count,
      });
    }
    return [...grouped.values()];
  }, [book, categoryParent, summary]);
  const sortedCategoryRows = [...categoryRows].sort((a, b) => compareAmounts(b.amount, a.amount));
  const hasChildren = (id: string) => Boolean(book?.categories.some((category) => category.parent_id === id));
  const selectPeriod = (key: PeriodKey) => {
    if (key === 'custom') setCustomOpen(true);
    setPeriod(key);
    setCategoryParent(null);
  };
  const periodLabel = period === 'all' ? '全部时间' : period === 'custom' ? `${range.start || '开始'} 至 ${range.end || '结束'}` : `${anchor.slice(0, 4)}年${period === 'year' ? '' : `${Number(anchor.slice(5, 7))}月`}`;
  return (
    <main className="page report-page with-bottom-nav">
      <TopBar title="分析" action={<span className="header-book-name">{book?.name || '未选择账本'}</span>} />
      <div className="period-scroll" role="group" aria-label="统计时段">
        {periods.map((item) => <button type="button" key={item.key} className={period === item.key ? 'selected' : ''} aria-pressed={period === item.key} onClick={() => selectPeriod(item.key)}>{item.label}</button>)}
      </div>
      <div className="report-period-nav">
        <IconButton label="上一时段" disabled={period === 'all' || period === 'custom'} onClick={() => setAnchor((value) => shiftPeriod(period, value, -1))}><ChevronLeft size={21} /></IconButton>
        <strong>{periodLabel}</strong>
        <IconButton label="下一时段" disabled={period === 'all' || period === 'custom'} onClick={() => setAnchor((value) => shiftPeriod(period, value, 1))}><ChevronRight size={21} /></IconButton>
      </div>
      <section className="card report-summary">
        <div><span>时段收入</span><strong className="summary-income">{formatMoney(summary?.income || '0', currency)}</strong></div>
        <div><span>时段支出</span><strong className="summary-expense">{formatMoney(summary?.expense || '0', currency)}</strong></div>
        <div className="report-balance"><span>收支结余</span><strong>{formatMoney(summary?.balance || '0', currency)}</strong></div>
      </section>
      {error && <InlineNotice tone="error"><span>{error}</span><Button size="small" variant="ghost" onClick={reload}>重试</Button></InlineNotice>}
      <div className="report-view-toolbar">
        <div className="segmented" role="group" aria-label="分析维度">
          <button type="button" className={view === 'category' ? 'selected' : ''} onClick={() => setView('category')}>分类</button>
          <button type="button" className={view === 'tag' ? 'selected' : ''} onClick={() => setView('tag')}>标签</button>
          <button type="button" className={view === 'account' ? 'selected' : ''} onClick={() => setView('account')}>账户</button>
        </div>
        <IconButton label={display === 'chart' ? '切换为数值列表' : '切换为图表'} onClick={() => setDisplay((value) => value === 'chart' ? 'list' : 'chart')}>{display === 'chart' ? <List size={21} /> : <BarChart3 size={21} />}</IconButton>
      </div>

      <section className="card analysis-section">
        <div className="section-heading"><h2>{view === 'category' ? '支出分类' : view === 'tag' ? '标签关联支出' : '账户支出'}</h2><span>{view === 'tag' ? '标签可重叠' : `${summary?.count || 0} 笔账目`}</span></div>
        {view === 'category' && categoryParent && <button type="button" className="text-button drill-back" onClick={() => setCategoryParent(null)}><ChevronLeft size={18} />返回全部分类</button>}
        {view === 'category' && (display === 'chart' ? (
          <BarRows rows={sortedCategoryRows.map((row) => ({ id: row.id, label: row.name, amount: row.amount, count: row.count }))} currency={currency} onSelect={(id) => hasChildren(id) && !categoryParent ? setCategoryParent(id) : navigate('records', undefined, queryFor({ category_id: id }))} />
        ) : (
          <ValueRows rows={sortedCategoryRows.map((row) => ({ id: row.id, label: row.name, amount: row.amount, count: row.count }))} currency={currency} onSelect={(id) => hasChildren(id) && !categoryParent ? setCategoryParent(id) : navigate('records', undefined, queryFor({ category_id: id }))} />
        ))}
        {view === 'tag' && (display === 'chart' ? (
          <BarRows rows={(summary?.tags || []).map((row) => ({ id: row.name, label: row.name, amount: row.amount, count: row.count }))} currency={currency} onSelect={(tag) => navigate('records', undefined, queryFor({ tag }))} />
        ) : (
          <ValueRows rows={(summary?.tags || []).map((row) => ({ id: row.name, label: row.name, amount: row.amount, count: row.count }))} currency={currency} onSelect={(tag) => navigate('records', undefined, queryFor({ tag }))} />
        ))}
        {view === 'account' && (display === 'chart' ? (
          <BarRows rows={accountRows.map((row) => ({ ...row, label: accounts.find((account) => account.id === row.id)?.name || '未指定' }))} currency={currency} onSelect={(id) => navigate('records', undefined, queryFor({ account_id: id || 'unassigned' }))} />
        ) : (
          <ValueRows rows={accountRows.map((row) => ({ ...row, label: accounts.find((account) => account.id === row.id)?.name || '未指定' }))} currency={currency} onSelect={(id) => navigate('records', undefined, queryFor({ account_id: id || 'unassigned' }))} />
        ))}
        {loading && <div className="chart-loading">正在更新统计</div>}
      </section>

      <section className="card analysis-section trend-section">
        <div className="section-heading"><h2>支出趋势</h2><span>点击日期查看明细</span></div>
        {summary?.trend.length ? display === 'chart' ? <TrendChart points={summary.trend} currency={currency} onSelect={(date) => navigate('records', undefined, { start: date, end: date, type: 'expense' })} /> : <ValueRows rows={summary.trend.map((point) => ({ id: point.date, label: formatDate(point.date, true), amount: point.expense, count: 0 }))} currency={currency} onSelect={(date) => navigate('records', undefined, { start: date, end: date })} /> : <EmptyState icon={<BarChart3 size={26} />} title="所选时段暂无支出趋势" />}
      </section>
      {summary?.other_currencies?.length ? <InlineNotice><strong>其他币种未折算</strong>{summary.other_currencies.map((item) => <div key={item.currency}>{item.currency}：收入 {item.income}，支出 {item.expense}</div>)}</InlineNotice> : null}
      <BottomNav current="report" />
      <Sheet open={customOpen} onClose={() => setCustomOpen(false)} title="自选日期" footer={<Button size="large" onClick={() => { if (custom.start && custom.end && custom.start <= custom.end) setCustomOpen(false); }}>应用日期</Button>}>
        <Field label="开始日期"><input type="date" value={custom.start} onChange={(event) => setCustom((previous) => ({ ...previous, start: event.target.value }))} /></Field>
        <Field label="结束日期"><input type="date" value={custom.end} onChange={(event) => setCustom((previous) => ({ ...previous, end: event.target.value }))} /></Field>
        {custom.start && custom.end && custom.start > custom.end && <p className="form-error">开始日期不能晚于结束日期</p>}
      </Sheet>
    </main>
  );
}

interface ChartRow { id: string; label: string; amount: string; count: number }

function BarRows({ rows, currency, onSelect }: { rows: ChartRow[]; currency: string; onSelect: (id: string) => void }) {
  if (!rows.length) return <EmptyState icon={<WalletCards size={26} />} title="所选时段暂无数据" />;
  const max = Math.max(...rows.map((row) => Math.abs(numericAmount(row.amount))), 1);
  return <div className="bar-list">{rows.map((row) => <button type="button" className="bar-row" key={row.id} onClick={() => onSelect(row.id)}><span className="bar-row-label"><strong>{row.label}</strong><span>{row.count} 笔</span></span><span className="bar-track"><span className={numericAmount(row.amount) < 0 ? 'negative' : ''} style={{ width: `${Math.max(2, Math.abs(numericAmount(row.amount)) / max * 100)}%` }} /></span><strong>{formatMoney(row.amount, currency)}</strong></button>)}</div>;
}

function ValueRows({ rows, currency, onSelect }: { rows: ChartRow[]; currency: string; onSelect: (id: string) => void }) {
  if (!rows.length) return <EmptyState icon={<List size={26} />} title="所选时段暂无数据" />;
  return <div className="value-list">{rows.map((row) => <button type="button" key={row.id} onClick={() => onSelect(row.id)}><span><strong>{row.label}</strong>{row.count > 0 && <span>{row.count} 笔</span>}</span><strong>{formatMoney(row.amount, currency)}</strong><ChevronRight size={19} /></button>)}</div>;
}

function TrendChart({ points, currency, onSelect }: { points: { date: string; income: string; expense: string }[]; currency: string; onSelect: (date: string) => void }) {
  const width = Math.max(600, points.length * 52);
  const values = points.map((point) => numericAmount(point.expense));
  const maximum = Math.max(0, ...values);
  const minimum = Math.min(0, ...values);
  const spread = maximum - minimum || 1;
  const x = (index: number) => points.length === 1 ? width / 2 : 34 + index * ((width - 68) / (points.length - 1));
  const y = (value: number) => 28 + (maximum - value) / spread * 132;
  const path = points.map((point, index) => `${index ? 'L' : 'M'} ${x(index)} ${y(numericAmount(point.expense))}`).join(' ');
  return (
    <div className="trend-scroll">
      <svg className="trend-chart" width={width} height="226" viewBox={`0 0 ${width} 226`} role="img" aria-label="支出趋势图">
        <line x1="28" x2={width - 28} y1={y(0)} y2={y(0)} className="trend-axis" />
        <path d={path} className="trend-line" />
        {points.map((point, index) => (
          <g key={point.date} className="trend-point" role="button" tabIndex={0} aria-label={`${formatDate(point.date)}支出${formatMoney(point.expense, currency)}`} onClick={() => onSelect(point.date)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') onSelect(point.date); }}>
            <circle cx={x(index)} cy={y(numericAmount(point.expense))} r="16" className="trend-hit" />
            <circle cx={x(index)} cy={y(numericAmount(point.expense))} r="5" className="trend-dot" />
            {(points.length <= 12 || index % Math.ceil(points.length / 12) === 0) && <text x={x(index)} y="204" textAnchor="middle">{formatDate(point.date)}</text>}
          </g>
        ))}
      </svg>
    </div>
  );
}
