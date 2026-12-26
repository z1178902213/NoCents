import { useLayoutEffect, useRef, useState } from 'react';
import { Clock3 } from 'lucide-react';
import { localMinute } from '../utils/transactionTime';
import { Button, Sheet } from './ui';

const digits = (n: number) => String(n).padStart(2, '0');

function TimeColumn({ label, count, initial, selected, onChange }: {
  label: string;
  count: number;
  initial: number;
  selected: number;
  onChange: (value: number) => void;
}) {
  const wheel = useRef<HTMLDivElement>(null);
  const scrollToValue = (value: number) => {
    const element = wheel.current;
    if (element) element.scrollTop = value * element.children[0].clientHeight;
  };
  useLayoutEffect(() => scrollToValue(initial), [initial]);

  return (
    <div className="reminder-time-wheel" ref={wheel} tabIndex={0} role="spinbutton"
      aria-label={label} aria-valuenow={selected} aria-valuemin={0} aria-valuemax={count - 1}
      onScroll={event => {
        const el = event.currentTarget;
        const index = Math.round(el.scrollTop / el.children[0].clientHeight);
        const value = Math.max(0, Math.min(count - 1, index));
        onChange(value);
      }}
      onKeyDown={event => {
        const positions: Record<string, number> = { ArrowUp: selected + 1, ArrowDown: selected - 1, Home: 0, End: count - 1 };
        if (!(event.key in positions)) return;
        event.preventDefault();
        scrollToValue(positions[event.key]);
      }}
    >
      {Array.from({ length: count }, (_, index) => (
        <div key={index} aria-hidden className={index === selected ? 'selected' : ''} onClick={() => scrollToValue(index)}>
          {digits(index)}
        </div>
      ))}
    </div>
  );
}

export function TransactionTimeField({ value, onChange, hint, compact, disabled }: {
  value?: string | null;
  onChange: (time: string | null) => void;
  hint?: string;
  compact?: boolean;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const save = (time: string | null) => {
    setOpen(false);
    onChange(time);
  };
  return <>
    <button type="button" disabled={disabled} className={compact ? undefined : 'choice-trigger date-trigger'}
      aria-label={`交易时间 ${value || '未指定'}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
      {compact ? <><span className="receipt-date"><Clock3 size={15} aria-hidden />{value || '添加时间'}</span>
        {value && hint && <small>{hint}</small>}</> : <><span>{value || '未指定'}</span><Clock3 size={16} aria-hidden /></>}
    </button>
    {open && <TimePicker title="交易时间" initialTime={value || localMinute()} onClose={() => setOpen(false)}
      onConfirm={save} onClear={value ? () => save(null) : undefined} />}
  </>;
}

export function TimePicker({ initialTime, onClose, onConfirm, title = '提醒时间', onClear }: {
  title?: string;
  onClear?: () => void;
  initialTime: string;
  onClose: () => void;
  onConfirm: (time: string) => void;
}) {
  const [initialHour, initialMinute] = initialTime.split(':').map(Number);
  const [hour, setHour] = useState(initialHour);
  const [minute, setMinute] = useState(initialMinute);
  return (
    <Sheet open title={title} onClose={onClose}
      footer={<div className={onClear ? 'draft-exit-actions' : undefined}>
        {onClear && <Button size="large" variant="secondary" onClick={onClear}>清空时间</Button>}
        <Button size="large" onClick={() => onConfirm(`${digits(hour)}:${digits(minute)}`)}>保存时间</Button>
      </div>}>
      <div className="reminder-time-picker" data-no-popup-drag>
        <TimeColumn label="小时" count={24} initial={initialHour} selected={hour} onChange={setHour} />
        <span aria-hidden>:</span>
        <TimeColumn label="分钟" count={60} initial={initialMinute} selected={minute} onChange={setMinute} />
      </div>
    </Sheet>
  );
}
