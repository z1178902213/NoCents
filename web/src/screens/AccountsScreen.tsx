import { AdvanceCenter } from '../components/Advances';
import { ChoiceField } from '../components/ChoiceField';
import { useMemo, useState } from 'react';
import { Landmark, HandCoins, ArrowLeftRight, ChevronRight, CreditCard, Plus, WalletCards } from 'lucide-react';
import { useApp } from '../AppContext';
import type { Account, AccountType, GoldAccount, RecordInput } from '../types';
import { compareAmounts, formatMoney, numericAmount, subtractAmounts } from '../utils/money';
import { accountTotal } from '../utils/overview';
import { creditFigures } from '../utils/credit';
import { resolveAccountIcon } from '../utils/accountIcons';
import { AccountIcon } from '../components/AccountIcon';
import { GoldCard, GoldFields, validGoldGrams } from '../components/GoldAccount';
import { AccountIconPicker } from '../components/AccountIconPicker';
import { CardTailField } from '../components/CardTailField';
import { cardNameInput, isCardType, splitCardName } from '../utils/cardName';
import { RecordFormSheet } from '../components/RecordForm';
import { Button, EmptyState, Field, InlineNotice, Sheet } from '../components/ui';
import '../styles/hy-accounts.css';

type EditorType = AccountType | 'gold';
const accountTypes: { id: EditorType; name: string }[] = [
  { id: 'cash', name: '现金' },
  { id: 'bank', name: '银行卡' },
  { id: 'wallet', name: '钱包' },
  { id: 'credit', name: '信用账户' },
  { id: 'gold', name: '黄金' },
  { id: 'asset', name: '其他资产' },
];

