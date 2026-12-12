import { HelpBubble } from './HelpBubble';
import { ChevronRight, Soup } from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import type { AccountRecord, Book } from '../types';
import { mealBands, mealStats } from '../utils/achievements';
import { formatMoney } from '../utils/money';
import { Sheet } from './ui';
import { RecordRow } from './Records';
import { useApp } from '../AppContext';

export function MealReport({ rows, book }: { rows: AccountRecord[]; book: Book }) {
  const [open, setOpen] = useState(false);
  const { navigate } = useApp();
  const stats = useMemo(() => mealStats(rows, book), [rows, book]);
  if (!stats.share) return null;
  const unit = book.currency === 'CNY' ? '元' : book.currency;
  const rate = stats.perUnit == null ? '—' : stats.perUnit.toFixed(1);
  return <>
    <button className="meal-report" type="button" aria-label="查看餐饮统计" onClick={() => setOpen(true)}>
      <span className="meal-heading"><Soup size={17} />餐饮足迹<b>{stats.title || formatMoney(stats.spent, book.currency)}</b><ChevronRight size={15} /></span>
      <span className="achievement-numbers">
        <span><strong>{(stats.share * 100).toFixed(1)}%</strong>支出占比</span>
        <span><strong>{stats.meals.length ? stats.kcal.toLocaleString() : '—'}</strong>估算千卡</span>
        <span><strong>{rate}</strong>千卡 / {unit}</span>
      </span>
    </button>
    {open && <Sheet open title="餐饮足迹" onClose={() => setOpen(false)} className="awards-sheet"
      headingAction={<HelpBubble label="餐饮统计怎么算">
        餐饮占比按本期同币种支出计算，退款单列。每{unit === '元' ? '元' : ' ' + unit}热量只用已估算的餐食总千卡除以对应餐费。
        {unit === '元' && <dl>{mealBands.map(({ min, label }) => <Fragment key={label}>
          <dt>{label}</dt><dd>{min} 千卡 / 元起</dd>
        </Fragment>)}</dl>}
      </HelpBubble>}>
      <div className="rank-rows">
        <div><strong>餐饮消费</strong><span>{formatMoney(stats.spent, book.currency)}</span></div>
        <div><strong>有热量估算的 {stats.meals.length} 笔</strong><span>{formatMoney(stats.sampled, book.currency)}</span></div>
        {stats.perUnit != null && <div><strong>每{unit === '元' ? '元' : ' ' + unit}估算热量</strong><span>约 {rate} 千卡</span></div>}
      </div>
      {stats.title && <h3>本期称号<span>{stats.title}</span></h3>}
      {stats.meals.length > 0 && <h3>餐食明细</h3>}
      {stats.meals.map(record => <RecordRow key={record.id} compact showMeal record={record}
        onOpen={() => { setOpen(false); navigate('record', record.id); }} />)}
    </Sheet>}
  </>;
}
