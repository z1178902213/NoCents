import { useEffect, useState } from 'react';
import { useApp } from '../AppContext';
import type { Account, AccountType, GoldAccount } from '../types';
import { compareAmounts, formatMoney, numericAmount } from '../utils/money';
import { creditFigures } from '../utils/credit';
import { cardNameInput, isCardType, splitCardName } from '../utils/cardName';
import { AccountIconPicker } from './AccountIconPicker';
import { CardTailField } from './CardTailField';
import { ChoiceField } from './ChoiceField';
import { GoldFields } from './GoldAccount';
import { goldChange } from '../utils/goldTrade';
import { Button, Field, Sheet } from './ui';
import { BalanceAnchor } from './BalanceAnchor';
import { anchorUpdate, validAnchorDate, validBalance } from '../utils/statements';

type EditorType = AccountType | 'gold';
export const accountTypes: { id: EditorType; name: string }[] = [
  { id: 'cash', name: '现金' },
  { id: 'bank', name: '银行卡' },
  { id: 'wallet', name: '钱包' },
  { id: 'credit', name: '信用账户' },
  { id: 'gold', name: '黄金' },
  { id: 'asset', name: '其他资产' },
];

export function CreditSummary({ account }: { account: Account }) {
  const balance = account.balance?.trim();
  const debt = balance && compareAmounts(balance, '0') < 0 ? balance.slice(1) : balance ? '0' : '';
  const limit = numericAmount(account.credit_limit);
  const usage = limit > 0 && debt ? Math.min(100, numericAmount(debt) / limit * 100) : null;
  const money = (value: string) => value?.trim() ? formatMoney(value, account.currency) : '—';
  const available = money(account.available_credit);
  const surplus = balance && compareAmounts(balance, '0') > 0;
  return <>
    <span className="asset-credit-total">
      <span>{numericAmount(account.available_credit) < 0 ? '可用（超额）' : '可用额度'}</span>
      <strong data-long={available.length > 13}>{available}</strong>
    </span>
    {usage !== null && <span className="asset-credit-track" aria-hidden="true"><span style={{ width: `${usage}%` }} /></span>}
    <span className="asset-credit-details">
      <span>{surplus ? '溢缴款' : '已用额度'} <strong>{money(surplus ? balance : debt)}</strong></span>
      <span>额度 <strong>{money(account.credit_limit)}</strong></span>
    </span>
  </>;
}

