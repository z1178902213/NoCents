import { describe, expect, it } from 'vitest';
import { mainPages, swipeDestination, navSlot, motionMilliseconds } from '../utils/mainNavigation';
import { restingDrop, draggedDrop, movingDrop, dropletPath } from '../utils/navDroplet';

describe('主页面滑动', () => {
  it('仅包含四个页面，加号不属于切页序列', () => {
    expect(mainPages).toEqual(['home', 'report', 'accounts', 'settings']);
    expect(mainPages[swipeDestination(1, -160, -.5, 390)]).toBe('accounts');
  });
  it('两端不循环，也不能一次跨过多个页面', () => {
    expect(swipeDestination(0, 300, 1, 390)).toBe(0);
    expect(swipeDestination(3, -300, -1, 390)).toBe(3);
    expect(swipeDestination(0, -1000, -2, 390)).toBe(1);
  });
  it('左右滑动方向正确', () => {
    expect(swipeDestination(2, 150, .1, 390)).toBe(1);
    expect(swipeDestination(2, -150, -.1, 390)).toBe(3);
  });
  it('短距离慢拖回原页，明确的短甩切到相邻页', () => {
    expect(swipeDestination(1, -35, -.05, 390)).toBe(1);
    expect(swipeDestination(1, -45, -.8, 390)).toBe(2);
    expect(swipeDestination(1, -10, -1, 390)).toBe(1);
  });
  it('不会把回拉方向的短甩当作前进', () => {
    expect(swipeDestination(1, -40, .8, 390)).toBe(1);
  });
  it('高亮连续越过加号空位，统计到资产没有中间页面', () => {
    expect(navSlot(1)).toBe(1);
    expect(navSlot(1.5)).toBe(2);
    expect(navSlot(2)).toBe(3);
    expect(navSlot(3)).toBe(4);
  });
  it('生产压缩改写 CSS 时间单位后仍然保持正确时长，并支持关闭动画', () => {
    expect(motionMilliseconds('220ms', 500)).toBe(220);
    expect(motionMilliseconds('.22s', 500)).toBe(220);
    expect(motionMilliseconds(' .38s ', 500)).toBe(380);
    expect(motionMilliseconds('0ms', 500)).toBe(0);
    expect(motionMilliseconds('invalid', 500)).toBe(500);
  });
});

describe('导航水滴', () => {
  const box = { width: 360, height: 64, inset: 8, activeWidth: 66.8, activeHeight: 46, activeRadius: 32 };
  it('前端先走，尾端再脱离，抵达时收拢恢复原尺寸', () => {
    const start = restingDrop(0);
    const pulling = movingDrop(start, 1, .2);
    expect(pulling.left).toBe(0);
    expect(pulling.right).toBeGreaterThan(.2);
    const landing = movingDrop(start, 1, .62);
    expect(landing.left).toBeLessThan(1);
    expect(landing.right).toBe(1);
    expect(movingDrop(start, 1, .82).squeeze).toBeGreaterThan(0);
    expect(movingDrop(start, 1, 1)).toEqual(restingDrop(1));
  });
  it('跨加号和远跳只有一条闭合轮廓，拉伸不覆盖整条导航', () => {
    for (const target of [1, 2, 3]) {
      for (let i = 0; i <= 60; i++) {
        const drop = movingDrop(restingDrop(0), target, i / 60);
        expect(drop.right - drop.left).toBeGreaterThanOrEqual(0);
        expect(drop.right - drop.left).toBeLessThan(1.35);
        const path = dropletPath(drop, box);
        expect(path).toMatch(/^M[^MZ]+Z$/);
        expect(path).not.toMatch(/NaN|Infinity/);
      }
    }
  });
  it('左右对称，快速改点从当前轮廓继续，到达最终目标', () => {
    const partial = movingDrop(restingDrop(0), 3, .37);
    const reversed = movingDrop(restingDrop(3), 0, .37);
    expect(partial.left).toBeCloseTo(4 - reversed.right);
    expect(partial.right).toBeCloseTo(4 - reversed.left);
    expect(partial.bias).toBeCloseTo(-reversed.bias);
    expect(movingDrop(partial, 1, 0)).toEqual(partial);
    expect(movingDrop(partial, 1, 1)).toEqual(restingDrop(1));
  });
  it('拖动中心跟手，反向经过同一点的轮廓相同，松手可回弹或吸附', () => {
    const drop = draggedDrop(1, 1.25);
    expect((drop.left + drop.right) / 2).toBeCloseTo(navSlot(1.25));
    expect(dropletPath(drop, box)).toBe(dropletPath(draggedDrop(2, 1.25), box));
    for (const page of [1, 2]) {
      expect(movingDrop(drop, page, 0)).toEqual(drop);
      expect(movingDrop(drop, page, 1)).toEqual(restingDrop(page));
    }
  });
});
