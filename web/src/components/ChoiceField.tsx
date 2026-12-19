import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { AccountIcon } from './AccountIcon';
import { HelpBubble } from './HelpBubble';
import { choiceMatches } from '../utils/choiceMatches';
import type { TreeOption } from '../utils/taxonomyTree';
import { TaxonomyTree } from './TaxonomyTree';
import { IconButton, Sheet } from './ui';
import '../styles/choices.css';

type Choice = TreeOption & { icon?: string; preview?: ReactNode };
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

type ChoiceSheetProps = { onClose: () => void } & (
  | (ChoiceProps & { multiple?: false })
  | { multiple: true; label: string; options: Choice[]; value: string[]; onChange: (value: string[]) => void; hint?: string }
);

export function ChoiceSheet(props: ChoiceSheetProps) {
  const { label, options, onClose } = props;
  const [selection, setSelection] = useState(() => props.multiple ? props.value : []);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(new Set<string>());
  const previousScroll = useRef(0);
  const dismiss = useRef<() => boolean>(null);
  const list = useRef<HTMLDivElement>(null);
  const firstLayout = useRef(true);
  const input = useRef<HTMLInputElement>(null);
  const grouped = options.some(option => option.trail?.length);
  const searchable = grouped || options.length >= 8;
  const search = query.trim().toLowerCase();
  const [limit, setLimit] = useState(80);
  const visible = grouped && !search ? options : choiceMatches(options, search, props.multiple ? props.value : [props.value]);
  const changeQuery = (next: string) => {
    if (!search && next.trim()) previousScroll.current = list.current?.scrollTop ?? 0;
    setLimit(80);
    setQuery(next);
  };
  const showMore = () => setLimit(value => Math.min(value + 80, visible.length));
  const choose = (id: string) => {
    if (props.multiple) {
      setSelection(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);
    } else if (dismiss.current?.()) props.onChange(id);
  };

  useLayoutEffect(() => {
    const node = list.current;
    if (!node) return;
    const selected = node.querySelector<HTMLElement>('[aria-pressed="true"]');
    // A new list already starts at zero. Avoid forced layout for the default option.
    if (grouped) {
      node.scrollTop = search ? 0 : previousScroll.current;
    } else if (!search && selected && selected !== node.firstElementChild) {
      node.scrollTop = selected.offsetTop - (node.clientHeight - selected.offsetHeight) / 2;
    } else if (!firstLayout.current) node.scrollTop = 0;
    firstLayout.current = false;
  }, [search, grouped]);

  return <Sheet open onClose={onClose} title={label} dismissRef={dismiss} className="choice-sheet"
    headingAction={props.multiple && <>
      {props.hint && <HelpBubble label={label + '说明'}>{props.hint}</HelpBubble>}
      <button type="button" className="text-button choice-done" onClick={() => {
      if (dismiss.current?.()) props.onChange(selection);
    }}>完成{selection.length > 0 && ` · ${selection.length}`}</button></>}>
    {searchable && <div className="tree-tools"><div className="ro-search-input choice-search">
      <Search size={17} aria-hidden />
      <input ref={input} value={query} placeholder={`搜索${label}`} aria-label={`搜索${label}`}
        onChange={event => changeQuery(event.target.value)} />
      {query && <IconButton label="清空搜索" onClick={() => { changeQuery(''); input.current?.focus(); }}><X size={17} /></IconButton>}
    </div>
      {!search && expanded.size > 0 && <button type="button" className="text-button"
        onClick={() => { setExpanded(new Set()); if (list.current) list.current.scrollTop = 0; }}>全部收起</button>}
    </div>}
    <div className="choice-list" ref={list} role="group" aria-label={label}
      onScroll={event => {
        const el = event.currentTarget;
        if ((!grouped || search) && limit < visible.length && el.scrollTop + el.clientHeight >= el.scrollHeight - 240) showMore();
      }}>
      {grouped && !search ? <TaxonomyTree options={options} expanded={expanded} setExpanded={setExpanded}
        selected={props.multiple ? selection : [props.value]} onChoose={choose} /> : visible.slice(0, limit).map(item => {
        const selected = props.multiple ? selection.includes(item.value) : item.value === props.value;
        return <button key={item.value} type="button" disabled={item.disabled}
          aria-pressed={selected} onClick={() => choose(item.value)}>
          {item.icon && <AccountIcon id={item.icon} size={28} />}
          {item.preview}
          <span>{item.label}</span>
          {selected && <Check aria-hidden size={18} strokeWidth={2.2} />}
        </button>;
      })}
      {(!grouped || search) && visible.length > limit && <button type="button" onClick={showMore}>显示更多</button>}
      {!visible.length && <div role="status" className="choice-empty">无匹配项</div>}
    </div>
  </Sheet>;
}
