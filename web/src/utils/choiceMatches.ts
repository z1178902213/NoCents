export function choiceMatches<T extends { value: string; label: string }>(
  options: T[], search: string, initial: string[],
) {
  const tokens = search.toLowerCase().split(/[\s/／]+/).filter(Boolean);
  if (tokens.length) return options.filter(item => tokens.every(token => item.label.toLowerCase().includes(token)));
  if (options.length <= 80 || !initial.length) return options;
  const pinned = new Set(initial.filter(Boolean));
  return [...options.filter(option => pinned.has(option.value)), ...options.filter(option => !pinned.has(option.value))];
}
