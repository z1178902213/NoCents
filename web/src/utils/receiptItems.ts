import type { RecordInput, RecordItem } from '../types';
import { isPositiveAmount, sumAmounts } from './money';

type Allocation = {
  mode: 'none' | 'matched' | 'single' | 'omit' | 'invalid';
  items: RecordItem[];
  total?: string;
  difference?: string;
};

/** Resolve only at posting. Leave the AI values intact while they can still be reviewed. */
export function receiptItems({ items, amount }: Pick<RecordInput, 'items' | 'amount'>): Allocation {
  if (!items?.length) return { mode: 'none', items: [] };
  if (!isPositiveAmount(amount) || items.some(item => !item.title?.trim() || !isPositiveAmount(item.amount))) {
    return { mode: 'invalid', items: [] };
  }
  // Avoid rounding either side before comparing with the server's Decimal sum.
  const total = sumAmounts(items.map(item => item.amount), Infinity);
  const difference = sumAmounts([total, '-' + amount.trim().replace(/^\+/, '')], Infinity);
  if (difference === '0') return { mode: 'matched', items, total, difference };
  if (items.length === 1) return { mode: 'single', items: [{ ...items[0], amount }], total, difference };
  return { mode: 'omit', items: [], total, difference };
}
