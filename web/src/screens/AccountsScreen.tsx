import { useState } from 'react';
import { ArrowLeftRight, Banknote, CreditCard, Landmark, Pencil, Plus, Trash2, Wallet, WalletCards } from 'lucide-react';
import { useApp } from '../AppContext';
import type { Account, AccountType, RecordInput } from '../types';
import { amountInput, formatMoney } from '../utils/money';
import { RecordFormSheet } from '../components/RecordForm';
import { Button, EmptyState, Field, IconButton, Sheet, TopBar } from '../components/ui';

const accountTypes: { id: AccountType; name: string }[] = [
  { id: 'cash', name: '现金' },
  { id: 'bank', name: '银行卡' },
  { id: 'wallet', name: '钱包' },
  { id: 'credit', name: '信用账户' },
  { id: 'asset', name: '其他资产' },
];

export function AccountsScreen() {
  const { book, accounts, api, refreshBook, notify } = useApp();
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<Account | null>(null);
  const [deleting, setDeleting] = useState<Account | null>(null);
  const [form, setForm] = useState({ name: '', type: 'cash' as AccountType, currency: 'CNY', opening_balance: '', credit_limit: '' });
  const [busy, setBusy] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferPreset, setTransferPreset] = useState<Partial<RecordInput>>({ type: 'transfer' });
  const openEditor = (account?: Account) => {
    setEditing(account || null);
    setForm(account ? {
      name: account.name,
      type: account.type,
      currency: account.currency,
      opening_balance: account.opening_balance,
      credit_limit: account.credit_limit,
    } : { name: '', type: 'cash', currency: book?.currency || 'CNY', opening_balance: '', credit_limit: '' });
    setEditorOpen(true);
  };
  const save = async () => {
    if (!book || !form.name.trim()) return;
    setBusy(true);
    try {
      const payload = { ...form, name: form.name.trim(), opening_balance: form.opening_balance || '0', credit_limit: form.credit_limit || '0' };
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
    if (!book || !deleting) return;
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
    <main className="page">
      <TopBar title="账户与额度" back action={<IconButton label="新建账户" onClick={() => openEditor()}><Plus size={23} /></IconButton>} />
      <div className="page-action-row"><Button variant="secondary" icon={<ArrowLeftRight size={20} />} disabled={accounts.length < 2} onClick={() => openTransfer()}>转账</Button><Button icon={<Plus size={20} />} onClick={() => openEditor()}>添加账户</Button></div>
      <p className="page-intro">额度按账面记录估算</p>
      {accounts.length ? <div className="account-list">{accounts.map((account) => <AccountCard key={account.id} account={account} onEdit={() => openEditor(account)} onDelete={() => setDeleting(account)} onRepay={() => openTransfer(account)} />)}</div> : <div className="card"><EmptyState icon={<WalletCards size={29} />} title="还没有账户" action={<Button onClick={() => openEditor()}>添加第一个账户</Button>}>账户可不设置期初，先记录流水后再补充。</EmptyState></div>}
      <Sheet open={editorOpen} onClose={() => setEditorOpen(false)} title={editing ? '编辑账户' : '添加账户'} footer={<Button size="large" loading={busy} disabled={!form.name.trim()} onClick={save}>保存账户</Button>}>
        <Field label="账户名称"><input value={form.name} onChange={(event) => setForm((previous) => ({ ...previous, name: event.target.value }))} placeholder="例如：银行卡" /></Field>
        <Field label="账户类型"><select value={form.type} onChange={(event) => setForm((previous) => ({ ...previous, type: event.target.value as AccountType }))}>{accountTypes.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}</select></Field>
        <Field label="币种"><select value={form.currency} onChange={(event) => setForm((previous) => ({ ...previous, currency: event.target.value }))}>{['CNY', 'USD', 'HKD', 'EUR', 'JPY', 'USDT'].map((currency) => <option key={currency}>{currency}</option>)}</select></Field>
        <Field label="期初余额" hint="信用账户已有欠款时填写负数；期初不计入收入"><input inputMode="decimal" value={form.opening_balance} onChange={(event) => setForm((previous) => ({ ...previous, opening_balance: event.target.value.replace(/[^\d.-]/g, '') }))} placeholder="0.00" /></Field>
        {form.type === 'credit' && <Field label="信用总额度"><input inputMode="decimal" value={form.credit_limit} onChange={(event) => setForm((previous) => ({ ...previous, credit_limit: amountInput(event.target.value) }))} placeholder="0.00" /></Field>}
      </Sheet>
      <Sheet open={Boolean(deleting)} onClose={() => setDeleting(null)} title="删除账户？" footer={<Button size="large" variant="danger" loading={busy} onClick={remove}>删除账户</Button>}>
        <p className="confirm-copy">仅当“{deleting?.name}”没有被任何记录使用时才能删除。服务器会返回具体原因，不会强行移除历史账目。</p><Button variant="ghost" onClick={() => setDeleting(null)}>取消</Button>
      </Sheet>
      <RecordFormSheet open={transferOpen} onClose={() => setTransferOpen(false)} defaultType="transfer" preset={transferPreset} />
    </main>
  );
}

function AccountCard({ account, onEdit, onDelete, onRepay }: { account: Account; onEdit: () => void; onDelete: () => void; onRepay: () => void }) {
  const Icon = account.type === 'bank' ? Landmark : account.type === 'credit' ? CreditCard : account.type === 'cash' ? Banknote : account.type === 'wallet' ? Wallet : WalletCards;
  const debt = account.balance.startsWith('-') ? account.balance.slice(1) : '0';
  return (
    <section className="card account-card">
      <div className="account-card-heading"><span className="account-icon"><Icon size={23} /></span><span><h2>{account.name}</h2><p>{accountTypes.find((type) => type.id === account.type)?.name} · {account.currency}</p></span><IconButton label={`编辑${account.name}`} onClick={onEdit}><Pencil size={20} /></IconButton></div>
      {account.type === 'credit' ? (
        <div className="credit-stats"><div><span>当前欠款</span><strong>{formatMoney(debt, account.currency)}</strong></div><div><span>剩余额度</span><strong>{formatMoney(account.available_credit, account.currency)}</strong></div><div><span>总额度</span><span>{formatMoney(account.credit_limit, account.currency)}</span></div></div>
      ) : (
        <div className="account-balance"><span>当前余额</span><strong>{formatMoney(account.balance, account.currency)}</strong>{!account.opening_balance && <button type="button" className="text-button" onClick={onEdit}>设置期初</button>}</div>
      )}
      <div className="account-card-actions">{account.type === 'credit' && <Button size="small" variant="secondary" icon={<ArrowLeftRight size={18} />} onClick={onRepay}>还款</Button>}<Button size="small" variant="ghost" icon={<Trash2 size={18} />} onClick={onDelete}>删除</Button></div>
    </section>
  );
}
