import { HelpBubble } from './HelpBubble';
import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { GoldAccount } from '../types';
import { compareAmounts, formatMoney } from '../utils/money';
import { AccountIcon } from './AccountIcon';
import { Button, Field, Sheet } from './ui';
import '../styles/gold-account.css';

export function validGoldGrams(grams: string) {
  return /^\d{1,8}(?:\.\d{0,4})?$/.test(grams);
}

export function GoldFields({ grams, onChange }: { grams: string; onChange: (value: string) => void }) {
  const invalid = grams !== '' && !validGoldGrams(grams);
  return (
    <Field label="持有克数"
      error={invalid ? '请输入非负克数，整数最多 8 位，小数最多 4 位' : undefined}>
      <input inputMode="decimal" value={grams} placeholder="0.0000" aria-invalid={invalid}
        onChange={event => onChange(event.target.value)} />
    </Field>
  );
}

function money(value: string | null) {
  return value == null ? '—' : formatMoney(value);
}

function quote(price: string | null, stale: boolean, day?: string | null) {
  return price == null ? '暂无报价' : `${money(price)}/克${stale ? ' · ' + (day?.slice(5) || '旧价') : ''}`;
}

function Profit({ value }: { value: string | null }) {
  const direction = value == null ? 0 : compareAmounts(value, '0');
  const tone = direction > 0 ? 'gold-gain' : direction < 0 ? 'gold-loss' : '';
  return <strong className={tone}>{value == null ? '—' : formatMoney(value, 'CNY', { sign: direction > 0 })}</strong>;
}

function GoldSummary({ account }: { account: GoldAccount }) {
  const { balance, price, grams, fetched_at, source_day, stale, today_profit } = account;
  // The server sends Beijing local time with a +08:00 offset, independent of the phone's time zone.
  const stamp = fetched_at?.slice(0, 16).replace('T', ' ');
  const unitPrice = quote(price, stale, source_day);
  const priceLabel = [unitPrice, '上金所 Au99.99', source_day, stamp && `北京时间 ${stamp} 采集`].filter(Boolean).join('，');
  return (
    <span className="gold-summary">
      <span className="gold-figures">
        <span>持仓市值<strong>{money(balance)}</strong></span>
        <span>今日盈亏<Profit value={today_profit} /></span>
      </span>
      <span className="gold-quote">
        <span>{grams} 克</span>
        <span role="group" aria-label={priceLabel}>{unitPrice}</span>
      </span>
    </span>
  );
}

function GoldHistory({ account }: { account: GoldAccount }) {
  const { history } = account;
  const [limit, setLimit] = useState(30);
  if (!history.length) return null;
  return (
    <section className="gold-history">
      <h3>每日盈亏<HelpBubble label="黄金盈亏怎么算">
        按上金所 Au99.99 延时报价估算，休市时沿用最近收盘价。北京时间零点结算前一天，增减持本身不计盈亏，也不计入日常收支。
        {account.fetched_at && <div>采集于 {account.fetched_at.slice(0, 16).replace('T', ' ')}</div>}
      </HelpBubble></h3>
      {history.slice(0, limit).map(day => (
        <div key={day.date} className="gold-day">
          <div><time dateTime={day.date}>{day.date}</time><Profit value={day.profit} /></div>
          <div>
            <span>{day.grams} 克 · {quote(day.price, day.stale)}</span>
            <span>市值 {money(day.balance)}</span>
          </div>
        </div>
      ))}
      {history.length > limit && <Button variant="ghost" onClick={() => setLimit(limit + 30)}>查看更多</Button>}
    </section>
  );
}

export function GoldCard({ account, onEdit }: { account: GoldAccount; onEdit: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="asset-group gold-account">
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className="gold-heading">
          <AccountIcon id={account.icon || 'gold'} size={26} />
          <span>{account.name}</span>
          <ChevronRight size={15} aria-hidden />
        </span>
        <GoldSummary account={account} />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={account.name} className="gold-sheet"
        footer={<Button size="large" onClick={() => { setOpen(false); onEdit(); }}>编辑黄金账户</Button>}>
        <GoldSummary account={account} />
        <GoldHistory account={account} />
      </Sheet>
    </section>
  );
}
