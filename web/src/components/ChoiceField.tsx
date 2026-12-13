import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { AccountIcon } from './AccountIcon';
import { IconButton, Sheet } from './ui';
import '../styles/choices.css';

type Choice = { value: string; label: string; icon?: string; preview?: ReactNode; disabled?: boolean };
type ChoiceProps = {
  label: string;
  value: string;
  options: Choice[];
  onChange: (value: string) => void;
};

export function ChoiceField({ name, disabled, invalid, ...props }: ChoiceProps & {
  name?: string; disabled?: boolean; invalid?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const selected = props.options.find(item => item.value === props.value);
  const text = selected?.label.trim() || props.label;
  return <>
    <button type="button" className="choice-trigger" name={name} aria-label={`${props.label} ${text}`}
      aria-expanded={open} aria-haspopup="dialog" aria-invalid={invalid || undefined}
      disabled={disabled} onClick={() => setOpen(true)}>
      <span>{text}</span><ChevronDown size={16} aria-hidden />
    </button>
    {open && <ChoiceSheet {...props} onClose={() => setOpen(false)} />}
  </>;
}

export function ChoiceSheet({ label, value, options, onChange, onClose }: ChoiceProps & { onClose: () => void }) {
  const [query, setQuery] = useState('');
  const dismiss = useRef<() => boolean>(null);
  const list = useRef<HTMLDivElement>(null);
  const firstLayout = useRef(true);
  const input = useRef<HTMLInputElement>(null);
  const searchable = options.length >= 8;
  const search = query.trim().toLowerCase();
  const visible = search ? options.filter(item => item.label.toLowerCase().includes(search)) : options;

  useLayoutEffect(() => {
    const node = list.current;
    if (!node) return;
    const selected = node.querySelector<HTMLElement>('[aria-pressed="true"]');
    // A new list already starts at zero. Avoid forced layout for the default option.
    if (!search && selected && selected !== node.firstElementChild) {
      node.scrollTop = selected.offsetTop - (node.clientHeight - selected.offsetHeight) / 2;
    } else if (!firstLayout.current) node.scrollTop = 0;
    firstLayout.current = false;
  }, [search]);

  return <Sheet open onClose={onClose} title={label} dismissRef={dismiss} className="choice-sheet">
    {searchable && <div className="ro-search-input choice-search">
      <Search size={17} aria-hidden />
      <input ref={input} value={query} placeholder={`搜索${label}`} aria-label={`搜索${label}`}
        onChange={event => setQuery(event.target.value)} />
      {query && <IconButton label="清空搜索" onClick={() => { setQuery(''); input.current?.focus(); }}><X size={17} /></IconButton>}
    </div>}
    <div className="choice-list" ref={list} role="group" aria-label={label}>
      {visible.map(item => (
        <button key={item.value} type="button" disabled={item.disabled}
          aria-pressed={item.value === value} onClick={() => {
            if (dismiss.current?.()) onChange(item.value);
          }}>
          {item.icon && <AccountIcon id={item.icon} size={28} />}
          {item.preview}
          <span>{item.label}</span>
          {item.value === value && <Check aria-hidden size={18} strokeWidth={2.2} />}
        </button>
      ))}
      {!visible.length && <div role="status" className="choice-empty">无匹配项</div>}
    </div>
  </Sheet>;
}
