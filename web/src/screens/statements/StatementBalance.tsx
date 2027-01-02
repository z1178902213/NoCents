import { useState } from 'react';
import type { Adjustment, Balance } from '../../api/statements';
import { ChoiceField } from '../../components/ChoiceField';
import { Button, Field, Sheet } from '../../components/ui';
import { compareAmounts, formatMoney } from '../../utils/money';
import { balanceState } from '../../utils/statements';

function money(value: string | null | undefined, currency: string) {
  return value?.trim() ? formatMoney(value, currency) : '—';
}

export function StatementBalance({ value, committed, loading, onAdjust }: {
  value: Balance; committed: boolean; loading: boolean; onAdjust?: () => void;
}) {
  const { currency } = value;
  const display = (amount?: string | null) => money(amount, currency);
  const state = balanceState(value, committed);
  return <section className="ro-card statement-card stmt-balance" aria-busy={loading}>
    <div className="stmt-split">
      <h2>{committed ? '余额核对' : '余额试算'}</h2>
      <strong role="status">{loading ? '正在试算' : state}</strong>
    </div>
    <table>
      <thead><tr><th scope="col">余额</th><th scope="col">期初</th><th scope="col">期末</th></tr></thead>
      <tbody>
        <tr><th scope="row">账单</th><td>{display(value.opening)}</td><td>{display(value.closing)}</td></tr>
        <tr><th scope="row">账本</th><td>{display(value.ledger_opening)}</td><td>{display(value.ledger_closing)}</td></tr>
      </tbody>
    </table>
    {!!value.opening_difference && compareAmounts(value.opening_difference, '0') !== 0 &&
      <div className="stmt-split"><span>期初差额</span><strong>{display(value.opening_difference)}</strong></div>}
    {value.gap && <div className="stmt-split"><span>当前期末差额</span><strong>{display(value.gap)}</strong></div>}
    {!committed && <>
      <div className="stmt-split"><span>所选入账后余额</span><strong>{loading ? '—' : display(value.projected)}</strong></div>
      <div className="stmt-split"><span>预计差额</span><strong>{loading ? '—' : display(value.difference)}</strong></div>
    </>}
    {value.first_gap && <p>首个分歧 · {value.first_gap}</p>}
    {value.reason && !loading && <p className="stmt-muted">{value.reason}</p>}
    {onAdjust && !loading && value.can_adjust && value.complete && value.closing && value.gap &&
      compareAmounts(value.gap, '0') !== 0 && <Button variant="secondary" onClick={onAdjust}>调整差额</Button>}
  </section>;
}

export function AdjustmentSheet({ value, busy, onSave, close }: {
  value: Balance; busy: boolean; onSave: (type: Adjustment, reason: string) => void; close: () => void;
}) {
  const [type, setType] = useState<Adjustment>('adjustment');
  const [reason, setReason] = useState('未查明的账单差额');
  const income = compareAmounts(value.gap || '0', '0') > 0;
  return <Sheet open className="stmt-sheet" title="调整差额" dismissDisabled={busy} onClose={close}
    footer={<Button size="large" loading={busy} disabled={!reason.trim()} onClick={() => onSave(type, reason.trim())}>
      确认{type === 'adjustment' ? '调整余额' : income ? '记为收入' : '记为支出'}
    </Button>}>
    <div className="stmt-fields">
      <div className="stmt-split"><span>调整金额</span><strong>{money(value.gap, value.currency)}</strong></div>
      <Field label="调整方式">
        <ChoiceField label="调整方式" value={type} onChange={next => setType(next as Adjustment)}
          options={[{ value: 'adjustment', label: '只调整余额' }, income
            ? { value: 'income', label: '记为收入' } : { value: 'expense', label: '记为支出' }]} />
      </Field>
      <p className="stmt-muted">{type === 'adjustment' ? '余额会改变，不计入收支和预算。' : '将新增一笔真实流水并计入收支统计。'}</p>
      <Field label="原因"><input value={reason} maxLength={256} disabled={busy} placeholder="填写差额原因" onChange={event => setReason(event.target.value)} /></Field>
    </div>
  </Sheet>;
}
