import type { GoldTrade } from '../types';
import { goldMoney, goldQuote, goldRate, type GoldDisplayDay } from '../utils/goldTrend';
import { formatDate } from '../utils/date';
import { compareAmounts, formatMoney, subtractAmounts } from '../utils/money';

export function GoldProfit({ value, rate = false, estimate = false }: { value?: string | null; rate?: boolean; estimate?: boolean }) {
  const direction = value == null ? 0 : compareAmounts(value, '0');
  const tone = direction > 0 ? 'gold-gain' : direction < 0 ? 'gold-loss' : '';
  return <strong className={tone}>
    {estimate && '≈'}{rate ? goldRate(value) : value == null ? '—' : formatMoney(value, 'CNY', { sign: direction > 0 })}
  </strong>;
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

export function GoldDayDetails({ date, today, day }: {
  date: string; today?: boolean; day?: GoldDisplayDay;
}) {
  const trades = day?.trades;
  const basis = day?.estimate === 'opening' ? '前日市值' : day?.estimate === 'implied' ? '市值减盈亏' : '参考本金';
  return <div className="gold-day-tip">
    <div className="gold-tip-heading">
      <time dateTime={date}>{formatDate(date, true)}</time>
      {day?.estimate ? <span>估算</span> : today && <span>今日估值</span>}
    </div>
    {!day ? <p className="gold-unavailable">当天暂无持仓记录</p> : <>
      {(day.return_pct != null || day.profit != null) && <div className="gold-tip-gains">
        <span><span className="visually-hidden">当日收益率</span>
          <GoldProfit value={day.return_pct} rate estimate={!!day.estimate} />
        </span>
        <span><span className="visually-hidden">当日盈亏</span><GoldProfit value={day.profit} /></span>
      </div>}
      {day.return_pct == null && <p className="gold-unavailable">
        {day.profit == null ? '缺少当日盈亏，暂无收益率' : '缺少可靠的参考本金'}
      </p>}
      <dl className="gold-tip-values">
        <div><dt>持仓 {day.grams} 克</dt><dd>{goldMoney(day.balance)}</dd></div>
        {day.return_base != null && <div><dt>{day.estimate && '本金 · '}{basis}</dt><dd>{goldMoney(day.return_base)}</dd></div>}
      </dl>
      {trades?.length ? <>
        {day.trades_complete === false && <p className="gold-unavailable">仅有部分交易记录</p>}
        <ol className="gold-trades" aria-label="当日交易，按北京时间">
          {trades.map((trade, index) => <TradeRow key={index} trade={trade} />)}
        </ol>
      </> : <p className="gold-unavailable">
        {trades && day.trades_complete !== false ? '当日无交易' : '旧版未保存逐笔交易'}
      </p>}
    </>}
  </div>;
}
