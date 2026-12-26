import { AdvanceCenter } from '../components/Advances';
import { useMemo, useState } from 'react';
import { Landmark, HandCoins, ArrowLeftRight, ChevronRight, CreditCard, Plus, WalletCards } from 'lucide-react';
import { useApp } from '../AppContext';
import type { Account, GoldAccount, RecordInput } from '../types';
import { compareAmounts, formatMoney, subtractAmounts } from '../utils/money';
import { accountTotal } from '../utils/overview';
import { resolveAccountIcon } from '../utils/accountIcons';
import { AccountIcon } from '../components/AccountIcon';
import { AccountEditor, CreditSummary } from '../components/Accounts';
import { GoldCard } from '../components/GoldAccount';
import { RecordFormSheet } from '../components/RecordForm';
import { Button, EmptyState, InlineNotice, Sheet } from '../components/ui';
import '../styles/hy-accounts.css';

export function AccountsScreen() {
  const { book, accounts, records, receivables, gold, loading, connection, navigate } = useApp();
  const [settlement, setSettlement] = useState<Account | null>(null);
  const [editing, setEditing] = useState<GoldAccount | 'new' | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const [repayOpen, setRepayOpen] = useState(false);
  const [transferPreset, setTransferPreset] = useState<Partial<RecordInput>>({ type: 'transfer' });
  const creditAccounts = accounts.filter((account) => account.type === 'credit');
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
  const newAccount = () => book ? setEditing('new') : navigate('books', 'new');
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
            <button type="button" onClick={newAccount}><Plus size={14} />新建账户</button>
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
                      aria-label={needsSettlement ? undefined : `查看${account.name}，余额 ${balance}`}
                      onClick={() => needsSettlement ? setSettlement(account) : navigate('account', account.id)}>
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
          {gold.map(account => <GoldCard key={account.id} account={account} onEdit={() => setEditing(account)} />)}
          {creditAccounts.map(account => <CreditAccountCard key={account.id} account={account} onOpen={() => navigate('account', account.id)} />)}
        </>
      ) : (
        <section className="ro-card"><EmptyState icon={<WalletCards size={29} />} title={book ? '还没有账户' : '还没有账本'} action={<Button onClick={newAccount}>{book ? '添加第一个账户' : '新建账本'}</Button>} /></section>
      )}

      <Sheet open={repayOpen} onClose={() => setRepayOpen(false)} title="选择还款账户">
        <div className="action-list">
          {creditAccounts.map(account => <button key={account.id} type="button" onClick={() => openTransfer(account)}>
            <div><AccountIcon id={resolveAccountIcon(account)} size={32} /></div>
            <span><strong>{account.name}{account.currency !== 'CNY' && ` · ${account.currency}`}</strong></span><ChevronRight size={18} />
          </button>)}
        </div>
      </Sheet>
      {editing && <AccountEditor editing={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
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

function CreditAccountCard({ account, onOpen }: { account: Account; onOpen: () => void }) {
  return (
    <section className="asset-group">
      <button type="button" className="asset-account-link" onClick={onOpen}>
        <span className="asset-account-name">
          <AccountIcon id={resolveAccountIcon(account)} size={26} />
          <span>{account.name}{account.currency !== 'CNY' && ` · ${account.currency}`}</span>
          <ChevronRight size={15} aria-hidden />
        </span>
        <span className="asset-account-surface asset-credit"><CreditSummary account={account} /></span>
      </button>
    </section>
  );
}
