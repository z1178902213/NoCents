export const refreshThreshold = 80;

// Match the pager's direction lock. A diagonal, upward, or horizontal start
// belongs to native scrolling or the pager for the remainder of the gesture.
export function pullDirection(dx: number, dy: number) {
  if (Math.max(Math.abs(dx), Math.abs(dy)) <= 9) return 'pending';
  return dy > Math.abs(dx) * 1.25 ? 'pull' : 'scroll';
}

export function pullDistance(delta: number) {
  const progress = Math.max(0, delta) / refreshThreshold;
  return 60 * Math.min(1, progress) + 24 * (1 - Math.exp(-Math.max(0, progress - 1)));
}

export function canPull(target: Element, panel: HTMLElement) {
  if (!panel.contains(target) || panel.scrollTop > 0 ||
    target.closest('input,textarea,[contenteditable="true"],[role="dialog"],.image-viewer')) return false;
  // A chart or horizontal scroller only owns horizontal movement. At its
  // vertical origin the same downward drag belongs to refresh, even on a card.
  for (let node: Element | null = target; node && node !== panel; node = node.parentElement) {
    if (node.scrollTop > 0 && /(auto|scroll)/.test(getComputedStyle(node).overflowY)) return false;
  }
  return true;
}
