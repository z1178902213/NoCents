import { expect, it } from 'vitest';
import type { Account, Candidate } from '../types';
import { applyReceiptAccount, matchingReceiptAccounts, sameReceiptAccount, sharedSuggestion, receiptAccountPlan, receiptPosting } from '../utils/receiptAccounts';
import { receiptInput } from '../utils/receiptImages';

const suggestion = { name: '招商银行信用卡（1234）', type: 'credit' as const };
const card: Account = { ...suggestion, id: 'card', book_id: 'book', currency: 'CNY',
  opening_balance: '0', credit_limit: '0', balance: '0', available_credit: '0' };
const row: Candidate = { id: 'row', source_id: 'task:0', type: 'expense', amount: '21.09', title: '午餐',
  date: '2026-12-19', currency: 'CNY', tags: [], images: ['a'], account_suggestion: suggestion,
  uncertain: ['date', 'account_id'] };

it('同名已有账户可复用，别名仅提示，卡号和币种不同不自动匹配', () => {
  expect(sameReceiptAccount(card, { ...suggestion, name: ' 招商银行 信用卡(1234)', currency: 'CNY' })).toBe(true);
  const alias = { ...card, name: '招行信用卡', id: 'alias' };
  const other = { ...card, name: '招行信用卡（5678）', id: 'other' };
  expect(matchingReceiptAccounts([other, alias, { ...card, currency: 'USD' }, card], suggestion, 'CNY').map(a => a.id))
    .toEqual(['card', 'alias']);
  expect(matchingReceiptAccounts([other, alias], { ...suggestion, name: '招商银行信用卡' }, 'CNY')).toHaveLength(2);
});
it('选中账户后只更新当前候选，提交不携带账户建议，保留日期、原图与其他疑问', () => {
  const picked = applyReceiptAccount(row, 'account_id', card);
  expect(picked).toMatchObject({ account_id: 'card', uncertain: ['date'], images: ['a'], amount: '21.09' });
  expect(row.account_id).toBeUndefined();
  expect(receiptInput({ ...picked, to_account_suggestion: suggestion })).not.toHaveProperty('account_suggestion');
  expect(receiptInput({ ...picked, to_account_suggestion: suggestion })).not.toHaveProperty('to_account_suggestion');
});
it('转入转出独立处理，不改币种、金额，不允许选择同一账户', () => {
  const transfer = { ...row, type: 'transfer' as const, account_id: 'source', uncertain: ['to_account_id'] };
  expect(applyReceiptAccount(transfer, 'to_account_id', card)).toMatchObject({ account_id: 'source', to_account_id: 'card', uncertain: [] });
  expect(applyReceiptAccount(transfer, 'to_account_id', { ...card, id: 'source' })).toBe(transfer);
  expect(applyReceiptAccount(row, 'account_id', { ...card, currency: 'USD' })).toBe(row);
});
it('合并时保留相同建议，冲突不沿用第一张卡', () => {
  expect(sharedSuggestion([row, { ...row }], 'account_suggestion')).toEqual(suggestion);
  expect(sharedSuggestion([row, { ...row, account_suggestion: undefined }], 'account_suggestion')).toBeUndefined();
});

it('确认入账会带上缺失卡片的建卡请求，明确跳过、借款消费或手选账户时不创建', () => {
  expect(receiptPosting(row, []).ensure_accounts).toEqual({ account_id: suggestion });
  const skipped = { ...row, skippedAccountSides: ['account_id' as const] };
  for (const value of [skipped, { ...row, fund_flow: 'borrow_spend' as const }, { ...row, account_id: 'custom' }]) {
    expect(receiptPosting(value, []).ensure_accounts).toBeUndefined();
  }
  expect(receiptInput(skipped)).not.toHaveProperty('skippedAccountSides');
  expect(receiptPosting(row, [card]).account_id).toBe('card');
  expect(receiptPosting(row, [card]).ensure_accounts).toBeUndefined();
  expect(receiptAccountPlan(row, 'account_id', [{ ...card, name: '招行信用卡' }]).action).toBe('review');
  expect(receiptAccountPlan(row, 'account_id', [card, { ...card, id: 'second' }]).action).toBe('review');
});

it('转账两端可独立创建，跳过一端时另一端不受影响', () => {
  const target = { name: '建设银行储蓄卡', type: 'bank' as const };
  const both = { ...row, type: 'transfer' as const, to_account_suggestion: target };
  expect(receiptPosting(both, []).ensure_accounts).toEqual({ account_id: suggestion, to_account_id: target });
  expect(receiptPosting({ ...both, account_id: 'a' }, []).ensure_accounts).toEqual({ to_account_id: target });
});
