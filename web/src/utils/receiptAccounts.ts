import type { Account, AccountSuggestion, Candidate, ReceiptPosting } from '../types';
import { accountIcons, resolveAccountIcon } from './accountIcons';
import { newId } from './money';
import { receiptInput } from './receiptImages';
import { normalizeRecordInput } from './recordForm';

export type AccountSide = 'account_id' | 'to_account_id';
export const receiptSides: AccountSide[] = ['account_id', 'to_account_id'];

export function defaultReceiptLimit(hint: AccountSuggestion | undefined, currency: string) {
  return currency === 'CNY' && hint?.type === 'credit' && hint.name.includes('信用卡') ? '10000' : '';
}
export const receiptAccountTypes = [
  { value: 'bank', label: '银行卡' }, { value: 'credit', label: '信用账户' },
  { value: 'wallet', label: '钱包' }, { value: 'cash', label: '现金' },
];
const normal = (name: string) => name.normalize('NFKC').replace(/\s/g, '').toLowerCase();
const suffix = (name: string) => normal(name).match(/(?:^|\D)(\d{4})\)?$/)?.[1];
const bankIcons = new Set(accountIcons.filter(item => item.group === '银行').map(item => item.id));

export function sameReceiptAccount(account: Account, target: AccountSuggestion & { currency: string }) {
  return account.type === target.type && account.currency === target.currency && normal(account.name) === normal(target.name);
}

// A similar name can guide the picker, but never assigns a card by itself.
export function matchingReceiptAccounts(accounts: Account[], suggestion: AccountSuggestion, currency: string) {
  const target = { ...suggestion, currency };
  const bank = resolveAccountIcon(suggestion);
  const digits = suffix(suggestion.name);
  const exact: Account[] = [], possible: Account[] = [];
  for (const item of accounts) {
    if (item.type !== suggestion.type || item.currency !== currency) continue;
    if (sameReceiptAccount(item, target)) exact.push(item);
    else if (bankIcons.has(bank) && resolveAccountIcon({ name: item.name, type: item.type }) === bank &&
      (!digits || !suffix(item.name) || digits === suffix(item.name))) possible.push(item);
  }
  return [...exact, ...possible];
}

export function sharedSuggestion(rows: Candidate[], key: 'account_suggestion' | 'to_account_suggestion') {
  const first = rows[0]?.[key];
  return first && rows.every(row => row[key]?.name === first.name && row[key]?.type === first.type) ? first : undefined;
}

export function receiptAccountPlan(row: Candidate, side: AccountSide, accounts: Account[]) {
  const hint = side === 'account_id' ? row.account_suggestion : row.to_account_suggestion;
  if (!hint || row[side] || row.fund_flow === 'borrow_spend' || (side === 'to_account_id' && row.type !== 'transfer')) {
    return { action: 'none' } as const;
  }
  if (row.skippedAccountSides?.includes(side)) return { action: 'skip', hint } as const;
  const matches = matchingReceiptAccounts(accounts, hint, row.currency);
  if (!matches.length) return { action: 'create', hint } as const;
  const exact = matches.filter(item => sameReceiptAccount(item, { ...hint, currency: row.currency }));
  if (exact.length === 1 && (matches.length === 1 || suffix(hint.name))
    && exact[0].id !== (side === 'account_id' ? row.to_account_id : row.account_id)) {
    return { action: 'reuse', hint, account: exact[0] } as const;
  }
  return { action: 'review', hint } as const;
}

export function receiptPosting(row: Candidate, accounts: Account[]): ReceiptPosting {
  const result: ReceiptPosting = {
    ...normalizeRecordInput(receiptInput(row), row).record,
    id: row.id || newId(), merged_source_ids: row.mergedSourceIds,
    account_id: row.fund_flow === 'borrow_spend' ? null : row.account_id,
  };
  for (const side of receiptSides) {
    const plan = receiptAccountPlan(row, side, accounts);
    if (plan.action === 'create') result.ensure_accounts = { ...result.ensure_accounts, [side]: plan.hint };
    if (plan.action === 'reuse') result[side] = plan.account.id;
  }
  return result;
}

export function applyReceiptAccount(row: Candidate, side: AccountSide, account: Account): Candidate {
  const to = side === 'to_account_id';
  if (to && row.type !== 'transfer') return row;
  if (account.id === (to ? row.account_id : row.to_account_id) || account.currency !== row.currency) return row;
  const uncertain = row.uncertain.filter(key => key !== side && (to || key !== 'account'));
  return { ...row, [side]: account.id, uncertain, skippedAccountSides: row.skippedAccountSides?.filter(value => value !== side),
    ...(row.type === 'transfer' && row[side] !== account.id ? { to_amount: null } : {}) };
}
