import { ChevronRight, X } from 'lucide-react';
import type { RecordInput, RecordItem } from '../types';
import { amountInput, formatMoney, isPositiveAmount } from '../utils/money';
import { receiptItems } from '../utils/receiptItems';
import '../styles/receipt-items.css';

function Summary({ value }: { value: RecordInput }) {
  const { mode, total, difference } = receiptItems(value);
  const money = (amount: string) => formatMoney(amount, value.currency);
  if (mode === 'none') return null;
  if (mode === 'invalid') return <span>{isPositiveAmount(value.amount)
    ? '明细不完整，将只记账目金额' : '请先填写账目金额'}</span>;
  const count = value.items!.length;
  if (mode === 'matched') return <span>{count} 项商品 · 合计 {money(total!)}</span>;
  const less = difference!.startsWith('-');
  return <span className="receipt-split-summary">
    <span>明细合计 {money(total!)}，{less ? '少' : '多'} {money(difference!.replace(/^-/, ''))}</span>
    <strong>{mode === 'single' ? '单件按' : '不拆分，只按'} {money(value.amount)} 入账</strong>
  </span>;
}

export function ReceiptItemsLink({ value, onEdit, disabled }: {
  value: RecordInput; onEdit: () => void; disabled: boolean;
}) {
  if (!value.items?.length) return null;
  return <button type="button" disabled={disabled} className="receipt-split-link" onClick={onEdit} aria-haspopup="dialog">
    <Summary value={value} /><span>改明细<ChevronRight size={15} aria-hidden /></span>
  </button>;
}

export function ReceiptItemsEditor({ value, onChange }: {
  value: RecordInput; onChange: (value: RecordInput) => void;
}) {
  const items = value.items || [];
  if (!items.length) return null;
  const setItems = (next: RecordItem[]) => onChange({ ...value, items: next });
  const edit = (index: number, patch: Partial<RecordItem>) =>
    setItems(items.map((item, i) => i === index ? { ...item, ...patch } : item));
  return <div className="receipt-split-editor" role="group" aria-label="商品明细">
    <div><strong>商品明细</strong><button type="button" className="text-button" onClick={() => setItems([])}>只记总额</button></div>
    {items.map((item, index) => <div className="receipt-split-row" key={index}>
      <input aria-label={`商品 ${index + 1} 名称`} value={item.title} placeholder="商品名称"
        onChange={event => edit(index, { title: event.target.value })} />
      <input aria-label={`商品 ${index + 1} 金额`} inputMode="decimal" value={item.amount} placeholder="金额"
        onChange={event => edit(index, { amount: amountInput(event.target.value) })} />
      <button type="button" aria-label={`移除商品 ${index + 1}`} onClick={() => setItems(items.filter((_, i) => i !== index))}>
        <X size={16} aria-hidden />
      </button>
    </div>)}
    <div role="status"><Summary value={value} /></div>
  </div>;
}
