import { describe, expect, it } from 'vitest';
import { tipPosition } from '../utils/tipPosition';

const viewport = { width: 390, height: 844 };
const size = { width: 196, height: 136 };
const cell = (left: number, top: number) => ({ left, top, width: 26, height: 26 });

describe('问号和收益提示定位', () => {
  it('收益日历的左右边缘优先保留整列，尖角对准格子中心', () => {
    const onRight = tipPosition(cell(335, 610), size, viewport, true);
    expect(onRight.side).toBe('left');
    expect(onRight.left + size.width).toBeLessThan(335);
    expect(onRight.top + onRight.tip).toBe(623);
    const onLeft = tipPosition(cell(51, 359), size, viewport, true);
    expect(onLeft.side).toBe('right');
    expect(onLeft.left).toBeGreaterThan(77);
    expect(onLeft.top + onLeft.tip).toBe(372);
  });
  it('没有侧向空间时，日期上方或下方弹出，边缘留白且不压住目标', () => {
    const header = { top: 69, left: 58, width: 274, height: 44 };
    const down = tipPosition(header, size, viewport, true);
    expect(down.side).toBe('below');
    expect(down.top).toBeGreaterThan(113);
    const up = tipPosition(cell(168, 550), size, viewport, true);
    expect(up.side).toBe('above');
    expect(up.top + size.height).toBeLessThan(550);
    expect(up.left + up.tip).toBe(181);
  });
  it('窄屏大字号和横屏贴边时都在视口内', () => {
    for (const screen of [{ width: 320, height: 640 }, { width: 780, height: 360 }]) {
      const box = { width: 290, height: Math.min(220, screen.height / 2 - 46) };
      for (const x of [20, screen.width / 2 - 13, screen.width - 46]) {
        for (const y of [18, screen.height * .5, screen.height - 48]) {
          const pos = tipPosition(cell(x, y), box, screen, true);
          expect(pos.side).not.toBe('center');
          expect(pos.left).toBeGreaterThanOrEqual(14);
          expect(pos.top).toBeGreaterThanOrEqual(14);
          expect(pos.left + box.width).toBeLessThanOrEqual(screen.width - 14);
          expect(pos.top + box.height).toBeLessThanOrEqual(screen.height - 14);
        }
      }
    }
  });
  it('保留既有问号的左侧尖角与长说明居中回退', () => {
    const anchor = { left: 55, top: 260, width: 40, height: 40 };
    expect(tipPosition(anchor, size, viewport)).toEqual({ side: 'above', left: 52, top: 124, tip: 23 });
    expect(tipPosition(anchor, { width: 250, height: 420 }, { width: 360, height: 640 }).side).toBe('center');
  });
});
