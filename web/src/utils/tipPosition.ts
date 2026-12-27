interface Size { width: number; height: number }
interface Anchor extends Size { left: number; top: number }

const margin = 14;
const gap = 7;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

/** The arrow offset is relative to the popover's top edge or left edge. */
export function tipPosition(anchor: Anchor, box: Size, screen: Size, peek = false) {
  const x = anchor.left + anchor.width / 2;
  const y = anchor.top + anchor.height / 2;
  const right = anchor.left + anchor.width;
  // A side arrow leaves the rest of the tapped week free for direct comparison.
  if (peek && Math.max(anchor.left, screen.width - right) >= box.width + margin + gap) {
    const toLeft = x > screen.width / 2;
    const bias = clamp(y / screen.height, .25, .75);
    const top = clamp(y - box.height * bias, margin, screen.height - box.height - margin);
    return {
      side: toLeft ? 'left' : 'right', top,
      left: toLeft ? anchor.left - box.width - gap : right + gap,
      tip: clamp(y - top, 16, box.height - 16),
    };
  }

  const left = clamp(x - (peek ? box.width / 2 : 23), margin, screen.width - box.width - margin);
  const offset = peek ? anchor.height / 2 + gap : 20;
  const above = y - offset - box.height;
  const below = y + offset;
  const tip = clamp(x - left, 16, box.width - 16);
  if (above >= margin) return { side: 'above', top: above, left, tip };
  if (below + box.height <= screen.height - margin) return { side: 'below', top: below, left, tip };
  return { side: 'center', top: (screen.height - box.height) / 2, left: (screen.width - box.width) / 2, tip };
}
