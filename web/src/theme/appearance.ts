export const appearances = [
  { id: 'glacier', name: '清透' },
  { id: 'tide', name: '柔雾' },
  { id: 'paper', name: '素笺' },
  { id: 'classic', name: '原版' },
] as const;

export type Appearance = typeof appearances[number]['id'];

export function loadAppearance(value: unknown): Appearance {
  return appearances.find(item => item.id === value)?.id ?? 'glacier';
}
