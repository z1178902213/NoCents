import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, ListFilter, Search, SearchX, X } from 'lucide-react';
import { useApp } from '../AppContext';
import { BottomNav } from '../components/BottomNav';
import { RecordGroups } from '../components/Records';
import { Button, EmptyState, Field, IconButton, Sheet, TopBar } from '../components/ui';
import { currentMonth, formatMonth, monthRange, shiftMonth } from '../utils/date';
import { filterRecords } from '../utils/records';
import type { RecordQuery, RecordType } from '../types';

export function RecordsScreen() {
  const { book, records, accounts, route, navigate, preferences } = useApp();
  const initialMonth = route.recordPreset?.start?.slice(0, 7) || (preferences.demoMode ? '2026-11' : currentMonth());
  const [month, setMonth] = useState(initialMonth);
  const [query, setQuery] = useState<RecordQuery>(route.recordPreset || monthRange(initialMonth));
  const [search, setSearch] = useState(route.recordPreset?.query || '');
  const [filterOpen, setFilterOpen] = useState(false);
  useEffect(() => {
    const nextMonth = route.recordPreset?.start?.slice(0, 7) || (preferences.demoMode ? '2026-11' : currentMonth());
    setMonth(nextMonth);
    setQuery(route.recordPreset || monthRange(nextMonth));
    setSearch(route.recordPreset?.query || '');
  }, [preferences.demoMode, route.recordPreset]);
  const filtered = useMemo(
    () => filterRecords(records, book?.id || '', { ...query, query: search }, book?.categories || []),
    [book, query, records, search],
  );
  const setMonthAndRange = (next: string) => {
    setMonth(next);
    setQuery((previous) => ({ ...previous, ...monthRange(next) }));
  };
  const activeCount = ['type', 'account_id', 'category_id', 'tag'].filter((key) => Boolean(query[key as keyof RecordQuery])).length;
  const clearFilters = () => setQuery(monthRange(month));
  const fullMonth = monthRange(month);
  const customRange = query.start !== fullMonth.start || query.end !== fullMonth.end;
  const rangeLabel = query.start === query.end ? query.start?.slice(5).replace('-', '/') : `${query.start?.slice(5).replace('-', '/') || '起始'} 至 ${query.end?.slice(5).replace('-', '/') || '现在'}`;
  return (
    <main className="page records-page with-bottom-nav">
      <TopBar title="明细" action={<span className="header-book-name">{book?.name || '未选择账本'}</span>}>
        <div className="month-navigation compact">
          <IconButton label="上个月" onClick={() => setMonthAndRange(shiftMonth(month, -1))}><ChevronLeft size={21} /></IconButton>
          <button type="button" className="month-text-button" onClick={() => setMonthAndRange(preferences.demoMode ? '2026-11' : currentMonth())}>{formatMonth(month)}</button>
          <IconButton label="下个月" onClick={() => setMonthAndRange(shiftMonth(month, 1))}><ChevronRight size={21} /></IconButton>
        </div>
      </TopBar>
      <div className="search-toolbar">
        <label className="search-box">
          <Search size={21} aria-hidden />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索名称、商家、备注或标签" aria-label="搜索明细" />
          {search && <IconButton label="清除搜索" onClick={() => setSearch('')}><X size={19} /></IconButton>}
        </label>
        <IconButton label="筛选" className={activeCount ? 'filter-active' : ''} onClick={() => setFilterOpen(true)}>
          <ListFilter size={22} />{activeCount > 0 && <span className="filter-count">{activeCount}</span>}
        </IconButton>
      </div>
      <div className="list-summary"><span>{filtered.length} 笔记录{customRange && <span className="records-date-filter">{rangeLabel}</span>}</span>{(activeCount > 0 || search || customRange) && <button type="button" className="text-button" onClick={() => { clearFilters(); setSearch(''); }}>{activeCount > 0 || search ? '清除筛选' : '查看整月'}</button>}</div>
      {filtered.length ? <RecordGroups records={filtered} currency={book?.currency} /> : (
        <div className="card records-empty"><EmptyState icon={<SearchX size={28} />} title={records.length ? '没有符合条件的记录' : '本月还没有记录'} action={records.length ? <Button size="small" variant="secondary" onClick={() => { clearFilters(); setSearch(''); }}>重置筛选</Button> : <Button size="small" onClick={() => navigate('home')}>去记一笔</Button>} /></div>
      )}
      <BottomNav current="records" />
      <Sheet open={filterOpen} onClose={() => setFilterOpen(false)} title="筛选明细" footer={<Button size="large" onClick={() => setFilterOpen(false)}>查看 {filtered.length} 笔记录</Button>}>
        <div className="records-filter-panel">
          <Field label="类型">
            <div className="filter-chip-grid">
              {[{ value: '', label: '全部' }, { value: 'expense', label: '支出' }, { value: 'income', label: '收入' }, { value: 'refund', label: '退款' }, { value: 'transfer', label: '转账' }].map((item) => (
                <button type="button" key={item.value} className={(query.type || '') === item.value ? 'selected' : ''} onClick={() => setQuery((previous) => ({ ...previous, type: item.value ? item.value as RecordType : undefined }))}>{item.label}</button>
              ))}
            </div>
          </Field>
          <Field label="账户">
            <select value={query.account_id || ''} onChange={(event) => setQuery((previous) => ({ ...previous, account_id: event.target.value || undefined }))}>
              <option value="">全部账户</option>{accounts.map((account) => <option value={account.id} key={account.id}>{account.name}</option>)}
            </select>
          </Field>
          <Field label="分类">
            <select value={query.category_id || ''} onChange={(event) => setQuery((previous) => ({ ...previous, category_id: event.target.value || undefined }))}>
              <option value="">全部分类</option>{book?.categories.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}
            </select>
          </Field>
          <Field label="标签">
            <select value={query.tag || ''} onChange={(event) => setQuery((previous) => ({ ...previous, tag: event.target.value || undefined }))}>
              <option value="">全部标签</option>{book?.tags.map((tag) => <option value={tag} key={tag}>{tag}</option>)}
            </select>
          </Field>
          <Field label="开始日期"><input type="date" value={query.start || ''} onChange={(event) => setQuery((previous) => ({ ...previous, start: event.target.value || undefined }))} /></Field>
          <Field label="结束日期"><input type="date" value={query.end || ''} onChange={(event) => setQuery((previous) => ({ ...previous, end: event.target.value || undefined }))} /></Field>
          <Button variant="ghost" onClick={clearFilters}>仅保留月份，清除其他筛选</Button>
        </div>
      </Sheet>
    </main>
  );
}
