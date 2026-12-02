import { useState } from 'react';
import { ChevronRight, List } from 'lucide-react';
import type { SpendingDay } from '../utils/dailySpending';
import { formatMoney, numericAmount } from '../utils/money';
import { todayISO } from '../utils/date';

export function SpendingStrip({ days, currency, onOpen }: { days: SpendingDay[]; currency: string; onOpen: (date: string) => void }) {
  const [chosen, setChosen] = useState('');
  const selected = days.find(day => day.date === chosen) || days[days.length - 1];
  const maximum = Math.max(1, ...days.map(day => Math.abs(numericAmount(day.amount))));
  const hasRefund = days.some(day => numericAmount(day.amount) < 0);
  const current = selected.date === todayISO();
  const label = current ? '今日净支出' : `${Number(selected.date.slice(5, 7))}月${Number(selected.date.slice(8))}日净支出`;
  return (
    <section className="spending-strip" aria-label="每日支出">
      <button className="spending-day-amount" type="button" onClick={() => onOpen(selected.date)}>
        <span>{label}<ChevronRight size={16} aria-hidden /></span>
        <strong key={`${selected.date}-${selected.amount}`} className={numericAmount(selected.amount) < 0 ? 'is-refund' : ''}>{formatMoney(selected.amount, currency)}</strong>
        <span className="spending-range">{days[0].date.slice(5).replace('-', '/')} 至 {days[6].date.slice(5).replace('-', '/')}</span>
      </button>
      <div className={`spending-bars ${hasRefund ? 'has-refund' : ''}`} role="group" aria-label="点击日期查看净支出">
        {days.map(day => {
          const value = numericAmount(day.amount);
          return (
            <button type="button" key={day.date} className={`spending-day ${day.date === selected.date ? 'is-selected' : ''} ${value < 0 ? 'is-refund' : ''}`} aria-pressed={day.date === selected.date} aria-label={`${day.date} 净支出 ${formatMoney(day.amount, currency)}`} title={`${day.date}：${formatMoney(day.amount, currency)}`} onClick={() => setChosen(day.date)} onFocus={() => setChosen(day.date)} onPointerEnter={event => { if (event.pointerType === 'mouse') setChosen(day.date); }}>
              <span className="spending-bar-space" aria-hidden><span className="spending-bar" style={{ transform: `scaleY(${Math.abs(value) / maximum})` }} /></span>
              <span className="spending-day-label">{day.date === todayISO() ? '今' : Number(day.date.slice(8))}</span>
            </button>
          );
        })}
      </div>
      <details className="spending-values"><summary aria-label="每日金额" title="每日金额"><List size={20} aria-hidden /></summary><table><caption>每日净支出，退款在到账日扣除</caption><tbody>{days.map(day => <tr key={day.date}><th scope="row">{day.date}</th><td>{formatMoney(day.amount, currency)}</td></tr>)}</tbody></table></details>
    </section>
  );
}
