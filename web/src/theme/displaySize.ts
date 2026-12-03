export const standardDisplaySize = 14;

export const displaySizes = [
  { size: 12, label: '最小' },
  { size: 13, label: '较小' },
  { size: standardDisplaySize, label: '标准' },
  { size: 15, label: '较大' },
  { size: 16, label: '最大' },
] as const;

export type DisplaySize = typeof displaySizes[number]['size'];

export function loadDisplaySize(saved: unknown): DisplaySize {
  // Version 1.0.1 stored the position in the list. Keep the old default on
  // Standard, and map explicit sizes to the closest size still available.
  if (saved === 'small') return 15;
  if (saved === 'large' || saved === 'largest') return 16;
  return displaySizes.find(option => option.size === saved)?.size ?? standardDisplaySize;
}
