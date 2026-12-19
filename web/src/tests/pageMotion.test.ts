import { describe, expect, it } from 'vitest';
import { pageMotion } from '../utils/mainNavigation';

describe('子页切换', () => {
  it('标签间切换和弹窗交给自己的动画处理，不让背景跟着滑动', () => {
    expect(pageMotion('home', 'accounts')).toBeNull();
    expect(pageMotion('records', 'record')).toBeNull();
    expect(pageMotion('record', 'records', true)).toBeNull();
    expect(pageMotion('books', 'settings', true)).toBeNull();
    expect(pageMotion('settings', 'books')).toBeNull();
    expect(pageMotion('recognition', 'recognition')).toBeNull();
  });
  it('区分进入子页和回到上一页或概览', () => {
    expect(pageMotion('settings', 'ai')).toBe('enter');
    expect(pageMotion('ai', 'magpie')).toBe('enter');
    expect(pageMotion('magpie', 'ai', true)).toBe('return');
    expect(pageMotion('recognition', 'home')).toBe('return');
    expect(pageMotion('records', 'report', true)).toBe('return');
  });
});
