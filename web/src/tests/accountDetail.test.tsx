import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Account, AccountRecord } from '../types';
import { AccountDetailScreen } from '../screens/AccountDetailScreen';
import { RecordRow } from '../components/Records';
import { recentRange } from '../utils/date';
import { filterRecords, groupRecordsByDay } from '../utils/records';

const bank: Account = {
  id: 'bank', book_id: 'book', name: '工资卡（0001）', type: 'bank', currency: 'CNY',
  opening_balance: '10', balance: '350.15', credit_limit: '0', available_credit: '0',
};
const credit: Account = {
  ...bank, id: 'credit', name: '旅行卡（0203）', type: 'credit', currency: 'USD',
  balance: '-45.20', credit_limit: '1000', available_credit: '954.80',
};
const transfer: AccountRecord = {
  id: 'transfer', book_id: 'book', type: 'transfer', account_id: 'bank', to_account_id: 'credit',
  title: '还款', currency: 'CNY', amount: '720', to_amount: '100', tags: [], images: [],
  date: '2026-12-26', transaction_time: '14:05',
};
const expense: AccountRecord = {
  id: 'expense', book_id: 'book', type: 'expense', account_id: 'bank', title: '晚餐',
  currency: 'CNY', amount: '35', date: '2026-12-26', transaction_time: '19:17', tags: [], images: [],
};
const records: AccountRecord[] = [
  { ...expense, id: 'unknown', title: '旧账', transaction_time: null, created_at: '2026-12-27T20:01:03' },
  { ...expense, id: 'future', title: '明天', date: '2026-12-27' },
  { ...expense, id: 'other', title: '另一账户', account_id: 'other' },
  { ...expense, id: 'foreign', title: '另一账本', book_id: 'another' },
  { ...expense, id: 'day-before', title: '前天', date: '2026-12-24', transaction_time: '23:58' },
  { ...expense, id: 'start', title: '第七天', date: '2026-12-20', transaction_time: '00:00' },
  { ...expense, id: 'too-early', title: '第八天', date: '2026-12-19' },
  transfer, expense,
];
const state = {
  route: { name: 'account', id: bank.id }, preferences: { appearance: 'glacier' },
  book: { id: bank.book_id, categories: [] }, accounts: [bank, credit], receivables: [], records,
};
vi.mock('../AppContext', () => ({ useApp: () => state }));

describe('账户详情', () => {
  it('从本地今天向前计数，按日历月回推三个月，兼容闰年和月末', () => {
    expect(recentRange('days7', '2027-01-03')).toEqual({ start: '2026-12-28', end: '2027-01-03' });
    expect(recentRange('days30', '2024-03-01')).toEqual({ start: '2024-02-01', end: '2024-03-01' });
    expect(recentRange('months3', '2024-05-31')).toEqual({ start: '2024-03-01', end: '2024-05-31' });
    expect(recentRange('months3', '2027-01-12')).toEqual({ start: '2026-10-13', end: '2027-01-12' });
  });
  it('保留时段两端，按交易日和时分倒序，同日无时分的旧账排在最后', () => {
    const rows = filterRecords(records, bank.book_id, { account_id: bank.id, ...recentRange('days7', '2026-12-26') });
    expect(groupRecordsByDay(rows).map(([day, entries]) => [day, entries.map(r => r.id)])).toEqual([
      ['2026-12-26', ['expense', 'transfer', 'unknown']], ['2026-12-24', ['day-before']], ['2026-12-20', ['start']],
    ]);
    expect(filterRecords(records, credit.book_id, { account_id: credit.id })).toEqual([transfer]);
  });
  it('仅展示当前账本该账户的流水和真实余额，不用保存时分补齐旧账', () => {
    const html = renderToStaticMarkup(<AccountDetailScreen />);
    for (const token of ['工资卡', '银行卡', '尾号 0001', '¥350.15', '19:17', '旧账', '14:05', '第八天', '转出', '-¥720.00']) {
      expect(html).toContain(token);
    }
    for (const token of ['另一账户', '另一账本', '20:01', 'CNY']) expect(html).not.toContain(token);
  });
  it('信用账户使用实际额度，跨币种还款按该卡的转入额列账', () => {
    state.route.id = credit.id;
    try {
      const html = renderToStaticMarkup(<AccountDetailScreen />);
      for (const token of ['信用账户', '尾号 0203', '$954.80', '$45.20', '$1,000.00', '转入', '+$100.00']) {
        expect(html).toContain(token);
      }
      expect(html).not.toContain('¥720.00');
    } finally {
      state.route.id = bank.id;
    }
  });
  it('同币种划转可沿用原金额，缺失跨币种转入额时不重标原金额，普通流水仍显示划转', () => {
    const incoming = { ...transfer, to_account_id: bank.id, account_id: 'other', to_amount: null };
    const row = (record: AccountRecord, forAccount?: Account) =>
      renderToStaticMarkup(<RecordRow compact groupedByDate record={record} forAccount={forAccount} />);
    expect(row(incoming, bank)).toContain('+¥720.00');
    expect(row({ ...incoming, currency: 'USD' }, bank)).not.toContain('720');
    expect(row(transfer)).toContain('划转');
    expect(row(transfer)).not.toContain('-¥720.00');
  });
});
