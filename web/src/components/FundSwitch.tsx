import type { RecordInput } from '../types';
import { useApp } from '../AppContext';
import { ChoiceField } from './ChoiceField';
import '../styles/advances.css';

export function FundSwitch({ value, change, compact = false, disabled = false }: {
  value: RecordInput; change: (next: RecordInput) => void; compact?: boolean; disabled?: boolean;
}) {
  const { accounts } = useApp();
  if (value.type !== 'expense' && value.type !== 'income') return null;
  const options = accounts.filter(a => a.currency === value.currency);
  const toggle = (key: 'borrow' | 'advance' | 'borrow_spend', label: string) => {
    const selected = value.fund_flow === key;
    return <button type="button" className="flow-toggle" role="switch" aria-checked={selected} disabled={disabled}
      onClick={() => change({ ...value, fund_flow: selected ? null : key, advance_party: '',
        account_id: value.account_id || (!selected && options.length === 1 && key !== 'borrow_spend' ? options[0].id : null) })}>
      {label}<i />
    </button>;
  };
  return <div className={'flow-switches' + (compact ? ' compact' : '')}>
    <div>{value.type === 'income' ? toggle('borrow', '借款') :
      <>{toggle('advance', '垫付')}{toggle('borrow_spend', '借款支付')}</>}</div>
    {value.fund_flow && <>
      <input aria-label={value.fund_flow === 'advance' ? '垫付对象' : '出借人'} maxLength={128} disabled={disabled}
        placeholder={value.fund_flow === 'advance' ? '为谁垫付（选填）' : '向谁借款（选填）'} value={value.advance_party || ''}
        onChange={event => change({ ...value, advance_party: event.target.value })} />
      {compact && value.fund_flow !== 'borrow_spend' && !value.account_id && !disabled &&
        <ChoiceField label={value.fund_flow === 'advance' ? '选择付款账户' : '选择到账账户'} value="" options={options.map(a => ({value:a.id, label:a.name}))}
          onChange={id => change({ ...value, account_id:id })} />}
    </>}
  </div>;
}
