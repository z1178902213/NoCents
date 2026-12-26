import { describe, expect, it } from 'vitest';
import { appearances, loadAppearance, loadColorMode, isDark } from '../theme/appearance';
import { accentTheme, themes } from '../theme/themes';
import { panelOffset } from '../utils/mainNavigation';

describe('界面风格', () => {
  it('仅保留清透和凝光，首次使用和下线风格均采用清透', () => {
    expect(appearances.map(a => a.id)).toEqual(['glacier', 'aurora']);
    for (const { id } of appearances) expect(loadAppearance(id)).toBe(id);
    for (const value of [null, undefined, 'missing', 'classic', 'tide', 'paper', {}, 1]) expect(loadAppearance(value)).toBe('glacier');
  });
});

it('浅色为旧设备默认，系统模式才按系统变化', () => {
  expect(loadColorMode('unrecognized')).toBe('light');
  expect(isDark('light', true)).toBe(false);
  expect(isDark('dark', false)).toBe(true);
  expect(isDark('system', true)).toBe(true);
  expect(isDark('system', false)).toBe(false);
});

it('旧暖色和未知色回到中性石墨，保留可迁移的选色并保证明暗对比', () => {
  expect(themes.map(item => item.name)).toEqual(['石墨', '海蓝', '靛青', '紫藤', '莓果', '松青']);
  for (const id of ['ro', 'black', 'white', 'yellow', 'mist-yellow', undefined]) expect(accentTheme(id).id).toBe('ro');
  expect(accentTheme('mist-green').id).toBe('green');
  const luminance = (color: string) => [1, 3, 5].reduce((sum, pos, i) => {
    const v = parseInt(color.slice(pos, pos + 2), 16) / 255;
    return sum + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  }, 0);
  for (const item of themes) {
    expect(accentTheme(item.id)).toBe(item);
    expect(1.05 / (luminance(item.accent) + 0.05)).toBeGreaterThan(4.5);
    expect((luminance(item.night) + 0.05) / (luminance('#141518') + 0.05)).toBeGreaterThan(4.5);
  }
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