export function AccountsScreen() {
  const { book, accounts, records, receivables, gold, api, refreshBook, notify, loading, connection, navigate } = useApp();
  const [settlement, setSettlement] = useState<Account | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<Account | GoldAccount | null>(null);
  const [deleting, setDeleting] = useState<Account | GoldAccount | null>(null);
  const [form, setForm] = useState({ name: '', icon: '', type: 'cash' as EditorType, currency: 'CNY', opening_balance: '', credit_limit: '' });
  const [grams, setGrams] = useState('');
  const [tail, setTail] = useState('');
  const isGold = form.type === 'gold';
  const [used, setUsed] = useState('');
  const card = editing && 'opening_balance' in editing ? editing : undefined;
  const surplus = card && compareAmounts(card.balance, '0') > 0;
  const [busy, setBusy] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [repayOpen, setRepayOpen] = useState(false);
  const [transferPreset, setTransferPreset] = useState<Partial<RecordInput>>({ type: 'transfer' });
  const currencies = [...new Set(['CNY', form.currency, book?.currency, ...accounts.map(account => account.currency)].filter((unit): unit is string => Boolean(unit)))];
  const validOpening = form.type === 'credit' ? !used || /^\+?(?:\d+(?:\.\d*)?|\.\d+)$/.test(used)
    : !form.opening_balance || /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(form.opening_balance);
  const validLimit = form.type !== 'credit' || !form.credit_limit || /^\+?(?:\d+(?:\.\d*)?|\.\d+)$/.test(form.credit_limit);
  const title = cardNameInput(form.name, form.type, tail, editing?.name);
  const canSave = isGold ? validGoldGrams(grams) && form.name.trim().length <= 100 : Boolean(title.name) && !title.error && validOpening && validLimit;
  const creditAccounts = accounts.filter((account) => account.type === 'credit');
  const figures = form.type === 'credit' && validLimit && validOpening
    ? creditFigures(form.credit_limit, used, card) : null;
  const groups = useMemo(() => {
    const groups = new Map<string, Account[]>();
    const used = new Set(records.flatMap(r => [r.account_id, r.to_account_id]));
    const system = receivables.filter(a => used.has(a.id) || compareAmounts(a.balance, '0') !== 0);
    if (gold.length) groups.set('CNY', []);
    for (const account of [...accounts, ...system]) {
      const group = groups.get(account.currency) || [];
      group.push(account);
      groups.set(account.currency, group);
    }
    return Array.from(groups, ([currency, items]) => ({
      currency, items,
      funds: items.filter(account => account.type !== 'credit'),
      credit: items.filter(account => account.type === 'credit'),
    })).sort((a, b) => Number(b.currency === book?.currency) - Number(a.currency === book?.currency));
  }, [accounts, receivables, records, book?.currency, gold.length]);
  const openEditor = (account?: Account | GoldAccount) => {
    if (!book) return navigate('books', 'new');
    setEditing(account || null);
    setUsed(account && 'balance' in account && 'opening_balance' in account ? account.balance.replace(/^[+-]/, '') : '');
    setGrams(account && 'grams' in account ? account.grams : '');
    const cardName = account && 'opening_balance' in account ? splitCardName(account.name, account.type) : undefined;
    setTail(cardName?.tail ?? '');
    setForm(account && 'grams' in account ? {
      name: account.name, icon: account.icon, type: 'gold', currency: 'CNY', opening_balance: '', credit_limit: '',
    } : account ? {
      name: cardName?.name ?? account.name,
      icon: account.icon || '',
      type: account.type,
      currency: account.currency,
      opening_balance: account.opening_balance,
      credit_limit: account.credit_limit,
    } : { name: '', icon: '', type: 'cash', currency: book?.currency || 'CNY', opening_balance: '', credit_limit: '' });
    setEditorOpen(true);
  };
  const save = async () => {
    if (!book || busy || !canSave) return;
    setBusy(true);
    try {
      if (form.type === 'gold') {
        if (!api.saveGold) throw new Error('连接智账服务后可添加黄金账户');
        await api.saveGold(book.id, { name: form.name.trim() || '黄金', icon: form.icon, grams }, editing?.id);
      } else {
        const limit = form.type === 'credit' ? form.credit_limit : editing && 'credit_limit' in editing ? editing.credit_limit : '';
        const payload = {
          ...form, type: form.type, name: title.name,
          opening_balance: figures?.opening ?? (form.opening_balance || '0').replace(/\.$/, ''),
          credit_limit: (limit || '0').replace(/\.$/, ''),
        };
        if (editing) await api.updateAccount(book.id, editing.id, payload);
        else await api.createAccount(book.id, payload);
      }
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
      if ('grams' in deleting) {
        if (!api.deleteGold) throw new Error('请连接智账服务');
        await api.deleteGold(book.id, deleting.id);
      } else await api.deleteAccount(book.id, deleting.id);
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
    setRepayOpen(false);
    setTransferPreset(credit ? { type: 'transfer', title: `${credit.name}还款`, to_account_id: credit.id, currency: credit.currency } : { type: 'transfer', title: '账户转账', currency: book?.currency || 'CNY' });
    setTransferOpen(true);
  };
  return (
    <main className="page hy-accounts with-bottom-nav">
      <h1>资产</h1>

      {connection === 'offline' ? <InlineNotice tone="warning">账户尚未加载<Button variant="ghost" onClick={() => navigate('server')}>去连接</Button></InlineNotice> : (loading || connection === 'checking') && !groups.length ? <section className="ro-card ro-data-status">正在读取账户</section> : groups.length ? (
        <>
          {groups.map(({ currency, items, funds, credit }) => (
            <BalanceSummary key={currency} currency={currency} accounts={items} funds={funds} credit={credit} gold={currency === 'CNY' ? gold : []} />
          ))}
          <div className="asset-actions">
            <button type="button" disabled={accounts.length < 2} onClick={() => openTransfer()}><ArrowLeftRight size={14} />划转</button>
            <button type="button" onClick={() => openEditor()}><Plus size={14} />新建账户</button>
            <button type="button" disabled={!creditAccounts.length || accounts.length < 2} onClick={() => creditAccounts.length === 1 ? openTransfer(creditAccounts[0]) : setRepayOpen(true)}><CreditCard size={14} />还款</button>
          </div>
          {groups.map(({ currency, funds }) => funds.length > 0 && (
            <section key={currency} className="asset-group">
              <h2>资金账户{currency !== 'CNY' && ` · ${currency}`}</h2>
              <div className="asset-list">
                {funds.map(account => {
                  const balance = formatMoney(account.balance, currency);
                  const loan = account.type === 'payable';
                  const needsSettlement = loan || account.type === 'receivable';
                  return (
                    <button key={account.id} type="button" className={balance.length > 12 ? 'asset-long-row' : undefined}
                      aria-label={needsSettlement ? undefined : `编辑${account.name}，余额 ${balance}`}
                      onClick={() => needsSettlement ? setSettlement(account) : openEditor(account)}>
                      {needsSettlement
                        ? <span className={loan ? 'fund-icon loan' : 'fund-icon'}>{loan ? <Landmark size={18} /> : <HandCoins size={18} />}</span>
                        : <AccountIcon id={resolveAccountIcon(account)} size={32} />}
                      <span className="asset-name">{needsSettlement ? loan ? '借款' : '垫付' : account.name}</span>
                      <strong>{balance}</strong><ChevronRight size={14} />
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
          {gold.map(account => <GoldCard key={account.id} account={account} onEdit={() => openEditor(account)} />)}
          {creditAccounts.map(account => <CreditAccountCard key={account.id} account={account} onEdit={() => openEditor(account)} />)}
        </>
      ) : (
        <section className="ro-card"><EmptyState icon={<WalletCards size={29} />} title={book ? '还没有账户' : '还没有账本'} action={<Button onClick={() => openEditor()}>{book ? '添加第一个账户' : '新建账本'}</Button>} /></section>
      )}

      <Sheet open={repayOpen} onClose={() => setRepayOpen(false)} title="选择还款账户">
        <div className="action-list">
          {creditAccounts.map(account => <button key={account.id} type="button" onClick={() => openTransfer(account)}>
            <div><AccountIcon id={resolveAccountIcon(account)} size={32} /></div>
            <span><strong>{account.name}{account.currency !== 'CNY' && ` · ${account.currency}`}</strong></span><ChevronRight size={18} />
          </button>)}
        </div>
      </Sheet>
      <Sheet open={editorOpen} dismissDisabled={busy} onClose={() => setEditorOpen(false)} title={editing ? '编辑账户' : '添加账户'} footer={<Button size="large" loading={busy} disabled={!canSave} onClick={save}>保存账户</Button>}>
        <fieldset className="entry-fieldset" disabled={busy}>
          <AccountIconPicker account={form} onChange={icon => setForm(previous => ({ ...previous, icon }))} />
          <Field label="账户名称"><input value={form.name} onChange={(event) => setForm((previous) => ({ ...previous, name: event.target.value }))} placeholder={isGold ? '黄金' : '账户名称'} /></Field>
          {!(editing && isGold) && <Field label="账户类型">
            <ChoiceField label="账户类型" value={form.type}
              onChange={type => {
                if (isCardType(form.type) && !isCardType(type)) {
                  setForm({ ...form, type: type as EditorType, name: title.name });
                  setTail('');
                } else setForm({ ...form, type: type as EditorType });
              }}
              options={accountTypes.filter(type => type.id !== 'gold' || (!editing && api.saveGold))
                .map(({ id, name }) => ({ value: id, label: name, icon: id }))} />
          </Field>}
          {isCardType(form.type) && <CardTailField value={tail} onChange={setTail} error={title.error} />}
          {isGold ? <GoldFields grams={grams} onChange={setGrams} /> : <>
            {currencies.length > 1 && <Field label="币种">
              <ChoiceField label="币种" value={form.currency} onChange={currency => setForm({ ...form, currency })}
                options={currencies.map(unit => ({ value: unit, label: unit === 'CNY' ? '人民币' : unit }))} />
            </Field>}
            {form.type === 'credit' ? <>
              <div className="credit-inputs">
                <Field label="信用总额度" error={validLimit ? undefined : '请输入非负金额'}><input inputMode="decimal" aria-invalid={!validLimit} value={form.credit_limit} onChange={event => setForm({ ...form, credit_limit: event.target.value })} placeholder="0.00" /></Field>
                <Field label={surplus ? '溢缴款' : '已用额度'} error={validOpening ? undefined : '请输入非负金额'}><input inputMode="decimal" aria-invalid={!validOpening} value={used} onChange={event => setUsed(event.target.value)} placeholder="0.00" /></Field>
              </div>
              <output className="credit-remaining">
                {figures && compareAmounts(figures.available, '0') < 0 ? '可用（超额）' : '可用额度'}
                <strong>{figures && form.credit_limit ? formatMoney(figures.available, form.currency) : '—'}</strong>
              </output>
            </> : <Field label="期初余额" error={validOpening ? undefined : '请输入有效的十进制金额，可为负数'}><input inputMode="decimal" aria-invalid={!validOpening} value={form.opening_balance} onChange={(event) => setForm((previous) => ({ ...previous, opening_balance: event.target.value }))} placeholder="0.00" /></Field>}
          </>}
          {editing && <Button variant="danger" onClick={() => { setEditorOpen(false); setDeleting(editing); }}>删除账户</Button>}
        </fieldset>
      </Sheet>
      <Sheet open={Boolean(deleting)} dismissDisabled={busy} onClose={() => setDeleting(null)} title="删除账户？" footer={<Button size="large" variant="danger" loading={busy} onClick={remove}>删除账户</Button>}>
        <p className="confirm-copy">{deleting && 'grams' in deleting
          ? `删除“${deleting.name}”及全部每日盈亏？`
          : `确认删除“${deleting?.name}”？`}</p>
        <Button variant="ghost" disabled={busy} onClick={() => setDeleting(null)}>取消</Button>
      </Sheet>
      {settlement && <AdvanceCenter account={settlement} onClose={() => setSettlement(null)} />}
      <RecordFormSheet open={transferOpen} onClose={() => setTransferOpen(false)} defaultType="transfer" preset={transferPreset} />
    </main>
  );
}

function BalanceSummary({ currency, accounts, funds, credit, gold }: {
  currency: string;
  accounts: Account[];
  funds: Account[];
  credit: Account[];
  gold: GoldAccount[];
}) {
  const total = accountTotal(accounts, currency, gold);
  const cash = accountTotal(funds, currency);
  const creditBalance = accountTotal(credit, currency);
  // A credit account can have a positive balance after overpayment.
  const hasSurplus = credit.some(account => compareAmounts(account.balance || '0', '0') > 0);
  const creditValue = creditBalance === null || hasSurplus ? creditBalance : subtractAmounts('0', creditBalance);
  const show = (amount: string | null) => amount === null ? '—' : formatMoney(amount, currency);
  const net = total === null && gold.some(item => item.balance === null) ? '等待金价' : show(total);
  const cashText = show(cash);
  const creditText = show(creditValue);
  return (
    <section className="asset-summary">
      <h2>账户总余额{currency !== 'CNY' && ` · ${currency}`}</h2>
      <strong className={net.length > 12 ? 'asset-long-total' : undefined}>{net}</strong>
      <div className={Math.max(cashText.length, creditText.length) > 12 ? 'asset-split asset-stacked' : 'asset-split'}>
        <div>资金账户合计<strong>{cashText}</strong></div>
        <div>{hasSurplus ? '信用账户净额' : '信用卡欠款'}<strong>{creditText}</strong></div>
      </div>
    </section>
  );
}

function CreditAccountCard({ account, onEdit }: { account: Account; onEdit: () => void }) {
  const balance = account.balance?.trim();
  const debt = balance && compareAmounts(balance, '0') < 0 ? balance.slice(1) : balance ? '0' : '';
  const limit = numericAmount(account.credit_limit);
  const usage = limit > 0 && debt ? Math.min(100, numericAmount(debt) / limit * 100) : null;
  const money = (value: string) => value?.trim() ? formatMoney(value, account.currency) : '—';
  const surplus = balance && compareAmounts(balance, '0') > 0;
  return (
    <section className="asset-group">
      <h2 className="asset-credit-name"><AccountIcon id={resolveAccountIcon(account)} size={26} /><span>{account.name}{account.currency !== 'CNY' && ` · ${account.currency}`}</span></h2>
      <button type="button" className="asset-credit" onClick={onEdit}>
        <span className="visually-hidden">编辑{account.name}</span>
        <span className="asset-credit-total">
          <span>{numericAmount(account.available_credit) < 0 ? '可用（超额）' : '可用额度'}</span>
          <strong>{money(account.available_credit)}</strong>
        </span>
        {usage !== null && <span className="asset-credit-track" aria-hidden="true"><span style={{ width: `${usage}%` }} /></span>}
        <span className="asset-credit-details">
          <span>{surplus ? '溢缴款' : '已用额度'} <strong>{money(surplus ? balance : debt)}</strong></span>
          <span>额度 <strong>{money(account.credit_limit)}</strong></span>
        </span>
      </button>
    </section>
  );
}
