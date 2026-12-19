import { describe, expect, it } from 'vitest';
import { appearances, loadAppearance } from '../theme/appearance';
import { panelOffset } from '../utils/mainNavigation';

describe('界面风格', () => {
  it('保留已选方案和原版，首次使用与未知值采用清透', () => {
    expect(appearances.map(a => a.id)).toEqual(['glacier', 'tide', 'paper', 'classic']);
    for (const { id } of appearances) expect(loadAppearance(id)).toBe(id);
    for (const value of [null, undefined, 'missing', {}, 1]) expect(loadAppearance(value)).toBe('glacier');
  });
});

describe('跨页点击', () => {
  it.each([[0,3], [3,0], [2,0], [1,3]])('从 %i 到 %i 只交接起止页', (from, to) => {
    const step = Math.sign(to - from);
    for (const progress of [0, .25, .5, .8, 1]) {
      const pos = from + (to - from) * progress;
      expect(panelOffset(from, pos, from, to)).toBeCloseTo(-step * progress);
      expect(panelOffset(to, pos, from, to)).toBeCloseTo(step * (1 - progress));
      for (const i of [0, 1, 2, 3].filter(i => i !== from && i !== to))
        expect(Math.abs(panelOffset(i, pos, from, to))).toBeGreaterThanOrEqual(1);
    }
  });
  it('相邻横拖和回弹保持手指对应的位置', () => {
    expect(panelOffset(1, 1.25)).toBe(-.25);
    expect(panelOffset(2, 1.25)).toBe(.75);
  });
});
