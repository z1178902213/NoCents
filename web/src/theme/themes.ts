// Only interactive accents change. Amounts and status indicators use their own tokens.
export const themes = [
  { id: 'ro', name: '石墨', accent: '#242528', soft: '#f0f1f3', night: '#efeff2', nightSoft: '#333438' },
  { id: 'mist-blue', name: '海蓝', accent: '#1465be', soft: '#eaf3ff', night: '#84bcff', nightSoft: '#173352' },
  { id: 'indigo', name: '靛青', accent: '#504ac0', soft: '#f0efff', night: '#b2afff', nightSoft: '#302d54' },
  { id: 'purple', name: '紫藤', accent: '#853fab', soft: '#f7edfc', night: '#daa0ff', nightSoft: '#422853' },
  { id: 'red', name: '莓果', accent: '#ad335f', soft: '#ffedf4', night: '#ff9bc1', nightSoft: '#4c2438' },
  { id: 'green', name: '松青', accent: '#00766c', soft: '#e4f5f1', night: '#69d7c3', nightSoft: '#153f39' },
] as const;

export function accentTheme(id: unknown) {
  return themes.find(item => item.id === (id === 'mist-green' ? 'green' : id)) ?? themes[0];
}

export function applyTheme(id: string, dark = false) {
  const theme = accentTheme(id);
  const root = document.documentElement;
  const accent = dark ? theme.night : theme.accent;
  root.dataset.accent = theme.id;
  root.style.setProperty('--accent', accent);
  root.style.setProperty('--accent-soft', dark ? theme.nightSoft : theme.soft);
  root.style.setProperty('--primary-bg', accent);
  root.style.setProperty('--primary-text', dark ? '#141518' : '#ffffff');
  root.style.setProperty('--accent-border', accent);
}
