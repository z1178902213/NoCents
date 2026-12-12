export type PopupDirection = 1 | -1;

/** Positive distance is toward the dismissal edge. The opposite edge is elastic. */
export function popupDragOffset(deltaY: number, direction: PopupDirection): number {
  const outward = deltaY * direction;
  return (outward >= 0 ? outward : outward * .25 / (1 - outward / 120)) * direction;
}

export function shouldDismissPopup(deltaY: number, velocityY: number, direction: PopupDirection): boolean {
  const outward = deltaY * direction;
  return outward >= 30 || (outward >= 14 && velocityY * direction >= .45);
}

type Point = { x: number; y: number; id: number };
type Gesture = { start: Point; last: Point; time: number; velocity: number; state: 'pending' | 'drag' | 'scroll'; scrollers: HTMLElement[]; source: 'touch' | 'pointer' };
type Options = {
  direction: PopupDirection;
  canStart?: (target: Element) => boolean;
  onStart: () => void;
  onMove: (offset: number) => void;
  onEnd: (dismiss: boolean) => void;
};

const blockedControls = 'input,select,textarea,[contenteditable="true"],[role="slider"],.image-viewer,[data-no-popup-drag]';

function scrollParents(target: Element, panel: HTMLElement) {
  const scrollers: HTMLElement[] = [];
  for (let node: Element | null = target; node && node !== panel; node = node.parentElement) {
    if (!(node instanceof HTMLElement) || node.scrollHeight <= node.clientHeight + 1) continue;
    if (/(auto|scroll)/.test(getComputedStyle(node).overflowY)) scrollers.push(node);
  }
  return scrollers;
}

function canScroll(scrollers: HTMLElement[], deltaY: number) {
  return scrollers.some(node => deltaY > 0 ? node.scrollTop > 1 : node.scrollTop + node.clientHeight < node.scrollHeight - 1);
}

/** Claim only vertical gestures that cannot be handled by a nested scroller. */
export function bindPopupDrag(panel: HTMLElement, options: Options): () => void {
  let gesture: Gesture | null = null;
  let suppressClickUntil = 0;

  const begin = (point: Point, target: EventTarget | null, source: Gesture['source']) => {
    if (!(target instanceof Element) || !panel.contains(target) || target.closest(blockedControls) || options.canStart?.(target) === false) return;
    const bounds = panel.getBoundingClientRect();
    if (point.x < bounds.left || point.x > bounds.right || point.y < bounds.top || point.y > bounds.bottom) return;
    suppressClickUntil = 0;
    gesture = { start: point, last: point, time: performance.now(), velocity: 0, state: 'pending', scrollers: scrollParents(target, panel), source };
  };
  const move = (point: Point, event: Event) => {
    const g = gesture;
    if (!g || point.id !== g.start.id || g.state === 'scroll') return;
    const dy = point.y - g.start.y, dx = point.x - g.start.x;
    if (g.state === 'pending') {
      if (Math.max(Math.abs(dy), Math.abs(dx)) < 7) return;
      if (Math.abs(dy) < Math.abs(dx) * 1.15 || canScroll(g.scrollers, dy) || !event.cancelable) { g.state = 'scroll'; return; }
      g.state = 'drag';
      options.onStart();
    }
    if (event.cancelable) event.preventDefault();
    const now = performance.now();
    if (now > g.time) g.velocity = (point.y - g.last.y) / (now - g.time);
    g.last = point; g.time = now;
    options.onMove(popupDragOffset(dy, options.direction));
  };
  const finish = (point: Point | null, event: Event | null, canceled = false) => {
    const g = gesture;
    if (!g || (point && point.id !== g.start.id)) return;
    gesture = null;
    if (g.state !== 'drag') return;
    if (event?.cancelable) event.preventDefault();
    suppressClickUntil = performance.now() + 380;
    const dy = (point || g.last).y - g.start.y;
    const velocity = performance.now() - g.time < 90 ? g.velocity : 0;
    options.onEnd(!canceled && shouldDismissPopup(dy, velocity, options.direction));
  };
  const pointForTouch = (touch: Touch): Point => ({ x: touch.clientX, y: touch.clientY, id: touch.identifier });
  const pointForPointer = (event: PointerEvent): Point => ({ x: event.clientX, y: event.clientY, id: event.pointerId });
  const touchStart = (event: TouchEvent) => {
    if (event.touches.length !== 1) { finish(null, null, true); return; }
    begin(pointForTouch(event.touches[0]), event.target, 'touch');
  };
  const touchMove = (event: TouchEvent) => {
    if (gesture?.source !== 'touch') return;
    if (event.touches.length !== 1) { finish(null, null, true); return; }
    move(pointForTouch(event.touches[0]), event);
  };
  const touchEnd = (event: TouchEvent) => {
    if (gesture?.source !== 'touch') return;
    const touch = Array.from(event.changedTouches).find(item => item.identifier === gesture?.start.id);
    if (touch) finish(pointForTouch(touch), event);
  };
  const touchCancel = () => { if (gesture?.source === 'touch') finish(null, null, true); };
  const pointerStart = (event: PointerEvent) => {
    if (event.pointerType === 'touch' || event.button !== 0) return;
    begin(pointForPointer(event), event.target, 'pointer');
  };
  const pointerMove = (event: PointerEvent) => { if (gesture?.source === 'pointer') move(pointForPointer(event), event); };
  const pointerEnd = (event: PointerEvent) => { if (gesture?.source === 'pointer') finish(pointForPointer(event), event); };
  const pointerCancel = (event: PointerEvent) => { if (gesture?.source === 'pointer') finish(pointForPointer(event), null, true); };
  const suppressClick = (event: MouseEvent) => {
    if (event.detail !== 0 && performance.now() < suppressClickUntil) { event.preventDefault(); event.stopPropagation(); }
  };
  panel.addEventListener('touchstart', touchStart, { passive: true });
  panel.addEventListener('touchmove', touchMove, { passive: false });
  panel.addEventListener('touchend', touchEnd, { passive: false });
  panel.addEventListener('touchcancel', touchCancel);
  panel.addEventListener('pointerdown', pointerStart);
  window.addEventListener('pointermove', pointerMove);
  window.addEventListener('pointerup', pointerEnd);
  window.addEventListener('pointercancel', pointerCancel);
  panel.addEventListener('click', suppressClick, true);
  return () => {
    gesture = null;
    panel.removeEventListener('touchstart', touchStart);
    panel.removeEventListener('touchmove', touchMove);
    panel.removeEventListener('touchend', touchEnd);
    panel.removeEventListener('touchcancel', touchCancel);
    panel.removeEventListener('pointerdown', pointerStart);
    window.removeEventListener('pointermove', pointerMove);
    window.removeEventListener('pointerup', pointerEnd);
    window.removeEventListener('pointercancel', pointerCancel);
    panel.removeEventListener('click', suppressClick, true);
  };
}
