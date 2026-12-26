import { HelpBubble } from './HelpBubble';
import { useLayoutEffect, useRef, useState } from 'react';
import { useApp } from '../AppContext';
import type { Account, AccountSuggestion, Candidate } from '../types';
import { resolveAccountIcon } from '../utils/accountIcons';
import { defaultReceiptLimit, matchingReceiptAccounts, receiptAccountPlan, receiptAccountTypes, sameReceiptAccount, type AccountSide } from '../utils/receiptAccounts';
import { AccountIcon } from './AccountIcon';
import { CardTailField } from './CardTailField';
import { cardNameInput, isCardType, splitCardName } from '../utils/cardName';
import { ChoiceField } from './ChoiceField';
import { Button, Field, InlineNotice, Segmented, Sheet } from './ui';

export type ReceiptAccountSelection = { candidate: Candidate; side: AccountSide };

export function ReceiptAccountSheet({ selection: { candidate, side }, onUse, onClose }: {
  selection: ReceiptAccountSelection; onUse: (account: Account) => void; onClose: () => void;
}) {
  const { accounts, api, book, notify, rememberAccount } = useApp();
  const incoming = side === 'to_account_id';
  const suggestion = incoming ? candidate.to_account_suggestion : candidate.account_suggestion;
  const excluded = incoming ? candidate.account_id : candidate.to_account_id;
  const currency = candidate.currency;
  const [latest, setLatest] = useState<Account[]>();
  const available = (latest ?? accounts).filter(a => a.book_id === book?.id && a.currency === currency &&
    a.type !== 'receivable' && a.type !== 'payable');
  const options = available.filter(item => item.id !== excluded);
  const matches = suggestion ? matchingReceiptAccounts(options, suggestion, currency) : [];
  const [mode, setMode] = useState<'new' | 'existing'>(() =>
    !options.length || receiptAccountPlan(candidate, side, available).action === 'create' ? 'new' : 'existing');
  const [selected, setSelected] = useState(candidate[side] || (matches.length === 1 ? matches[0].id : ''));
  const initial = splitCardName(suggestion?.name ?? '', suggestion?.type ?? 'bank');
  const [name, setName] = useState(initial.name);
  const [tail, setTail] = useState(initial.tail);
  const [type, setType] = useState<AccountSuggestion['type']>(suggestion?.type ?? 'bank');
  const [limit, setLimit] = useState(() => defaultReceiptLimit(suggestion, currency));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const account = options.find(item => item.id === selected);
  const title = cardNameInput(name, type, tail);
  const input = { name: title.name, type, currency };
  const duplicate = available.some(a => sameReceiptAccount(a, input));
  const validLimit = type !== 'credit' || !limit || /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(limit);
  const creating = mode === 'new';
  const role = incoming ? '转入账户' : candidate.type === 'transfer' ? '转出账户' :
    candidate.type === 'expense' ? '付款账户' : '到账账户';
  const useAccount = (chosen: Account, created = false) => {
    if (!active.current || chosen.book_id !== book?.id || chosen.currency !== currency || chosen.id === excluded) return;
    rememberAccount(chosen);
    onUse(chosen);
    if (created) notify('账户已创建并选中，账目尚未提交', 'success');
  };
  const save = async () => {
    if (!book || busy) return;
    if (!creating) return account && useAccount(account);
    if (!input.name || title.error || duplicate || !validLimit) return;
    setBusy(true);
    setError('');
    try {
      // Also check older servers that ignore the optional creation guard.
      const fresh = await api.listAccounts(book.id);
      if (!active.current) return;
      setLatest(fresh);
      if (fresh.some(a => a.book_id === book.id && sameReceiptAccount(a, input))) return;
      const created = await api.createAccount(book.id, {
        ...input, prevent_duplicate: true, opening_balance: '0',
        credit_limit: type === 'credit' && limit ? limit.replace(/\.$/, '') : '0',
      });
      useAccount(created, true);
    } catch (reason) {
      if (active.current) setError(reason instanceof Error ? reason.message : '创建失败，请重试');
    } finally {
      if (active.current) setBusy(false);
    }
  };
  return <Sheet open title={role} className="receipt-account-sheet" dismissDisabled={busy} onClose={onClose}
    headingAction={creating && <HelpBubble label="新账户余额说明">期初余额为 0{currency === 'CNY' ? ' 元' : ' ' + currency}，可在资产页修改。</HelpBubble>}
    footer={<Button size="large" loading={busy} onClick={save}
      disabled={creating ? !input.name || title.error !== undefined || duplicate || !validLimit : !account}>
      {creating ? '创建并选中' : '使用此账户'}
    </Button>}>
    <fieldset className="entry-fieldset" disabled={busy}>
      {suggestion && <div className="receipt-account-hint"><AccountIcon id={resolveAccountIcon(suggestion)} size={30} />
        <span>图片中识别到<strong>{suggestion.name}</strong></span></div>}
      {options.length > 0 && <Segmented label="账户操作" value={mode}
        options={[{ value: 'existing', label: '选择已有' }, { value: 'new', label: '新建账户' }]}
        onChange={value => { setMode(value); setError(''); }} />}
      {creating ? <>
        <Field label="账户名称" error={duplicate ? '已有同名账户，请选择已有账户或修改名称' : undefined}>
          <input name="receipt-account-name" maxLength={100} value={name} placeholder="输入账户名称"
            onChange={event => { setName(event.target.value); setError(''); }} />
        </Field>
        <Field label="账户类型">
          <ChoiceField label="账户类型" value={type} options={receiptAccountTypes}
            onChange={value => setType(value as AccountSuggestion['type'])} />
        </Field>
        {isCardType(type) && <CardTailField value={tail} onChange={setTail} error={title.error} />}
        {type === 'credit' && <Field label="信用总额度（选填）" error={validLimit ? undefined : '请输入非负金额'}>
          <input name="credit_limit" inputMode="decimal" value={limit} placeholder="可稍后在资产页填写"
            onChange={event => setLimit(event.target.value)} />
        </Field>}
      </> : <>
        {matches.length > 0 && <p>有相似账户，请核对名称和卡号尾号。</p>}
        <ChoiceField label="选择账户" value={selected} onChange={setSelected}
          options={[...matches, ...options.filter(a => !matches.includes(a))].map(a => ({
            value: a.id, label: a.name, icon: resolveAccountIcon(a),
          }))} />
      </>}
      {error && <InlineNotice tone="error">{error}</InlineNotice>}
    </fieldset>
  </Sheet>;
}
