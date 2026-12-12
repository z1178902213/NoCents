import { useId, useMemo, useState } from 'react';
import { ArrowLeftRight, ChevronRight, Pencil, Plus, WalletCards } from 'lucide-react';
import { useApp } from '../AppContext';
import type { Account, AccountType, RecordInput } from '../types';
import { formatMoney, numericAmount, sumAmounts } from '../utils/money';
import { RecordFormSheet } from '../components/RecordForm';
import { Button, EmptyState, Field, InlineNotice, Sheet } from '../components/ui';

const accountTypes: { id: AccountType; name: string }[] = [
  { id: 'cash', name: '现金' },
  { id: 'bank', name: '银行卡' },
  { id: 'wallet', name: '钱包' },
  { id: 'credit', name: '信用账户' },
  { id: 'asset', name: '其他资产' },
];

export function AccountsScreen() {
  const { book, accounts, api, refreshBook, notify, loading, connection, navigate } = useApp();
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<Account | null>(null);
  const [deleting, setDeleting] = useState<Account | null>(null);
  const [form, setForm] = useState({ name: '', type: 'cash' as AccountType, currency: 'CNY', opening_balance: '', credit_limit: '' });
  const [busy, setBusy] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferPreset, setTransferPreset] = useState<Partial<RecordInput>>({ type: 'transfer' });
  const currencies = [...new Set(['CNY', form.currency, book?.currency, ...accounts.map(account => account.currency)].filter(Boolean))];
  const validOpening = !form.opening_balance || /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(form.opening_balance);
  const validLimit = form.type !== 'credit' || !form.credit_limit || /^\+?(?:\d+(?:\.\d*)?|\.\d+)$/.test(form.credit_limit);
  const canSave = Boolean(form.name.trim()) && validOpening && validLimit;
  const creditAccounts = accounts.filter((account) => account.type === 'credit');
  const normalGroups = useMemo(() => {
    const groups = new Map<string, Account[]>();
    for (const account of accounts) {
      if (account.type === 'credit') continue;
      const group = groups.get(account.currency) || [];
      group.push(account);
      groups.set(account.currency, group);
    }
    return [...groups.entries()].map(([currency, groupAccounts]) => ({
      currency,
      accounts: groupAccounts,
      total: groupAccounts.every((account) => Boolean(account.balance?.trim())) ? sumAmounts(groupAccounts.map((account) => account.balance)) : null,
    }));
  }, [accounts]);
  const openEditor = (account?: Account, currency?: string) => {
    if (!book) return navigate('books', 'new');
    setEditing(account || null);
    setForm(account ? {
      name: account.name,
      type: account.type,
      currency: account.currency,
      opening_balance: account.opening_balance,
      credit_limit: account.credit_limit,
    } : { name: '', type: 'cash', currency: currency || book?.currency || 'CNY', opening_balance: '', credit_limit: '' });
    setEditorOpen(true);
  };
  const save = async () => {
    if (!book || busy || !canSave) return;
    setBusy(true);
    try {
      const limit = form.type === 'credit' ? form.credit_limit : editing?.credit_limit;
      const payload = { ...form, name: form.name.trim(), opening_balance: form.opening_balance || '0', credit_limit: limit || '0' };
      if (editing) await api.updateAccount(book.id, editing.id, payload);
      else await api.createAccount(book.id, payload);
      await refreshBook();
      notify(editing ? '账户已保存' : '账户已添加', 'success');
      setEditorOpen(false);
    } catch (error) {
      notify(error instanceof Error ? error.message : '保存失败', 'error');
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!book || !deleting || busy) return;
    setBusy(true);
    try {
      await api.deleteAccount(book.id, deleting.id);
      await refreshBook();
      notify('账户已删除', 'success');
      setDeleting(null);
    } catch (error) {
      notify(error instanceof Error ? error.message : '删除失败', 'error');
    } finally {
      setBusy(false);
    }
  };
  const openTransfer = (credit?: Account) => {
    setTransferPreset(credit ? { type: 'transfer', title: `${credit.name}还款`, to_account_id: credit.id, currency: credit.currency } : { type: 'transfer', title: '账户转账', currency: book?.currency || 'CNY' });
    setTransferOpen(true);
  };
  return (
    <main className="page ro-accounts-page with-bottom-nav">
      <h1 className="visually-hidden">资产与额度</h1>
      <div className="ro-asset-toolbar">
        {accounts.length > 0 && <span>{accounts.length} 个账户{new Set(accounts.map(account => account.currency)).size > 1 && ` · ${new Set(accounts.map(account => account.currency)).size} 种币种`}</span>}
        <button type="button" className="ro-transfer-button" disabled={accounts.length < 2} onClick={() => openTransfer()}><ArrowLeftRight size={16} aria-hidden="true" />划转 / 还款</button>
      </div>

      {connection === 'offline' ? <InlineNotice tone="warning">账户尚未加载<Button variant="ghost" onClick={() => navigate('server')}>去连接</Button></InlineNotice> : (loading || connection === 'checking') && !accounts.length ? <section className="ro-card ro-data-status">正在读取账户</section> : accounts.length ? (
        <div className="ro-account-groups">
          {creditAccounts.map((account) => <CreditAccountCard key={account.id} account={account} canRepay={accounts.length > 1} onEdit={() => openEditor(account)} onRepay={() => openTransfer(account)} />)}
          {normalGroups.map((group) => (
            <section className={`ro-card ro-currency-group${group.currency !== book?.currency ? ' ro-foreign-group' : ''}`} key={group.currency}>
              <div className="ro-currency-heading">
                <div>
                  <span>{group.currency === 'CNY' ? '资金账户' : `${group.currency === book?.currency ? '本币资金账户' : '独立币种'} · ${group.currency}`}</span>
                  {(group.currency === book?.currency || group.accounts.length > 1) && <strong>{group.total == null ? '—' : formatMoney(group.total, group.currency)}</strong>}
                </div>
                <button type="button" className="ro-add-account" onClick={() => openEditor(undefined, group.currency)}><Plus size={17} />新建账户</button>
              </div>
              <div className="ro-normal-account-list">
                {group.accounts.map((account) => <NormalAccountRow key={account.id} account={account} onEdit={() => openEditor(account)} />)}
              </div>
            </section>
          ))}
          {!normalGroups.length && <section className="ro-card"><EmptyState icon={<WalletCards size={29} />} title="还没有资金账户" action={<Button onClick={() => openEditor()}>添加账户</Button>}>添加现金钱包或银行卡，方便记录余额和还款。</EmptyState></section>}
        </div>
      ) : (
        <section className="ro-card"><EmptyState icon={<WalletCards size={29} />} title={book ? '还没有账户' : '还没有账本'} action={<Button onClick={() => openEditor()}>{book ? '添加第一个账户' : '新建账本'}</Button>}>{book ? '添加现金、银行卡或信用账户，期初余额可以稍后补充。' : '建立账本后，即可分别管理资金与信用账户。'}</EmptyState></section>
      )}

      <Sheet open={editorOpen} dismissDisabled={busy} onClose={() => setEditorOpen(false)} title={editing ? '编辑账户' : '添加账户'} footer={<Button size="large" loading={busy} disabled={!canSave} onClick={save}>保存账户</Button>}>
        <fieldset className="entry-fieldset" disabled={busy}>
          <Field label="账户名称"><input value={form.name} onChange={(event) => setForm((previous) => ({ ...previous, name: event.target.value }))} placeholder="例如：银行卡" /></Field>
          <Field label="账户类型"><select value={form.type} onChange={(event) => setForm((previous) => ({ ...previous, type: event.target.value as AccountType }))}>{accountTypes.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}</select></Field>
          {currencies.length > 1 && <Field label="币种"><select value={form.currency} onChange={(event) => setForm((previous) => ({ ...previous, currency: event.target.value }))}>{currencies.map(currency => <option key={currency} value={currency}>{currency === 'CNY' ? '人民币' : currency}</option>)}</select></Field>}
          <Field label="期初余额" hint="信用账户已有欠款时填写负数；期初不计入收入" error={validOpening ? undefined : '请输入有效的十进制金额，可为负数'}><input inputMode="decimal" aria-invalid={!validOpening} value={form.opening_balance} onChange={(event) => setForm((previous) => ({ ...previous, opening_balance: event.target.value }))} placeholder="0.00" /></Field>
          {form.type === 'credit' && <Field label="信用总额度" error={validLimit ? undefined : '请输入非负十进制金额'}><input inputMode="decimal" aria-invalid={!validLimit} value={form.credit_limit} onChange={(event) => setForm((previous) => ({ ...previous, credit_limit: event.target.value }))} placeholder="0.00" /></Field>}
          {editing && <Button variant="danger" onClick={() => { setEditorOpen(false); setDeleting(editing); }}>删除账户</Button>}
        </fieldset>
      </Sheet>
      <Sheet open={Boolean(deleting)} dismissDisabled={busy} onClose={() => setDeleting(null)} title="删除账户？" footer={<Button size="large" variant="danger" loading={busy} onClick={remove}>删除账户</Button>}>
        <p className="confirm-copy">仅当“{deleting?.name}”没有被任何记录使用时才能删除。服务器会返回具体原因，不会强行移除历史账目。</p><Button variant="ghost" disabled={busy} onClick={() => setDeleting(null)}>取消</Button>
      </Sheet>
      <RecordFormSheet open={transferOpen} onClose={() => setTransferOpen(false)} defaultType="transfer" preset={transferPreset} />
    </main>
  );
}

