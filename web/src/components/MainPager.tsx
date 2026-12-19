import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { RouteView, useApp } from '../AppContext';
import type { MainPage } from '../types';
import { mainPages, swipeDestination, motionMilliseconds, panelOffset } from '../utils/mainNavigation';
import { draggedDrop, movingDrop, restingDrop, type Droplet } from '../utils/navDroplet';
import { HomeScreen } from '../screens/HomeScreen';
import { ReportScreen } from '../screens/ReportScreen';
import { AccountsScreen } from '../screens/AccountsScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { BottomNav, type BottomNavHandle } from './BottomNav';
import { PullToRefresh } from './PullToRefresh';

const screens = { report: <ReportScreen />, accounts: <AccountsScreen /> };
const PageContent = memo(function PageContent({ page, active }: { page: MainPage; active: boolean }) {
  return <RouteView route={{ name: page }}>
    {page === 'home' ? <HomeScreen active={active} /> : page === 'settings' ? <SettingsScreen active={active} /> : screens[page]}
  </RouteView>;
});
const clamp = (n: number) => Math.max(0, Math.min(3, n));
type Gesture = { id: number; x: number; y: number; lastX: number; lastTime: number; velocity: number; index: number; axis: 'pending' | 'x' | 'y' };

export function MainPager({ current, hidden, enabled }: { current: MainPage; hidden: boolean; enabled: boolean }) {
  const { navigate } = useApp();
  const index = mainPages.indexOf(current);
  const [visited, setVisited] = useState(() => new Set([index]));
  const root = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const jump = useRef<{ from: number; to: number } | null>(null);
  const panels = useRef<(HTMLDivElement | null)[]>([]);
  const nav = useRef<BottomNavHandle>(null);
  const position = useRef(index);
  const drop = useRef(restingDrop(index));
  const frame = useRef(0);
  const gesture = useRef<Gesture | null>(null);
  const mode = useRef<'click' | 'swipe'>('click');
  const blockClickUntil = useRef(0);
  const latest = useRef({ index, enabled, hidden, navigate });
  latest.current = { index, enabled, hidden, navigate };

  const paint = (page: number, shape: Droplet) => {
    // Keep per-frame changes on the four transforms, off the shared CSS
    // variables inherited by every row of every mounted page.
    if (position.current !== page) {
      panels.current.forEach((panel, i) => {
        const offset = panelOffset(i, page, jump.current?.from, jump.current?.to);
        if (panel) panel.style.transform = `translate3d(${offset * 100}%, 0, 0)`;
      });
    }
    position.current = page;
    drop.current = shape;
    nav.current?.setProgress(shape);
  };
  const stop = () => {
    cancelAnimationFrame(frame.current); frame.current = 0;
  };
  const animateTo = (target: number, kind: 'click' | 'swipe') => {
    stop();
    const element = root.current;
    if (!element) return;
    const style = getComputedStyle(element);
    const click = kind === 'click';
    const duration = motionMilliseconds(style.getPropertyValue(click ? '--main-click-duration' : '--main-swipe-duration'), click ? 220 : 380);
    // If a second tap interrupts a jump, continue from the currently visible pair.
    const previous = jump.current;
    const origin = previous && Math.abs(position.current - previous.from) < Math.abs(position.current - previous.to)
      ? previous.from : previous?.to ?? Math.round(position.current);
    const offset = panelOffset(origin, position.current, previous?.from, previous?.to);
    jump.current = click && Math.abs(origin - target) > 1 ? { from: origin, to: target } : null;
    const start = origin - offset * Math.max(1, Math.abs(origin - target));
    const initialDrop = drop.current;
    const distance = Math.abs(start - target);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || distance < .001 || duration === 0) {
      jump.current = null;
      paint(target, restingDrop(target));
      element.removeAttribute('data-moving');
      return;
    }
    // Page motion stays unchanged. Let the droplet finish settling independently.
    const dropDuration = click
      ? motionMilliseconds(style.getPropertyValue('--nav-drop-motion'), 360) * (1 + .08 * Math.max(0, distance - 1))
      : duration * (.65 + .35 * distance);
    let started: number | undefined;
    element.dataset.moving = kind;
    const tick = (now: number) => {
      // Mounting a chart on a first visit must not consume the first stretch.
      started ??= now;
      const elapsed = now - started;
      const t = Math.min(1, elapsed / duration);
      const page = target + (start - target) * (1 - t) ** 3;
      if (t === 1) jump.current = null;
      paint(page, movingDrop(initialDrop, target, dropDuration ? elapsed / dropDuration : 1));
      if (elapsed < Math.max(duration, dropDuration)) frame.current = requestAnimationFrame(tick);
      else { frame.current = 0; element.removeAttribute('data-moving'); }
    };
    frame.current = requestAnimationFrame(tick);
  };

  useLayoutEffect(() => {
    setVisited(previous => {
      const next = new Set(previous);
      next.add(index);
      return next.size === previous.size ? previous : next;
    });
    gesture.current = null;
    if (hidden) { stop(); jump.current = null; paint(index, restingDrop(index)); }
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
      if (!state.enabled || state.hidden || event.touches.length !== 1 ||
        (frame.current && position.current !== state.index) || blocked(event.target)) return;
      blockClickUntil.current = 0;
      const touch = event.touches[0];
      gesture.current = { id: touch.identifier, x: touch.clientX, y: touch.clientY, lastX: touch.clientX, lastTime: performance.now(), velocity: 0, index: state.index, axis: 'pending' };
    };
    const move = (event: TouchEvent) => {
      const g = gesture.current;
      if (!g) return;
      if (event.touches.length !== 1) { gesture.current = null; animateTo(latest.current.index, 'swipe'); return; }
      const touch = event.touches[0];
      if (touch.identifier !== g.id) return;
      const dx = touch.clientX - g.x, dy = touch.clientY - g.y;
      if (g.axis === 'pending' && Math.max(Math.abs(dx), Math.abs(dy)) > 9) {
        g.axis = Math.abs(dx) > Math.abs(dy) * 1.25 ? 'x' : 'y';
        // A tap on a receipt should not mount the analytics screen or fetch its summary.
        if (g.axis === 'x') {
          stop();
          setVisited(previous => {
            const neighbors = [clamp(g.index - 1), clamp(g.index + 1)];
            return neighbors.every(i => previous.has(i)) ? previous : new Set([...previous, ...neighbors]);
          });
        }
      }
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
      paint(limited, matchMedia('(prefers-reduced-motion: reduce)').matches
        ? restingDrop(limited) : draggedDrop(g.index, limited));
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
        ref={node => { panels.current[i] = node; }} inert={i !== index} aria-hidden={i !== index}
        style={{ transform: `translate3d(${panelOffset(i, position.current, jump.current?.from, jump.current?.to) * 100}%, 0, 0)` }}>
        {visited.has(i) && <PageContent page={page} active={!hidden && i === index} />}
      </div>)}
      <PullToRefresh viewport={viewport} current={current} enabled={enabled && !hidden} />
    </div>
    <BottomNav ref={nav} current={current} />
  </div>;
}
