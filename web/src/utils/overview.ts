import type { Account, AccountRecord, GoldAccount, RecognitionTask, Summary } from '../types';
import type { DateRange } from './date';
import { averageAmount, compareAmounts, isPositiveAmount, numericAmount, sumAmounts } from './money';

type TaskSummary = Pick<RecognitionTask, 'id' | 'status' | 'no_candidates'> & { result: { source_id: string }[] };

export function pendingRecognitions<T extends TaskSummary>(
  tasks: T[], records: Pick<AccountRecord, 'source_id'>[], dismissed: string[],
) {
  const ignored = new Set([...dismissed, ...records.map(record => record.source_id)]);
  const rows: { task: T; title: string }[] = [];
  let pending = 0, processing = 0, failed = 0, unmatched = 0;
  for (const task of tasks) {
    if (task.status === 'done') {
      if (task.no_candidates && !task.result.length) {
        unmatched++;
        rows.push({ task, title: '未识别到账目' });
        continue;
      }
      const count = task.result.filter(item => !ignored.has(item.source_id)).length;
      if (!count) continue;
      pending += count;
      rows.push({ task, title: `${count} 笔待核对` });
    } else if (task.status === 'failed') {
      failed++;
      rows.push({ task, title: task.id.startsWith('local-') ? '图片上传失败' : '图片识别失败' });
    } else {
      processing++;
      rows.push({ task, title: task.status === 'queued' ? '等待识别' : '正在识别图片' });
    }
  }
  const summary = [
    pending && `${pending} 笔待核对`, processing && `${processing} 组识别中`, failed && `${failed} 组失败`,
    unmatched && `${unmatched} 组未识别到账目`,
  ].filter(Boolean).join(' · ');
  return { rows, summary, processing };
}

export function overviewNet(balance: string) {
  const direction = compareAmounts(balance, '0');
  const amount = balance.trim().replace(/^[+-]/, '');
  return { amount: direction < 0 ? '-' + amount : amount, tone: direction > 0 ? 'in' : direction < 0 ? 'out' : 'flat' };
}

export function overviewBudget(
  { budget, budget_remaining: remaining, expense }: Pick<Summary, 'budget' | 'budget_remaining' | 'expense'>,
  month: Required<DateRange>, today: string,
) {
  if (!isPositiveAmount(budget)) return null;
  // ISO calendar days avoid daylight-saving offsets. Today is still available.
  const days = Number(month.end.slice(-2));
  const daysLeft = today > month.end ? 0 : today < month.start ? days : days - Number(today.slice(-2)) + 1;
  const overBudget = compareAmounts(remaining, '0') < 0;
  return {
    amount: budget,
    remaining,
    overBudget,
    usage: Math.max(0, numericAmount(expense) / numericAmount(budget)),
    dailyBudget: averageAmount(budget, days),
    dailyAvailable: daysLeft ? averageAmount(overBudget ? '0' : remaining, daysLeft) : null,
  };
}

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
