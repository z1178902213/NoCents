import { useEffect, useState } from 'react';
import { useApp } from '../AppContext';
import { useSummary } from '../api/useSummary';
import { Button, Field, InlineNotice, TopBar } from '../components/ui';
import { currentMonth, formatMonth, monthRange } from '../utils/date';
import { formatMoney, isPositiveAmount, numericAmount } from '../utils/money';

export function BudgetScreen() {
  const { api, book, records, refreshBooks, refreshBook, notify, preferences } = useApp();
  const [budget, setBudget] = useState('');
  const [busy, setBusy] = useState(false);
  const month = preferences.demoMode ? '2026-11' : currentMonth();
  const range = monthRange(month);
  const { summary, loading, error, reload } = useSummary(range.start, range.end, records);
  useEffect(() => setBudget(book?.budget || ''), [book?.id, book?.budget]);
  if (!book) return null;
  const valid = !budget || /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(budget);
  const save = async () => {
    if (busy || !valid) return;
    setBusy(true);
    try {
      await api.updateBook(book.id, { budget: budget || '0' });
      await refreshBooks();
      await refreshBook();
      notify(isPositiveAmount(budget) ? '预算已保存' : '已取消预算', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : '保存失败', 'error');
    } finally {
      setBusy(false);
    }
  };
  const hasBudget = isPositiveAmount(summary?.budget);
  const used = summary && hasBudget ? Math.min(100, Math.max(0, numericAmount(summary.expense) / numericAmount(summary.budget) * 100)) : 0;
  return (
    <main className="page utility-page budget-page">
      <TopBar title="月消费预算" back />
      {error && <InlineNotice tone="error"><span role="alert">{error}</span><Button size="small" variant="ghost" onClick={reload}>重试</Button></InlineNotice>}
      {loading && <p role="status">正在读取本月预算</p>}
      {summary && !loading && !error && <section className="budget-overview">
        <span>{formatMonth(month)} · {book.name}</span>
        <h2>{hasBudget ? '剩余预算' : '本月净支出'}</h2>
        <strong>{formatMoney(hasBudget ? summary.budget_remaining : summary.expense, summary.currency)}</strong>
        {hasBudget && <><span className="budget-track"><span style={{ width: `${used}%` }} /></span><p>已用 {formatMoney(summary.expense, summary.currency)} / {formatMoney(summary.budget, summary.currency)}</p></>}
      </section>}
      <section className="card budget-edit-card">
        <Field label="每月预算金额" hint="留空或设为 0，可关闭预算。" error={valid ? undefined : '请输入非负十进制金额'}><div className="amount-input-wrap"><span>{book.currency === 'CNY' ? '¥' : book.currency}</span><input className="amount-input" inputMode="decimal" disabled={busy} aria-invalid={!valid} value={budget} onChange={event => setBudget(event.target.value)} placeholder="0.00" /></div></Field>
        <Button size="large" loading={busy} disabled={!valid} onClick={save}>保存预算</Button>
        {isPositiveAmount(budget) && <Button variant="ghost" disabled={busy} onClick={() => setBudget('')}>清空金额</Button>}
      </section>
    </main>
  );
}
