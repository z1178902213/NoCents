import { useLayoutEffect, useRef, useState } from 'react';
import { flowLabel, isLoan } from '../utils/advanceSummary';
import { ArrowDownLeft, ArrowRight, ArrowUpRight, BusFront, CircleDollarSign, Gamepad2, HeartPulse, House, Image as ImageIcon, MoreHorizontal, Shirt, ShoppingBag, Utensils, WalletCards } from 'lucide-react';
import { useApp } from '../AppContext';
import type { Account, AccountRecord, Category } from '../types';
import { dateGroupLabel, formatDate } from '../utils/date';
import { recordTime } from '../utils/transactionTime';
import { formatMoney } from '../utils/money';
import { groupRecordsByDay, netExpense, visibleRecentTags } from '../utils/records';
import { SmartImage } from './Images';

export function categoryTone(category?: Category): string {
  const key = `${category?.id || ''} ${category?.name || ''}`.toLowerCase();
  if (/food|meal|dining|restaurant|coffee|cafe|drink|breakfast|lunch|dinner|餐|咖啡|食品|饮|水果|外卖|蔬菜|零食/.test(key)) return 'food';
  if (/transport|taxi|transit|bus|metro|subway|train|fuel|parking|交通|车|地铁|通勤|打车|出租|公交|加油|停车|火车|高铁|机票/.test(key)) return 'transport';
  if (/home|housing|rent|utility|utilities|房|住|租|水电|物业|燃气/.test(key)) return 'home';
  if (/health|medical|medicine|doctor|hospital|fitness|gym|医疗|健康|药|医院|门诊|健身|锻炼/.test(key)) return 'health';
  if (/leisure|entertainment|movie|game|hobby|travel|vacation|娱乐|休闲|电影|游戏|旅游|旅行|书籍|阅读|音乐|演出/.test(key)) return 'leisure';
  if (/shopping|shop|store|clothes|clothing|shoes|purchase|daily|超市|日用|购物|衣|服饰|鞋|穿|百货|电商|数码/.test(key)) return 'shopping';
  return 'neutral';
}

export function CategoryIcon({ category, size = 20 }: { category?: Category; size?: number }) {
  const key = `${category?.id || ''} ${category?.name || ''}`.toLowerCase();
  const tone = categoryTone(category);
  const Icon = /工资|收入|薪|salary|income/.test(key)
    ? WalletCards
    : /衣|服饰|鞋|穿|clothes|clothing|shoes/.test(key)
      ? Shirt
      : tone === 'food'
        ? Utensils
        : tone === 'home'
          ? House
          : tone === 'transport'
            ? BusFront
            : tone === 'health'
              ? HeartPulse
              : tone === 'leisure'
                ? Gamepad2
                : tone === 'shopping'
                  ? ShoppingBag
                  : /退款|其他|refund|other/.test(key)
                    ? CircleDollarSign
                    : MoreHorizontal;
  return <Icon size={size} strokeWidth={1.8} aria-hidden />;
}

type Amount = Pick<AccountRecord, 'type' | 'amount' | 'currency'>;

export function RecordAmount({ record, large = false }: { record: Amount; large?: boolean }) {
  const prefix = record.type === 'expense' ? '-' : record.type === 'income' || record.type === 'refund' ? '+' : '';
  return (
    <span className={`record-amount amount-${record.type} ${large ? 'large' : ''}`}>
      {record.amount ? prefix + formatMoney(record.amount, record.currency) : '—'}
    </span>
  );
}

