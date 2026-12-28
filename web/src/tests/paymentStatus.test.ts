import { describe, expect, it } from 'vitest';
import type { PaymentStatus } from '../api/payments';
import { paymentControls, paymentMode } from '../utils/paymentStatus';

const connected: PaymentStatus = {
  enabled: true, display: true, channelBlocked: false, access: true, connected: true, canRebind: true, drafts: [],
};

describe('通知记账状态', () => {
  it('连接、使用权、发送权限、渠道和开关缺一不可，不把本机预览当作通过', () => {
    expect(paymentControls(connected).canTest).toBe(true);
    for (const override of [{ enabled: false }, { access: false }, { connected: false }, { display: false }, { channelBlocked: true }]) {
      expect(paymentControls({ ...connected, ...override }).canTest).toBe(false);
    }
    expect(paymentControls(undefined).canTest).toBe(false);
  });
  it('仅在已开启、已授权且断开时提供恢复，旧系统改为重新授权', () => {
    const lost = { ...connected, connected: false };
    expect(paymentControls(lost).recover).toBe('rebind');
    expect(paymentControls({ ...lost, canRebind: false }).recover).toBe('settings');
    for (const status of [connected, { ...lost, enabled: false }, { ...lost, access: false }]) {
      expect(paymentControls(status).recover).toBeNull();
    }
  });
  it('只展示固定诊断，未知值和关闭状态不泄露任何原文', () => {
    const at = 1000;
    const result = (reason: string, enabled = true) => paymentControls({ ...connected, enabled, last: { reason, at } }).last;
    expect(result('posted')).toBeTruthy();
    expect(result('recovered')?.reason).toContain('补查');
    expect(result('full')?.reason).toContain('已满');
    expect(result('duplicate')).not.toEqual(result('posted'));
    expect(result('blocked')).not.toEqual(result('posted'));
    expect(result('unexpected private body')).toBeUndefined();
    expect(result('__proto__')).toBeUndefined();
    expect(result('posted', false)).toBeUndefined();
  });
  it('示例只在本机预览，真实账本离线或演示时不能误触发 AI 或提交', () => {
    expect(paymentMode(true, false, false)).toBe('sample');
    expect(paymentMode(true, true, true)).toBe('sample');
    expect(paymentMode(false, true, false)).toBe('offline');
    expect(paymentMode(false, false, true)).toBe('local');
    expect(paymentMode(false, true, true)).toBe('ai');
  });
});
