import { useEffect, useRef, useState } from 'react';
import { ArrowDownLeft, ArrowLeftRight, BookOpen, Camera, ChevronDown, ChevronRight, CloudOff, ImagePlus, PenLine, Plus, Search, Wallet } from 'lucide-react';
import { useApp } from '../AppContext';
import { useSummary } from '../api/useSummary';
import { BookSwitcher } from '../components/BookSwitcher';
import { BottomNav } from '../components/BottomNav';
import { RecordFormSheet } from '../components/RecordForm';
import { RecordRow } from '../components/Records';
import { Button, IconButton, InlineNotice, Sheet } from '../components/ui';
import { currentMonth, formatMonth, monthRange } from '../utils/date';
import { compareAmounts, formatMoney, numericAmount, sumAmounts } from '../utils/money';
import { filterRecords } from '../utils/records';
import '../styles/ledger-polish.css';

function EmptyLedgerArtwork() {
  return <div className="ledger-empty-art" aria-hidden="true">
    <span className="ledger-notebook"><BookOpen size={24} strokeWidth={1.4} /></span>
    <span className="ledger-paper"><i /><i /><i /><i /></span>
  </div>;
}

export function HomeScreen() {
  const { book, accounts, records, tasks, loading, connection, connectionMessage, navigate, startRecognition, dismissedSources, preferences, exitDemo } = useApp();
  const [month, setMonth] = useState(currentMonth());
  useEffect(() => { setMonth(currentMonth()); }, [book?.id]);
  const [draftMonth, setDraftMonth] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [entryType, setEntryType] = useState<'expense' | 'transfer' | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const range = monthRange(month);
  const { summary, error, loading: summaryLoading, reload } = useSummary(range.start, range.end, records);
  const currency = book?.currency || 'CNY';
  const symbol = formatMoney('0', currency).replace(/0\.00$/, '').trim();
  const connected = connection === 'online' || preferences.demoMode;
  const ready = Boolean(book && summary && !summaryLoading && !error && connected);
  const recent = filterRecords(records, book?.id || '', {}).slice(0, 6);
  const firstBook = connected && !book && !loading;
  const emptyLedger = connected && !loading && !recent.length && (firstBook || Boolean(book));
  const monthLabel = formatMonth(month);
  const activeTasks = tasks.filter(task => task.status === 'queued' || task.status === 'processing');
  const failedTasks = tasks.filter(task => task.status === 'failed');
  const ignored = new Set(dismissedSources);
  const submitted = new Set(records.map(record => record.source_id));
  const needsReview = (candidate: { source_id: string }) => !ignored.has(candidate.source_id) && !submitted.has(candidate.source_id);
  const resultTask = tasks.find(task => task.result.some(needsReview));
  const taskCount = resultTask?.result.filter(needsReview).length || 0;
  const pendingTask = resultTask || activeTasks[0] || failedTasks[0];
  const budgetSet = ready && summary && compareAmounts(summary.budget || '0', '0') > 0;
  const budgetUsed = budgetSet ? Math.min(1, Math.max(0, numericAmount(summary.expense) / numericAmount(summary.budget))) : 0;
  const foreignCurrencies = [...new Set(accounts.filter(account => account.currency !== currency && account.type !== 'credit').map(account => account.currency))];
  const openManual = (type: 'expense' | 'transfer') => {
    setMoreOpen(false);
    if (!book) return navigate('books', 'new');
    setEntryType(type);
  };
  const pickImages = () => {
    setMoreOpen(false);
    if (book) fileInput.current?.click();
    else navigate('books', 'new');
  };
  const money = (value?: string) => ready ? formatMoney(value || '0', currency) : '—';
  const expense = ready ? formatMoney(summary!.expense, currency, { symbol: false }) : '—';

  return (
    <main className={`page home-page ro-home-page ledger-home with-bottom-nav ${firstBook ? 'ledger-first-run' : ''}`}>
      <section className="ro-overview-mist" aria-label="本月收支">
        <div className="home-topline">
          {firstBook ? <span className="ledger-brand"><BookOpen size={23} />简账</span> : <><BookSwitcher />
          <div className="ro-home-actions">
            <IconButton label="搜索与筛选流水" onClick={() => navigate('records')}><Search size={16} /></IconButton>
            <Button variant="ghost" size="small" aria-label="更多记账方式" icon={<Plus size={15} />} onClick={() => setMoreOpen(true)}>记一笔</Button>
          </div></>}
        </div>
        {!firstBook && <div className="ro-overview-heading">
          <div className="ro-overview-pills">
            <button type="button" className="ro-month-picker ledger-month" aria-label="选择账单月份" onClick={() => setDraftMonth(month)}>{monthLabel}<ChevronDown size={13} aria-hidden /></button>
            {budgetSet && <button type="button" className="ro-month-picker" onClick={() => navigate('budget')}>预算剩余 {formatMoney(summary.budget_remaining, currency)}</button>}
          </div>
          <button className="monthly-spend" type="button" onClick={() => book && navigate('records', undefined, { ...range, type: 'expense' })} disabled={!book}>
            <h1>净支出</h1>
            <span className={`monthly-spend-value ${expense.length > 12 ? 'long-amount' : ''}`}><span>{ready && symbol}</span><strong>{expense}</strong></span>
          </button>
        </div>}
      </section>

      <div className="ro-home-content">
        {preferences.demoMode && <InlineNotice><Button size="small" variant="ghost" onClick={exitDemo}>返回我的账本</Button></InlineNotice>}
        {connection === 'offline' && !preferences.demoMode && <InlineNotice tone="warning"><CloudOff size={20} /><span>{connectionMessage || '暂时连不上服务器'}，账目尚未加载。</span><Button size="small" variant="ghost" onClick={() => navigate('server')}>去连接</Button></InlineNotice>}
        {error && <InlineNotice tone="error"><span>{error}</span><Button size="small" variant="ghost" onClick={reload}>重试</Button></InlineNotice>}
        {pendingTask && <button className={`home-pending ro-pending ${resultTask ? '' : 'ro-task-state'}`} type="button" onClick={() => navigate('recognition', pendingTask.id)}>
          <span className="ro-pending-copy">
            <strong>{resultTask ? `${taskCount} 笔待核对` : activeTasks.length ? '正在识别图片' : '识别未完成'}</strong>
            <span className="ledger-task-note">{resultTask ? [pendingTask.images.length ? `${pendingTask.images.length} 张原图` : '', '尚未入账'].filter(Boolean).join(' · ') : activeTasks.length ? '完成后可返回核对' : '已保存图片，可重新识别'}</span>
          </span><span aria-hidden="true" className="ro-pending-action ledger-task-arrow"><ChevronRight size={18} /></span>
        </button>}

        {emptyLedger && <section className="ro-card home-empty ledger-empty">
          <EmptyLedgerArtwork />
          {firstBook ? <h1>新建你的第一个账本</h1> : <h2>当前账本尚无记录</h2>}
          <p>{firstBook ? '日常开销、旅行花费，每个账本单独统计。' : '选取付款截图或商品照片，核对后即可入账。'}</p>
          <Button onClick={pickImages} icon={firstBook ? <Plus size={17} /> : <ImagePlus size={17} />}>{firstBook ? '新建账本' : '从相册选图开始记账'}</Button>
          {book && <button type="button" className="ledger-manual" onClick={() => openManual('expense')}><PenLine size={15} />手工记账</button>}
        </section>}

        {ready && (!emptyLedger || budgetSet) && <section className="ro-card ro-metrics-card" aria-label="收入与结余">
          <div className={`ro-metrics-grid ${Math.max(money(summary?.income).length, money(summary?.balance).length) > 12 ? 'ledger-metrics-long' : ''}`}>
            <button type="button" onClick={() => navigate('records', undefined, { ...range, type: 'income' })}><span><ArrowDownLeft size={13} />收入</span><strong>{money(summary?.income)}</strong></button>
            <button type="button" onClick={() => navigate('records', undefined, range)}><span><Wallet size={13} />结余</span><strong>{money(summary?.balance)}</strong></button>
          </div>
          {budgetSet && <button className="ro-budget-block" type="button" onClick={() => navigate('budget')}>
            <span className="ro-budget-heading"><strong>月度消费预算</strong><span>已用 {formatMoney(summary.expense, currency)} / {formatMoney(summary.budget, currency)}</span></span>
            <span className="budget-track" role="img" aria-label={`预算已用 ${formatMoney(summary.expense, currency)}，总预算 ${formatMoney(summary.budget, currency)}`}><span style={{ transform: `scaleX(${budgetUsed})` }} /></span>
          </button>}
        </section>}

        {foreignCurrencies.map(unit => <button type="button" className="ro-card ro-foreign-balance" key={unit} onClick={() => navigate('accounts')}>
          <span className="ro-pill">{unit}</span><span>账户余额</span><strong>{formatMoney(sumAmounts(accounts.filter(account => account.currency === unit && account.type !== 'credit').map(account => account.balance)), unit, { symbol: false })}</strong><ChevronRight size={14} />
        </button>)}

        {recent.length > 0 ? <section className="ro-card home-recent">
          <div className="ro-section-heading"><h2>最近入账</h2><button type="button" className="ro-inline-action" onClick={() => navigate('records')}>全部流水 <ChevronRight size={14} /></button></div>
          <div className="ro-recent-list">{recent.map(record => <RecordRow compact showThumbnail key={record.id} record={record} />)}</div>
        </section> : !emptyLedger && connection !== 'offline' && !error ? <p className="ro-loading-copy" role="status">正在读取账目…</p> : null}
      </div>

      <input ref={fileInput} className="visually-hidden" tabIndex={-1} aria-hidden="true" type="file" accept="image/*" multiple onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ''; if (files.length) void startRecognition(files).catch(() => undefined); }} />
      <input ref={cameraInput} className="visually-hidden" tabIndex={-1} aria-hidden="true" type="file" accept="image/*" capture="environment" onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ''; if (files.length) void startRecognition(files).catch(() => undefined); }} />
      <BottomNav current="home" />
      <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} title="记一笔"><div className="action-list">
        <button type="button" onClick={pickImages}><ImagePlus size={22} /><span><strong>从相册选图</strong></span><ChevronRight size={18} /></button>
        <button type="button" onClick={() => openManual('expense')}><PenLine size={22} /><span><strong>手工记账</strong></span><ChevronRight size={18} /></button>
        <button type="button" onClick={() => { setMoreOpen(false); if (book) cameraInput.current?.click(); else navigate('books', 'new'); }}><Camera size={22} /><span><strong>拍照识别</strong></span><ChevronRight size={18} /></button>
        <button type="button" onClick={() => openManual('transfer')}><ArrowLeftRight size={22} /><span><strong>转账与还款</strong></span><ChevronRight size={18} /></button>
      </div></Sheet>
      <Sheet open={draftMonth !== null} onClose={() => setDraftMonth(null)} title="选择账单月份"
        footer={<Button disabled={!draftMonth} onClick={() => {
          if (draftMonth) setMonth(draftMonth);
          setDraftMonth(null);
        }}>完成</Button>}>
        <input aria-label="账单月份" type="month" value={draftMonth ?? ''} onChange={event => setDraftMonth(event.target.value)} />
      </Sheet>
      <RecordFormSheet open={entryType !== null} onClose={() => setEntryType(null)} defaultType={entryType || 'expense'} />
    </main>
  );
}
