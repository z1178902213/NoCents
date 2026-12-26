export function isCardType(type: string) {
  return type === 'bank' || type === 'credit';
}

// Store the optional last four in the existing name so older servers, backups
// and exports retain them. Treat a longer run of digits as part of the name.
export function splitCardName(name: string, type: string) {
  const match = isCardType(type) && name.match(/^(.*?[^0-9０-９])\s*(?:[（(-]\s*)?(?:尾号\s*[:：]?\s*)?[＊*]*([0-9０-９]{4})\s*[）)]?\s*$/);
  return match ? { name: match[1].trimEnd(), tail: match[2].normalize('NFKC') } : { name, tail: '' };
}

export function cardNameInput(name: string, type: string, tail: string, original?: string) {
  const title = name.trim();
  if (!isCardType(type)) return { name: title };
  const entered = splitCardName(title, type);
  if (tail && !/^\d{4}$/.test(tail)) return { name: title, error: '请输入 4 位数字' };
  if (tail && entered.tail && entered.tail !== tail) return { name: title, error: '与账户名称中的尾号不一致' };
  if (original) {
    const existing = splitCardName(original, type);
    if (existing.name === name && existing.tail === tail) return { name: original };
  }
  return { name: title && tail && !entered.tail ? title + '（' + tail + '）' : title };
}
