import { useLayoutEffect } from 'react';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { AppPreferences } from '../types';
import { isDark } from './appearance';
import { applyTheme } from './themes';

interface SystemAppearance {
  current(): Promise<{ dark: boolean }>;
  setBars(options: { dark: boolean }): Promise<void>;
  addListener(name: 'changed', cb: (info: { dark: boolean }) => void): Promise<PluginListenerHandle>;
}

const system = registerPlugin<SystemAppearance>('SystemAppearance');

export function useColorMode({ appearance, colorMode, theme, reduceTransparency }: AppPreferences) {
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.appearance = appearance;
    root.dataset.reduceTransparency = String(reduceTransparency);
  }, [appearance, reduceTransparency]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const native = Capacitor.isPluginAvailable('SystemAppearance');
    let active = true;
    const paint = (systemDark: boolean) => {
      if (!active) return;
      const dark = isDark(colorMode, systemDark);
      root.dataset.theme = dark ? 'dark' : 'light';
      root.style.colorScheme = root.dataset.theme;
      applyTheme(theme, dark);
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#111113' : '#ffffff');
      if (native) void system.setBars({ dark }).catch(() => undefined);
    };
    const update = () => paint(query.matches);
    update();
    if (colorMode !== 'system') return;
    if (native) {
      const listener = system.addListener('changed', ({ dark }) => paint(dark)).catch(() => null);
      void system.current().then(({ dark }) => paint(dark)).catch(update);
      return () => {
        active = false;
        void listener.then(handle => handle?.remove());
      };
    }
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, [colorMode, theme]);
}
