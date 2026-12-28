import type { Account, AccountSuggestion, Candidate, ReceiptPosting } from '../types';
import issuers from '../../../server/receipt_issuers.json';
import { isCardType, splitCardName } from './cardName';
import { newId } from './money';
import { receiptInput } from './receiptImages';
import { receiptItems } from './receiptItems';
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
const aliases = new Map(Object.entries(issuers).flatMap(([name, list]) =>
  [name, ...list].map(alias => [normal(alias), name] as const)));
const products = new Map([
  ['微信支付零钱', '微信零钱'], ['微信零钱通', '零钱通'], ['支付宝账户余额', '支付宝余额'],
  ['支付宝余额宝', '余额宝'], ['支付宝花呗', '花呗'],
]);
const productTypes = new Map([
  ['现金', 'cash'], ['微信零钱', 'wallet'], ['零钱通', 'wallet'], ['支付宝余额', 'wallet'],
  ['余额宝', 'wallet'], ['花呗', 'credit'], ['京东白条', 'credit'],
]);

function accountLabel(name: string, type = '') {
  const text = normal(name).replace(/^(?:付款方式|支付方式|退款方式|到账账户|转入账户|转出账户|发卡行|发卡银行):?/, '')
    .replace(/^银行卡\((.*)\)$/, '$1').replace(/^银行卡[:-]?/, '').replace(/\(\*+\)$/, '')
    .replace(/(\((?:尾号:?|\*+)?\d{4}\))(信用卡|贷记卡|储蓄卡|借记卡)$/, '$2$1');
  const product = type === 'wallet' && text === '微信' ? '微信零钱'
    : type === 'wallet' && text === '支付宝' ? '支付宝余额' : products.get(text) ?? text;
  const productType = productTypes.get(product);
  if (productType) return { name: product, type: productType, tail: '' };
  const suffix = text.match(/^(信用卡|贷记卡|储蓄卡|借记卡)?\(?(?:尾号:?)?\**(\d{4})\)?$/);
  if (suffix && (suffix[1] || /银行卡|尾号|\*|\(\d{4}\)/.test(normal(name)))) {
    const kind = suffix[1] ? (/信用|贷记/.test(suffix[1]) ? 'credit' : 'bank') : type;
    return { name: '', type: kind, tail: suffix[2] };
  }
  const match = text.match(/^([a-z\u4e00-\u9fff]+?)(?:visa|银联|万事达)?[-·]?(信用卡|贷记卡|储蓄卡|借记卡)?(?:[(-]?(?:尾号:?)?\**(\d{4})\)?)?$/);
  const bank = match && aliases.get(match[1]);
  if (!bank) return undefined;
  const kind = match[2] ? (/信用|贷记/.test(match[2]) ? 'credit' : 'bank') : type;
  return { name: bank, type: kind, tail: match[3] ?? '' };
}

function accountMatches(accounts: Account[], text: string, currency: string, kind = '') {
  const label = accountLabel(text, kind);
  const exact: Account[] = [], nicknames: Account[] = [], possible: Account[] = [];
  let related = 0;
  let competingRegion = false;
  for (const item of accounts) {
    if (item.currency !== currency || (kind && item.type !== kind)) continue;
    if (!label) {
      if (kind && normal(item.name) === normal(text)) exact.push(item);
      continue;
    }
    if (label.type ? item.type !== label.type : !isCardType(item.type)) continue;
    const stored = accountLabel(item.name, item.type);
    if (label.tail && (stored?.tail || splitCardName(item.name, item.type).tail) === label.tail) {
      if (!label.name) exact.push(item);
      else if (!stored?.name) {
        const text = normal(item.name);
        const banks = new Set([...aliases].filter(([alias]) => text.includes(alias)).map(([, bank]) => bank));
        if ((banks.size === 1 && banks.has(label.name)) || (!banks.size && !/银行|农信|信用社/.test(text))) {
          nicknames.push(item);
        }
      }
    }
    if (!label.name) continue;
    if (!stored) {
      if (label.name === '农信' && /农信|农村信用/.test(item.name)) competingRegion = true;
      continue;
    }
    if (stored.type !== item.type || stored.name.replace(/^福建/, '') !== label.name.replace(/^福建/, '')) continue;
    related++;
    if (stored.tail === label.tail) exact.push(item);
    else if (!stored.tail || !label.tail) possible.push(item);
  }
  const matches = [...exact, ...nicknames, ...possible];
  const unique = !competingRegion && ((label?.tail && (exact.length === 1 || (!exact.length && nicknames.length === 1)))
    || (matches.length === 1 && related <= 1));
  return { matches, account: unique ? matches[0] : undefined, related: competingRegion || related > 0 || matches.length > 0 };
}

// Callers supply the current book's accounts only. Never infer the issuer from an icon.
export function matchReceiptAccount(accounts: Account[], text: string, currency: string) {
  return accountMatches(accounts, text, currency).account;
}

export function sameReceiptAccount(account: Account, target: AccountSuggestion & { currency: string }) {
  return account.type === target.type && account.currency === target.currency && normal(account.name) === normal(target.name);
}

export function matchingReceiptAccounts(accounts: Account[], suggestion: AccountSuggestion, currency: string) {
  return accountMatches(accounts, suggestion.name, currency, suggestion.type).matches;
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
  const { related, account } = accountMatches(accounts, hint.name, row.currency, hint.type);
  if (!related) return { action: 'create', hint } as const;
  if (account && account.id !== (side === 'account_id' ? row.to_account_id : row.account_id)) {
    return { action: 'reuse', hint, account } as const;
  }
  return { action: 'review', hint } as const;
}

// Older tasks may still carry a suggestion for a card that now exists.
// Resolve it before rendering so the summary, editor and posting agree.
export function withMatchedReceiptAccounts(row: Candidate, accounts: Account[]) {
  let resolved = row;
  for (const side of receiptSides) {
    const plan = receiptAccountPlan(resolved, side, accounts);
    if (plan.action === 'reuse') resolved = { ...resolved, [side]: plan.account.id };
  }
  return resolved;
}

export function missingRequiredAccount(row: Candidate, side: AccountSide, accounts: Account[]) {
  const required = row.type === 'transfer' ||
    (side === 'account_id' && row.fund_flow && row.fund_flow !== 'borrow_spend');
  if (!required || row[side]) return false;
  return !['create', 'reuse'].includes(receiptAccountPlan(row, side, accounts).action);
}

export function receiptPosting(row: Candidate, accounts: Account[]): ReceiptPosting {
  const result: ReceiptPosting = {
    ...normalizeRecordInput(receiptInput(row), row).record,
    ...(row.items?.length ? { items: receiptItems(row).items } : {}),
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
