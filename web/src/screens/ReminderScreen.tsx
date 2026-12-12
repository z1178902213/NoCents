import { useCallback, useEffect, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { BellRing, ChevronRight, Clock3, ShieldAlert } from 'lucide-react';
import { useApp } from '../AppContext';
import { TimePicker } from '../components/TimePicker';
import { Button, InlineNotice, TopBar } from '../components/ui';
import {
  checkDailyReminderExactAlarm,
  checkDailyReminderPermission,
  getDailyReminderStatus,
  isValidReminderTime,
  loadReminderSettings,
  openDailyReminderNotificationSettings,
  persistReminderSettings,
  requestDailyReminderExactAlarm,
  requestDailyReminderPermission,
  scheduleDailyReminderTest,
  setDailyReminderSchedule,
  supportsDailyReminder,
} from '../api/reminder';
import type { ReminderSettings, ReminderStatus } from '../api/reminder';
import '../styles/reminder.css';

type PendingAction = 'enable' | 'test' | { time: string } | null;
type BusyAction = 'toggle' | 'time' | 'test' | 'permission' | null;

export function ReminderScreen() {
  const { notify } = useApp();
  const supported = supportsDailyReminder();
  const [settings, setSettings] = useState<ReminderSettings>(loadReminderSettings);
  const [pickerTime, setPickerTime] = useState<string | null>(null);
  const [exactAlarm, setExactAlarm] = useState(true);
  const [displayAllowed, setDisplayAllowed] = useState(true);
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const [busy, setBusy] = useState<BusyAction>(null);

  const applyStatus = useCallback((next: ReminderStatus) => {
    const saved = { enabled: next.enabled, time: next.time };
    setExactAlarm(next.exactAlarm);
    setSettings(saved);
    persistReminderSettings(saved);
  }, []);

  const refresh = useCallback(async () => {
    if (!supported) return;
    try {
      const [nextStatus, allowed] = await Promise.all([getDailyReminderStatus(), checkDailyReminderPermission()]);
      applyStatus(nextStatus);
      setDisplayAllowed(allowed);
    } catch {
      // Actions report their own errors; a background status refresh stays quiet.
    }
  }, [applyStatus, supported]);

  useEffect(() => {
    void refresh();
    if (!supported) return;
    const listener = CapacitorApp.addListener('appStateChange', (state) => {
      if (state.isActive) void refresh();
    });
    return () => { void listener.then((handle) => handle.remove()); };
  }, [refresh, supported]);

  const ensureReady = useCallback(async (action: PendingAction): Promise<boolean> => {
    const allowed = await requestDailyReminderPermission();
    setDisplayAllowed(allowed);
    if (!allowed) {
      setPendingAction(null);
      notify('通知权限未允许，暂时不能发送提醒', 'error');
      return false;
    }
    const exact = await checkDailyReminderExactAlarm();
    setExactAlarm(exact);
    if (!exact) {
      setPendingAction(action);
      notify('请允许精确闹钟，以确保按设定时间提醒', 'error');
      return false;
    }
    return true;
  }, [notify]);

  const applySchedule = useCallback(async (next: ReminderSettings, message: string) => {
    const result = await setDailyReminderSchedule(next);
    applyStatus(result);
    notify(message, 'success');
  }, [applyStatus, notify]);

  const performTest = useCallback(async () => {
    await scheduleDailyReminderTest();
    notify('测试提醒已交给系统，约 5 秒后发送', 'success');
  }, [notify]);

  const toggle = async () => {
    if (busy) return;
    setPendingAction(null);
    setBusy('toggle');
    try {
      if (settings.enabled) {
        await applySchedule({ enabled: false, time: settings.time }, '每日提醒已关闭');
      } else {
        if (!isValidReminderTime(settings.time)) {
          notify('请选择有效的提醒时间', 'error');
          return;
        }
        if (await ensureReady('enable')) {
          await applySchedule({ enabled: true, time: settings.time }, `已开启每天 ${settings.time} 提醒`);
        }
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : '提醒设置保存失败', 'error');
    } finally {
      setBusy(null);
    }
  };

  const saveTime = async (time: string) => {
    setPickerTime(null);
    if (busy || !isValidReminderTime(time)) return;
    setPendingAction(null);
    if (settings.time === time) return;
    setBusy('time');
    try {
      if (settings.enabled && !await ensureReady({ time })) return;
      await applySchedule(
        { enabled: settings.enabled, time },
        settings.enabled ? `已改为每天 ${time} 提醒` : '提醒时间已保存',
      );
    } catch (error) {
      notify(error instanceof Error ? error.message : '提醒时间保存失败', 'error');
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    if (busy) return;
    setBusy('test');
    try {
      if (await ensureReady('test')) await performTest();
    } catch (error) {
      notify(error instanceof Error ? error.message : '测试提醒设置失败', 'error');
    } finally {
      setBusy(null);
    }
  };

  const openExactSettings = async () => {
    if (busy) return;
    setBusy('permission');
    try {
      const granted = await requestDailyReminderExactAlarm();
      setExactAlarm(granted);
      if (!granted) {
        notify('精确闹钟仍未允许，提醒可能不会按时发送', 'error');
        return;
      }
      const action = pendingAction;
      setPendingAction(null);
      if (action && typeof action === 'object') {
        await applySchedule({ enabled: true, time: action.time }, `已改为每天 ${action.time} 提醒`);
      } else if (settings.enabled) {
        await applySchedule({ enabled: true, time: settings.time }, '每日提醒已恢复');
      } else if (action === 'enable') {
        await applySchedule({ enabled: true, time: settings.time }, `已开启每天 ${settings.time} 提醒`);
      } else {
        notify('精确闹钟权限已允许', 'success');
      }
      if (action === 'test') await performTest();
    } catch (error) {
      notify(error instanceof Error ? error.message : '无法打开精确闹钟设置', 'error');
    } finally {
      setBusy(null);
    }
  };

  const openNotificationSettings = async () => {
    try {
      await openDailyReminderNotificationSettings();
    } catch (error) {
      notify(error instanceof Error ? error.message : '无法打开系统通知设置', 'error');
    }
  };

  if (!supported) return (
    <main className="page reminder-page">
      <TopBar title="每日记账提醒" back />
      <div className="card file-task-card"><span className="file-task-icon"><BellRing size={24} /></span><h2>在安卓手机上开启</h2></div>
    </main>
  );
  return (
    <main className="page reminder-page">
      <TopBar title="每日记账提醒" back />
      <section className="card reminder-switch-card">
        <span className="reminder-bell"><BellRing size={27} aria-hidden /></span>
        <div className="reminder-switch-copy">
          <h2>{settings.enabled ? '提醒已开启' : '提醒已关闭'}</h2>
        </div>
        <button
          type="button"
          className={`reminder-switch ${settings.enabled ? 'on' : ''}`}
          role="switch"
          aria-checked={settings.enabled}
          aria-label="每日记账提醒"
          disabled={!supported || busy !== null}
          onClick={() => void toggle()}
        ><span /></button>
      </section>

      <button type="button" className="card reminder-time-card" aria-haspopup="dialog" disabled={busy !== null}
        onClick={() => setPickerTime(settings.time)}>
        <Clock3 size={23} aria-hidden />提醒时间
        <strong>{settings.time}</strong>
        <ChevronRight size={18} aria-hidden />
      </button>
      {pickerTime && <TimePicker initialTime={pickerTime} onClose={() => setPickerTime(null)} onConfirm={time => void saveTime(time)} />}

      {supported && !displayAllowed && (
        <InlineNotice tone="warning">
          <ShieldAlert size={23} aria-hidden />
          <div><strong>系统通知未允许</strong></div>
          <Button variant="secondary" size="small" onClick={() => void openNotificationSettings()}>打开通知设置</Button>
        </InlineNotice>
      )}
      {supported && !exactAlarm && (
        <InlineNotice tone="warning">
          <ShieldAlert size={23} aria-hidden />
          <div><strong>需要精确闹钟权限</strong></div>
          <Button variant="secondary" size="small" loading={busy === 'permission'} onClick={() => void openExactSettings()}>去允许</Button>
        </InlineNotice>
      )}

      <Button
        size="large"
        className="reminder-test-button"
        icon={<BellRing size={21} aria-hidden />}
        disabled={!supported}
        loading={busy === 'test'}
        onClick={() => void test()}
      >测试提醒</Button>
    </main>
  );
}
