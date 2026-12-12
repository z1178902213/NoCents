import { describe, expect, it } from 'vitest';
import { overviewSearchOrigin } from '../utils/overviewSearchMotion';

describe('概览搜索共享元素动画', () => {
  it('从实际按钮的位置和大小开始展开', () => {
    expect(overviewSearchOrigin(
      { left: 260, top: 14, width: 48, height: 48 },
      { left: 12, top: 12, width: 384, height: 120 },
    )).toBe('translate(248px, 2px) scale(0.125, 0.4)');
  });

  it('隐藏或未完成布局时跳过动画', () => {
    expect(overviewSearchOrigin(
      { left: 260, top: 14, width: 48, height: 48 },
      { left: 12, top: 12, width: 0, height: 0 },
    )).toBeNull();
  });

  it('搜索结果撑高面板后仍缩回同一个按钮', () => {
    expect(overviewSearchOrigin(
      { left: 260, top: 14, width: 48, height: 48 },
      { left: 12, top: 12, width: 384, height: 384 },
    )).toBe('translate(248px, 2px) scale(0.125, 0.125)');
  });
});