function CreditAccountCard({ account, canRepay, onEdit, onRepay }: { account: Account; canRepay: boolean; onEdit: () => void; onRepay: () => void }) {
  const hasBalance = Boolean(account.balance?.trim());
  const debt = account.balance?.startsWith('-') ? account.balance.slice(1) : hasBalance ? '0' : '';
  const limit = numericAmount(account.credit_limit || '0');
  const usedPercent = limit > 0 && hasBalance ? numericAmount(debt) / limit * 100 : null;
  const showCreditAmount = (value: string) => formatMoney(value?.replace(/\.0+$/, ''), account.currency, { minimumFractionDigits: 0 });
  const available = numericAmount(account.available_credit);
  const amounts = [debt, account.available_credit, account.credit_limit].map(showCreditAmount);
  return (
    <section className="ro-credit-card">
      <div className="ro-credit-heading">
        <div className="ro-credit-name"><span className="ro-credit-tag">信用账户{account.currency !== 'CNY' && ` · ${account.currency}`}</span><h2><button type="button" className="ro-credit-edit" aria-label={`编辑${account.name}`} onClick={onEdit}>{account.name}<Pencil size={14} aria-hidden="true" /></button></h2></div>
        <button type="button" className="ro-repay-button" disabled={!canRepay} onClick={onRepay}>立即还款</button>
      </div>
      <div className={`ro-credit-stats${amounts.some(text => text.length > 10) ? ' ro-credit-stats-long' : ''}`}>
        <div><span>当前欠款</span><strong>{amounts[0]}</strong></div>
        <div><span>{available < 0 ? '可用（超额）' : '剩余可用额度'}</span><strong className={available > 0 ? 'ro-credit-available' : undefined}>{amounts[1]}</strong></div>
        <div><span>授信总额度</span><strong>{amounts[2]}</strong></div>
      </div>
      {usedPercent !== null && <div className="ro-credit-usage"><span>额度已用 {usedPercent.toLocaleString('zh-CN', { maximumFractionDigits: 1 })}%</span><div className="ro-credit-track" aria-hidden="true"><span style={{ width: `${Math.min(100, usedPercent)}%` }} /></div></div>}
    </section>
  );
}

function NormalAccountRow({ account, onEdit }: { account: Account; onEdit: () => void }) {
  const id = useId();
  const balance = formatMoney(account.balance, account.currency);
  return (
    <button type="button" className={`ro-normal-account-row${balance.length > 13 ? ' ro-account-long-balance' : ''}`} aria-label={`编辑${account.name}`} aria-describedby={`${id}-opening ${id}-balance`} onClick={onEdit}>
      <div className="ro-account-copy">
        <h3>{account.name}</h3>
        <span id={`${id}-opening`}>{account.opening_balance?.trim() ? `期初 ${formatMoney(account.opening_balance, account.currency)}` : '设置期初余额'}</span>
      </div>
      <strong className="ro-account-balance" id={`${id}-balance`}><span className="visually-hidden">余额 </span>{balance}</strong>
      <ChevronRight className="ro-account-chevron" size={15} aria-hidden="true" />
    </button>
  );
}
