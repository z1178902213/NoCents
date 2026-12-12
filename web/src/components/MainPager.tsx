import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { RouteView, useApp } from '../AppContext';
import type { MainPage } from '../types';
import { mainPages, swipeDestination, motionMilliseconds, highlightWeights, blendHighlightWeights } from '../utils/mainNavigation';
import { HomeScreen } from '../screens/HomeScreen';
import { ReportScreen } from '../screens/ReportScreen';
import { AccountsScreen } from '../screens/AccountsScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { BottomNav, type BottomNavHandle } from './BottomNav';

const screens = { report: <ReportScreen />, accounts: <AccountsScreen />, settings: <SettingsScreen /> };
const clamp = (n: number) => Math.max(0, Math.min(3, n));
type Gesture = { id: number; x: number; y: number; lastX: number; lastTime: number; velocity: number; index: number; axis: 'pending' | 'x' | 'y' };

export function MainPager({ current, hidden, enabled }: { current: MainPage; hidden: boolean; enabled: boolean }) {
  const { navigate } = useApp();
  const index = mainPages.indexOf(current);
  const [visited, setVisited] = useState(() => new Set([index]));
  const root = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const nav = useRef<BottomNavHandle>(null);
  const position = useRef(index);
  const tail = useRef(index);
  const weights = useRef(highlightWeights(index));
  const frame = useRef(0);
  const followFrame = useRef(0);
  const gesture = useRef<Gesture | null>(null);
  const mode = useRef<'click' | 'swipe'>('click');
  const blockClickUntil = useRef(0);
  const latest = useRef({ index, enabled, hidden, navigate });
  latest.current = { index, enabled, hidden, navigate };

  const paint = (head: number, trailing: number, selection = highlightWeights(head)) => {
    position.current = head;
    tail.current = trailing;
    weights.current = selection;
    root.current?.style.setProperty('--main-position', String(head));
    nav.current?.setProgress(head, trailing, selection);
  };
  const stop = () => {
    cancelAnimationFrame(frame.current); frame.current = 0;
    cancelAnimationFrame(followFrame.current); followFrame.current = 0;
  };
  const animateTo = (target: number, kind: 'click' | 'swipe') => {
    stop();
    const element = root.current;
    if (!element) return;
    const duration = motionMilliseconds(getComputedStyle(element).getPropertyValue(kind === 'click' ? '--main-click-duration' : '--main-swipe-duration'), kind === 'click' ? 220 : 380);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || Math.abs(position.current - target) < .001 || duration === 0) {
      paint(target, target);
      element.removeAttribute('data-moving');
      return;
    }
    const start = position.current;
    const startWeights = weights.current.slice();
    const started = performance.now();
    element.dataset.moving = kind;
    const tick = (now: number) => {
      const t = Math.max(0, Math.min(1, (now - started) / duration));
      // Damped arrival; the trailing lobe catches up after the leading lobe.
      const ease = 1 - Math.pow(1 - t, 3);
      const head = clamp(start + (target - start) * ease);
      const trailing = t === 1 ? target : tail.current + (head - tail.current) * (kind === 'click' ? .34 : .24);
      paint(head, trailing, kind === 'click' ? blendHighlightWeights(startWeights, target, ease) : highlightWeights(head));
      if (t < 1) frame.current = requestAnimationFrame(tick);
      else { frame.current = 0; element.removeAttribute('data-moving'); }
    };
    frame.current = requestAnimationFrame(tick);
  };

  useLayoutEffect(() => {
    setVisited(previous => {
      const next = new Set(previous);
      for (let i = Math.floor(Math.min(position.current, index)); i <= Math.ceil(Math.max(position.current, index)); i++) next.add(i);
      return next.size === previous.size ? previous : next;
    });
    gesture.current = null;
    if (hidden) { stop(); paint(index, index); }
    else animateTo(index, mode.current);
    mode.current = 'click';
  }, [index, hidden]);
  useEffect(() => () => stop(), []);

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const blocked = (target: EventTarget | null) => {
      if (!(target instanceof Element) || document.querySelector('[aria-modal="true"]') || window.visualViewport && window.visualViewport.scale > 1.01) return true;
      if (target.closest('input,select,textarea,[contenteditable="true"],[role="slider"],[data-no-page-swipe],.bottom-nav,[role="dialog"]')) return true;
      for (let node = target; node && node !== element; node = node.parentElement!) {
        const style = getComputedStyle(node);
        if (/(auto|scroll)/.test(style.overflowX) && node.scrollWidth > node.clientWidth + 2) return true;
      }
      return false;
    };
    const start = (event: TouchEvent) => {
      const state = latest.current;
      if (!state.enabled || state.hidden || event.touches.length !== 1 || frame.current || blocked(event.target)) return;
      blockClickUntil.current = 0;
      const touch = event.touches[0];
      gesture.current = { id: touch.identifier, x: touch.clientX, y: touch.clientY, lastX: touch.clientX, lastTime: performance.now(), velocity: 0, index: state.index, axis: 'pending' };
      setVisited(previous => new Set([...previous, Math.max(0, state.index - 1), Math.min(3, state.index + 1)]));
    };
    const move = (event: TouchEvent) => {
      const g = gesture.current;
      if (!g) return;
      if (event.touches.length !== 1) { gesture.current = null; animateTo(latest.current.index, 'swipe'); return; }
      const touch = event.touches[0];
      if (touch.identifier !== g.id) return;
      const dx = touch.clientX - g.x, dy = touch.clientY - g.y;
      if (g.axis === 'pending' && Math.max(Math.abs(dx), Math.abs(dy)) > 9) g.axis = Math.abs(dx) > Math.abs(dy) * 1.25 ? 'x' : 'y';
      if (g.axis !== 'x') return;
      if (event.cancelable) event.preventDefault();
      const now = performance.now();
      const elapsed = now - g.lastTime;
      if (elapsed > 0) g.velocity = (touch.clientX - g.lastX) / elapsed;
      g.lastX = touch.clientX; g.lastTime = now;
      root.current?.setAttribute('data-moving', 'drag');
      const head = clamp(g.index - dx / element.clientWidth);
      // Never move more than one page within a single gesture.
      const limited = Math.max(g.index - 1, Math.min(g.index + 1, head));
      paint(limited, tail.current + (limited - tail.current) * .32);
      if (!followFrame.current) {
        const follow = () => {
          followFrame.current = 0;
          if (gesture.current?.axis !== 'x') return;
          const lag = position.current - tail.current;
          paint(position.current, Math.abs(lag) < .001 ? position.current : tail.current + lag * .22);
          if (Math.abs(lag) >= .001) followFrame.current = requestAnimationFrame(follow);
        };
        followFrame.current = requestAnimationFrame(follow);
      }
    };
    const finish = (event: TouchEvent) => {
      const g = gesture.current;
      gesture.current = null;
      if (!g || g.axis !== 'x') return;
      blockClickUntil.current = performance.now() + 400;
      const touch = Array.from(event.changedTouches).find(t => t.identifier === g.id);
      const velocity = performance.now() - g.lastTime > 100 ? 0 : g.velocity;
      const target = event.type === 'touchcancel' || !touch ? g.index : swipeDestination(g.index, touch.clientX - g.x, velocity, element.clientWidth);
      if (target !== latest.current.index) {
        mode.current = 'swipe';
        latest.current.navigate(mainPages[target]);
      } else animateTo(target, 'swipe');
    };
    const cancelClick = (event: MouseEvent) => {
      const source = (event as MouseEvent & { sourceCapabilities?: { firesTouchEvents: boolean } }).sourceCapabilities;
      if (performance.now() < blockClickUntil.current && source?.firesTouchEvents !== false) { event.preventDefault(); event.stopPropagation(); }
    };
    element.addEventListener('touchstart', start, { passive: true });
    element.addEventListener('touchmove', move, { passive: false });
    element.addEventListener('touchend', finish);
    element.addEventListener('touchcancel', finish);
    element.addEventListener('click', cancelClick, true);
    return () => {
      element.removeEventListener('touchstart', start); element.removeEventListener('touchmove', move);
      element.removeEventListener('touchend', finish); element.removeEventListener('touchcancel', finish);
      element.removeEventListener('click', cancelClick, true);
    };
  }, []);

  return <div ref={root} className="main-navigation" hidden={hidden}>
    <div ref={viewport} className="main-page-viewport">
      {mainPages.map((page, i) => <div key={page} className="main-page-panel" data-main-page={page}
        inert={i !== index} aria-hidden={i !== index} style={{ '--page-index': i } as CSSProperties}>
        {visited.has(i) && <RouteView route={{ name: page }}>{page === 'home' ? <HomeScreen active={enabled && !hidden && i === index} /> : screens[page]}</RouteView>}
      </div>)}
    </div>
    <BottomNav ref={nav} current={current} />
  </div>;
}
