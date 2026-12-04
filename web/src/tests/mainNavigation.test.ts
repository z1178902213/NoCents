import { describe, expect, it } from 'vitest';
import { mainPages, swipeDestination, navSlot, motionMilliseconds, highlightWeights, blendHighlightWeights } from '../utils/mainNavigation';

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
  it('拖动时只有相邻两个高亮在原地缩小和增大', () => {
    expect(highlightWeights(.25)).toEqual([.75, .25, 0, 0]);
    expect(highlightWeights(1.5)).toEqual([0, .5, .5, 0]);
    expect(highlightWeights(3)).toEqual([0, 0, 0, 1]);
  });
  it('点击远处目标只改变原位置和目标位置，不依次点亮中间导航', () => {
    expect(blendHighlightWeights([1, 0, 0, 0], 3, .5)).toEqual([.5, 0, 0, .5]);
    expect(blendHighlightWeights([1, 0, 0, 0], 3, 1)).toEqual([0, 0, 0, 1]);
  });
  it('快速改点其他目标时从当前大小继续，不重置动画', () => {
    const partial = blendHighlightWeights([1, 0, 0, 0], 3, .4);
    expect(blendHighlightWeights(partial, 2, 0)).toEqual(partial);
    expect(blendHighlightWeights(partial, 2, 1)).toEqual([0, 0, 1, 0]);
  });
  it('短拖回弹恢复原页高亮，反向拖动保持方向正确', () => {
    expect(highlightWeights(1.75)).toEqual([0, .25, .75, 0]);
    expect(highlightWeights(2)).toEqual([0, 0, 1, 0]);
  });
});
