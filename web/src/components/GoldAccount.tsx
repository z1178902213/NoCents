import { HelpBubble } from './HelpBubble';
import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { GoldAccount, GoldDay } from '../types';
import { compareAmounts, formatMoney } from '../utils/money';
import { beijingDay, goldDays, goldHistory, type GoldMetric, type GoldPeriod } from '../utils/goldTrend';
import { formatDate } from '../utils/date';
import { AccountIcon } from './AccountIcon';
import { GoldTrend } from './GoldTrend';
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
  return price == null ? '暂无报价' : `${money(price)}/克${stale ? ' · 旧价' + (day ? ' ' + day.slice(5) : '') : ''}`;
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
    <span className="asset-account-surface gold-summary">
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

const periods: { id: GoldPeriod; title: string }[] = [
  { id: 'week', title: '7天' }, { id: 'month', title: '1个月' },
  { id: 'halfYear', title: '半年' }, { id: 'year', title: '1年' },
];

function GoldOverview({ account }: { account: GoldAccount }) {
  const [period, setPeriod] = useState<GoldPeriod>('week');
  const [metric, setMetric] = useState<GoldMetric>('balance');
  const [selected, setSelected] = useState<string | null>(null);
  const today = beijingDay();
  const points = useMemo(() => goldDays(account, period, today), [account, period, today]);
  const history = useMemo(() => goldHistory(points), [points]);
  const longAmount = useMemo(() => points.some(({ day }) => day && (
    money(day.balance).length > 12 || money(day.profit).length > 11)), [points]);
  const last = points.length - 1;
  const match = selected ? points.findIndex(point => point.date === selected) : -1;
  const index = match < 0 ? last : match;
  const { day, date } = points[index];
  const select = (i: number) => setSelected(i === last ? null : points[i].date);
  return <><section className="gold-overview" aria-label="持仓走势">
    <div className="gold-date">
      <button type="button" aria-label="前一天" disabled={!index} onClick={() => select(index - 1)}>
        <ChevronLeft size={18} aria-hidden />
      </button>
      <time dateTime={date}>{index === last && '今天 · '}{formatDate(date, true)}</time>
      <button type="button" aria-label="后一天" disabled={index === last} onClick={() => select(index + 1)}>
        <ChevronRight size={18} aria-hidden />
      </button>
    </div>
    <div className="gold-metrics" data-long={longAmount} role="group" aria-label="走势指标">
      <button type="button" aria-pressed={metric === 'balance'} onClick={() => setMetric('balance')}>
        总市值<strong>{money(day?.balance ?? null)}</strong>
      </button>
      <button type="button" aria-pressed={metric === 'profit'} onClick={() => setMetric('profit')}>
        每日盈亏<Profit value={day?.profit ?? null} />
      </button>
    </div>
    <div className="gold-quote">
      {day ? <><span>{day.grams} 克</span><span>{quote(day.price, day.stale, date === today ? account.source_day : null)}</span></>
        : <span>当天暂无持仓记录</span>}
    </div>
    <GoldTrend points={points} metric={metric} index={index} select={select} />
    <div className="gold-periods segmented" role="group" aria-label="走势时段">
      {periods.map(({ id, title }) => (
        <button type="button" key={id} className={period === id ? 'selected' : ''} aria-pressed={period === id}
          onClick={() => { setPeriod(id); setSelected(null); }}>{title}</button>
      ))}
    </div>
  </section>
    <GoldHistory key={period} history={history} today={today} short={period === 'week' || period === 'month'} />
  </>;
}

function GoldHistory({ history, today, short }: { history: GoldDay[]; today: string; short: boolean }) {
  const [limit, setLimit] = useState(30);
  const visible = short ? history : history.slice(0, limit);
  if (!history.length) return null;
  return (
    <section className="gold-history">
      <h3>历史明细</h3>
      {visible.map(day => (
        <div key={day.date} className="gold-day">
          <div><time dateTime={day.date}>{day.date === today ? '今日估值' : day.date}</time><Profit value={day.profit} /></div>
          <div>
            <span>{day.grams} 克 · {quote(day.price, day.stale)}</span>
            <span>市值 {money(day.balance)}</span>
          </div>
        </div>
      ))}
      {history.length > visible.length && <Button variant="ghost" onClick={() => setLimit(limit + 30)}>查看更多</Button>}
    </section>
  );
}

export function GoldCard({ account, onEdit }: { account: GoldAccount; onEdit: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="asset-group gold-account">
      <button type="button" className="asset-account-link" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className="asset-account-name">
          <AccountIcon id={account.icon || 'gold'} size={26} />
          <span>{account.name}</span>
          <ChevronRight size={15} aria-hidden />
        </span>
        <GoldSummary account={account} />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={account.name} className="gold-sheet"
        headingAction={<HelpBubble label="黄金盈亏怎么算">
          按上金所 Au99.99 延时报价估算，休市时沿用最近收盘价。北京时间零点结算前一天，增减持本身不计盈亏，也不计入日常收支。
          {account.fetched_at && <div>采集于 {account.fetched_at.slice(0, 16).replace('T', ' ')}（北京时间）</div>}
        </HelpBubble>}
        footer={<Button size="large" onClick={() => { setOpen(false); onEdit(); }}>编辑黄金账户</Button>}>
        <GoldOverview account={account} />
      </Sheet>
    </section>
  );
}
