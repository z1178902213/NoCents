export interface ThemeOption {
  id: string;
  name: string;
  accent: string;
  soft: string;
  primary: string;
  primaryText: string;
  border: string;
}

export const themes: ThemeOption[] = [
  { id: 'ro', name: '杂志暖白', accent: '#141414', soft: '#efece6', primary: '#141414', primaryText: '#ffffff', border: '#141414' },
  { id: 'mist-blue', name: '浅蓝', accent: '#2864a8', soft: '#e5effb', primary: '#2f6bcd', primaryText: '#ffffff', border: '#c5dbf3' },
  { id: 'mist-yellow', name: '浅黄', accent: '#7b5b12', soft: '#f8f0d9', primary: '#f7edcc', primaryText: '#62490d', border: '#e7d79e' },
  { id: 'mist-green', name: '浅绿', accent: '#376f55', soft: '#e5f2e9', primary: '#dfeee5', primaryText: '#285c43', border: '#c4dfce' },
  { id: 'yellow', name: '黄', accent: '#765800', soft: '#fff2c2', primary: '#f2c94c', primaryText: '#2f280e', border: '#d8b33a' },
  { id: 'red', name: '红', accent: '#a53c42', soft: '#f9e7e8', primary: '#bd4b51', primaryText: '#ffffff', border: '#a53c42' },
  { id: 'green', name: '绿', accent: '#246849', soft: '#e3f0e8', primary: '#2f7857', primaryText: '#ffffff', border: '#246849' },
  { id: 'purple', name: '紫', accent: '#705099', soft: '#eee8f6', primary: '#7656a1', primaryText: '#ffffff', border: '#68478f' },
  { id: 'black', name: '黑', accent: '#25282d', soft: '#e8eaed', primary: '#25282d', primaryText: '#ffffff', border: '#25282d' },
  { id: 'white', name: '白', accent: '#343a43', soft: '#f0f1f3', primary: '#ffffff', primaryText: '#25282d', border: '#747d89' },
];

export function applyTheme(id: string, dark = false) {
  const theme = themes.find((item) => item.id === id) || themes[0];
  const root = document.documentElement;
  root.dataset.accent = theme.id;
  if (dark) {
    const neutral = ['ro', 'black', 'white'].includes(theme.id);
    root.style.setProperty('--accent', neutral ? '#f2f2f4' : theme.soft);
    root.style.setProperty('--accent-soft', '#303035');
    root.style.setProperty('--primary-bg', neutral ? '#f4f4f6' : theme.soft);
    root.style.setProperty('--primary-text', '#171719');
    root.style.setProperty('--accent-border', '#67676e');
    return;
  }
  root.style.setProperty('--accent', theme.accent);
  root.style.setProperty('--accent-soft', theme.soft);
  root.style.setProperty('--primary-bg', theme.primary);
  root.style.setProperty('--primary-text', theme.primaryText);
  root.style.setProperty('--accent-border', theme.border);
}
