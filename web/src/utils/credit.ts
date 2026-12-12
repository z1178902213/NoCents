import type { Account } from '../types';
import { compareAmounts, subtractAmounts } from './money';

type Existing = Pick<Account, 'balance' | 'opening_balance'>;

// Preserve transactions already posted to this card when editing its current debt.
export function creditFigures(limit: string, amount: string, existing?: Existing) {
  const surplus = !!existing && compareAmounts(existing.balance, '0') > 0;
  const activity = existing ? subtractAmounts(existing.balance, existing.opening_balance) : '0';
  const current = surplus ? amount || '0' : subtractAmounts('0', amount);
  return {
    opening: subtractAmounts(current, activity),
    available: subtractAmounts(limit || '0', surplus ? '0' : amount),
  };
}
