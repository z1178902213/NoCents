import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Search, X } from 'lucide-react';
import { useApp } from '../AppContext';
import type { RecordType } from '../types';
import { searchOverviewRecords } from '../utils/records';
import { overviewSearchOrigin } from '../utils/overviewSearchMotion';
import { bindPopupDrag } from '../utils/popupGesture';
import { RecordRow } from './Records';
import { IconButton } from './ui';
import '../styles/overview-search.css';

const types: { value: RecordType | ''; label: string }[] = [
  { value: '', label: '全部类型' },
  { value: 'expense', label: '支出' },
  { value: 'income', label: '收入' },
  { value: 'refund', label: '退款' },
  { value: 'transfer', label: '转账 / 还款' },
];

export function OverviewSearch({ active }: { active: boolean }) {
  const { book, records, loading, connection, navigate } = useApp();
  const dialogId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const circle = useRef<HTMLSpanElement>(null);
  const rectangle = useRef<HTMLSpanElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const origin = useRef<DOMRect | null>(null);
  const triggerButton = useRef<HTMLButtonElement | null>(null);
  const animations = useRef<Animation[]>([]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [type, setType] = useState<RecordType | ''>('');
  const bookId = book?.id || '';
  const searching = Boolean(query.trim() || type);
  const results = useMemo(() => searchOverviewRecords(records, bookId, query, type), [records, bookId, query, type]);

  const cancelMotion = () => {
    animations.current.forEach(animation => animation.cancel());
    animations.current = [];
  };

  const closeImmediately = () => {
    const panel = dialog.current;
    input.current?.blur();
    if (panel?.open) panel.close();
    cancelMotion();
    panel?.removeAttribute('data-closing');
    panel?.removeAttribute('data-morphing');
    panel?.removeAttribute('data-dragging');
    panel?.style.removeProperty('transform');
    panel?.style.removeProperty('height');
    panel?.style.removeProperty('max-height');
    input.current?.removeAttribute('tabindex');
    setOpen(false);
    setQuery('');
    setType('');
  };

  const requestClose = () => {
    const panel = dialog.current;
    const body = content.current;
    if (!panel?.open || panel.hasAttribute('data-closing')) return;
    if (!body || !circle.current || !rectangle.current || !panel.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return closeImmediately();
    const currentShape = getComputedStyle(panel).transform;
    const currentContent = getComputedStyle(body).opacity;
    const currentCircle = getComputedStyle(circle.current).opacity;
    const currentRectangle = getComputedStyle(rectangle.current).opacity;
    cancelMotion();
    panel.removeAttribute('data-dragging');
    panel.style.removeProperty('transform');
    const bounds = panel.getBoundingClientRect();
    const destination = triggerButton.current?.getBoundingClientRect() || origin.current;
    const end = destination && overviewSearchOrigin(destination, bounds);
    if (!end) return closeImmediately();
    panel.style.height = `${bounds.height}px`;
    panel.style.maxHeight = `${bounds.height}px`;
    panel.setAttribute('data-morphing', '');
    panel.setAttribute('data-closing', '');
    const morph = panel.animate([
      { transform: currentShape },
      { transform: end },
    ], { duration: 220, easing: 'cubic-bezier(.4, 0, .2, 1)', fill: 'forwards' });
    const conceal = body.animate([
      { opacity: currentContent },
      { opacity: 0 },
    ], { duration: 100, easing: 'ease-in', fill: 'forwards' });
    const toCircle = circle.current.animate([
      { opacity: currentCircle }, { offset: .55, opacity: 1 }, { opacity: 1 },
    ], { duration: 220, fill: 'forwards' });
    const fromRectangle = rectangle.current.animate([
      { opacity: currentRectangle }, { offset: .25, opacity: currentRectangle }, { opacity: 0 },
    ], { duration: 220, fill: 'forwards' });
    animations.current = [morph, conceal, toCircle, fromRectangle];
    morph.onfinish = () => {
      if (animations.current.includes(morph)) closeImmediately();
    };
  };

  useLayoutEffect(() => {
    if (!active || dialog.current?.open) closeImmediately();
    return cancelMotion;
  }, [active, bookId]);

  useLayoutEffect(() => {
    const panel = dialog.current;
    const body = content.current;
    if (!open || !panel?.open) return;
    const focusSearch = () => {
      panel.removeAttribute('data-morphing');
      input.current?.removeAttribute('tabindex');
      input.current?.focus({ preventScroll: true });
    };
    if (!body || !circle.current || !rectangle.current || !ghost.current || !origin.current || !panel.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return focusSearch();
    const start = overviewSearchOrigin(origin.current, panel.getBoundingClientRect());
    if (!start) return focusSearch();
    panel.setAttribute('data-morphing', '');
    const morph = panel.animate([
      { transform: start },
      { transform: 'translate3d(0, 0, 0)' },
    ], { duration: 280, easing: 'cubic-bezier(.2, .8, .2, 1)' });
    const reveal = body.animate([
      { opacity: 0 },
      { opacity: 1 },
    ], { delay: 100, duration: 180, easing: 'ease-out', fill: 'backwards' });
    const fromCircle = circle.current.animate([
      { opacity: 1 }, { offset: .3, opacity: 1 }, { offset: .65, opacity: 0 }, { opacity: 0 },
    ], { duration: 280, fill: 'both' });
    const toRectangle = rectangle.current.animate([
      { opacity: 0 }, { offset: .1, opacity: 0 }, { offset: .65, opacity: 1 }, { opacity: 1 },
    ], { duration: 280, fill: 'both' });
    const softReveal = ghost.current.animate([
      { opacity: 0 }, { offset: .45, opacity: .5 }, { opacity: 0 },
    ], { duration: 280, fill: 'both' });
    animations.current = [morph, reveal, fromCircle, toRectangle, softReveal];
    morph.onfinish = () => {
      if (!panel.open || panel.hasAttribute('data-closing') || !animations.current.includes(morph)) return;
      focusSearch();
      cancelMotion();
    };
    return cancelMotion;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onBack = (event: Event) => {
      event.preventDefault();
      requestClose();
    };
    window.addEventListener('jianzhang:back', onBack);
    return () => window.removeEventListener('jianzhang:back', onBack);
  }, [open]);

  useLayoutEffect(() => {
    const panel = dialog.current;
    if (!open || !panel?.open) return;
    let base = 0;
    return bindPopupDrag(panel, {
      direction: -1,
      canStart: () => panel.open && !panel.hasAttribute('data-morphing') && !panel.hasAttribute('data-closing'),
      onStart: () => {
        const shape = getComputedStyle(panel).transform;
        base = shape === 'none' ? 0 : new DOMMatrixReadOnly(shape).m42;
        cancelMotion();
        panel.style.transform = `translate3d(0, ${base}px, 0)`;
        panel.setAttribute('data-dragging', '');
      },
      onMove: offset => {
        if (!panel.hasAttribute('data-closing')) panel.style.transform = `translate3d(0, ${base + offset}px, 0)`;
      },
      onEnd: dismiss => {
        if (panel.hasAttribute('data-closing')) return;
        if (dismiss) { requestClose(); return; }
        const shape = getComputedStyle(panel).transform;
        panel.style.removeProperty('transform');
        if (!panel.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { panel.removeAttribute('data-dragging'); return; }
        const bounce = panel.animate([{ transform: shape }, { transform: 'translate3d(0, 0, 0)' }], { duration: 240, easing: 'cubic-bezier(.18,.85,.25,1.15)' });
        animations.current = [bounce];
        bounce.onfinish = () => {
          if (!animations.current.includes(bounce)) return;
          animations.current = [];
          panel.removeAttribute('data-dragging');
        };
      },
    });
  }, [open]);

  const show = (trigger: HTMLButtonElement) => {
    const panel = dialog.current;
    if (!active || !panel || panel.open) return;
    triggerButton.current = trigger;
    origin.current = trigger.getBoundingClientRect();
    setQuery('');
    setType('');
    input.current?.setAttribute('tabindex', '-1');
    panel.setAttribute('autofocus', '');
    // Prepare the shared-color morph surfaces before opening the modal.
    panel.setAttribute('data-morphing', '');
    panel.showModal();
    setOpen(true);
  };

  const openRecord = (id: string) => {
    input.current?.blur();
    closeImmediately();
    navigate('record', id);
  };

  const unavailable = connection === 'offline' ? '服务器未连接' : !book ? '未选择账本' : '';

  return <>
    <IconButton label="搜索账目" data-no-page-swipe aria-haspopup="dialog" aria-expanded={open} aria-controls={dialogId} onClick={event => show(event.currentTarget)}>
      <Search size={16} aria-hidden />
    </IconButton>
    {createPortal(<dialog ref={dialog} id={dialogId} className="overview-search" aria-label="搜索账目" aria-modal={open || undefined}
      onCancel={event => { event.preventDefault(); requestClose(); }}
      onClose={() => { if (!dialog.current?.open) closeImmediately(); }}
      onClick={event => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) requestClose();
      }}>
      <span ref={circle} className="overview-search-morph-surface overview-search-morph-circle" aria-hidden="true" />
      <span ref={rectangle} className="overview-search-morph-surface overview-search-morph-rectangle" aria-hidden="true" />
      <div ref={ghost} className="overview-search-morph-ghost" aria-hidden="true"><Search size={19} /><span>搜索账目</span></div>
      <div className="overview-search-content" ref={content}>
      <div className="overview-search-controls">
        <div className="overview-search-field">
          <Search size={19} aria-hidden />
          <input ref={input} type="search" value={query} onChange={event => setQuery(event.target.value)}
            placeholder="搜索账目" aria-label="搜索关键词" autoComplete="off" enterKeyHint="search"
            onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.blur(); } }} />
          {query && <button type="button" className="overview-search-clear" aria-label="清空关键词" onClick={() => { setQuery(''); input.current?.focus(); }}><X size={17} aria-hidden /></button>}
        </div>
        <div className="overview-search-filter" role="group" aria-label="筛选账目类型">
          {types.map(option => <button key={option.value} type="button" aria-label={option.label}
            aria-pressed={option.value === type} onClick={() => setType(option.value)}>
            {option.value === 'transfer' ? '转账' : option.value ? option.label : '全部'}
          </button>)}
        </div>
        <span className="overview-search-count" role="status" aria-live="polite">{searching && !loading && !unavailable ? `${results.length} 笔` : ''}</span>
      </div>
      {unavailable || loading || searching ? <div className="overview-search-results" aria-label="搜索结果">
        {unavailable || loading || !results.length ? <p className="overview-search-message">{unavailable || (loading ? '搜索中…' : '无匹配账目')}</p>
          : results.map(record => <RecordRow key={record.id} record={record} compact onOpen={() => openRecord(record.id)} />)}
      </div> : null}
      </div>
    </dialog>, document.body)}
  </>;
}
