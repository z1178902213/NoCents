import type { RecordInput } from '../types';

const minute = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function localMinute(date = new Date()) {
  return [date.getHours(), date.getMinutes()].map(n => String(n).padStart(2, '0')).join(':');
}

// Keep wall-clock time from legacy ISO dates. Converting through Date would shift it across zones.
export function recordTime(record: Pick<RecordInput, 'date' | 'transaction_time'>) {
  const value = record.transaction_time === undefined
    ? record.date.match(/^\d{4}-\d\d-\d\d[T ](\d\d:\d\d)/)?.[1] : record.transaction_time;
  return value && minute.test(value) ? value : '';
}
