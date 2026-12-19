import { describe, expect, it, vi } from 'vitest';
import { canNudge, loadPosition, movePartner } from '../utils/companionPrefs';

describe('悬浮搭档', () => {
  it('新风格默认靠边，手动摆放过的位置优先', () => {
    const custom = { x: .3, y: .6, folded: false };
    const getItem = vi.fn().mockReturnValue(null);
    vi.stubGlobal('localStorage', { getItem });
    try {
      expect(loadPosition(true)).toMatchObject({ x: 1, folded: true });
      expect(loadPosition(false).folded).toBe(false);
      getItem.mockReturnValue(JSON.stringify(custom));
      expect(loadPosition(true)).toEqual(custom);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('拖动跟手，越过边缘后松手才收起', () => {
    expect(movePartner(-28, 500, 300, 400, false)).toEqual({ x: 0, y: 1, folded: false });
    expect(movePartner(315, 200, 300, 400, true)).toEqual({ x: 1, y: .5, folded: true });
    expect(movePartner(90, 100, 300, 400, true)).toEqual({ x: .3, y: .25, folded: false });
  });
  it('尊重关闭开关、夜间安静时段和间隔', () => {
    const noon = new Date(2026, 11, 12, 12);
    expect(canNudge(noon, 0, 0)).toBe(false);
    expect(canNudge(noon, 30, noon.getTime() - 10000)).toBe(false);
    expect(canNudge(noon, 30, 0)).toBe(true);
    expect(canNudge(new Date(2026, 11, 12, 22), 30, 0)).toBe(false);
  });
});
