import { HelpBubble } from '../components/HelpBubble';
import { MealReport } from '../components/MealReport';
import { DatePicker } from '../components/DatePicker';
import { useEffect, useMemo, useState } from 'react';
import { DailyTrend } from '../components/DailyTrend';
import { overviewNet } from '../utils/overview';
import { BarChart3, ChevronDown, ChevronLeft, ChevronRight, List, Square, SquareCheck, WalletCards } from 'lucide-react';
import { useApp } from '../AppContext';
import { useSummary } from '../api/useSummary';
import { Button, EmptyState, Field, IconButton, InlineNotice, Sheet } from '../components/ui';
import type { RecordQuery } from '../types';
import { categoryAtLevel, categoryHierarchy, inclusiveRanking } from '../utils/categoryReport';
import { bookStartDate, formatDate, periodRange, shiftPeriod, todayISO } from '../utils/date';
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
  anchor?: string;
  custom: { start: string; end: string };
}

function describePeriod({ period, anchor = todayISO(), custom }: PeriodSelection) {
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
      return `${start.replaceAll('-', '/')} – ${end.slice(start.slice(0, 4) === end.slice(0, 4) ? 5 : 0).replaceAll('-', '/')}`;
    }
  }
}

export function ReportScreen() {
  const { book, records, accounts, navigate, connection } = useApp();
  const today = todayISO();
  const [selection, setSelection] = useState<PeriodSelection>(() => ({
    period: 'month', custom: { start: `${today.slice(0, 7)}-01`, end: today },
  }));
  const { period, anchor, custom } = selection;
  const [draft, setDraft] = useState(selection);
  const [periodOpen, setPeriodOpen] = useState(false);
  const [view, setView] = useState<'category' | 'tag' | 'account'>('category');
  const [dimensionDisplay, setDimensionDisplay] = useState<'chart' | 'list'>('chart');
  const [categoryParent, setCategoryParent] = useState<string | null>(null);
  const [includeLinked, setIncludeLinked] = useState(false);
  useEffect(() => { setCategoryParent(null); }, [book?.id]);
  const needsBookStart = period === 'all' || (periodOpen && draft.period === 'all');
  const firstDay = useMemo(() => needsBookStart && book ? bookStartDate(records, book.id, today) : undefined,
    [book, needsBookStart, records, today]);
  const appliedStart = period === 'all' ? firstDay : undefined;
  const range = useMemo(() => periodRange(period, anchor ?? today, custom, appliedStart), [anchor, custom, period, appliedStart, today]);
  const { summary, loading, error, reload } = useSummary(range.start, range.end, records, period === 'all');
  const visibleSummary = loading || error ? null : summary;
  const net = visibleSummary && overviewNet(visibleSummary.balance);
  const currency = visibleSummary?.currency || book?.currency || 'CNY';
  const netText = net ? formatMoney(net.amount, currency) : '—';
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
  const hierarchy = useMemo(() => categoryHierarchy(book?.categories || []), [book?.categories]);
  const categoryRows = useMemo<ChartRow[]>(() => {
    if (!book || !visibleSummary || view !== 'category') return [];
    if (includeLinked) return inclusiveRanking(rangeRecords, book, records, hierarchy, categoryParent);
    const grouped = new Map<string, ChartRow>();
    for (const row of visibleSummary.categories) {
      const id = categoryAtLevel(row.id, hierarchy, categoryParent);
      if (id === undefined) continue;
      const direct = id === categoryParent;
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
  }, [book, categoryParent, hierarchy, includeLinked, rangeRecords, records, view, visibleSummary]);
  const applyPeriod = (next: PeriodSelection) => {
    setSelection(next);
    setCategoryParent(null);
    setPeriodOpen(false);
  };
  const draftRange = periodRange(draft.period, draft.anchor ?? today, draft.custom, firstDay);
  const editable = draft.period === 'custom';
  const canStep = !editable && draft.period !== 'all';
  const draftError = !draftRange.start || !draftRange.end ? '请选择开始和结束日期'
    : draftRange.start > draftRange.end ? '开始日期不能晚于结束日期' : '';
  const moveDraft = (direction: number) => {
    setDraft({ ...draft, anchor: shiftPeriod(draft.period, draftRange.start, direction) });
  };
  const dataStatus = loading ? '正在更新统计' : error ? '统计暂时不可用，请重试' : '暂无可读取的统计';
  const dimensionRows = view === 'category'
    ? categoryRows
    : view === 'tag'
      ? (visibleSummary?.tags || []).map((row) => ({ id: row.name, label: row.name, amount: row.amount, count: row.count }))
      : accountRows.map((row) => ({ ...row, label: accounts.find((account) => account.id === row.id)?.name || '未指定' }));
  const viewCategory = (id: string, direct = false) => navigate('records', undefined, queryFor({
    category_id: id, categoryReport: { mode: includeLinked ? 'inclusive' : 'primary', currency, direct },
  }));
  const selectDimension = (id: string) => {
    if (view === 'category') {
      const row = categoryRows.find(item => item.id === id);
      if (row?.nested) setCategoryParent(id);
      else viewCategory(id, row?.direct);
    }
    else if (view === 'tag') navigate('records', undefined, queryFor({ tag: id }));
    else navigate('records', undefined, queryFor({ account_id: id || 'unassigned' }));
  };
  if (!book) {
    const offline = connection === 'offline';
    const checking = connection === 'checking';
    return (
      <main className="page report-page ro-report-page with-bottom-nav">
        <h1 className="report-heading">统计</h1>
        <section className="ro-card" aria-live="polite">
          <EmptyState icon={<BarChart3 size={26} />} title={offline ? '暂时无法读取统计' : checking ? '正在读取账本' : '还没有账本'}
            action={!checking && <Button onClick={() => offline ? navigate('server') : navigate('books', 'new')}>{offline ? '连接服务器' : '新建账本'}</Button>} />
        </section>
      </main>
    );
  }
  return (
    <main className="page report-page ro-report-page with-bottom-nav">
      <h1 className="report-heading">统计</h1>

      {error && <InlineNotice tone="error"><span>{error}</span><Button size="small" variant="ghost" onClick={reload}>重试</Button></InlineNotice>}

      <header className="ro-summary-heading">
        <button type="button" className="ro-period-trigger" aria-label={`选择统计时段，${describePeriod(selection)}`} aria-haspopup="dialog" onClick={() => { setDraft(selection); setPeriodOpen(true); }}>
          {describePeriod(selection)}<ChevronDown size={14} aria-hidden="true" />
        </button>
        {currency !== 'CNY' && <span>{currency}</span>}
      </header>
      <section className="overview-summary" aria-label="时段收支指标" aria-busy={loading}>
        <div className="overview-top"><span>净收入</span></div>
        <strong className={netText.length > 12 ? 'overview-net long-total' : 'overview-net'} data-tone={net?.tone}>{netText}</strong>
        <div className={`overview-split ${visibleSummary && [visibleSummary.income, visibleSummary.expense].some(amount => formatMoney(amount, currency).length > 12) ? 'overview-stacked' : ''}`}>
          <div>收入<strong className="overview-in">{visibleSummary ? formatMoney(visibleSummary.income, currency) : '—'}</strong></div>
          <div>支出<strong className="overview-out">{visibleSummary ? formatMoney(visibleSummary.expense, currency) : '—'}</strong></div>
        </div>
      </section>
      {!visibleSummary && !error && <div className="ro-card ro-data-status" role="status">{dataStatus}</div>}
      <DailyTrend key={book.id} bookId={book.id} currency={currency} today={today} />

      {visibleSummary && (visibleSummary.count === 0 ? <section className="ro-card ro-report-empty"><EmptyState icon={<BarChart3 size={27} />} title="这个时段还没有收支" action={period !== 'all' ? <Button variant="secondary" onClick={() => applyPeriod({ custom, period: 'all' })}>查看全部时间</Button> : undefined} /></section> :
      <section className="ro-dimension-card">
        <div className="ro-dimension-toolbar">
          <div className="ro-dimension-segmented" role="group" aria-label="分析维度">
            <button type="button" className={view === 'category' ? 'selected' : ''} aria-pressed={view === 'category'} onClick={() => setView('category')}>分类</button>
            <button type="button" className={view === 'tag' ? 'selected' : ''} aria-pressed={view === 'tag'} onClick={() => setView('tag')}>标签</button>
            <button type="button" className={view === 'account' ? 'selected' : ''} aria-pressed={view === 'account'} onClick={() => setView('account')}>账户</button>
          </div>
          <div className="ro-dimension-actions">
            {view === 'category' && <button type="button" className="ro-include-linked" aria-pressed={includeLinked}
              onClick={() => setIncludeLinked(value => !value)}>
              {includeLinked ? <SquareCheck size={16} aria-hidden /> : <Square size={16} aria-hidden />}含关联
            </button>}
            {view === 'category' && <HelpBubble label="含关联统计说明">关联分类计入整笔金额。各分类可能重叠，总收支不变。</HelpBubble>}
            <IconButton label={dimensionDisplay === 'chart' ? '切换为排行数值列表' : '切换为排行图表'} onClick={() => setDimensionDisplay((value) => value === 'chart' ? 'list' : 'chart')}>{dimensionDisplay === 'chart' ? <List size={17} /> : <BarChart3 size={17} />}</IconButton>
          </div>
        </div>
        <h2 className="visually-hidden">{view === 'category' ? '分类层级支出' : view === 'tag' ? '标签关联支出' : '账户支出'}</h2>
        {view === 'category' && categoryParent ? <div className="ro-category-context">
          <button type="button" className="ro-drill-back" aria-label="返回上一级分类" onClick={() => setCategoryParent(hierarchy.get(categoryParent)?.parent ?? null)}><ChevronLeft size={17} aria-hidden="true"/>{hierarchy.get(categoryParent)?.category.name || '历史分类'}</button>
          <button type="button" className="ro-category-records" onClick={() => viewCategory(categoryParent)}>查看明细<ChevronRight size={15} aria-hidden="true"/></button>
        </div> : null}
        {view === 'category' && !categoryRows.length ? (
          <section className="ro-card"><EmptyState icon={<WalletCards size={26} />}
            title={categoryParent ? '此分类在所选时段没有支出或退款' : '这个时段没有本币支出或退款'} /></section>
        ) : dimensionDisplay === 'chart' ? (
          <BarRows rows={dimensionRows} currency={currency} totalExpense={view === 'category' && includeLinked ? undefined : visibleSummary.expense} onSelect={selectDimension} />
        ) : (
          <ValueRows rows={dimensionRows} currency={currency} onSelect={selectDimension} />
        )}
      </section>)}
      {visibleSummary && <MealReport rows={rangeRecords} book={book} />}
      {visibleSummary?.other_currencies?.length ? <InlineNotice><strong>其他币种未折算</strong>{visibleSummary.other_currencies.map((item) => <div key={item.currency}>{item.currency === 'CNY' ? '人民币' : item.currency}：收入 {formatMoney(item.income, item.currency)}，支出 {formatMoney(item.expense, item.currency)}</div>)}</InlineNotice> : null}
      <Sheet open={periodOpen} onClose={() => setPeriodOpen(false)} title="选择统计时段" footer={<Button size="large" disabled={Boolean(draftError)} onClick={() => applyPeriod(draft)}>应用时段</Button>}>
        <div className="ro-period-options" role="group" aria-label="时段类型">{periods.map(item => (
          <button type="button" key={item.key} aria-pressed={draft.period === item.key} onClick={() => setDraft({ period: item.key, custom: draft.custom })}>{item.label}</button>
        ))}</div>
        <div className="ro-period-nav">
          {canStep && <IconButton label="上一时段" onClick={() => moveDraft(-1)}><ChevronLeft size={17} /></IconButton>}
          <strong aria-live="polite" className={draftError ? 'field-error' : undefined}>
            {draftError || (editable ? '自定义时段' : draft.period === 'all' ? '全部时间 · 截至今天' : describePeriod(draft))}
          </strong>
          {canStep && <IconButton label="下一时段" onClick={() => moveDraft(1)}><ChevronRight size={17} /></IconButton>}
        </div>
        <div className="ro-period-range">
          {(['start', 'end'] as const).map(key => {
            const label = key === 'start' ? '开始日期' : '结束日期';
            if (!editable) return <div key={key} className="field">
              <span className="field-label">{label}</span>
              <time dateTime={draftRange[key]}>{formatDate(draftRange[key], true)}</time>
            </div>;
            return <Field key={key} label={label}>
              <DatePicker label={label} value={draftRange[key]}
                onChange={date => setDraft({ ...draft, custom: { ...draft.custom, [key]: date } })} />
            </Field>;
          })}
        </div>
      </Sheet>
    </main>
  );
}

interface ChartRow { id: string; label: string; amount: string; count?: number; nested?: boolean; direct?: boolean }

function BarRows({ rows, currency, totalExpense, onSelect }: { rows: ChartRow[]; currency: string; totalExpense?: string; onSelect: (id: string) => void }) {
  if (!rows.length) return <EmptyState icon={<WalletCards size={26} />} title="所选时段暂无数据" />;
  const total = numericAmount(totalExpense || '0');
  const showShare = total > 0 && rows.every(row => numericAmount(row.amount) >= 0 && numericAmount(row.amount) <= total);
  const maximum = showShare ? total : Math.max(...rows.map(row => Math.abs(numericAmount(row.amount))), 1);
  return <div className="bar-list">{rows.map(row => {
    const value = numericAmount(row.amount);
    const percent = Math.abs(value) / maximum * 100;
    const share = percent > 0 && percent < .1 ? '<0.1%' : `${percent.toFixed(1)}%`;
    const amount = formatMoney(row.amount, currency);
    return (
      <button type="button" className={`bar-row${showShare ? '' : ' no-share'}${amount.length > 12 ? ' long-value' : ''}`} key={row.id} onClick={() => onSelect(row.id)}>
        <span className="bar-row-label"><strong>{row.label}</strong>{row.nested ? <ChevronRight size={15} aria-label="下级分类" /> : row.count !== undefined && <span className="visually-hidden">{row.count} 笔</span>}</span>
        <strong>{amount}</strong>
        <span className="bar-track" aria-hidden="true"><span className={value < 0 ? 'negative' : ''} style={{ width: `${percent}%` }} /></span>
        {showShare && <span className="ro-bar-percent" aria-label={`占本期净支出 ${share}`}>{share}</span>}
      </button>
    );
  })}</div>;
}

function ValueRows({ rows, currency, onSelect }: { rows: ChartRow[]; currency: string; onSelect: (id: string) => void }) {
  if (!rows.length) return <EmptyState icon={<List size={26} />} title="所选时段暂无数据" />;
  return <div className="value-list">{rows.map(row => {
    return <button type="button" className="ro-value-row" key={row.id} onClick={() => onSelect(row.id)}>
      <span><strong>{row.label}</strong>{Boolean(row.count) && <span>{row.count} 笔</span>}</span>
      <strong>{formatMoney(row.amount, currency)}</strong><ChevronRight size={19} aria-hidden="true"/>
    </button>;
  })}</div>;
}
