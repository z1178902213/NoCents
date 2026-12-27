import { describe, expect, it } from 'vitest';
import { paymentHint, paymentPreset, type PaymentDraft } from '../utils/paymentDraft';
import type { Account, AccountRecord, Book } from '../types';

const book = { id: 'b', categories: [{ id: 'cafe', name: '咖啡茶饮' }, { id: 'other', name: '其他' }],
  tags: ['外卖'] } as Book;
const draft: PaymentDraft = { id: 'unique', at: new Date(2026, 11, 31, 23, 58).getTime(),
  amount: '18.50', merchant: '示例咖啡店', account: '交通银行储蓄卡（1234）', source: '支付宝',
  type: 'expense', sample: false };
const account = { id: 'bank', book_id: 'b', name: '交通银行', type: 'bank', currency: 'CNY' } as Account;

describe('payment notification drafts', () => {
  it('uses posting day, a unique account, category and stable ID without a model', () => {
    expect(paymentPreset(draft, book, [account], []).preset).toMatchObject({
      id: 'unique', date: '2026-12-31', transaction_time: '23:58', type: 'expense', currency: 'CNY', amount: '18.50',
      category_id: 'cafe', account_id: 'bank', merchant: '示例咖啡店',
    });
  });
  it('prefers the actual transaction minute and ignores invalid dates', () => {
    const timed = { ...draft, transactionDay: '2026-12-30', transactionTime: '16:14' };
    expect(paymentPreset(timed, book, [], []).preset).toMatchObject({ date: '2026-12-30', transaction_time: '16:14' });
    expect(paymentPreset({ ...timed, transactionDay: '2026-11-31' }, book, [], []).preset)
      .toMatchObject({ date: '2026-12-31', transaction_time: '23:58' });
    expect(paymentHint(timed)).toEqual(paymentHint(draft));
  });
  it('sends no amount, tail, timestamp or account to AI and rejects invented options', () => {
    expect(paymentHint(draft)).toEqual({ merchant: draft.merchant, source: '支付宝', type: 'expense' });
    const result = paymentPreset(draft, book, [account], [], {
      title: '咖啡', category_id: 'invented', additional_category_ids: ['other', 'cafe', 'invalid'],
      tags: ['外卖', '非法'], amount: '300', date: '1990-01-01', account_id: 'fake',
    } as never);
    expect(result.preset).toMatchObject({ title: '咖啡', category_id: 'cafe', additional_category_ids: ['other'],
      tags: ['外卖'], amount: '18.50', date: '2026-12-31', account_id: 'bank' });
  });
  it('drops sensitive merchant fragments in existing drafts before any AI request', () => {
    for (const merchant of ['示例商家 18.50元', '示例商家 12:34', '示例商家 卡号1234', '尾号 1 2 3 4', '示例商家 余额', 'OTP123456', '商家 https://example.org']) {
      expect(paymentHint({ ...draft, merchant })).toEqual({ source: '支付宝', type: 'expense', merchant: '' });
    }
    expect(paymentHint({ ...draft, merchant: '7-11便利店' }).merchant).toBe('7-11便利店');
  });
  it('never infers a funding account from the notifying app or changes a refund to an expense', () => {
    const refund = { ...draft, account: '', merchant: '', type: 'refund' as const };
    const data = paymentPreset(refund, book, [{ ...account, type: 'wallet', name: '支付宝' }], []);
    expect(data.preset).toMatchObject({ type: 'refund', account_id: null, title: '支付宝退款' });
  });
  it('flags another payment of the same amount and keeps history inside this book', () => {
    const record = { book_id: book.id, date: '2026-12-31', amount: '18.5', type: 'expense', currency: 'CNY',
      merchant: draft.merchant, category_id: 'other' } as AccountRecord;
    expect(paymentPreset(draft, book, [], [record]).possibleDuplicate).toBe(true);
    const isolated = paymentPreset(draft, book, [], [{ ...record, book_id: 'elsewhere' }]);
    expect(isolated.possibleDuplicate).toBe(false);
    expect(isolated.preset.category_id).toBe('cafe');
  });
});
