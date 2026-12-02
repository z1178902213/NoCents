import type { RecordInput } from '../types';
import { compareAmounts } from './money';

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

export function normalizeRecordInput(value: RecordInput, original?: RecordInput | null) {
  const splitsCanceled = Boolean(original?.items?.length) && !sameAmount(original!.amount, value.amount);
  const record: RecordInput = {
    ...value,
    ...(splitsCanceled ? { items: [] } : {}),
    ...(value.type !== 'transfer' ? { to_account_id: null, to_amount: null } : {}),
    ...(value.type !== 'refund' ? { refund_of: null } : {}),
  };
  return { record, splitsCanceled };
}