function RecentTags({ tags }: { tags: string[] }) {
  const row = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState<number[]>([]);
  useLayoutEffect(() => {
    const line = row.current!;
    const chips = Array.from(line.children);
    const more = chips.pop()!;
    const measure = () => {
      const widths = chips.map(chip => chip.getBoundingClientRect().width);
      const gap = parseFloat(getComputedStyle(line).columnGap);
      const next = visibleRecentTags(widths, line.getBoundingClientRect().width, gap, more.getBoundingClientRect().width);
      setVisible(previous => previous[0] === next[0] && previous[1] === next[1] ? previous : next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(line);
    observer.observe(more);
    chips.forEach(chip => observer.observe(chip));
    return () => observer.disconnect();
  }, [tags]);

  return <span ref={row} className="ro-record-tags recent-tags" data-empty={!visible.length}
    role="group" aria-label={`标签：${tags.join('、')}`}>
    {tags.map((tag, index) => <span key={`${tag}-${index}`} aria-hidden={!visible.includes(index)}>#{tag}</span>)}
    <span className="recent-tag-more" aria-hidden={!visible.length || visible.length === tags.length}>…</span>
  </span>;
}

export function RecordRow({ record, onOpen, compact = false, recent = false, groupedByDate = false, showMeal = false, forAccount }: {
  record: AccountRecord;
  onOpen?: () => void;
  compact?: boolean;
  recent?: boolean;
  groupedByDate?: boolean;
  showMeal?: boolean;
  forAccount?: Account;
}) {
  const { book, accounts, receivables, navigate } = useApp();
  const category = book?.categories.find((item) => item.id === record.category_id);
  const isAdvance = record.advance_party != null || !!record.advance_id;
  const transferLabel = flowLabel(record);
  const source = isAdvance ? [...accounts, ...receivables] : accounts;
  const account = source.find((item) => item.id === record.account_id);
  const toAccount = source.find((item) => item.id === record.to_account_id);
  const hasImage = record.images.length > 0;
  const tone = categoryTone(category);
  const title = record.title || '未命名记录';
  if (compact) {
    const parent = category?.parent_id ? book?.categories.find(item => item.id === category.parent_id) : null;
    const categoryName = parent ? `${parent.name} → ${category?.name}` : category?.name || '未分类';
    const thumbnail = hasImage && recent;
    const marker = !thumbnail && (recent || groupedByDate);
    const transfer = forAccount && record.type === 'transfer';
    const incoming = transfer && record.to_account_id === forAccount.id;
    const Direction = incoming ? ArrowDownLeft : ArrowUpRight;
    // The destination can hold a different currency. Never relabel the source amount.
    const amount: Amount = incoming
      ? { type: 'income', currency: forAccount.currency, amount: record.to_amount || (forAccount.currency === record.currency ? record.amount : '') }
      : transfer ? { type: 'expense', currency: record.currency, amount: record.amount } : record;
    let kind = isAdvance || record.type === 'transfer' ? transferLabel
      : record.type === 'income' ? '收入' : record.type === 'refund' ? '退款' : '';
    let detail = forAccount ? categoryName : `${categoryName} · ${account?.name || '未指定账户'}`;
    if (transfer) {
      kind = incoming ? '转入' : '转出';
      detail = isAdvance ? [transferLabel, record.advance_party].filter(Boolean).join(' · ')
        : (incoming ? account : toAccount)?.name || '未指定';
    } else if (isAdvance) {
      const associated = isLoan(record) !== Boolean(record.advance_id) ? toAccount : account;
      detail = [record.advance_party, record.fund_flow === 'borrow_spend' ? category?.name : associated?.name].filter(Boolean).join(' · ');
    } else if (record.type === 'transfer') {
      detail = `${account?.name || '未指定'} → ${toAccount?.name || '未指定'}`;
    }
    const metadata = [
      !groupedByDate && formatDate(record.date, record.date.slice(0, 4) !== String(new Date().getFullYear())),
      recordTime(record),
      showMeal && record.meal_kcal ? `约 ${record.meal_kcal} 千卡` : '',
      kind,
      !showMeal && detail,
    ].filter(Boolean).join(' · ');
    return <button type="button" className={`record-row ro-record-row ledger-entry ${thumbnail ? 'ledger-entry-pictured' : ''} ${formatMoney(amount.amount, amount.currency).length > 12 ? 'has-long-amount' : ''}`} onClick={onOpen || (() => navigate('record', record.id))}>
      {marker && <span className="entry-marker" data-tone={tone}>
        {transfer ? <Direction size={18} aria-hidden /> : <CategoryIcon category={category} size={18} />}
      </span>}
      {thumbnail && <span className="ledger-entry-thumb">
        <SmartImage src={record.images[0]} alt="" />
        {record.images.length > 1 && <span aria-label={`${record.images.length} 张图片`}>{record.images.length}</span>}
      </span>}
      <span className="ro-record-copy">
        <span className="ro-record-title"><strong>{title}</strong></span>
        <span className="ro-record-meta">{metadata}</span>
        {record.tags.length > 0 && (recent ? <RecentTags tags={record.tags} /> : <span className="ro-record-tags">
          {record.tags.slice(0, 4).map((tag, index) => <span key={`${tag}-${index}`}>#{tag}</span>)}
        </span>)}
      </span>
      <span className="ledger-entry-value">
        <RecordAmount record={amount} />
        {hasImage && !thumbnail && <span className="ro-image-count" aria-label={`${record.images.length} 张凭证图片`}><ImageIcon size={12} aria-hidden />{record.images.length}</span>}
      </span>
    </button>;
  }
  return (
    <button className={`record-row ${hasImage ? 'has-image' : 'has-category-icon'} ${formatMoney(record.amount, record.currency).length > 9 ? 'has-long-amount' : ''}`} type="button" onClick={onOpen || (() => navigate('record', record.id))}>
      {hasImage ? (
        <SmartImage src={record.images[0]} alt={`${title}附件`} className="record-thumbnail" />
      ) : (
        <span className={`category-tile tone-${tone}`}>
          {record.type === 'income' && !category ? <WalletCards size={30} strokeWidth={1.8} aria-hidden /> : <CategoryIcon category={category} size={30} />}
        </span>
      )}
      <span className="record-row-copy">
        <span className="record-title-line">
          <span className="record-title-text"><strong>{title}</strong>
            {record.type === 'refund' && <span className="type-label">退款</span>}
            {record.type === 'transfer' && <span className="type-label">{transferLabel}</span>}
          </span>
          <RecordAmount record={record} />
        </span>
        <span className="record-subtitle">
          {recordTime(record) && <time>{recordTime(record)}</time>}
          {record.type === 'transfer' ? (
            <>
              <span>{account?.name || '未指定账户'}</span>
              <span className="visually-hidden">转入</span>
              <ArrowRight className="record-transfer-arrow" size={16} aria-hidden />
              <span>{toAccount?.name || '未指定账户'}</span>
            </>
          ) : (
            <>
              <span>{category?.name || (record.type === 'refund' ? '退款' : '未分类')}</span>
              <span>{account?.name || '未指定账户'}</span>
            </>
          )}
        </span>
        {record.tags.length > 0 && (
          <span className="record-tags" aria-label={`标签：${record.tags.join('、')}`}>
            {record.tags.slice(0, 3).map((tag, index) => <span className="record-tag" key={`${tag}-${index}`}>{tag}</span>)}
          </span>
        )}
      </span>
    </button>
  );
}

export function RecordGroups({ records, currency, totalRecords = records }: { records: AccountRecord[]; currency?: string; totalRecords?: AccountRecord[] }) {
  const groups = groupRecordsByDay(records);
  return (
    <div className="record-groups">
      {groups.map(([date, items]) => {
        const dayRecords = totalRecords.filter(item => item.date.slice(0, 10) === date);
        const currencies = [...new Set(dayRecords.map(item => item.currency))]
          .sort((a, b) => Number(b === currency) - Number(a === currency));
        const totals = currencies.map(unit => ({ currency: unit, expense: netExpense(dayRecords.filter(item => item.currency === unit)) }));
        return (
          <section className="record-day" key={date}>
            <div className="record-day-heading">
              <h2>{dateGroupLabel(date).replace(' · ', ' ')}</h2>
              <span className="record-day-totals">{totals.map(total => <span key={total.currency}>支出 {totals.length > 1 && total.currency !== 'CNY' ? `${total.currency} ` : ''}{formatMoney(total.expense, total.currency)}</span>)}</span>
            </div>
            <div className="card record-card">
              {items.map((record) => <RecordRow key={record.id} record={record} />)}
            </div>
          </section>
        );
      })}
    </div>
  );
}