export function AccountEditor({ editing, onClose, onDeleted = onClose }: {
  editing: Account | GoldAccount | null;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const { book, accounts, gold: holdings, api, refreshBook, notify } = useApp();
  const card = editing && 'opening_balance' in editing ? editing : undefined;
  const gold = editing && 'grams' in editing ? editing : undefined;
  const cardName = card && splitCardName(card.name, card.type);
  const [form, setForm] = useState({
    name: cardName?.name ?? editing?.name ?? '',
    icon: editing?.icon || '',
    type: (gold ? 'gold' : card?.type ?? 'cash') as EditorType,
    currency: gold ? 'CNY' : card?.currency ?? book?.currency ?? 'CNY',
    opening_balance: card?.opening_balance ?? '',
    credit_limit: card?.credit_limit ?? '',
  });
  const [grams, setGrams] = useState(gold?.grams ?? '');
  const [anchorDate, setAnchorDate] = useState(card?.anchor_date || '');
  const [anchorBalance, setAnchorBalance] = useState(card?.anchor_balance || '');
  const anchor = anchorUpdate(card ?? {}, anchorDate, anchorBalance);
  const [tradePrice, setTradePrice] = useState('');
  const [tradeSupport, setTradeSupport] = useState<boolean>();
  const [tail, setTail] = useState(cardName?.tail ?? '');
  const [used, setUsed] = useState(card?.balance.replace(/^[+-]/, '') ?? '');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const isGold = form.type === 'gold';
  const reference = gold ?? holdings[0];
  const canRecordTrades = reference ? 'trades' in reference : tradeSupport;
  useEffect(() => {
    if (!isGold || reference || !api.supportsGoldTrades) return;
    let current = true;
    void api.supportsGoldTrades().then(supported => { if (current) setTradeSupport(supported); });
    return () => { current = false; };
  }, [isGold, reference, api]);
  const change = goldChange(grams, canRecordTrades ? tradePrice : '', gold?.grams);
  const surplus = card && compareAmounts(card.balance, '0') > 0;
  const currencies = [...new Set(['CNY', form.currency, book?.currency, ...accounts.map(account => account.currency)].filter((unit): unit is string => Boolean(unit)))];
  const validOpening = form.type === 'credit' ? !used || /^\+?(?:\d+(?:\.\d*)?|\.\d+)$/.test(used)
    : !form.opening_balance || /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(form.opening_balance);
  const validLimit = form.type !== 'credit' || !form.credit_limit || /^\+?(?:\d+(?:\.\d*)?|\.\d+)$/.test(form.credit_limit);
  const title = cardNameInput(form.name, form.type, tail, editing?.name);
  const canSave = isGold ? change.validGrams && change.validPrice && form.name.trim().length <= 100
    : Boolean(title.name) && !title.error && validOpening && validLimit && validBalance(anchorBalance) && validAnchorDate(anchorDate);
  const figures = form.type === 'credit' && validLimit && validOpening
    ? creditFigures(form.credit_limit, used, card) : null;
  const save = async () => {
    if (!book || busy || !canSave) return;
    setBusy(true);
    try {
      if (form.type === 'gold') {
        if (!api.saveGold) throw new Error('连接智账服务后可添加黄金账户');
        await api.saveGold(book.id, { name: form.name.trim() || '黄金', icon: form.icon, ...change.data }, editing?.id);
      } else {
        const limit = form.type === 'credit' ? form.credit_limit : editing && 'credit_limit' in editing ? editing.credit_limit : '';
        const payload = {
          ...form, type: form.type, name: title.name,
          ...anchor,
          opening_balance: figures?.opening ?? (form.opening_balance || '0').replace(/\.$/, ''),
          credit_limit: (limit || '0').replace(/\.$/, ''),
        };
        if (editing) await api.updateAccount(book.id, editing.id, payload);
        else await api.createAccount(book.id, payload);
      }
      await refreshBook();
      notify(editing ? '账户已保存' : '账户已添加', 'success');
      onClose();
    } catch (error) {
      notify(error instanceof Error ? error.message : '保存失败', 'error');
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!book || !editing || busy) return;
    setBusy(true);
    try {
      if ('grams' in editing) {
        if (!api.deleteGold) throw new Error('请连接智账服务');
        await api.deleteGold(book.id, editing.id);
      } else await api.deleteAccount(book.id, editing.id);
      await refreshBook();
      notify('账户已删除', 'success');
      onDeleted();
    } catch (error) {
      notify(error instanceof Error ? error.message : '删除失败', 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Sheet open dismissDisabled={busy} onClose={onClose} title={editing ? '编辑账户' : '添加账户'} footer={<Button size="large" loading={busy} disabled={!canSave} onClick={save}>保存账户</Button>}>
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
          {isGold ? <GoldFields grams={grams} onChange={setGrams} change={change} reference={reference}
            canRecordTrades={canRecordTrades} price={tradePrice} onPrice={setTradePrice} /> : <>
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
            {card && 'anchor_date' in card && <>
              <BalanceAnchor date={anchorDate} balance={anchorBalance} change={(date, balance) => {
                setAnchorDate(date);
                setAnchorBalance(balance);
              }} />
              {'anchor_date' in anchor && <p className="confirm-copy">{anchorDate
                ? '保存后，基准日及更早的补账不再改变当前余额。'
                : '清除后，账户余额将从期初开始按全部流水重算。'}</p>}
            </>}
          </>}
          {editing && <Button variant="danger" onClick={() => setConfirmDelete(true)}>删除账户</Button>}
        </fieldset>
      </Sheet>
      <Sheet open={confirmDelete} dismissDisabled={busy} onClose={() => setConfirmDelete(false)} title="删除账户？" footer={<Button size="large" variant="danger" loading={busy} onClick={remove}>删除账户</Button>}>
        <p className="confirm-copy">{editing && 'grams' in editing
          ? `删除“${editing.name}”及全部交易和每日盈亏？`
          : `确认删除“${editing?.name}”？`}</p>
        <Button variant="ghost" disabled={busy} onClick={() => setConfirmDelete(false)}>取消</Button>
      </Sheet>
    </>
  );
}
