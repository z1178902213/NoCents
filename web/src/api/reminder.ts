import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { normalizedServer } from './client';

export interface ReminderSettings {
  enabled: boolean;
  time: string;
}

export interface ReminderStatus extends ReminderSettings {
  scheduled: boolean;
  exactAlarm: boolean;
  nextTrigger: number;
}

interface ReminderSource {
  serverUrl: string;
  accessKey: string;
  bookId: string;
  currency: string;
}

interface DailyReminderPlugin {
  setSchedule(options: ReminderSettings): Promise<ReminderStatus>;
  getStatus(): Promise<ReminderStatus>;
  syncSource(options: ReminderSource): Promise<void>;
  scheduleTest(): Promise<{ fireAt: number }>;
  consumeOpenRequest(): Promise<{ open: boolean }>;
  openNotificationSettings(): Promise<void>;
  addListener(eventName: 'openRequested', listenerFunc: () => void): Promise<PluginListenerHandle>;
}

const DailyReminder = registerPlugin<DailyReminderPlugin>('DailyReminder');
const STORAGE_KEY = 'jianzhang:daily-reminder:v1';
export const defaultReminderSettings: ReminderSettings = { enabled: false, time: '21:00' };

export function isValidReminderTime(value: string): boolean {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function normalizeReminderSettings(value: unknown): ReminderSettings {
  if (!value || typeof value !== 'object') return { ...defaultReminderSettings };
  const input = value as Partial<ReminderSettings>;
  return {
    enabled: input.enabled === true,
    time: typeof input.time === 'string' && isValidReminderTime(input.time) ? input.time : defaultReminderSettings.time,
  };
}

export function loadReminderSettings(): ReminderSettings {
  try {
    return normalizeReminderSettings(JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'));
  } catch {
    return { ...defaultReminderSettings };
  }
}

export function persistReminderSettings(settings: ReminderSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(normalizeReminderSettings(settings)));
  } catch {
    // Native scheduling has its own private storage; the in-memory setting still works.
  }
}

export function supportsDailyReminder(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

function requireAndroid(): void {
  if (!supportsDailyReminder()) throw new Error('每日提醒仅在 Android 应用中可用');
}

export async function getDailyReminderStatus(): Promise<ReminderStatus> {
  requireAndroid();
  return DailyReminder.getStatus();
}

export async function setDailyReminderSchedule(settings: ReminderSettings): Promise<ReminderStatus> {
  requireAndroid();
  if (!isValidReminderTime(settings.time)) throw new Error('请选择有效的 24 小时制时间');
  const status = await DailyReminder.setSchedule({ enabled: settings.enabled, time: settings.time });
  persistReminderSettings(status);
  return status;
}

export async function syncDailyReminderSource(source: ReminderSource): Promise<void> {
  if (!supportsDailyReminder()) return;
  await DailyReminder.syncSource({
    serverUrl: normalizedServer(source.serverUrl),
    accessKey: source.accessKey.trim(),
    bookId: source.bookId,
    currency: source.currency,
  });
}

export async function requestDailyReminderPermission(): Promise<boolean> {
  requireAndroid();
  let permission = await LocalNotifications.checkPermissions();
  if (permission.display !== 'granted') permission = await LocalNotifications.requestPermissions();
  return permission.display === 'granted';
}

export async function checkDailyReminderPermission(): Promise<boolean> {
  requireAndroid();
  return (await LocalNotifications.checkPermissions()).display === 'granted';
}

export async function checkDailyReminderExactAlarm(): Promise<boolean> {
  requireAndroid();
  return (await LocalNotifications.checkExactNotificationSetting()).exact_alarm === 'granted';
}

export async function requestDailyReminderExactAlarm(): Promise<boolean> {
  requireAndroid();
  return (await LocalNotifications.changeExactNotificationSetting()).exact_alarm === 'granted';
}

export async function scheduleDailyReminderTest(): Promise<number> {
  requireAndroid();
  return (await DailyReminder.scheduleTest()).fireAt;
}

export function addDailyReminderOpenListener(listener: () => void): Promise<PluginListenerHandle> {
  requireAndroid();
  return DailyReminder.addListener('openRequested', listener);
}

export async function consumeDailyReminderOpenRequest(): Promise<boolean> {
  if (!supportsDailyReminder()) return false;
  return (await DailyReminder.consumeOpenRequest()).open;
}

export async function openDailyReminderNotificationSettings(): Promise<void> {
  requireAndroid();
  await DailyReminder.openNotificationSettings();
}
