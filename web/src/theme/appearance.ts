export const appearances = [
  { id: 'glacier', name: '清透' },
  { id: 'aurora', name: '凝光' },
] as const;

export type ColorMode = 'light' | 'dark' | 'system';

export function loadColorMode(value: unknown): ColorMode {
  return value === 'dark' || value === 'system' ? value : 'light';
}

export function isDark(mode: ColorMode, systemDark: boolean) {
  return mode === 'system' ? systemDark : mode === 'dark';
}

export type Appearance = typeof appearances[number]['id'];

export function loadAppearance(value: unknown): Appearance {
  return appearances.find(item => item.id === value)?.id ?? 'glacier';
}
