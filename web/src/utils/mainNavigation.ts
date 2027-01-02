import type { MainPage, PageName, Route } from '../types';

type HistoryEntry = { route: Route; scrollY: number };
export function historyAfterNavigation(stack: HistoryEntry[], current: Route, next: Route, scrollY: number): HistoryEntry[] {
  if (next.name === 'batch' && (current.name === 'statement' || current.name === 'reconcile')) {
    return stack.at(-1)?.route.name === 'recognition' ? [] : stack;
  }
  // Every import starts an independent review. Returning from a finished
  // review's "查看流水" must also skip the task that led there.
  if (next.name === 'home' || next.name === 'recognition' ||
      (current.name === 'recognition' && next.name === 'records')) return [];
  if (current.name === next.name && current.id === next.id) return stack;
  return [...stack, { route: current, scrollY }];
}

export const mainPages: MainPage[] = ['home', 'report', 'accounts', 'settings'];
export const isMainPage = (page: PageName): page is MainPage => mainPages.includes(page as MainPage);

// Pager swipes and bottom sheets own their animations.
export function pageMotion(from: PageName, to: PageName, popping = false) {
  if (from === to || (isMainPage(from) && isMainPage(to)) ||
    from === 'books' || from === 'record' || to === 'books' || to === 'record') return null;
  return popping || isMainPage(to) ? 'return' : 'enter';
}

// Tapping a distant tab should travel one screen, without flashing the tabs in between.
export function panelOffset(panel: number, position: number, from?: number, to?: number) {
  if (from === undefined || to === undefined || Math.abs(to - from) <= 1) return panel - position;
  const direction = Math.sign(to - from);
  const travel = (position - from) / Math.abs(to - from);
  if (panel === from) return -travel;
  if (panel === to) return direction - travel;
  return panel < to ? -2 : 2;
}

export function swipeDestination(index: number, deltaX: number, velocityX: number, width: number) {
  const farEnough = Math.abs(deltaX) >= Math.max(56, width * .2);
  const flick = Math.abs(deltaX) >= 24 && Math.abs(velocityX) >= .45 && Math.sign(deltaX) === Math.sign(velocityX);
  const step = farEnough || flick ? -Math.sign(deltaX) : 0;
  return Math.min(3, Math.max(0, index + step));
}

// Continuous mapping around the centre action slot. It is never a destination.
export function navSlot(position: number) {
  return position <= 1 ? position : position < 2 ? 1 + (position - 1) * 2 : position + 1;
}

// CSS minifiers can rewrite 220ms as .22s, including custom properties.
export function motionMilliseconds(value: string, fallback: number) {
  const time = value.trim();
  const amount = parseFloat(time);
  if (!Number.isFinite(amount) || amount < 0) return fallback;
  if (time.endsWith('ms')) return amount;
  if (time.endsWith('s')) return amount * 1000;
  return time === '0' ? 0 : fallback;
}
