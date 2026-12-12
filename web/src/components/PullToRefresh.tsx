import { useEffect, useRef, type RefObject } from 'react';
import { LoaderCircle } from 'lucide-react';
import { useApp } from '../AppContext';
import type { MainPage } from '../types';
import { canPull, pullDirection, pullDistance, refreshThreshold } from '../utils/pullRefresh';
import '../styles/pull-refresh.css';

type PullProps = { viewport: RefObject<HTMLDivElement | null>; current: MainPage; enabled: boolean };

function usePullToRefresh({ viewport, current, enabled }: PullProps) {
  const { refreshMain, loading, connection, notify } = useApp();
  const tip = useRef<HTMLDivElement>(null);
  const latest = useRef({ refreshMain, loading, connection });
  latest.current = { refreshMain, loading, connection };

  useEffect(() => {
    const root = viewport.current;
    const panel = root?.querySelector<HTMLElement>(`[data-main-page="${current}"]`);
    const indicator = tip.current;
    if (!enabled || !root || !panel || !indicator) return;
    let gesture: { id: number; x: number; y: number; pulling: boolean } | undefined;
    let request: AbortController | undefined;
    let timer: number | undefined;
    const blocked = () => root.parentElement?.hasAttribute('data-moving') || document.querySelector('[aria-modal="true"]')
      || (window.visualViewport?.scale || 1) > 1.01;
    const reset = () => {
      gesture = undefined;
      indicator.removeAttribute('data-pulling');
      indicator.removeAttribute('data-ready');
      indicator.removeAttribute('data-busy');
      indicator.style.removeProperty('--pull-distance');
      indicator.style.removeProperty('--pull-angle');
      indicator.setAttribute('aria-hidden', 'true');
    };
    const cancel = () => {
      if (gesture) reset();
    };
    const refresh = async () => {
      const controller = new AbortController();
      request = controller;
      indicator.removeAttribute('data-pulling');
      indicator.removeAttribute('data-ready');
      indicator.setAttribute('data-busy', '');
      indicator.setAttribute('aria-hidden', 'false');
      indicator.style.setProperty('--pull-distance', '60px');
      const done = () => { request = undefined; reset(); };
      const started = performance.now();
      timer = window.setTimeout(() => {
        controller.abort();
        notify('刷新超时，请稍后重试', 'error');
        done();
      }, 20000);
      try {
        await latest.current.refreshMain(current, controller.signal);
      } catch (error) {
        if (!controller.signal.aborted) notify(error instanceof Error ? error.message : '刷新失败，请稍后重试', 'error');
      } finally {
        if (!controller.signal.aborted) {
          clearTimeout(timer);
          // Even a local response should have a visible acknowledgement.
          timer = window.setTimeout(done, Math.max(0, 360 - (performance.now() - started)));
        }
      }
    };
    const start = (event: TouchEvent) => {
      cancel();
      if (request || latest.current.loading || latest.current.connection === 'checking' || event.touches.length !== 1 ||
        !(event.target instanceof Element) || blocked() || !canPull(event.target, panel)) return;
      const touch = event.touches[0];
      gesture = { id: touch.identifier, x: touch.clientX, y: touch.clientY, pulling: false };
    };
    const move = (event: TouchEvent) => {
      if (!gesture) return;
      const touch = event.touches[0];
      if (event.touches.length !== 1 || touch.identifier !== gesture.id || !event.cancelable || panel.scrollTop > 0) return cancel();
      const dy = touch.clientY - gesture.y;
      if (!gesture.pulling) {
        const direction = pullDirection(touch.clientX - gesture.x, dy);
        if (direction === 'pending') return;
        if (direction !== 'pull' || blocked()) return cancel();
        gesture.pulling = true;
        indicator.setAttribute('data-pulling', '');
      }
      event.preventDefault();
      const distance = pullDistance(dy);
      indicator.style.setProperty('--pull-distance', `${distance}px`);
      indicator.style.setProperty('--pull-angle', `${distance * 5}deg`);
      indicator.toggleAttribute('data-ready', dy >= refreshThreshold);
    };
    const finish = (event: TouchEvent) => {
      const drag = gesture;
      gesture = undefined;
      if (!drag?.pulling) return;
      if (event.cancelable) event.preventDefault();
      const touch = event.changedTouches[0];
      if (!touch || touch.identifier !== drag.id || event.touches.length || blocked() ||
        touch.clientY - drag.y < refreshThreshold || panel.scrollTop > 0) return reset();
      void refresh();
    };
    root.addEventListener('touchstart', start, { capture: true, passive: true });
    root.addEventListener('touchmove', move, { capture: true, passive: false });
    root.addEventListener('touchend', finish, { capture: true, passive: false });
    root.addEventListener('touchcancel', cancel, true);
    return () => {
      root.removeEventListener('touchstart', start, true);
      root.removeEventListener('touchmove', move, true);
      root.removeEventListener('touchend', finish, true);
      root.removeEventListener('touchcancel', cancel, true);
      request?.abort();
      clearTimeout(timer);
      reset();
    };
  }, [viewport, current, enabled, notify]);
  return tip;
}

export function PullToRefresh(props: PullProps) {
  const tip = usePullToRefresh(props);
  return <div ref={tip} className="pull-refresh" aria-hidden="true" role="status">
    <LoaderCircle size={20} strokeWidth={2.5} aria-hidden />
    <span className="visually-hidden">正在刷新</span>
  </div>;
}
