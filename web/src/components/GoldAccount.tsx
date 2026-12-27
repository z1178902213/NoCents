import { HelpBubble, TipBubble } from './HelpBubble';
import { useCallback, useId, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { GoldAccount } from '../types';
import { beijingDay, goldDays, goldMoney, goldQuote, goldRanges, goldRangeTitle, goldRateStatus, type GoldMetric } from '../utils/goldTrend';
import { stepMonth } from '../utils/calendar';
import { formatDate } from '../utils/date';
import { goldTradeAmount, type goldChange } from '../utils/goldTrade';
import { AccountIcon } from './AccountIcon';
import { GoldTrend } from './GoldTrend';
import { GoldCalendar } from './GoldCalendar';
import { GoldDayDetails, GoldProfit } from './GoldDay';
import { Button, Field, Sheet } from './ui';
import '../styles/gold-account.css';

export function GoldFields({ grams, onChange, change, reference, canRecordTrades, price, onPrice }: {
  grams: string;
  onChange: (value: string) => void;
  change: ReturnType<typeof goldChange>;
  reference?: GoldAccount;
  canRecordTrades?: boolean;
  price: string;
  onPrice: (value: string) => void;
}) {
  const { validGrams, validPrice, delta, data } = change;
  const invalid = grams !== '' && !validGrams;
  const actual = data.trade_price;
  const amount = validPrice ? goldTradeAmount(delta, actual ?? reference?.price ?? null) : null;
  return <>
    <Field label="持有克数"
      error={invalid ? '请输入非负克数，整数最多 8 位，小数最多 4 位' : undefined}>
      <input inputMode="decimal" value={grams} placeholder="0.0000" aria-invalid={invalid}
        onChange={event => onChange(event.target.value)} />
    </Field>
    {canRecordTrades && delta !== '0' ? <>
      <Field label="实际成交单价（元/克，选填）" error={validPrice ? undefined : '请填正数，整数最多 8 位，小数最多 2 位'}>
        <input className="gold-execution-price" inputMode="decimal" value={price} aria-invalid={!validPrice}
          onChange={event => onPrice(event.target.value)}
          placeholder={reference?.price ? '参考价 ' + goldQuote(reference.price, reference.stale) : '留空使用参考价'} />
      </Field>
      <div className="gold-trade-preview">
        <span className="help-label">
          {delta.startsWith('-') ? `减持 ${delta.slice(1)} 克` : `增持 ${delta} 克`}
          <HelpBubble label="成交价怎么填">
            保存后自动记录这笔持仓变动。实际成交价只用于本次买卖，留空则按保存时的参考价记录。
            增持时若参考价缺失或过旧，新增克数从下次有效报价开始计算收益。
          </HelpBubble>
        </span>
        <output>{actual ? '成交金额' : '参考金额'} <strong>{goldMoney(amount)}</strong></output>
      </div>
    </> : <p className="gold-edit-note">
      {canRecordTrades === false ? '更新智账服务后可记录成交价和逐笔交易' :
        canRecordTrades ? '修改持有克数会自动记录一笔交易' : null}
    </p>}
  </>;
}

function GoldSummary({ account }: { account: GoldAccount }) {
  const { balance, price, grams, fetched_at, source_day, stale, today_profit } = account;
  // The server sends Beijing local time with a +08:00 offset, independent of the phone's time zone.
  const stamp = fetched_at?.slice(0, 16).replace('T', ' ');
  const unitPrice = goldQuote(price, stale, source_day);
  const priceLabel = [unitPrice, '上金所 Au99.99', source_day, stamp && `北京时间 ${stamp} 采集`].filter(Boolean).join('，');
  return (
    <span className="asset-account-surface gold-summary">
      <span className="gold-figures">
        <span>持仓市值<strong>{goldMoney(balance)}</strong></span>
        <span>今日盈亏<GoldProfit value={today_profit} /></span>
      </span>
      <span className="gold-quote">
        <span>{grams} 克</span>
        <span role="group" aria-label={priceLabel}>{unitPrice}</span>
      </span>
    </span>
  );
}

function GoldOverview({ account }: { account: GoldAccount }) {
  const [chosenMonths, setMonths] = useState(6);
  const [metric, setMetric] = useState<GoldMetric>('balance');
  const [selected, setSelected] = useState<string | null>(null);
  const tipId = useId();
  const [tip, setTip] = useState<{ anchor: HTMLButtonElement; header: boolean } | null>(null);
  const dismiss = useCallback(() => setTip(null), []);
  const today = beijingDay();
  const ranges = useMemo(() => goldRanges(account.history, today), [account.history, today]);
  const months = Math.min(chosenMonths, ranges[ranges.length - 1]);
  const points = useMemo(() => goldDays(account, months, today), [account, months, today]);
  // Keep the entire calendar scrollable, but don't compress two weeks of actual
  // prices into a sliver at the end of a mostly empty six-month chart.
  const firstRecord = useMemo(() => points.findIndex(point => point.day), [points]);
  const longAmount = useMemo(() => points.some(({ day }) => day && (
    goldMoney(day.balance).length > 12 || goldMoney(day.profit).length > 11)), [points]);
  const last = points.length - 1;
  const match = selected ? points.findIndex(point => point.date === selected) : -1;
  const index = match < 0 ? last : match;
  const { day, date } = points[index];
  const sourceDay = date === today ? account.source_day : null;
  const select = (i: number) => {
    dismiss();
    setSelected(i === last ? null : points[i].date);
  };
  const chartStart = Math.min(index, firstRecord);
  const chartPoints = useMemo(() => chartStart ? points.slice(chartStart) : points, [points, chartStart]);
  const open = useCallback((date: string, anchor: HTMLButtonElement, header = false) => {
    setSelected(date);
    setTip(current => current?.anchor === anchor ? null : { anchor, header });
  }, []);
  return <><section className="gold-overview" aria-label="持仓走势">
    <div className="gold-date">
      <button type="button" aria-label="前一天" disabled={!index} onClick={() => select(index - 1)}>
        <ChevronLeft size={18} aria-hidden />
      </button>
      <button type="button" className="gold-date-detail" aria-expanded={!!tip?.header}
        aria-describedby={tip?.header ? tipId : undefined} onClick={event => open(date, event.currentTarget, true)}>
        <time dateTime={date}>{date === today && '今天 · '}{formatDate(date, true)}</time>
        {day?.return_pct != null ? <GoldProfit value={day.return_pct} rate estimate={!!day.estimate} />
          : day && <span className="gold-pending">{goldRateStatus(day, today)}</span>}
      </button>
      <button type="button" aria-label="后一天" disabled={index === last} onClick={() => select(index + 1)}>
        <ChevronRight size={18} aria-hidden />
      </button>
    </div>
    <div className="gold-metrics" data-long={longAmount} role="group" aria-label="走势指标">
      <button type="button" aria-pressed={metric === 'balance'} onClick={() => setMetric('balance')}>
        总市值<strong>{goldMoney(day?.balance)}</strong>
      </button>
      <button type="button" aria-pressed={metric === 'profit'} onClick={() => setMetric('profit')}>
        每日盈亏<GoldProfit value={day?.profit} />
      </button>
    </div>
    <div className="gold-quote">
      {day ? <><span>{day.grams} 克</span><span>{goldQuote(day.price, day.stale, sourceDay)}</span></>
        : <span>当天暂无持仓记录</span>}
    </div>
    <GoldTrend points={chartPoints} metric={metric} index={index - chartStart} select={i => select(i + chartStart)} />
    {ranges.length > 1 && <div className="gold-periods segmented" role="group" aria-label="收益日历时段">
      {ranges.map(count => (
        <button type="button" key={count} className={months === count ? 'selected' : ''} aria-pressed={months === count}
          onClick={event => {
            if (selected && selected <= stepMonth(today, -count)) setSelected(null);
            setMonths(count);
            const button = event.currentTarget;
            const row = button.parentElement!;
            row.scrollLeft = button.offsetLeft - (row.clientWidth - button.offsetWidth) / 2;
          }}>{goldRangeTitle(count)}</button>
      ))}
    </div>}
  </section>
    <GoldCalendar points={points} index={index} today={today} select={select} open={open}
      tipId={tip && !tip.header ? tipId : undefined}
      rangeLabel={ranges.length === 1 ? '近半年' : undefined} />
    {tip && <TipBubble key={date} anchor={tip.anchor} id={tipId} peek onDismiss={dismiss}>
      <GoldDayDetails date={date} today={date === today} day={day} />
    </TipBubble>}
  </>;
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
          按上金所 Au99.99 延时报价估值，休市时沿用最近收盘价。北京时间零点结算前一天。
          每次增减持前后按当时持仓分段计算盈亏，买卖本金不计入盈亏或日常收支。
          当日收益率为当日盈亏除以参考本金。本金包含日初市值和当天每笔增持的投入，减持前的盈亏也保留。
          旧记录按前日市值或当日市值减去已记盈亏估算本金，无法还原同日多次买卖。
          {account.fetched_at && <div>采集于 {account.fetched_at.slice(0, 16).replace('T', ' ')}（北京时间）</div>}
        </HelpBubble>}
        footer={<Button size="large" onClick={() => { setOpen(false); onEdit(); }}>编辑黄金账户</Button>}>
        <GoldOverview account={account} />
      </Sheet>
    </section>
  );
}
