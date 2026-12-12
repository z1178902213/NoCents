import { Capacitor, registerPlugin } from '@capacitor/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export const icons = {
  female: { title: '女生', src: '/zhizhang.png' },
  male: { title: '男生', src: '/zhizhang-male.png' },
  classic: { title: '经典', src: '/zhizhang-classic.png' },
} as const;
export type IconId = keyof typeof icons;
type Selection = { icon: IconId };
const launcher = registerPlugin<{
  getIcon(): Promise<Selection>;
  setIcon(choice: Selection): Promise<Selection>;
}>('LauncherIcon');
const key = 'zhizhang:launcher';
const android = () => Capacitor.getPlatform() === 'android';

export async function readIcon(): Promise<IconId> {
  if (android()) return (await launcher.getIcon()).icon;
  const stored = localStorage.getItem(key);
  return stored === 'male' || stored === 'classic' ? stored : 'female';
}

export async function writeIcon(icon: IconId): Promise<void> {
  if (android()) {
    const applied = await launcher.setIcon({ icon });
    if (applied.icon !== icon) throw new Error('图标未生效');
  } else {
    localStorage.setItem(key, icon);
  }
}

export function useLauncherIcon(notify: (message: string, tone: 'error') => void) {
  const [icon, setIcon] = useState<IconId>('female');
  const [busy, setBusy] = useState(true);
  const changing = useRef(false);
  useEffect(() => {
    let active = true;
    void readIcon().then(id => { if (active) setIcon(id); })
      .catch(() => { if (active) notify('读取图标失败', 'error'); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [notify]);

  useEffect(() => {
    const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (favicon) favicon.href = icons[icon].src;
  }, [icon]);

  const select = useCallback(async (id: IconId) => {
    if (busy || changing.current) return false;
    if (id === icon) return true;
    changing.current = true;
    setBusy(true);
    try {
      await writeIcon(id);
      setIcon(id);
      return true;
    } catch {
      notify('切换图标失败，请重试', 'error');
      return false;
    } finally {
      changing.current = false;
      setBusy(false);
    }
  }, [icon, busy, notify]);
  return useMemo(() => ({ icon, src: icons[icon].src, busy, select }), [icon, busy, select]);
}
