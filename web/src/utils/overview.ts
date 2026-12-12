import type { Account, GoldAccount } from '../types';
import { compareAmounts, sumAmounts } from './money';

export function netDisplay(balance: string) {
  const direction = compareAmounts(balance, '0');
  const label = direction > 0 ? '净收入' : direction < 0 ? '净支出' : '收支持平';
  return { label, amount: balance.trim().replace(/^[+-]/, '') };
}

// Credit balances already carry their sign. A limit is not part of the balance.
export function accountTotal(accounts: readonly Pick<Account, 'currency' | 'balance'>[], currency: string, gold: readonly Pick<GoldAccount, 'balance'>[] = []) {
  const matching = accounts.filter(account => account.currency === currency);
  if (currency === 'CNY') {
    for (const holding of gold) matching.push({ currency, balance: holding.balance ?? '' });
  }
  return matching.every(account => account.balance?.trim())
    ? sumAmounts(matching.map(account => account.balance))
    : null;
}
