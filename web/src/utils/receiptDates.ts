import type { DateContext, ImageDay, ReceiptMetadata, RecognitionTask } from '../types';
import { fromISODate, todayISO, toISODate } from './date';

// Keep capture hints tied to the File object through selection, preview and upload.
const originalDays = new WeakMap<File, ImageDay | null>();

function usable(day: string, today: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && day > '1970-01-01' && day <= today && toISODate(fromISODate(day)) === day;
}

function fileDay(name: string, lastModified: number, today: string): ImageDay | null {
  // Match only camera/screenshot conventions. Ordinary invoice numbers can also contain eight digits.
  const match = /^(?:screenshot|screen shot|屏幕截图|截屏|截图|IMG)[ _-]*(\d{4})([-_]?)(\d{2})\2(\d{2})(?=\D|[0-2]\d[0-5]\d[0-5]\d\D|$)/i.exec(name);
  if (match) {
    const day = [match[1], match[3], match[4]].join('-');
    if (usable(day, today)) return { day, source: 'filename' };
  }
  // File.lastModified may be set to now when the original value is unknown.
  const modified = toISODate(new Date(lastModified));
  return modified < today && usable(modified, today) ? { day: modified, source: 'modified' } : null;
}

export function cameraReceipt(file: File) {
  // A WebView without an available camera can fall back to an ordinary file picker.
  const today = todayISO();
  const hint = fileDay(file.name, file.lastModified, today);
  originalDays.set(file, hint && hint.day < today ? hint : { day: today, source: 'capture' });
  return file;
}

export function nativeReceipt(file: File, metadata: ReceiptMetadata = {}) {
  const today = todayISO();
  const taken = toISODate(new Date(metadata.takenAt ?? 0));
  const exif = metadata.exifDay;
  if (exif && usable(exif, today)) originalDays.set(file, { day: exif, source: 'exif' });
  else if (usable(taken, today)) originalDays.set(file, { day: taken, source: 'media' });
  else originalDays.set(file, fileDay(metadata.displayName || file.name, metadata.modifiedAt ?? 0, today));
  return file;
}

export function receiptDateContext(
  files: File[],
  existing: string[] = [],
  previous?: Pick<RecognitionTask, 'id' | 'images' | 'created_at' | 'date_context'>,
): DateContext {
  const today = todayISO();
  const snapshot = previous?.date_context;
  const draft = previous?.id.startsWith('local-') ? previous : undefined;
  const originalDay = snapshot?.local_day || (draft && toISODate(new Date(draft.created_at)));
  const days = snapshot?.image_days ?? [];
  // Existing receipt URLs come first, then the local draft files in their original order, then additions.
  const reused = existing.map(src => days[previous?.images.indexOf(src) ?? -1] ?? null);
  const pending = draft ? days.slice(draft.images.length) : [];
  const uploaded = files.map((file, i) => {
    if (i < pending.length) return pending[i];
    const original = originalDays.get(file);
    return original === undefined ? fileDay(file.name, file.lastModified, today) : original;
  });
  return {
    local_day: originalDay && usable(originalDay, today) ? originalDay : today,
    image_days: [...reused, ...uploaded],
  };
}
