import { useEffect, useMemo, useState } from 'react';
import { Pencil, ReceiptText } from 'lucide-react';
import { useApp } from '../AppContext';
import { AccountIcon } from '../components/AccountIcon';
import { AccountEditor, accountTypes, CreditSummary } from '../components/Accounts';
import { DatePicker } from '../components/DatePicker';
import { RecordRow } from '../components/Records';
import { Button, EmptyState, Field, InlineNotice, LoadingBlock, Sheet, TopBar } from '../components/ui';
import type { Account } from '../types';
import { resolveAccountIcon } from '../utils/accountIcons';
import { splitCardName } from '../utils/cardName';
import { dateGroupLabel, recentRange, todayISO, type DateRange, type RecentPeriod } from '../utils/date';
import { formatMoney } from '../utils/money';
import { filterRecords, groupRecordsByDay } from '../utils/records';
import { watchLocalDay } from '../utils/todayOverview';
import '../styles/journal.css';
import '../styles/account-detail.css';

type Period = 'all' | RecentPeriod | 'custom';
const periods: { id: Period; label: string }[] = [
  { id: 'all', label: '全部' }, { id: 'days7', label: '7天' }, { id: 'days30', label: '30天' },
  { id: 'months3', label: '3个月' }, { id: 'custom', label: '自定义' },
];

function AccountCard({ account, onEdit }: { account: Account; onEdit: () => void }) {
  const { name, tail } = splitCardName(account.name, account.type);
  const type = accountTypes.find(item => item.id === account.type)?.name;
  const balance = account.balance?.trim() ? formatMoney(account.balance, account.currency) : '—';
  return (
    <button type="button" className="card account-detail-card" aria-haspopup="dialog" onClick={onEdit}>
      <span className="account-identity">
        <AccountIcon id={resolveAccountIcon(account)} size={42} />
        <span>
          <strong>{name}</strong>
          <span>{[type, tail && `尾号 ${tail}`, account.currency !== 'CNY' && account.currency].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="account-edit"><Pencil size={15} aria-hidden />编辑</span>
      </span>
      {account.type === 'credit' ? <CreditSummary account={account} /> : (
        <span className="account-detail-balance">当前余额<strong data-long={balance.length > 13}>{balance}</strong></span>
      )}
    </button>
  );
}

export function AccountDetailScreen() {
  const { route, book, accounts, records, loading, connection, goBack, navigate, preferences } = useApp();
  const account = accounts.find(item => item.id === route.id && item.book_id === book?.id);
  const [editing, setEditing] = useState(false);
  const [today, setToday] = useState(todayISO);
  useEffect(() => watchLocalDay(setToday), []);
  const [period, setPeriod] = useState<Period>('all');
  const [custom, setCustom] = useState<Required<DateRange> | null>(null);
  const [draft, setDraft] = useState<Required<DateRange> | null>(null);
  const range = period === 'all' ? null : period === 'custom' ? custom : recentRange(period, today);
  const { start, end } = range ?? {};
  const invalid = !!draft && draft.start > draft.end;
  const select = (id: Period) => {
    if (id === 'custom') setDraft(custom ?? range ?? recentRange('days30', today));
    else setPeriod(id);
  };
  const apply = () => {
    if (!draft || invalid) return;
    setCustom(draft);
    setPeriod('custom');
    setDraft(null);
  };
  const filtered = useMemo(() => account
    ? filterRecords(records, account.book_id, { account_id: account.id, start, end }) : [],
  [records, account, start, end]);
  const groups = useMemo(() => groupRecordsByDay(filtered), [filtered]);

  return (
    <main className="page account-detail">
      <TopBar title="账户详情" back action={account && !preferences.demoMode &&
        <Button variant="secondary" size="small" onClick={() => navigate('reconcile', account.id)}>智能对账</Button>} />
      {!account ? loading ? <LoadingBlock /> : connection === 'offline'
        ? <InlineNotice tone="warning">账户尚未加载，请检查服务器连接。</InlineNotice>
        : <EmptyState title="账户不存在或已删除" action={<Button onClick={goBack}>返回资产</Button>} /> : <>
        <AccountCard account={account} onEdit={() => setEditing(true)} />
        {account.anchor_date && <button type="button" className="account-anchor" onClick={() => setEditing(true)}>
          <span>余额基准日 · {account.anchor_date}</span>
          <strong>{account.anchor_balance ? formatMoney(account.anchor_balance, account.currency) : '—'}</strong>
        </button>}
        <div className="account-history-heading">
          <h2>账户流水</h2>
          <span className="journal-count" aria-live="polite">{filtered.length} 笔</span>
          {range && <span className="account-period-caption">{start === end ? start : `${start} 至 ${end}`}</span>}
        </div>
        <div className="segmented account-periods" role="group" aria-label="流水时段">
          {periods.map(({ id, label }) => (
            <button type="button" key={id} aria-pressed={period === id} className={period === id ? 'selected' : ''}
              aria-haspopup={id === 'custom' ? 'dialog' : undefined} onClick={() => select(id)}>{label}</button>
          ))}
        </div>
        <div className="journal-content">
          {groups.length ? groups.map(([day, items]) => (
            <section key={day} className="journal-day">
              <div className="journal-day-heading"><h2><time dateTime={day}>{dateGroupLabel(day)}</time></h2></div>
              <div className="overview-list">
                {items.map(record => <RecordRow key={record.id} record={record} compact groupedByDate forAccount={account} />)}
              </div>
            </section>
          )) : <div className="overview-list journal-empty">
            <EmptyState icon={<ReceiptText size={24} />} title={range ? '这段时间没有流水' : '这个账户还没有流水'}
              action={range && <Button variant="secondary" size="small" onClick={() => select('all')}>查看全部</Button>} />
          </div>}
        </div>
        {editing && <AccountEditor editing={account} onClose={() => setEditing(false)} onDeleted={goBack} />}
        <Sheet open={!!draft} title="自定义日期范围" onClose={() => setDraft(null)}
          footer={<Button size="large" disabled={invalid} onClick={apply}>确定</Button>}>
          {draft && <>
            <Field label="开始日期"><DatePicker label="开始日期" value={draft.start} onChange={start => setDraft({ ...draft, start })} /></Field>
            <Field label="结束日期"><DatePicker label="结束日期" value={draft.end} onChange={end => setDraft({ ...draft, end })} /></Field>
            {invalid && <InlineNotice tone="error">开始日期不能晚于结束日期</InlineNotice>}
          </>}
        </Sheet>
      </>}
    </main>
  );
}
