import { expect, it } from 'vitest';
import type { Account, Candidate } from '../types';
import { applyReceiptAccount, matchingReceiptAccounts, sameReceiptAccount, sharedSuggestion, receiptAccountPlan, receiptPosting,
  matchReceiptAccount, missingRequiredAccount, withMatchedReceiptAccounts } from '../utils/receiptAccounts';
import { cardNameInput, splitCardName } from '../utils/cardName';
import { receiptInput } from '../utils/receiptImages';

const suggestion = { name: '招商银行信用卡（1234）', type: 'credit' as const };
const card: Account = { ...suggestion, id: 'card', book_id: 'book', currency: 'CNY',
  opening_balance: '0', credit_limit: '0', balance: '0', available_credit: '0' };
const row: Candidate = { id: 'row', source_id: 'task:0', type: 'expense', amount: '21.09', title: '午餐',
  date: '2026-12-19', currency: 'CNY', tags: [], images: ['a'], account_suggestion: suggestion,
  uncertain: ['date', 'account_id'] };

it('同名或唯一别名账户可复用，卡号和币种不同不自动匹配', () => {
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
  expect(receiptAccountPlan(row, 'account_id', [{ ...card, name: '招行信用卡' }]).action).toBe('reuse');
  expect(receiptAccountPlan(row, 'account_id', [card, { ...card, id: 'second' }]).action).toBe('review');
});

it('银行简称、发卡行、借记卡或仅尾号可识别唯一已有卡，卡种和币种不串用', () => {
  const debit = { ...card, name: '交通银行（0012）', type: 'bank' as const };
  const credit = { ...card, id: 'credit', name: '交行信用卡（3456）' };
  for (const text of ['交通银行', '交行', '交通银行储蓄卡', 'BOCOM借记卡', '发卡行：交通银行', '银行卡（交通银行储蓄卡）']) {
    expect(matchReceiptAccount([debit], text, 'CNY')).toBe(debit);
  }
  for (const text of ['交行（００１２）', '银行卡尾号0012', '尾号0012', '交通银行储蓄卡', '（0012）', '储蓄卡（0012）']) {
    expect(matchReceiptAccount([credit, debit], text, 'CNY')).toBe(debit);
  }
  for (const text of ['交通银行', '交通银行信用卡（0012）', '交行尾号4422', '商户交通银行', '0012', '银行卡12345678900012']) {
    expect(matchReceiptAccount([credit, debit], text, 'CNY')).toBeUndefined();
  }
  expect(matchReceiptAccount([debit], '交行', 'USD')).toBeUndefined();
  const salary = { ...debit, id: 'salary', name: '工资卡（0012）' };
  const other = { ...debit, id: 'other', name: '工行生活卡（0012）' };
  expect(matchReceiptAccount([salary, other], '交行储蓄卡（0012）', 'CNY')).toBe(salary);
  expect(matchReceiptAccount([salary, other, debit], '交行储蓄卡（0012）', 'CNY')).toBe(debit);
  expect(matchReceiptAccount([other], '交行储蓄卡（0012）', 'CNY')).toBeUndefined();
  expect(matchReceiptAccount([salary, { ...salary, id: 'duplicate' }], '交行储蓄卡（0012）', 'CNY')).toBeUndefined();
  expect(matchReceiptAccount([{ ...card, type: 'wallet', name: '微信' }], '微信零钱', 'CNY')?.id).toBe('card');
  expect(matchReceiptAccount([{ ...card, type: 'wallet', name: '微信' }], '微信支付', 'CNY')).toBeUndefined();
});

it('尾号优先，冲突或多卡时普通消费可不关联，转账须选账户', () => {
  const other = { ...card, id: 'other', name: '招行信用卡（7777）' };
  const unnamed = { ...card, id: 'unnumbered', name: '招行' };
  const resolved = withMatchedReceiptAccounts(row, [other, unnamed, card]);
  expect(resolved.account_id).toBe(card.id);
  expect(receiptPosting(resolved, [other, unnamed, card]).ensure_accounts).toBeUndefined();
  for (const accounts of [[other], [other, unnamed], [card, { ...card, id: 'twin' }]]) {
    expect(receiptAccountPlan(row, 'account_id', accounts).action).toBe('review');
    expect(receiptPosting(row, accounts).ensure_accounts).toBeUndefined();
    expect(receiptPosting(row, accounts).account_id).toBeFalsy();
    expect(missingRequiredAccount(row, 'account_id', accounts)).toBe(false);
    expect(missingRequiredAccount({ ...row, type: 'transfer' }, 'account_id', accounts)).toBe(true);
  }
  const manual = { ...row, account_id: 'other' };
  expect(withMatchedReceiptAccounts(manual, [card, other])).toBe(manual);
});

it('尾号保留前导零，编辑原卡不改旧写法，拒绝不完整或重复冲突的尾号', () => {
  for (const name of ['交行（0012）', '交行 0012', '交行(尾号００１２)', '交行****0012']) {
    const parts = splitCardName(name, 'bank');
    expect(parts).toEqual({ name: '交行', tail: '0012' });
    expect(cardNameInput(parts.name, 'bank', parts.tail, name)).toEqual({ name });
  }
  expect(cardNameInput('交行', 'credit', '0012')).toEqual({ name: '交行（0012）' });
  expect(cardNameInput('交行', 'credit', '', '交行（1234）')).toEqual({ name: '交行' });
  expect(cardNameInput('交行（0012）', 'credit', '0012').name).toBe('交行（0012）');
  expect(cardNameInput('交行（3456）', 'credit', '0012').error).toBeTruthy();
  expect(cardNameInput('交行', 'bank', '123').error).toBeTruthy();
  expect(splitCardName('现金（1234）', 'cash').tail).toBe('');
  expect(splitCardName('交行123456', 'bank').tail).toBe('');
});

it('转账两端可独立创建，跳过一端时另一端不受影响', () => {
  const target = { name: '建设银行储蓄卡', type: 'bank' as const };
  const both = { ...row, type: 'transfer' as const, to_account_suggestion: target };
  expect(receiptPosting(both, []).ensure_accounts).toEqual({ account_id: suggestion, to_account_id: target });
  expect(receiptPosting({ ...both, account_id: 'a' }, []).ensure_accounts).toEqual({ to_account_id: target });
});
