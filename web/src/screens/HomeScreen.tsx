import { MonthGrid } from '../components/DatePicker';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronDown, ChevronRight, CloudOff, ImagePlus, LoaderCircle, PenLine, Plus } from 'lucide-react';
import { useApp } from '../AppContext';
import { useSummary } from '../api/useSummary';
import { createReceiptPicker } from '../api/native';
import { BookSwitcher } from '../components/BookSwitcher';
import { CancelRecognitionSheet } from '../components/CancelRecognitionSheet';
import { RecordFormSheet } from '../components/RecordForm';
import { RecordRow } from '../components/Records';
import { OverviewSearch } from '../components/OverviewSearch';
import { Button, InlineNotice, Sheet } from '../components/ui';
import { formatMonth, monthRange, todayISO } from '../utils/date';
import { dayOverview, recentWeek, watchLocalDay } from '../utils/todayOverview';
import { formatMoney, numericAmount } from '../utils/money';
import { accountTotal, overviewBudget, overviewNet, pendingRecognitions } from '../utils/overview';
import { canCancelRecognition } from '../utils/recognitionStatus';
import { recentRecords } from '../utils/records';
import '../styles/ledger-polish.css';
import '../styles/overview.css';

function EmptyLedgerArtwork() {
  return <div className="ledger-empty-art" aria-hidden="true">
    <span className="ledger-notebook"><BookOpen size={24} strokeWidth={1.4} /></span>
    <span className="ledger-paper"><i /><i /><i /><i /></span>
  </div>;
}

function PendingImages({ active }: { active: boolean }) {
  const { tasks, records, drafts, dismissedSources, navigate } = useApp();
  const [open, setOpen] = useState(false);
  const [cancelIds, setCancelIds] = useState<string[]>([]);
  const dismiss = useRef<() => boolean>(null);
  const chosen = useRef<string | null>(null);
  const { rows, summary, processing } = useMemo(
    () => pendingRecognitions(tasks, records, dismissedSources), [tasks, records, dismissedSources],
  );
  useEffect(() => {
    if (!active || !rows.length) {
      chosen.current = null;
      setOpen(false);
      setCancelIds([]);
    }
  }, [active, rows.length]);
  if (!rows.length) return null;
  const single = rows.length === 1;
  const cancellable = rows.filter(row => canCancelRecognition(row.task));
  const directCancel = single && cancellable.length === 1;
  return <>
    <div className={`ro-pending pending-banner ${processing ? 'ro-task-state' : ''}`}>
      <button className="home-pending pending-open" type="button"
        aria-haspopup={single ? undefined : 'dialog'}
        onClick={() => single ? navigate('recognition', rows[0].task.id) : setOpen(true)}>
        <span className="ro-pending-copy">
          <strong>{single ? rows[0].title : `${rows.length} 组图片待处理`}</strong>
          {!single && <span>{summary}</span>}
          {single && rows[0].task.status === 'failed' && <span>查看原因并重试</span>}
        </span>
        <span aria-hidden="true" className="ro-pending-action ledger-task-arrow">
          {processing ? <LoaderCircle className="spin" size={20} /> : <ChevronRight size={18} />}
        </span>
      </button>
      {directCancel && <button type="button" className="pending-cancel" aria-label="取消任务"
        onClick={() => setCancelIds([rows[0].task.id])}>取消</button>}
    </div>
    {open && <Sheet open title="待处理图片" dismissRef={dismiss}
      footer={cancellable.length > 1 && <Button variant="secondary"
        onClick={() => setCancelIds(cancellable.map(row => row.task.id))}>批量取消（{cancellable.length} 组）</Button>}
      onClose={() => {
        setOpen(false);
        const id = chosen.current;
        chosen.current = null;
        if (active && id && rows.some(row => row.task.id === id)) navigate('recognition', id);
      }}>
      {rows.map(({ task, title }) => {
        const count = task.images.length + (drafts[task.id]?.files.length || 0);
        const created = new Date(task.created_at).toLocaleString('zh-CN', {
          year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
        });
        return <div key={task.id} className="pending-image-item">
          <button type="button" className="pending-image-row" onClick={() => {
            chosen.current = task.id;
            if (!dismiss.current?.()) chosen.current = null;
          }}>
            <span><strong>{title}</strong><span>{created}{count > 0 ? ` · ${count} 张图` : ''}</span></span>
            <ChevronRight size={16} aria-hidden />
          </button>
          {canCancelRecognition(task) && <button type="button" className="pending-cancel"
            aria-label={`取消${created}的任务`} onClick={() => setCancelIds([task.id])}>取消</button>}
        </div>;
      })}
    </Sheet>}
    {!!cancelIds.length && <CancelRecognitionSheet ids={cancelIds} onClose={() => setCancelIds([])} />}
  </>;
}

