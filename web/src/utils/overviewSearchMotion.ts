type Bounds = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;

export function overviewSearchOrigin(trigger: Bounds, panel: Bounds): string | null {
  if (trigger.width <= 0 || trigger.height <= 0 || panel.width <= 0 || panel.height <= 0) return null;
  return `translate(${trigger.left - panel.left}px, ${trigger.top - panel.top}px) scale(${trigger.width / panel.width}, ${trigger.height / panel.height})`;
}
