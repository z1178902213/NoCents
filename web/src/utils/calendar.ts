// Calendar days are civil dates. Use UTC for arithmetic so a local DST change
// cannot remove or duplicate a day. The caller supplies the local "today".
const parseDay = (iso: string) => new Date(`${iso}T00:00:00Z`);

function asDay(date: Date) {
  if (date.getUTCFullYear() < 1) return '0001-01-01';
  if (date.getUTCFullYear() > 9999) return '9999-12-31';
  return date.toISOString().slice(0, 10);
}

export function stepDay(iso: string, delta: number) {
  const date = parseDay(iso);
  date.setUTCDate(date.getUTCDate() + delta);
  return asDay(date);
}

export function stepMonth(iso: string, delta: number) {
  const date = parseDay(iso);
  const day = date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth() + delta + 1, 0);
  date.setUTCDate(Math.min(day, date.getUTCDate()));
  return asDay(date);
}

export function calendarDays(month: string) {
  const date = parseDay(`${month}-01`);
  const offset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(1 - offset);
  return Array.from({ length: 42 }, () => {
    const iso = date.getUTCFullYear() > 9999 ? '' : asDay(date);
    date.setUTCDate(date.getUTCDate() + 1);
    return iso;
  });
}
