import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { useSyncExternalStore } from 'react';
import { latestReleaseUrl, readRelease, updateState, webBuild, type AppBuild, type AppRelease } from '../utils/appUpdates';

interface Download { version: string; digest: string; size: number }
interface UpdateBridge {
  latest(): Promise<unknown>;
  download(options: Download): Promise<{ digest: string }>;
  cancel(): Promise<void>;
  permission(): Promise<{ granted: boolean }>;
  openPermission(): Promise<void>;
  install(options: Download): Promise<void>;
  addListener(name: 'progress', handler: (event: { bytes: number; version: string }) => void): Promise<PluginListenerHandle>;
}
const updater = registerPlugin<UpdateBridge>('AppUpdate');
const isAndroid = () => Capacitor.getPlatform() === 'android' && Capacitor.isNativePlatform();
const cacheKey = 'nocents.github.latest';
const checkInterval = 12 * 60 * 60 * 1000;

type Phase = 'idle' | 'checking' | 'downloading' | 'cancelling' | 'ready' | 'permission' | 'installing';
interface UpdateStatus {
  build: AppBuild;
  release?: AppRelease;
  phase: Phase;
  progress: number;
  error?: string;
}
let status: UpdateStatus = { build: webBuild, phase: 'idle', progress: 0 };
let verified: Download | undefined;
let lastAttempt = 0;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function set(patch: Partial<UpdateStatus>) {
  status = { ...status, ...patch };
  listeners.forEach(listener => listener());
}

export const updateSnapshot = () => status;
export function useUpdates() {
  return useSyncExternalStore(subscribe, updateSnapshot, updateSnapshot);
}

export function updateLabel({ release, build, phase }: UpdateStatus) {
  if (phase === 'downloading') return '更新下载中';
  if (phase === 'permission' || phase === 'ready') return '待安装';
  if (release && updateState(release, build) === 'available') return '可升级 ' + release.version;
  return undefined;
}

function message(error: unknown, fallback: string) {
  return error instanceof Error && /[\u4e00-\u9fff]/.test(error.message) ? error.message : fallback;
}

async function webRelease() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const result = await fetch(latestReleaseUrl, {
      signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
    });
    if (result.status === 403 || result.status === 429) throw new Error('GitHub 暂时限制访问，请稍后再试');
    if (!result.ok) throw new Error('暂时无法读取 GitHub 版本信息');
    return await result.json();
  } finally { clearTimeout(timer); }
}

// One request survives route changes. Automatic checks never interrupt bookkeeping or fetch an APK.
export async function checkForUpdates(manual = true) {
  const refreshing = manual && (status.phase === 'ready' || status.phase === 'permission');
  if (status.phase !== 'idle' && !refreshing) return;
  if (!manual && (!isAndroid() || Date.now() - lastAttempt < 15 * 60 * 1000)) return;
  verified = undefined;
  lastAttempt = Date.now();
  set({ phase: 'checking', error: undefined });
  try {
    const build = isAndroid() ? await CapacitorApp.getInfo() : webBuild;
    set({ build });
    if (!manual) {
      try {
        const cache = JSON.parse(localStorage.getItem(cacheKey) || 'null');
        if (cache && cache.build === build.build && cache.id === build.id && Date.now() >= cache.at &&
            Date.now() - cache.at < checkInterval) {
          const release = readRelease(cache.data, build);
          updateState(release, build);
          set({ release, phase: 'idle' });
          return;
        }
      } catch { /* Invalid or unavailable cache. Check GitHub directly. */ }
    }
    const data = isAndroid() ? await updater.latest() : await webRelease();
    const release = readRelease(data, build);
    updateState(release, build);
    if (isAndroid()) {
      try {
        localStorage.setItem(cacheKey, JSON.stringify({ at: Date.now(), build: build.build, id: build.id, data }));
      } catch { /* Storage is optional. */ }
    }
    set({ phase: 'idle', release });
  } catch (error) {
    set({ phase: 'idle', error: message(error, '无法连接 GitHub，请检查网络后重试') });
  }
}

export async function downloadUpdate() {
  const { release, build, phase } = status;
  if (!isAndroid() || phase !== 'idle' || !release?.asset || updateState(release, build) !== 'available') return;
  const { version, asset: { size, digest } } = release;
  let listener: PluginListenerHandle | undefined;
  set({ phase: 'downloading', progress: 0, error: undefined });
  try {
    listener = await updater.addListener('progress', event => {
      if (status.phase === 'downloading' && event.version === version) {
        set({ progress: Math.max(0, Math.min(100, Math.floor(event.bytes * 100 / size))) });
      }
    });
    if (status.phase === 'cancelling') { set({ phase: 'idle' }); return; }
    const result = await updater.download({ version, size, digest });
    if (updateSnapshot().phase === 'cancelling') { set({ phase: 'idle' }); return; }
    if (!/^[0-9a-f]{64}$/.test(result.digest) || (digest && result.digest !== digest)) throw new Error('安装包校验失败');
    const permission = await updater.permission();
    if (updateSnapshot().phase === 'cancelling') { set({ phase: 'idle' }); return; }
    verified = { version, size, digest: result.digest };
    set({ phase: permission.granted ? 'ready' : 'permission', progress: 100 });
  } catch (error) {
    const cancelled = status.phase === 'cancelling' || (error as { code?: string })?.code === 'CANCELLED';
    set({ phase: 'idle', error: cancelled ? undefined : message(error, '下载失败，请重试') });
  } finally {
    await listener?.remove().catch(() => undefined);
  }
}

export async function cancelDownload() {
  if (status.phase !== 'downloading') return;
  set({ phase: 'cancelling' });
  await updater.cancel().catch(() => undefined);
}

async function refreshPermission() {
  if (status.phase !== 'permission') return;
  try {
    if ((await updater.permission()).granted && status.phase === 'permission') set({ phase: 'ready', error: undefined });
  } catch { set({ error: '无法读取系统安装权限' }); }
}

export async function requestInstallPermission() {
  if (status.phase !== 'permission') return;
  set({ error: undefined });
  try {
    await refreshPermission();
    if (status.phase === 'permission') await updater.openPermission();
  } catch (error) { set({ error: message(error, '请在系统设置中允许智账安装应用') }); }
}

export async function installUpdate() {
  if (!verified || status.phase !== 'ready') return;
  set({ phase: 'installing', error: undefined });
  try {
    await updater.install(verified);
    // Launching the Android installer is not a successful installation. It can be cancelled.
    set({ phase: 'ready' });
  } catch (error) {
    const code = (error as { code?: string })?.code;
    set({ phase: code === 'INVALID' ? 'idle' : code === 'PERMISSION' ? 'permission' : 'ready',
      error: message(error, '无法打开系统安装器') });
  }
}

export function observeUpdates() {
  if (!isAndroid()) return;
  const resume = () => {
    if (status.phase === 'permission') void refreshPermission();
    else void checkForUpdates(false);
  };
  const onVisible = () => { if (document.visibilityState === 'visible') resume(); };
  const timer = window.setTimeout(resume, 1500);
  const subscription = CapacitorApp.addListener('resume', resume);
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    window.clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisible);
    void subscription.then(listener => listener.remove()).catch(() => undefined);
  };
}
