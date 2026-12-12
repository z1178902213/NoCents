import { navSlot } from './mainNavigation';

// Left/right are offsets of the two ends, in physical tab slots. Equal
// offsets give the original rounded rectangle, including after a resize.
export type Droplet = { left: number; right: number; bias: number; squeeze: number };
export type NavGeometry = {
  width: number; height: number; inset: number; activeWidth: number; activeHeight: number; activeRadius: number;
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
function smooth(t: number) {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

export function restingDrop(page: number): Droplet {
  const slot = navSlot(page);
  return { left: slot, right: slot, bias: 0, squeeze: 0 };
}

// The midpoint stays under direct finger control. Reversing the gesture
// retraces the exact same contour, even when touch events are coalesced.
export function draggedDrop(from: number, page: number): Droplet {
  const center = navSlot(page);
  const t = Math.abs(page - from);
  const stretch = .48 * Math.sin(Math.PI * t) ** 2;
  return {
    left: center - stretch, right: center + stretch,
    bias: Math.sign(page - from) * (2 * smooth((t - .22) / .56) - 1), squeeze: 0,
  };
}

// Use elapsed time instead of chasing the previous frame. The leading edge
// peels away first. Limit the delay on long journeys so the neck stays short.
export function movingDrop(start: Droplet, page: number, t: number): Droplet {
  if (t <= 0) return start;
  if (t >= 1) return restingDrop(page);
  const target = navSlot(page);
  const direction = Math.sign(target - (start.left + start.right) / 2);
  const distance = Math.max(Math.abs(target - start.left), Math.abs(target - start.right));
  const gap = Math.max(0, target - start.right, start.left - target);
  const delay = .34 * smooth(gap) / Math.max(1, .35 + .65 * distance);
  const p = t / .82;
  const lead = smooth(p / (1 - delay));
  const trail = smooth((p - delay) / (1 - delay));
  const transfer = direction * (2 * smooth((p - .21) / .58) - 1);
  const bias = mix(start.bias, transfer, smooth(p / .32));
  // A single small compression and recovery after the trailing end lands.
  const pulse = smooth((t - .68) / .14) - smooth((t - .82) / .18);
  return {
    left: mix(start.left, target, direction > 0 ? trail : lead),
    right: mix(start.right, target, direction > 0 ? lead : trail),
    bias, squeeze: start.squeeze * (1 - smooth(t / .32)) + .065 * pulse * Math.min(1, distance * 2),
  };
}

export function dropletPath(drop: Droplet, box: NavGeometry): string {
  const { width, height, inset, activeHeight, activeWidth, activeRadius } = box;
  const slot = (width - inset * 2) / 5;
  const h = activeHeight / 2;
  const r = Math.min(activeRadius, activeWidth / 2, h);
  const extension = (drop.right - drop.left) * slot;
  const w = activeWidth * (1 - drop.squeeze) + extension;
  const x = inset + (.5 + drop.left) * slot - activeWidth * (1 - drop.squeeze) / 2;
  const stretch = smooth(extension / activeWidth);
  const weight = .36 * drop.bias * smooth(extension / (activeWidth * .55));
  const cap = Math.min(w / 2, mix(r * (1 - drop.squeeze), h * .73, stretch));
  const a = cap * (1 - weight), b = cap * (1 + weight);
  const left = x + a, right = x + w - b, mid = (left + right) / 2;
  const neck = 1 - .78 * stretch;
  const curve = mix(r / h, 1, stretch);

  // The two half-elliptical caps and the cubic bridge have a closed-form
  // area. Scale all heights together to keep the drop from ballooning.
  const area = activeWidth * activeHeight - (4 - Math.PI) * r * r;
  const capArea = (a * (1 - weight) + b * (1 + weight)) * (2 - (2 - Math.PI / 2) * curve);
  const unitArea = capArea + (right - left) * (1 + neck);
  const scale = Math.min((height / 2 - 1) / (1 + Math.abs(weight)), area * (1 + .09 * stretch) / unitArea);
  const l = scale * (1 - weight), m = scale * neck, u = scale * (1 + weight);
  // Let the bridge dip under the raised add button, without selecting it.
  const center = (px: number, half: number) => height / 2 + smooth(extension / (activeWidth * .42))
    * smooth(1 - Math.abs(px - width / 2) / 44) * Math.min(21, height / 2 - half - 2);
  const yl = center(left, l), ym = center(mid, m), yr = center(right, u);
  const dx = (mid - left) * .48;
  const ly = l * curve, ry = u * curve;
  // Matching horizontal tangents on both sides of each crest and the neck.
  return `M${left} ${yl-l}
    C${left+dx} ${yl-l} ${mid-dx} ${ym-m} ${mid} ${ym-m}
    C${mid+dx} ${ym-m} ${right-dx} ${yr-u} ${right} ${yr-u}
    A${b} ${ry} 0 0 1 ${x+w} ${yr-u+ry} V${yr+u-ry}
    A${b} ${ry} 0 0 1 ${right} ${yr+u}
    C${right-dx} ${yr+u} ${mid+dx} ${ym+m} ${mid} ${ym+m}
    C${mid-dx} ${ym+m} ${left+dx} ${yl+l} ${left} ${yl+l}
    A${a} ${ly} 0 0 1 ${x} ${yl+l-ly} V${yl-l+ly}
    A${a} ${ly} 0 0 1 ${left} ${yl-l} Z`;
}
