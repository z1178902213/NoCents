import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { calendarDays, stepDay, stepMonth } from '../utils/calendar';
import { todayISO } from '../utils/date';
import { Sheet } from './ui';
import '../styles/date-picker.css';

type Selection = { value: string; onChange: (value: string) => void };
type View = 'day' | 'month' | 'year';
const weekdays = ['一', '二', '三', '四', '五', '六', '日'];

function Calendar({ value, onChange, monthOnly = false }: Selection & { monthOnly?: boolean }) {
  const today = todayISO();
  const [cursor, setCursor] = useState(() => {
    const initial = monthOnly ? `${value}-01` : value;
    return /^\d{4}-\d\d-\d\d$/.test(initial) && Number.isFinite(Date.parse(initial)) ? initial : today;
  });
  const [view, setView] = useState<View>(monthOnly ? 'month' : 'day');
  const grid = useRef<HTMLDivElement>(null);
  const moveFocus = useRef(false);
  useLayoutEffect(() => {
    if (moveFocus.current) grid.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus();
    moveFocus.current = false;
  });

  const year = Number(cursor.slice(0, 4));
  const month = Number(cursor.slice(5, 7));
  const firstYear = Math.floor((year - 1) / 12) * 12 + 1;
  const yearRange = `${firstYear} – ${Math.min(firstYear + 11, 9999)}`;
  const page = { day: 1, month: 12, year: 144 }[view];
  const unit = { day: '个月', month: '一年', year: '12年' }[view];
  const length = view === 'day' ? 10 : view === 'month' ? 7 : 4;
  const key = (day: string) => day.slice(0, length);
  const cells = view === 'day'
    ? calendarDays(cursor.slice(0, 7)).map(date => ({ date, text: Number(date.slice(-2)) }))
    : Array.from({ length: 12 }, (_, index) => view === 'month'
      ? { date: stepMonth(cursor, index + 1 - month), text: `${index + 1}月` }
      : { date: firstYear + index > 9999 ? '' : stepMonth(cursor, 12 * (firstYear + index - year)), text: firstYear + index });

  const choose = (date: string, keyboard: boolean) => {
    setCursor(date);
    if (view === 'year' || (view === 'month' && !monthOnly)) {
      moveFocus.current = keyboard;
      setView(view === 'year' ? 'month' : 'day');
    } else onChange(key(date));
  };
  const onKey = (event: KeyboardEvent) => {
    const columns = view === 'day' ? 7 : 3;
    const shift: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns };
    let next: string;
    if (event.key === 'PageUp' || event.key === 'PageDown') {
      next = stepMonth(cursor, page * (event.key === 'PageUp' ? -1 : 1));
    } else if (event.key in shift) {
      next = view === 'day' ? stepDay(cursor, shift[event.key]) : stepMonth(cursor, shift[event.key] * (view === 'year' ? 12 : 1));
    } else return;
    event.preventDefault();
    moveFocus.current = next !== cursor;
    setCursor(next);
  };
  const turnPage = (direction: number) => stepMonth(cursor, page * direction);
  const pageKey = (date: string) => view === 'year' ? Math.floor((Number(date.slice(0, 4)) - 1) / 12) : date.slice(0, view === 'day' ? 7 : 4);
  return (
    <div className="date-calendar">
      <div className="date-nav">
        <button type="button" aria-label={`上${unit}`} disabled={pageKey(turnPage(-1)) === pageKey(cursor)} onClick={() => setCursor(turnPage(-1))}><ChevronLeft size={19} /></button>
        <div aria-live="polite">
          <button type="button" onClick={() => setView(view === 'year' ? 'month' : 'year')}>
            {view === 'year' ? yearRange : `${year}年`}<ChevronDown size={15} />
          </button>
          {!monthOnly && view !== 'year' && (
            <button type="button" onClick={() => setView(view === 'day' ? 'month' : 'day')}>
              {month}月<ChevronDown size={15} />
            </button>
          )}
        </div>
        <button type="button" aria-label={`下${unit}`} disabled={pageKey(turnPage(1)) === pageKey(cursor)} onClick={() => setCursor(turnPage(1))}><ChevronRight size={19} /></button>
      </div>
      {view === 'day' && <div className="date-week" aria-hidden>{weekdays.map(day => <span key={day}>{day}</span>)}</div>}
      <div ref={grid} className={`date-cells date-cells-${view}`} role="group" aria-label={view === 'day' ? '日期' : view === 'month' ? '月份' : '年份'} onKeyDown={onKey}>
        {cells.map(({ date, text }, index) => date ? (
          <button key={date} type="button" aria-label={key(date)} aria-pressed={key(value) === key(date)}
            aria-current={key(today) === key(date) ? 'date' : undefined} tabIndex={key(cursor) === key(date) ? 0 : -1}
            className={view === 'day' && pageKey(date) !== pageKey(cursor) ? 'date-outside' : undefined}
            onClick={event => choose(date, event.detail === 0)}>
            <span>{text}</span>
          </button>
        ) : <span key={index} />)}
      </div>
    </div>
  );
}

export function MonthGrid(props: Selection) {
  return <Calendar {...props} monthOnly />;
}

type DatePickerProps = Selection & {
  label: string;
  clearable?: boolean;
  disabled?: boolean;
  children?: React.ReactNode;
};

export function DatePicker({ value, label, onChange, clearable = false, disabled, children }: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const dismiss = useRef<() => boolean>(null);
  const select = (date: string) => {
    if (dismiss.current?.()) onChange(date);
  };
  return (
    <>
      <button type="button" className={children ? undefined : 'choice-trigger date-trigger'} aria-haspopup="dialog" aria-expanded={open}
        disabled={disabled} aria-label={children ? undefined : `${label} ${value || '选择日期'}`} onClick={() => setOpen(true)}>
        {children ?? <><span>{value || '选择日期'}</span><CalendarDays aria-hidden size={16} /></>}
      </button>
      <Sheet open={open} title={label} dismissRef={dismiss} className="date-sheet" onClose={() => setOpen(false)}>
        <Calendar value={value} onChange={select} />
        <div className="date-actions">
          {clearable && <button type="button" disabled={!value} onClick={() => select('')}>清空</button>}
          <button type="button" onClick={() => select(todayISO())}>今天</button>
        </div>
      </Sheet>
    </>
  );
}
