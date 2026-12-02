import { beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  setSchedule: vi.fn(),
  getStatus: vi.fn(),
  syncSource: vi.fn(),
  scheduleTest: vi.fn(),
  consumeOpenRequest: vi.fn(),
  openNotificationSettings: vi.fn(),
  addListener: vi.fn(),
}));
const permissions = vi.hoisted(() => ({
  checkPermissions: vi.fn(),
  requestPermissions: vi.fn(),
  checkExactNotificationSetting: vi.fn(),
  changeExactNotificationSetting: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
  registerPlugin: () => native,
}));
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: permissions }));

import {
  isValidReminderTime,
  loadReminderSettings,
  requestDailyReminderPermission,
  setDailyReminderSchedule,
  syncDailyReminderSource,
} from '../api/reminder';

function storageStub() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
    clear: () => values.clear(),
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() { return values.size; },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('localStorage', storageStub());
});

describe('每日提醒本地设置', () => {
  it('默认关闭并建议 21:00，损坏设置不会启用提醒', () => {
    expect(loadReminderSettings()).toEqual({ enabled: false, time: '21:00' });
    localStorage.setItem('jianzhang:daily-reminder:v1', '{bad');
    expect(loadReminderSettings()).toEqual({ enabled: false, time: '21:00' });
    localStorage.setItem('jianzhang:daily-reminder:v1', JSON.stringify({ enabled: true, time: '25:80' }));
    expect(loadReminderSettings()).toEqual({ enabled: true, time: '21:00' });
  });

  it('只接受有效 HH:mm 时间', () => {
    expect(isValidReminderTime('00:00')).toBe(true);
    expect(isValidReminderTime('21:09')).toBe(true);
    expect(isValidReminderTime('24:00')).toBe(false);
    expect(isValidReminderTime('9:00')).toBe(false);
    expect(isValidReminderTime('21:60')).toBe(false);
  });

  it('原生源生调度成功后才持久化返回状态', async () => {
    native.setSchedule.mockResolvedValue({ enabled: true, time: '20:45', scheduled: true, exactAlarm: true, nextTrigger: 123 });
    await expect(setDailyReminderSchedule({ enabled: true, time: '20:45' })).resolves.toMatchObject({ enabled: true, time: '20:45' });
    expect(native.setSchedule).toHaveBeenCalledTimes(1);
    expect(native.setSchedule).toHaveBeenCalledWith({ enabled: true, time: '20:45' });
    expect(loadReminderSettings()).toEqual({ enabled: true, time: '20:45' });
  });

  it('无效时间不会触碰原生调度', async () => {
    await expect(setDailyReminderSchedule({ enabled: true, time: '25:00' })).rejects.toThrow('有效');
    expect(native.setSchedule).not.toHaveBeenCalled();
  });
});

describe('每日提醒权限与数据源', () => {
  it('通知被拒绝时不返回可用状态', async () => {
    permissions.checkPermissions.mockResolvedValue({ display: 'prompt' });
    permissions.requestPermissions.mockResolvedValue({ display: 'denied' });
    await expect(requestDailyReminderPermission()).resolves.toBe(false);
    expect(permissions.requestPermissions).toHaveBeenCalledTimes(1);
  });

  it('与普通 API 一致地规范化带 /api 的服务器地址', async () => {
    await syncDailyReminderSource({ serverUrl: ' http://localhost:8317/api/// ', accessKey: '', bookId: 'book-1', currency: 'CNY' });
    expect(native.syncSource).toHaveBeenCalledWith({ serverUrl: 'http://localhost:8317', accessKey: '', bookId: 'book-1', currency: 'CNY' });
  });

  it('只向私有原生存储同步当天统计所需配置', async () => {
    await syncDailyReminderSource({ serverUrl: 'http://localhost:8317///', accessKey: ' secret ', bookId: 'book-1', currency: 'CNY' });
    expect(native.syncSource).toHaveBeenCalledWith({ serverUrl: 'http://localhost:8317', accessKey: 'secret', bookId: 'book-1', currency: 'CNY' });
  });
});
