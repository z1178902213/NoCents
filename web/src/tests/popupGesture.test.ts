import { describe, expect, it } from 'vitest';
import { popupDragOffset, shouldDismissPopup } from '../utils/popupGesture';

describe('弹窗手势', () => {
  it('底部下拉与手指同步，反向上推有阻尼且位移有上限', () => {
    expect(popupDragOffset(36, 1)).toBe(36);
    expect(popupDragOffset(-60, 1)).toBe(-10);
    expect(Math.abs(popupDragOffset(-10000, 1))).toBeLessThan(30);
  });
  it('顶部弹窗的拖动方向镜像底部', () => {
    expect(popupDragOffset(-40, -1)).toBe(-40);
    expect(popupDragOffset(60, -1)).toBe(10);
  });
  it('轻短外拉即可关闭，小幅慢拉或反向拖动则回弹', () => {
    expect(shouldDismissPopup(30, 0, 1)).toBe(true);
    expect(shouldDismissPopup(16, .6, 1)).toBe(true);
    expect(shouldDismissPopup(16, .1, 1)).toBe(false);
    expect(shouldDismissPopup(-90, -1, 1)).toBe(false);
    expect(shouldDismissPopup(-30, 0, -1)).toBe(true);
    expect(shouldDismissPopup(90, 1, -1)).toBe(false);
  });
});
