import type { MainPage, PageName } from '../types';

export const mainPages: MainPage[] = ['home', 'report', 'accounts', 'settings'];
export const isMainPage = (page: PageName): page is MainPage => mainPages.includes(page as MainPage);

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
