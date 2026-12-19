import type { RecordInput } from '../types';
import { compareAmounts } from './money';
import { recordCategories } from './recordCategories';

function sameAmount(left: string, right: string): boolean {
  try {
    return compareAmounts(left || '0', right || '0') === 0;
  } catch {
    return left === right;
  }
}

export function changeRecordAmount(value: RecordInput, amount: string) {
  const splitsCanceled = !sameAmount(value.amount, amount) && Boolean(value.items?.length);
  return {
    record: {
      ...value,
      amount,
      ...(splitsCanceled ? { items: [] } : {}),
    },
    splitsCanceled,
  };
}

export function flowTitle(value: RecordInput) {
  return value.title.trim() || (value.fund_flow === 'advance' ? '垫付' : value.fund_flow === 'borrow' ? '借款'
    : value.fund_flow === 'borrow_spend' ? '借款消费' : '');
}

export function normalizeRecordInput(value: RecordInput, original?: RecordInput | null) {
  const splitsCanceled = Boolean(original?.items?.length) && !sameAmount(original!.amount, value.amount);
  const record: RecordInput = {
    ...value,
    ...(value.additional_category_ids ? recordCategories(value) : {}),
    ...(splitsCanceled ? { items: [] } : {}),
    ...(value.fund_flow ? { title: flowTitle(value), advance_party: value.advance_party?.trim() || '' } : {}),
    ...(value.type !== 'transfer' ? { to_account_id: null, to_amount: null } : {}),
    ...(value.type !== 'expense' ? { meal_kcal: null } : {}),
    ...(value.type !== 'refund' ? { refund_of: null } : {}),
  };
  return { record, splitsCanceled };
}
