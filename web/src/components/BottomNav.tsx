import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { ChartNoAxesColumnIncreasing, CreditCard, House, Plus, UserRound } from 'lucide-react';
import { useApp } from '../AppContext';
import type { MainPage } from '../types';
import { navSlot, highlightWeights } from '../utils/mainNavigation';

const items = [
  { id: 'home' as const, label: '概览', icon: House },
  { id: 'report' as const, label: '统计', icon: ChartNoAxesColumnIncreasing },
  { id: 'accounts' as const, label: '资产', icon: CreditCard },
  { id: 'settings' as const, label: '我的', icon: UserRound },
];

export interface BottomNavHandle { setProgress: (head: number, tail: number, weights?: number[]) => void }

export const BottomNav = forwardRef<BottomNavHandle, { current: MainPage }>(function BottomNav({ current }, ref) {
  const { navigate, book, loading, startRecognition } = useApp();
  const images = useRef<HTMLInputElement>(null);
  const element = useRef<HTMLElement>(null);
  const surface = useRef<HTMLSpanElement>(null);
  const highlights = useRef<(SVGRectElement | null)[]>([]);
  const activeSize = useRef<HTMLSpanElement>(null);
  const lastPaint = useRef('');
  const progress = useRef({ head: items.findIndex(item => item.id === current), tail: items.findIndex(item => item.id === current), weights: highlightWeights(items.findIndex(item => item.id === current)) });
  const dimensions = useRef({ width: 360, height: 64, inset: 8, activeRadius: 16, activeWidth: 66.8, activeHeight: 46 });
  const [outline, setOutline] = useState({ path: '', width: 360, height: 76 });
  const paint = (head: number, tail: number, weights = highlightWeights(head)) => {
    progress.current = { head, tail, weights };
    const { width, height, inset, activeRadius, activeWidth, activeHeight } = dimensions.current;
    const geometryKey = [head, width, height, inset, activeRadius, activeWidth, activeHeight, ...weights].join(':');
    if (geometryKey === lastPaint.current) return;
    lastPaint.current = geometryKey;
    const slot = (width - inset * 2) / 5;
    const radius = Math.min(activeRadius, activeWidth / 2, activeHeight / 2);
    highlights.current.forEach((rect, i) => {
      if (!rect) return;
      const scale = Math.max(0, Math.min(1, weights[i] || 0));
      const center = inset + (navSlot(i) + .5) * slot;
      rect.setAttribute('x', String(-activeWidth / 2)); rect.setAttribute('y', String(-activeHeight / 2));
      rect.setAttribute('width', String(activeWidth)); rect.setAttribute('height', String(activeHeight));
      rect.setAttribute('rx', String(radius)); rect.setAttribute('ry', String(radius));
      rect.setAttribute('transform', `translate(${center} ${height / 2}) scale(${scale})`);
      rect.setAttribute('data-scale', String(scale));
      rect.setAttribute('visibility', scale > .0001 ? 'visible' : 'hidden');
    });
    element.current?.style.setProperty('--nav-progress', String(head));
  };
  useImperativeHandle(ref, () => ({ setProgress: paint }), []);
  useLayoutEffect(() => {
    const nav = element.current;
    if (!nav || !surface.current) return;
    const measure = () => {
      const width = nav.clientWidth, height = nav.clientHeight;
      const rise = Math.max(0, nav.getBoundingClientRect().top - surface.current!.getBoundingClientRect().top);
      const style = getComputedStyle(nav);
      const inset = parseFloat(style.paddingLeft);
      const r = Math.min(parseFloat(style.borderTopLeftRadius) || 999, (height - 2) / 2);
      const requestedRadius = parseFloat(style.getPropertyValue('--nav-active-radius'));
      const activeRadius = Number.isFinite(requestedRadius) ? Math.max(0, requestedRadius) : 16;
      const measured = activeSize.current?.getBoundingClientRect();
      const activeWidth = Math.max(2, Math.min(width - 2, measured?.width || (width - inset * 2) / 5 - 2));
      const activeHeight = Math.max(2, Math.min(height - 2, measured?.height || height - 2 - inset * 2));
      dimensions.current = { width, height, inset, activeRadius, activeWidth, activeHeight };
      const cx = width / 2;
      const top = rise + 1, bottom = rise + height - 1, shoulder = Math.min(36, width * .28);
      const path = `M ${r + 1} ${top} H ${cx - shoulder}
        C ${cx - shoulder * .62} ${top} ${cx - shoulder * .58} 1 ${cx} 1
        C ${cx + shoulder * .58} 1 ${cx + shoulder * .62} ${top} ${cx + shoulder} ${top}
        H ${width - r - 1} A ${r} ${r} 0 0 1 ${width - 1} ${top + r}
        V ${bottom - r} A ${r} ${r} 0 0 1 ${width - r - 1} ${bottom}
        H ${r + 1} A ${r} ${r} 0 0 1 1 ${bottom - r} V ${top + r}
        A ${r} ${r} 0 0 1 ${r + 1} ${top} Z`;
      surface.current!.style.clipPath = `path('${path.replace(/\s+/g, ' ')}')`;
      setOutline({ path, width, height: height + rise });
      paint(progress.current.head, progress.current.tail, progress.current.weights);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(nav); observer.observe(surface.current);
    if (activeSize.current) observer.observe(activeSize.current);
    measure();
    return () => observer.disconnect();
  }, []);
  return (
    <>
      <nav ref={element} className="bottom-nav" aria-label="主导航">
        <span className="nav-active-size" aria-hidden="true"><span ref={activeSize} className="nav-active-measure" /></span>
        <span ref={surface} className="nav-glass-surface" aria-hidden="true" />
        <svg className="nav-glass-outline" viewBox={`0 0 ${outline.width} ${outline.height}`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
          <path d={outline.path} />
        </svg>
        <svg className="nav-liquid" aria-hidden="true" focusable="false">{items.map((item, i) =>
          <rect key={item.id} ref={node => { highlights.current[i] = node; }} visibility="hidden" data-highlight={item.id} />
        )}</svg>
        {items.map((item, index) => {
          const Icon = item.icon;
          return (
            <button type="button" key={item.id} className={current === item.id ? 'active' : ''}
              style={{ gridColumn: index < 2 ? index + 1 : index + 2 }}
              aria-current={current === item.id ? 'page' : undefined} onClick={() => navigate(item.id)}>
              <Icon size={19} strokeWidth={current === item.id ? 2.2 : 2} aria-hidden />
              <span>{item.label}</span>
            </button>
          );
        })}
        <button type="button" className="nav-add" disabled={loading} aria-label="记一笔"
          onClick={() => book ? images.current?.click() : navigate('books', 'new')}>
          <Plus size={24} strokeWidth={2.5} aria-hidden />
        </button>
      </nav>
      <input ref={images} className="visually-hidden" tabIndex={-1} aria-hidden="true" type="file" accept="image/*" multiple
        onChange={event => {
          const files = Array.from(event.target.files || []);
          event.target.value = '';
          if (files.length) void startRecognition(files).catch(() => undefined);
        }} />
    </>
  );
});
