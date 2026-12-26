import { compareTransactionDate } from './records';
import type { AccountRecord, RecordInput } from '../types';
// The advance API accepts up to ten decimal places. Keep all ten when a
// repayment arrives in parts, including sub-cent adjustments.
const scale = 10;
function units(value: string) {
  const [whole, decimals = ''] = value.split('.');
  return BigInt(whole + decimals.padEnd(scale, '0'));
}

function amount(value: bigint) {
  const digits = (value < 0n ? -value : value).toString().padStart(scale + 1, '0');
  const fraction = digits.slice(-scale).replace(/0+$/, '');
  return (value < 0n ? '-' : '') + digits.slice(0, -scale) + (fraction ? '.' + fraction : '');
}

export function validPayment(value: string) {
  return /^\d{1,18}(?:\.\d{1,10})?$/.test(value) && units(value) > 0n;
}

export function exceedsRemaining(value: string, remaining: string) {
  return validPayment(value) && units(value) > units(remaining);
}

export interface AdvanceEntry {
  advance: AccountRecord;
  repayments: AccountRecord[];
  received: string;
  remaining: string;
  settled: boolean;
}

export function advanceEntry(advance: AccountRecord, records: AccountRecord[]): AdvanceEntry {
  const repayments = records.filter(row => row.type === 'transfer' && row.advance_id === advance.id &&
    row.book_id === advance.book_id && row.currency === advance.currency)
    .sort(compareTransactionDate);
  const paid = repayments.reduce((sum, row) => sum + units(row.amount), 0n);
  const left = units(advance.amount) - paid;
  return { advance, repayments, received: amount(paid), remaining: amount(left), settled: left <= 0n };
}

export function isLoan(r: RecordInput) {
  return r.fund_flow === 'borrow' || r.fund_flow === 'borrow_spend' || r.fund_flow === 'repay';
}

export function flowLabel(r: AccountRecord) {
  if (r.advance_id) return isLoan(r) ? '归还借款' : '收回垫付';
  if (r.fund_flow === 'borrow_spend') return '借款消费';
  if (r.fund_flow === 'borrow') return '借款';
  return r.advance_party != null ? '垫付' : '划转';
}

export function advanceSummary(records: AccountRecord[], bookId: string, loan = false) {
  const related = new Map<string, AccountRecord[]>();
  const advances: AccountRecord[] = [];
  for (const row of records) {
    if (row.book_id !== bookId || (row.type !== 'transfer' && row.fund_flow !== 'borrow_spend')) continue;
    if (row.advance_id) {
      const payments = related.get(row.advance_id) || [];
      payments.push(row);
      related.set(row.advance_id, payments);
    } else if (row.advance_party != null && isLoan(row) === loan) advances.push(row);
  }
  const entries = advances.sort(compareTransactionDate)
    .map(row => advanceEntry(row, related.get(row.id) || []));
  const totals = new Map<string, { remaining: string; received: string }>();
  for (const { advance, remaining, received } of entries) {
    const previous = totals.get(advance.currency);
    totals.set(advance.currency, {
      remaining: amount(units(previous?.remaining ?? '0') + units(remaining)),
      received: amount(units(previous?.received ?? '0') + units(received)),
    });
  }
  return { entries, totals };
}

export function pendingAmount(total: string, personal: string): string | null {
  if (!validPayment(total) || (personal && !/^\d{1,18}(?:\.\d{1,10})?$/.test(personal))) return null;
  const remaining = units(total) - units(personal || '0');
  return remaining > 0n ? amount(remaining) : null;
}
