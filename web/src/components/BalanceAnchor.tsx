import { DatePicker } from './DatePicker';
import { HelpBubble } from './HelpBubble';
import { validAnchorDate, validBalance } from '../utils/statements';

export function SignedBalance({ label, value, change, placeholder = '可选' }: {
  label: string; value: string; change: (value: string) => void; placeholder?: string;
}) {
  const invalid = !validBalance(value);
  return <div className="field">
    <span className="field-label">{label}</span>
    <div className="signed-balance">
      <input inputMode="decimal" aria-label={label} aria-invalid={invalid || undefined} value={value} placeholder={placeholder}
        onChange={event => change(event.target.value.trim())} />
      <button type="button" aria-label={label + '切换正负'} onClick={() => change(value.startsWith('-') ? value.slice(1) : '-' + value.replace(/^\+/, ''))}>±</button>
    </div>
    {invalid && <span className="field-error">请输入有效金额</span>}
  </div>;
}

export function BalanceAnchor({ date, balance, change }: {
  date: string; balance: string; change: (date: string, balance: string) => void;
}) {
  return <>
    <div className="field">
      <div className="anchor-label"><span className="field-label">余额基准日</span>
        <HelpBubble label="余额基准日说明">以这天结束时的余额为准。补记当天和更早的流水仍计入统计，不再改变当前余额。未填写日终余额时，沿用账本当天的余额。</HelpBubble>
      </div>
      <DatePicker clearable label="余额基准日" value={date} onChange={day => change(day, day === date ? balance : '')} />
      {!validAnchorDate(date) && <span className="field-error">基准日不能晚于今天</span>}
    </div>
    {date && <SignedBalance label="基准日日终余额" value={balance} change={value => change(date, value)} placeholder="沿用账本当日余额" />}
  </>;
}