function WeekBars({ week, field }: { week: ReturnType<typeof recentWeek>; field: 'income' | 'expense' }) {
  const values = week.map(d => numericAmount(d[field]));
  const high = Math.max(0, ...values);
  const low = Math.min(0, ...values);
  const range = high - low || 1;
  const zero = 26 + 24 * low / range;
  return <span className="week-mini" aria-hidden="true">
    <svg width="100%" viewBox="0 0 140 28" preserveAspectRatio="none" focusable="false">
      <rect x="121" y="0" width="18" height="28" rx="5" fill="var(--ink)" opacity=".055" />
      <path d={`M0 ${zero}H140`} stroke="var(--ink)" strokeDasharray="2 3" opacity=".24" />
      {values.map((v, i) => {
        const height = Math.abs(v) * 24 / range;
        return v === 0 ? null : <rect key={i} x={i * 20 + 5} width="10" rx="2.5"
          y={v > 0 ? zero - height : zero} height={height}
          fill={v < 0 ? 'var(--income-tone)' : 'currentColor'} opacity={i === 6 ? 1 : .42} />;
      })}
    </svg>
    <span><span>近 7 天</span><span>今天</span></span>
  </span>;
}

export function HomeScreen({ active = true }: { active?: boolean }) {
  const { launcher, book, accounts, receivables, gold, records, loading, connection, connectionMessage, navigate, recognizeImages,
    statements, preferences, exitDemo, notify } = useApp();
  const [today, setToday] = useState(todayISO);
  useLayoutEffect(() => active ? watchLocalDay(setToday) : undefined, [active]);
  const thisMonth = today.slice(0, 7);
  const [selected, setSelected] = useState<{ bookId: string; month: string } | null>(null);
  useEffect(() => { setSelected(null); }, [book?.id]);
  const month = selected && selected.bookId === book?.id ? selected.month : thisMonth;
  const period = month === thisMonth ? '本月' : `${Number(month.slice(5))}月`;
  const [monthOpen, setMonthOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [picker] = useState(createReceiptPicker);
  useLayoutEffect(() => picker.cancel, [picker, active, book?.id, preferences.serverUrl, preferences.accessKey, preferences.demoMode]);
  const range = monthRange(month);
  const { summary, error, loading: summaryLoading, reload } = useSummary(range.start, range.end, records);
  const currency = book?.currency || 'CNY';
  const connected = connection === 'online' || preferences.demoMode;
  const ready = Boolean(book && summary && !summaryLoading && !error && connected);
  const week = useMemo(() => book && connected && !loading
    ? recentWeek(records, book.id, currency, today) : null, [book, connected, loading, records, currency, today]);
  const day = useMemo(() => week ? week[6] : book && connected && !loading
    ? dayOverview(records, book.id, currency, today) : null, [week, book, connected, loading, records, currency, today]);
  const recent = useMemo(() => recentRecords(records, book?.id || ''), [records, book?.id]);
  const firstBook = connected && !book && !loading;
  const emptyLedger = connected && !loading && !recent.length && (firstBook || Boolean(book));
  const monthLabel = formatMonth(month);
  const budget = ready && summary ? overviewBudget(summary, range, today) : null;
  const foreignCurrencies = [...new Set(accounts.map(account => account.currency).concat(gold.length ? ['CNY'] : []).filter(unit => unit !== currency))];
  const openManual = () => book ? setManualOpen(true) : navigate('books', 'new');
  const pickImages = () => book
    ? void picker.pick(recognizeImages, () => fileInput.current?.click(), message => notify(message, 'error'))
    : navigate('books', 'new');
  const net = ready && summary ? overviewNet(summary.balance) : null;
  const total = connected && book && !loading ? accountTotal([...accounts, ...receivables], currency, gold) : null;
  const money = (value?: string | null) => value == null ? '—' : formatMoney(value, currency);
  const netText = money(net?.amount);
  const income = money(ready ? summary?.income : null);
  const expense = money(ready ? summary?.expense : null);
  const dayIncome = money(day?.income);
  const dayExpense = money(day?.expense.replace(/^-/, ''));
  const netRefund = day?.expense.startsWith('-');
  const monthPicker = <button type="button" className="overview-month" aria-label="选择账单月份" onClick={() => setMonthOpen(true)}>
    {monthLabel}<ChevronDown size={13} aria-hidden />
  </button>;
  const todayCards = (
    <div className={`overview-split overview-today today-tiles ${Math.max(dayIncome.length, dayExpense.length) > 12 ? 'overview-stacked' : ''}`}
      role="group" aria-label={`今天 ${today}`} aria-busy={loading}>
      <button type="button" disabled={!day} onClick={() => navigate('records', undefined, { start: today, end: today, type: 'income' })}>
        今日收入<ChevronRight size={15} aria-hidden /><strong className="overview-in">{dayIncome}</strong>
        {week && <WeekBars week={week} field="income" />}
      </button>
      <button type="button" disabled={!day} onClick={() => navigate('records', undefined, { start: today, end: today, type: day?.expenseType })}>
        {netRefund ? '今日净退款' : '今日支出'}<ChevronRight size={15} aria-hidden />
        <strong className={netRefund ? 'overview-in' : 'overview-out'}>{dayExpense}</strong>
        {week && <WeekBars week={week} field="expense" />}
      </button>
    </div>
  );

  return (
    <main className={`page home-page ro-home-page ledger-home with-bottom-nav ${firstBook ? 'ledger-first-run' : ''}`}>
      <header className="home-topline">
        {firstBook ? <span className="ledger-brand"><img src={launcher.src} width="32" height="32" alt="" />智账</span> : <><BookSwitcher />
          <div className="ro-home-actions">
            <OverviewSearch active={active} />
            <Button variant="ghost" size="small" disabled={!book} onClick={openManual}>手动记账</Button>
          </div></>}
      </header>
      <div className="ro-home-content">
        {!firstBook && <>
          <section className="overview-summary" aria-label={monthLabel + '收支'}>
            <div className="overview-top">
              <span className="overview-period">{monthPicker}净收入</span>
              <button type="button" className="overview-balance" disabled={!book} onClick={() => navigate('accounts')}>
                账户总余额 <span>{money(total)}</span>
              </button>
            </div>
            <button className={netText.length > 12 ? 'overview-net long-total' : 'overview-net'} data-tone={net?.tone}
              aria-label={`净收入 ${netText}，查看${period}流水`} type="button" disabled={!book} onClick={() => navigate('records', undefined, range)}>
              {netText}
            </button>
            <div className={`overview-split ${Math.max(income.length, expense.length) > 12 ? 'overview-stacked' : ''}`}>
              <button type="button" disabled={!book} onClick={() => navigate('records', undefined, { ...range, type: 'income' })}>
                {period}收入<strong className="overview-in">{income}</strong>
              </button>
              <button type="button" disabled={!book} onClick={() => navigate('records', undefined, { ...range, type: 'expense' })}>
                {period}支出<strong className="overview-out">{expense}</strong>
              </button>
            </div>
          </section>
          {todayCards}
        </>}
        {budget && <button className="overview-budget" data-over={budget.overBudget} type="button" onClick={() => navigate('budget')}>
          <span className="overview-budget-top">
            <strong>月预算</strong><span>{money(budget.amount)}</span>
            <span>已用{(budget.usage * 100).toFixed(2)}%</span>
          </span>
          <span className="overview-track"><span style={{ transform: `scaleX(${Math.min(budget.usage, 1)})` }} /></span>
          <span className="overview-budget-remaining">
            {budget.overBudget ? '超出' : '剩余'} <strong>{money(budget.remaining.replace(/^-/, ''))}</strong>
          </span>
          <span className="overview-budget-daily">
            <span>日均预算 <strong>{money(budget.dailyBudget)}</strong></span>
            <span>剩余日均可用 <strong>{money(budget.dailyAvailable)}</strong></span>
          </span>
        </button>}

        {preferences.demoMode && <InlineNotice><Button size="small" variant="ghost" onClick={exitDemo}>返回我的账本</Button></InlineNotice>}
        {connection === 'offline' && !preferences.demoMode && <InlineNotice tone="warning"><CloudOff size={20} /><span>{connectionMessage || '暂时连不上服务器'}，账目尚未加载。</span><Button size="small" variant="ghost" onClick={() => navigate('server')}>去连接</Button></InlineNotice>}
        {error && <InlineNotice tone="error"><span>{error}</span><Button size="small" variant="ghost" onClick={reload}>重试</Button></InlineNotice>}
        <PendingImages active={active} />
        {statements.pending.length > 0 && <div className="ro-pending pending-banner">
          <button className="home-pending pending-open" type="button" onClick={() => statements.pending.length === 1
            ? navigate('batch', statements.pending[0].id) : navigate('batches')}>
            <span className="ro-pending-copy">
              <strong>{statements.pending.length === 1
                ? (statements.pending[0].mode === 'reconcile' ? '智能对账' : '批量补账')
                : statements.pending.length + ' 个记账批次待处理'}</strong>
              {statements.pending.length === 1 && <span>{statements.pending[0].message || '查看批次'}</span>}
            </span>
            <span className="ro-pending-action ledger-task-arrow"><ChevronRight size={18} aria-hidden /></span>
          </button>
        </div>}

        {emptyLedger && <section className="ro-card home-empty ledger-empty">
          <EmptyLedgerArtwork />
          {firstBook ? <h1>新建你的第一个账本</h1> : <h2>当前账本尚无记录</h2>}
          <Button onClick={pickImages} icon={firstBook ? <Plus size={17} /> : <ImagePlus size={17} />}>{firstBook ? '新建账本' : '从相册选图'}</Button>
          {book && <button type="button" className="ledger-manual" onClick={openManual}><PenLine size={15} />手动记账</button>}
        </section>}

        {foreignCurrencies.map(unit => <button type="button" className="ro-card ro-foreign-balance" key={unit} onClick={() => navigate('accounts')}>
          <span className="ro-pill">{unit === 'CNY' ? '人民币' : unit}</span><span>账户余额</span><strong>{formatMoney(accountTotal(accounts, unit, gold), unit, { symbol: false })}</strong><ChevronRight size={14} />
        </button>)}

        {recent.length > 0 ? <section className="overview-recent">
          <div className="overview-heading"><h2>最近入账</h2><button type="button" className="overview-all" onClick={() => navigate('records')}>全部流水 <ChevronRight size={14} /></button></div>
          <div className="overview-list">{recent.map(record => <RecordRow compact recent key={record.id} record={record} />)}</div>
        </section> : !emptyLedger && connection !== 'offline' && !error ? <p className="ro-loading-copy" role="status">正在读取账目…</p> : null}
      </div>

      <input ref={fileInput} className="visually-hidden" tabIndex={-1} aria-hidden="true" type="file" accept="image/*" multiple onChange={event => {
        const files = Array.from(event.target.files || []);
        event.target.value = '';
        picker.input(files);
      }} />
      <Sheet open={monthOpen} onClose={() => setMonthOpen(false)} title="选择账单月份">
        <MonthGrid value={month} onChange={value => {
          setSelected(book && value !== thisMonth ? { bookId: book.id, month: value } : null);
          setMonthOpen(false);
        }} />
      </Sheet>
      <RecordFormSheet open={manualOpen} onClose={() => setManualOpen(false)} allowCameraRecognition />
    </main>
  );
}
