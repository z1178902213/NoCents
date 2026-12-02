import { useEffect, useRef, useState } from 'react';
import { ArrowLeftRight, Camera, ChevronLeft, ChevronRight, CloudOff, MoreHorizontal, PenLine, Plus, ReceiptText, WalletCards } from 'lucide-react';
import { useApp } from '../AppContext';
import { useSummary } from '../api/useSummary';
import { BookSwitcher } from '../components/BookSwitcher';
import { BottomNav } from '../components/BottomNav';
import { RecordFormSheet } from '../components/RecordForm';
import { RecordGroups } from '../components/Records';
import { SpendingStrip } from '../components/SpendingStrip';
import { Button, IconButton, InlineNotice, Sheet } from '../components/ui';
import { currentMonth, monthRange, shiftMonth, todayISO } from '../utils/date';
import { compareAmounts, formatMoney, numericAmount, sumAmounts } from '../utils/money';
import { dailySpending } from '../utils/dailySpending';
import { filterRecords } from '../utils/records';

export function HomeScreen() {
  const { book, accounts, records, tasks, pendingCount, connection, connectionMessage, navigate, startRecognition, dismissedSources, preferences, exitDemo } = useApp();
  const [month, setMonth] = useState(currentMonth());
  useEffect(() => { setMonth(currentMonth()); }, [book?.id]);
  const [moreOpen, setMoreOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [selectedType, setSelectedType] = useState<'expense' | 'income' | 'transfer'>('expense');
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const range = monthRange(month);
  const { summary, error, reload } = useSummary(range.start, range.end, records);
  const currency = book?.currency || 'CNY';
  const symbol = formatMoney('0', currency).replace(/0\.00$/, '').trim();
  const recent = filterRecords(records, book?.id || '', range).slice(0, 6);
  const days = dailySpending(records, book?.id || '', currency, month === currentMonth() ? todayISO() : range.end);
  const activeTasks = tasks.filter(task => task.status === 'queued' || task.status === 'processing');
  const failedTasks = tasks.filter(task => task.status === 'failed');
  const ignored = new Set(dismissedSources);
  const submitted = new Set(records.map(record => record.source_id));
  const resultTask = tasks.find(task => task.result.some(candidate => !ignored.has(candidate.source_id) && !submitted.has(candidate.source_id)));
  const pendingTask = resultTask || activeTasks[0] || failedTasks[0];
  const budgetSet = summary && compareAmounts(summary.budget || '0', '0') > 0;
  const budgetUsed = budgetSet ? Math.min(1, Math.max(0, numericAmount(summary.expense) / numericAmount(summary.budget))) : 0;
  const baseAccounts = accounts.filter(account => account.currency === currency);
  const assetBalance = sumAmounts(baseAccounts.filter(account => account.type !== 'credit').map(account => account.balance));
  const creditAccounts = baseAccounts.filter(account => account.type === 'credit');
  const availableCredit = sumAmounts(creditAccounts.map(account => account.available_credit));
  const openManual = (type: 'expense' | 'income' | 'transfer') => {
    setSelectedType(type);
    setMoreOpen(false);
    if (type === 'transfer') setTransferOpen(true);
    else setManualOpen(true);
  };
  const pickImages = () => book ? fileInput.current?.click() : navigate('books', 'new');

  return (
    <main className="page home-page with-bottom-nav">
      <div className="home-topline">
        <BookSwitcher />
        <IconButton label="更多记账方式" onClick={() => setMoreOpen(true)}><MoreHorizontal size={28} /></IconButton>
      </div>
      {preferences.demoMode && <InlineNotice><Button size="small" variant="ghost" onClick={exitDemo}>返回我的账本</Button></InlineNotice>}
      {connection === 'offline' && !preferences.demoMode && <InlineNotice tone="warning"><CloudOff size={20} /><span>{connectionMessage || '暂时连不上服务器'}</span><Button size="small" variant="ghost" onClick={() => navigate('server')}>去连接</Button></InlineNotice>}
      {error && <InlineNotice tone="error"><span>{error}</span><Button size="small" variant="ghost" onClick={reload}>重试</Button></InlineNotice>}

      <section className="month-overview" aria-label="本月收支">
        <div className="overview-heading">
          <div className="overview-month"><h1>{Number(month.slice(5))}月账单</h1><span>{month.slice(0, 4)}</span></div>
          <div className="month-controls"><IconButton label="上个月" onClick={() => setMonth(value => shiftMonth(value, -1))}><ChevronLeft size={20} /></IconButton><IconButton label="下个月" onClick={() => setMonth(value => shiftMonth(value, 1))}><ChevronRight size={20} /></IconButton></div>
        </div>
        <div className="month-money-layout">
          <button className="monthly-spend" type="button" onClick={() => navigate('records', undefined, { start: range.start, end: range.end, type: 'expense' })}>
            <span className="monthly-spend-label">本月支出</span>
            <span className={`monthly-spend-value ${formatMoney(summary?.expense || '0', currency, {symbol:false}).length > 9 ? 'long-amount' : ''}`}><span>{symbol}</span><strong>{formatMoney(summary?.expense || '0', currency, { symbol: false })}</strong></span>
          </button>
          <div className="monthly-support">
            <button type="button" onClick={() => navigate('records', undefined, { start: range.start, end: range.end, type: 'income' })}><span>收入</span><strong>{formatMoney(summary?.income || '0', currency)}</strong></button>
            <button type="button" onClick={() => navigate('records', undefined, { start: range.start, end: range.end })}><span>结余</span><strong>{formatMoney(summary?.balance || '0', currency)}</strong></button>
          </div>
        </div>
      </section>

      {(pendingCount > 0 || activeTasks.length > 0 || failedTasks.length > 0) && <button className="home-pending" type="button" onClick={() => pendingTask && navigate('recognition', pendingTask.id)}><ReceiptText size={22} /><span><strong>{resultTask ? `${pendingCount} 笔待确认` : activeTasks.length ? '正在识别图片' : '图片已保存'}</strong><span>{resultTask ? '查看识别结果' : activeTasks.length ? '稍后查看' : '点此重试'}</span></span><ChevronRight size={20} /></button>}

      <section className="home-recent" aria-label="最近账目">
        {recent.length > 0 ? <RecordGroups records={recent} currency={currency} totalRecords={records} /> : <div className="home-empty"><span className="home-empty-icon"><ReceiptText size={32} /></span><div><strong>{book ? '这个月还没有记录' : '新建你的第一个账本'}</strong><span>{book ? '从相册选图，就能记账' : '日常、旅行，分开记录'}</span></div><Button onClick={pickImages}>{book ? '选图记账' : '新建账本'}</Button></div>}
      </section>

      {book && <SpendingStrip days={days} currency={currency} onOpen={date => navigate('records', undefined, { start: date, end: date })} />}

      {book && <button className="home-wallet" type="button" onClick={() => navigate('accounts')}><span className="wallet-mark"><WalletCards size={24} /></span><span><strong>账户</strong><span>{accounts.length ? `${accounts.length} 个账户` : '添加账户'}</span></span><span className="wallet-figures"><strong>{formatMoney(assetBalance, currency)}</strong><span>{creditAccounts.length ? `可用额度 ${formatMoney(availableCredit, currency)}` : '资产余额'}</span></span><ChevronRight size={18} /></button>}
      {budgetSet && <button className="home-budget" type="button" onClick={() => navigate('budget')}><span><strong>本月预算</strong><span>剩余 {formatMoney(summary.budget_remaining, currency)}</span></span><span className="budget-track"><span style={{transform: `scaleX(${budgetUsed})`}} /></span><span className="budget-caption"><span>已用 {formatMoney(summary.expense, currency)}</span><span>预算 {formatMoney(summary.budget, currency)}</span></span></button>}
      {summary?.other_currencies?.length ? <div className="other-currencies">{summary.other_currencies.map(item => <span key={item.currency}>{item.currency} 支出 {item.expense}</span>)}</div> : null}


      <input ref={fileInput} className="visually-hidden" type="file" accept="image/*" multiple onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ''; if (files.length) void startRecognition(files).catch(() => undefined); }} />
      <input ref={cameraInput} className="visually-hidden" type="file" accept="image/*" capture="environment" onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ''; if (files.length) void startRecognition(files).catch(() => undefined); }} />
      <BottomNav current="home" />
      <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} title="更多记账方式"><div className="action-list">
        <button type="button" onClick={() => openManual('expense')}><PenLine size={22} /><span><strong>手工记账</strong><span>支出、收入或退款</span></span><ChevronRight size={20} /></button>
        <button type="button" onClick={() => { setMoreOpen(false); cameraInput.current?.click(); }}><Camera size={22} /><span><strong>拍照识别</strong><span>拍下小票或商品</span></span><ChevronRight size={20} /></button>
        <button type="button" onClick={() => openManual('transfer')}><ArrowLeftRight size={22} /><span><strong>转账与还款</strong></span><ChevronRight size={20} /></button>
        <button type="button" onClick={() => openManual('income')}><Plus size={22} /><span><strong>记录收入</strong></span><ChevronRight size={20} /></button>
      </div></Sheet>
      <RecordFormSheet open={manualOpen} onClose={() => setManualOpen(false)} defaultType={selectedType === 'income' ? 'income' : 'expense'} />
      <RecordFormSheet open={transferOpen} onClose={() => setTransferOpen(false)} defaultType="transfer" />
    </main>
  );
}
