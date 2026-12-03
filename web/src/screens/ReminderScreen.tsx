import { useCallback, useEffect, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { BellRing, Clock3, ShieldAlert } from 'lucide-react';
import { useApp } from '../AppContext';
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

type PendingAction = 'enable' | 'test' | 'time' | null;
type BusyAction = 'toggle' | 'time' | 'test' | 'permission' | null;

export function ReminderScreen() {
  const { notify, preferences } = useApp();
  const supported = supportsDailyReminder();
  const [settings, setSettings] = useState<ReminderSettings>(loadReminderSettings);
  const [draftTime, setDraftTime] = useState(settings.time);
  const [exactAlarm, setExactAlarm] = useState(true);
  const [displayAllowed, setDisplayAllowed] = useState(true);
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const [busy, setBusy] = useState<BusyAction>(null);

  const applyStatus = useCallback((next: ReminderStatus) => {
    const saved = { enabled: next.enabled, time: next.time };
    setExactAlarm(next.exactAlarm);
    setSettings(saved);
    setDraftTime(next.time);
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
    setBusy('toggle');
    try {
      if (settings.enabled) {
        await applySchedule({ enabled: false, time: settings.time }, '每日提醒已关闭');
      } else {
        if (!isValidReminderTime(draftTime)) {
          notify('请选择有效的提醒时间', 'error');
          return;
        }
        if (await ensureReady('enable')) {
          await applySchedule({ enabled: true, time: draftTime }, `已开启每天 ${draftTime} 提醒`);
        }
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : '提醒设置保存失败', 'error');
    } finally {
      setBusy(null);
    }
  };

  const saveTime = async () => {
    if (busy || !isValidReminderTime(draftTime)) return;
    setBusy('time');
    try {
      if (settings.enabled && !await ensureReady('time')) return;
      await applySchedule(
        { enabled: settings.enabled, time: draftTime },
        settings.enabled ? `已改为每天 ${draftTime} 提醒` : '提醒时间已保存',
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
      if (action === 'time') {
        await applySchedule({ enabled: true, time: draftTime }, `已改为每天 ${draftTime} 提醒`);
      } else if (settings.enabled) {
        await applySchedule({ enabled: true, time: settings.time }, '每日提醒已恢复');
      } else if (action === 'enable') {
        await applySchedule({ enabled: true, time: draftTime }, `已开启每天 ${draftTime} 提醒`);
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
      <div className="card file-task-card"><span className="file-task-icon"><BellRing size={24} /></span><h2>在安卓手机上开启</h2><p>打开简账 App，在「我的 → 每日记账提醒」设置通知时间。</p></div>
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

      <section className="card reminder-time-card">
        <label htmlFor="daily-reminder-time"><Clock3 size={23} aria-hidden />提醒时间</label>
        <div className="reminder-time-controls">
          <input
            id="daily-reminder-time"
            type="time"
            value={draftTime}
            step={60}
            disabled={!supported || busy !== null}
            onChange={(event) => setDraftTime(event.target.value)}
          />
          <Button
            variant="secondary"
            disabled={!supported || !isValidReminderTime(draftTime) || draftTime === settings.time}
            loading={busy === 'time'}
            onClick={() => void saveTime()}
          >保存时间</Button>
        </div>
        <p>按手机本地时间发送。</p>
      </section>

      {supported && !displayAllowed && (
        <InlineNotice tone="warning">
          <ShieldAlert size={23} aria-hidden />
          <div><strong>系统通知未允许</strong><p>允许通知后，提醒才会出现在通知中心。</p></div>
          <Button variant="secondary" size="small" onClick={() => void openNotificationSettings()}>打开通知设置</Button>
        </InlineNotice>
      )}
      {supported && !exactAlarm && (
        <InlineNotice tone="warning">
          <ShieldAlert size={23} aria-hidden />
          <div><strong>需要精确闹钟权限</strong><p>允许后，才能按时提醒</p></div>
          <Button variant="secondary" size="small" loading={busy === 'permission'} onClick={() => void openExactSettings()}>去允许</Button>
        </InlineNotice>
      )}

      <section className="card reminder-content-card">
        <h2>通知内容</h2>
        <div className="reminder-content-preview" aria-label="当天有记录时的通知文案">
          <span className="income">今日收入 +金额</span>
          <span className="expense">今日支出 −金额</span>
        </div>
        <p>无流水时，提醒你记一笔。</p>
        <p>离线时仍发送提醒。{preferences.demoMode ? '示例模式下不读取服务器金额。' : ''}</p>
      </section>

      <Button
        size="large"
        className="reminder-test-button"
        icon={<BellRing size={21} aria-hidden />}
        disabled={!supported}
        loading={busy === 'test'}
        onClick={() => void test()}
      >测试提醒</Button>
      <p className="reminder-test-note">测试使用独立提醒，约 5 秒后由系统发送；可在通知中心查看，点击回到首页。</p>
    </main>
  );
}
