import { MonthGrid } from '../components/DatePicker';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronDown, ChevronRight, CloudOff, ImagePlus, PenLine, Plus } from 'lucide-react';
import { useApp } from '../AppContext';
import { useSummary } from '../api/useSummary';
import { BookSwitcher } from '../components/BookSwitcher';
import { RecordFormSheet } from '../components/RecordForm';
import { RecordRow } from '../components/Records';
import { OverviewSearch } from '../components/OverviewSearch';
import { Button, InlineNotice, Sheet } from '../components/ui';
import { currentMonth, formatMonth, monthRange } from '../utils/date';
import { compareAmounts, formatMoney, numericAmount } from '../utils/money';
import { accountTotal, netDisplay } from '../utils/overview';
import { filterRecords } from '../utils/records';
import '../styles/ledger-polish.css';
import '../styles/overview.css';

function EmptyLedgerArtwork() {
  return <div className="ledger-empty-art" aria-hidden="true">
    <span className="ledger-notebook"><BookOpen size={24} strokeWidth={1.4} /></span>
    <span className="ledger-paper"><i /><i /><i /><i /></span>
  </div>;
}

export function HomeScreen({ active = true }: { active?: boolean }) {
  const { launcher, book, accounts, receivables, gold, records, tasks, loading, connection, connectionMessage, navigate, startRecognition, dismissedSources, preferences, exitDemo } = useApp();
  const [month, setMonth] = useState(currentMonth());
  useEffect(() => { setMonth(currentMonth()); }, [book?.id]);
  const [draftMonth, setDraftMonth] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const range = monthRange(month);
  const { summary, error, loading: summaryLoading, reload } = useSummary(range.start, range.end, records);
  const currency = book?.currency || 'CNY';
  const connected = connection === 'online' || preferences.demoMode;
  const ready = Boolean(book && summary && !summaryLoading && !error && connected);
  const recent = useMemo(() => filterRecords(records, book?.id || '').slice(0, 4), [records, book?.id]);
  const firstBook = connected && !book && !loading;
  const emptyLedger = connected && !loading && !recent.length && (firstBook || Boolean(book));
  const monthLabel = formatMonth(month);
  const activeTasks = tasks.filter(task => task.status === 'queued' || task.status === 'processing');
  const failedTasks = tasks.filter(task => task.status === 'failed');
  const { resultTask, taskCount } = useMemo(() => {
    const ignored = new Set(dismissedSources);
    const submitted = new Set(records.map(record => record.source_id));
    const needsReview = (candidate: { source_id: string }) => !ignored.has(candidate.source_id) && !submitted.has(candidate.source_id);
    const resultTask = tasks.find(task => task.result.some(needsReview));
    return { resultTask, taskCount: resultTask?.result.filter(needsReview).length || 0 };
  }, [dismissedSources, records, tasks]);
  const pendingTask = resultTask || activeTasks[0] || failedTasks[0];
  const budgetSet = ready && summary && compareAmounts(summary.budget || '0', '0') > 0;
  const usage = budgetSet ? Math.max(0, numericAmount(summary.expense) / numericAmount(summary.budget)) : 0;
  const foreignCurrencies = [...new Set(accounts.map(account => account.currency).concat(gold.length ? ['CNY'] : []).filter(unit => unit !== currency))];
  const openManual = () => book ? setManualOpen(true) : navigate('books', 'new');
  const pickImages = () => book ? fileInput.current?.click() : navigate('books', 'new');
  const net = ready && summary ? netDisplay(summary.balance) : null;
  const total = connected && book && !loading ? accountTotal([...accounts, ...receivables], currency, gold) : null;
  const money = (value?: string | null) => value == null ? '—' : formatMoney(value, currency);
  const income = money(ready ? summary?.income : null);
  const expense = money(ready ? summary?.expense : null);
  const remaining = budgetSet ? summary.budget_remaining : '0';
  const overBudget = compareAmounts(remaining, '0') < 0;

  return (
    <main className={`page home-page ro-home-page ledger-home with-bottom-nav ${firstBook ? 'ledger-first-run' : ''}`}>
      <header className="home-topline">
        {firstBook ? <span className="ledger-brand"><img src={launcher.src} width="32" height="32" alt="" />智账</span> : <><BookSwitcher />
          <div className="ro-home-actions">
            <OverviewSearch active={active} />
            <Button variant="ghost" size="small" onClick={openManual}>手动记账</Button>
          </div></>}
      </header>
      <div className="ro-home-content">
        {!firstBook && <>
          <button type="button" className="overview-month" aria-label="选择账单月份" onClick={() => setDraftMonth(month)}>
            {monthLabel}<ChevronDown size={13} aria-hidden />
          </button>
          <section className="overview-summary" aria-label={monthLabel + '收支'}>
            <div className="overview-top">
              <span>{net?.label ?? '收支净额'}</span>
              <button type="button" className="overview-balance" disabled={!book} onClick={() => navigate('accounts')}>
                账户总余额 <span>{money(total)}</span>
              </button>
            </div>
            <button className="overview-net" aria-label={net ? `${net.label} ${money(net.amount)}，查看本月流水` : '查看本月流水'} type="button" disabled={!book} onClick={() => navigate('records', undefined, range)}>
              {money(net?.amount)}
            </button>
            <div className={`overview-split ${Math.max(income.length, expense.length) > 12 ? 'overview-stacked' : ''}`}>
              <button type="button" disabled={!book} onClick={() => navigate('records', undefined, { ...range, type: 'income' })}>
                本月收入<strong className="overview-in">{income}</strong>
              </button>
              <button type="button" disabled={!book} onClick={() => navigate('records', undefined, { ...range, type: 'expense' })}>
                本月支出<strong className="overview-out">{expense}</strong>
              </button>
            </div>
          </section>
        </>}
        {preferences.demoMode && <InlineNotice><Button size="small" variant="ghost" onClick={exitDemo}>返回我的账本</Button></InlineNotice>}
        {connection === 'offline' && !preferences.demoMode && <InlineNotice tone="warning"><CloudOff size={20} /><span>{connectionMessage || '暂时连不上服务器'}，账目尚未加载。</span><Button size="small" variant="ghost" onClick={() => navigate('server')}>去连接</Button></InlineNotice>}
        {error && <InlineNotice tone="error"><span>{error}</span><Button size="small" variant="ghost" onClick={reload}>重试</Button></InlineNotice>}
        {pendingTask && <button className={`home-pending ro-pending ${resultTask ? '' : 'ro-task-state'}`} type="button" onClick={() => navigate('recognition', pendingTask.id)}>
          <span className="ro-pending-copy">
            <strong>{resultTask ? `${taskCount} 笔待核对` : activeTasks.length ? '正在识别图片' : '识别未完成'}</strong>
          </span><span aria-hidden="true" className="ro-pending-action ledger-task-arrow"><ChevronRight size={18} /></span>
        </button>}

        {emptyLedger && <section className="ro-card home-empty ledger-empty">
          <EmptyLedgerArtwork />
          {firstBook ? <h1>新建你的第一个账本</h1> : <h2>当前账本尚无记录</h2>}
          <Button onClick={pickImages} icon={firstBook ? <Plus size={17} /> : <ImagePlus size={17} />}>{firstBook ? '新建账本' : '从相册选图'}</Button>
          {book && <button type="button" className="ledger-manual" onClick={openManual}><PenLine size={15} />手动记账</button>}
        </section>}

        {budgetSet && <button className="overview-budget" type="button" onClick={() => navigate('budget')}>
          <span className="overview-budget-top">
            <strong>月预算</strong><span>{money(summary.budget)}</span>
            <span>已用{(usage * 100).toFixed(2)}%</span>
          </span>
          <span className="overview-track"><span style={{ transform: `scaleX(${Math.min(usage, 1)})` }} /></span>
          <span>{overBudget ? '超出' : '剩余'} <strong>{money(remaining.replace(/^-/, ''))}</strong></span>
        </button>}

        {foreignCurrencies.map(unit => <button type="button" className="ro-card ro-foreign-balance" key={unit} onClick={() => navigate('accounts')}>
          <span className="ro-pill">{unit === 'CNY' ? '人民币' : unit}</span><span>账户余额</span><strong>{formatMoney(accountTotal(accounts, unit, gold), unit, { symbol: false })}</strong><ChevronRight size={14} />
        </button>)}

        {recent.length > 0 ? <section className="overview-recent">
          <div className="overview-heading"><h2>最近入账</h2><button type="button" className="overview-all" onClick={() => navigate('records')}>全部流水 <ChevronRight size={14} /></button></div>
          <div className="overview-list">{recent.map(record => <RecordRow compact showThumbnail key={record.id} record={record} />)}</div>
        </section> : !emptyLedger && connection !== 'offline' && !error ? <p className="ro-loading-copy" role="status">正在读取账目…</p> : null}
      </div>

      <input ref={fileInput} className="visually-hidden" tabIndex={-1} aria-hidden="true" type="file" accept="image/*" multiple onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ''; if (files.length) void startRecognition(files).catch(() => undefined); }} />
      <Sheet open={draftMonth !== null} onClose={() => setDraftMonth(null)} title="选择账单月份"
        footer={<Button disabled={!draftMonth} onClick={() => {
          if (draftMonth) setMonth(draftMonth);
          setDraftMonth(null);
        }}>完成</Button>}>
        {draftMonth && <MonthGrid value={draftMonth} onChange={setDraftMonth} />}
      </Sheet>
      <RecordFormSheet open={manualOpen} onClose={() => setManualOpen(false)} allowCameraRecognition />
    </main>
  );
}
