import { useEffect, useState } from 'react';
import { PiggyBank } from 'lucide-react';
import { useApp } from '../AppContext';
import { useSummary } from '../api/useSummary';
import { Button, Field, TopBar } from '../components/ui';
import { currentMonth, formatMonth, monthRange } from '../utils/date';
import { amountInput, compareAmounts, formatMoney, numericAmount } from '../utils/money';

export function BudgetScreen() {
  const { api, book, records, refreshBooks, refreshBook, notify, preferences } = useApp();
  const [budget, setBudget] = useState('');
  const [busy, setBusy] = useState(false);
  const month = preferences.demoMode ? '2026-11' : currentMonth();
  const range = monthRange(month);
  const { summary } = useSummary(range.start, range.end, records);
  useEffect(() => setBudget(book?.budget || ''), [book]);
  if (!book) return null;
  const save = async () => {
    setBusy(true);
    try {
      await api.updateBook(book.id, { budget: budget || '0' });
      await refreshBooks();
      await refreshBook();
      notify(compareAmounts(budget || '0', '0') > 0 ? '预算已保存' : '已取消预算', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : '保存失败', 'error');
    } finally {
      setBusy(false);
    }
  };
  const used = summary && compareAmounts(summary.budget, '0') > 0 ? Math.min(100, Math.max(0, numericAmount(summary.expense) / numericAmount(summary.budget) * 100)) : 0;
  return (
    <main className="page">
      <TopBar title="月消费预算" back />
      <section className="card budget-edit-card">
        <span className="budget-edit-icon"><PiggyBank size={27} /></span>
        <h2>{formatMonth(month)}</h2>
        <Field label="预算金额" hint="设置为 0 或留空即可不在首页显示"><div className="amount-input-wrap"><span>¥</span><input className="amount-input" inputMode="decimal" value={budget} onChange={(event) => setBudget(amountInput(event.target.value))} placeholder="不设置预算" /></div></Field>
        <Button size="large" loading={busy} onClick={save}>保存预算</Button>
        {compareAmounts(budget || '0', '0') > 0 && <Button variant="ghost" onClick={() => setBudget('')}>取消预算</Button>}
      </section>
      {summary && compareAmounts(summary.budget, '0') > 0 && <section className="card budget-status"><div><span>本月已用</span><strong>{formatMoney(summary.expense, summary.currency)}</strong></div><div><span>剩余预算</span><strong>{formatMoney(summary.budget_remaining, summary.currency)}</strong></div><span className="budget-track"><span style={{ width: `${used}%` }} /></span><p>预算按支出减退款计算，不包含转账和信用总额度。</p></section>}
    </main>
  );
}
