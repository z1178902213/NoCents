import { ChevronRight } from 'lucide-react';
import type { GoldDay, GoldTrade } from '../types';
import { goldMoney, goldQuote, goldRate } from '../utils/goldTrend';
import { compareAmounts, formatMoney, subtractAmounts } from '../utils/money';

export function GoldProfit({ value, rate = false }: { value?: string | null; rate?: boolean }) {
  const direction = value == null ? 0 : compareAmounts(value, '0');
  const tone = direction > 0 ? 'gold-gain' : direction < 0 ? 'gold-loss' : '';
  return <strong className={tone}>
    {rate ? goldRate(value) : value == null ? '—' : formatMoney(value, 'CNY', { sign: direction > 0 })}
  </strong>;
}

export function GoldHistory({ history, today, selected, open }: {
  history: GoldDay[];
  today: string;
  selected: string;
  open: (date: string) => void;
}) {
  return (
    <section className="gold-history">
      <h3>历史明细</h3>
      {history.map(day => (
        <button type="button" key={day.date} className="gold-day" aria-haspopup="dialog"
          aria-current={selected === day.date ? 'date' : undefined} onClick={() => open(day.date)}>
          <span>
            <time dateTime={day.date}>{day.date === today ? '今日估值' : day.date}<ChevronRight size={14} aria-hidden /></time>
            <span className="gold-day-result">
              {day.return_pct != null && <GoldProfit value={day.return_pct} rate />}
              <GoldProfit value={day.profit} />
            </span>
          </span>
          <span>
            <span>{day.grams} 克 · {goldQuote(day.price, day.stale)}</span>
            <span>市值 {goldMoney(day.balance)}</span>
          </span>
        </button>
      ))}
    </section>
  );
}

function TradeRow({ trade }: { trade: GoldTrade }) {
  const delta = subtractAmounts(trade.after_grams, trade.before_grams);
  const description = delta.startsWith('-') ? `减持 ${delta.slice(1)} 克` : `增持 ${delta} 克`;
  return <li className="gold-trade">
    <div>
      <span><time>{trade.time}</time> {description}</span>
      <strong>{goldMoney(trade.amount)}</strong>
    </div>
    <div>
      <span>{trade.before_grams} → {trade.after_grams} 克</span>
      <span>{trade.price == null ? '暂无参考价' :
        <>{trade.actual ? '成交价' : '参考价'} {goldQuote(trade.price, !trade.actual && trade.stale)}</>}</span>
    </div>
  </li>;
}

export function GoldDayDetails({ day, sourceDay }: { day?: GoldDay; sourceDay?: string | null }) {
  if (!day) return <p className="gold-unavailable">当天暂无持仓记录</p>;
  const trades = day.trades;
  const long = [goldRate(day.return_pct), goldMoney(day.profit), goldMoney(day.return_base),
    goldMoney(day.balance), day.grams].some(text => text.length > 11);
  return <>
    <dl className="gold-detail-values" data-long={long}>
      <div><dt>当日收益率</dt><dd><GoldProfit value={day.return_pct} rate /></dd></div>
      <div><dt>当日盈亏</dt><dd><GoldProfit value={day.profit} /></dd></div>
      <div><dt>参考本金</dt><dd>{goldMoney(day.return_base)}</dd></div>
      <div><dt>持仓市值</dt><dd>{goldMoney(day.balance)}</dd></div>
      <div><dt>持有克数</dt><dd>{day.grams} 克</dd></div>
      <div><dt>估值单价</dt><dd>{goldQuote(day.price, day.stale, sourceDay)}</dd></div>
    </dl>
    <div className="gold-trade-heading"><h3>当日交易</h3><span>北京时间</span></div>
    {trades?.length ? <>
      {day.trades_complete === false && <p className="gold-unavailable">仅有部分交易记录</p>}
      <ol className="gold-trades">
        {trades.map((trade, index) => <TradeRow key={index} trade={trade} />)}
      </ol>
    </> : <p className="gold-unavailable">
      {trades && day.trades_complete !== false ? '当日无交易' : '交易记录缺失'}
    </p>}
  </>;
}
