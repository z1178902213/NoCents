import type { DateContext, ImageDay, ReceiptMetadata, RecognitionTask } from '../types';
import { fromISODate, todayISO, toISODate } from './date';
import { localMinute } from './transactionTime';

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
    if (usable(day, today)) {
      // Require complete HHmmss, HH-mm-ss or HH.mm.ss. A trailing sequence number is not a clock.
      const clock = /^[ _-]?([01]\d|2[0-3])([.:-]?)([0-5]\d)\2[0-5]\d(?=\D|$)/.exec(name.slice(match[0].length));
      return { day, source: 'filename', ...(clock && { time: clock[1] + ':' + clock[3] }) };
    }
  }
  // File.lastModified may be set to now when the original value is unknown.
  const modified = toISODate(new Date(lastModified));
  return modified < today && usable(modified, today) ? { day: modified, source: 'modified' } : null;
}

export function cameraReceipt(file: File) {
  // A WebView without an available camera can fall back to an ordinary file picker.
  const now = new Date();
  const today = toISODate(now);
  const hint = fileDay(file.name, file.lastModified, today);
  originalDays.set(file, hint ?? { day: today, time: localMinute(now), source: 'capture' });
  return file;
}

function nativeDay(file: File, metadata: ReceiptMetadata): ImageDay | null {
  const today = todayISO();
  const taken = new Date(metadata.takenAt ?? 0);
  const day = toISODate(taken);
  const exif = metadata.exifDay;
  const time = metadata.exifTime;
  const original = exif && usable(exif, today) ? exif : null;
  if (original && time && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return { day: original, time, source: 'exif' };
  // A day-only EXIF field must not inherit a clock from a different local day.
  if (usable(day, today) && (!original || original === day)) return { day, time: localMinute(taken), source: 'media' };
  const fallback = fileDay(metadata.displayName || file.name, metadata.modifiedAt ?? 0, today);
  if (original && (fallback?.day !== original || !fallback.time)) return { day: original, source: 'exif' };
  return fallback;
}

export function nativeReceipt(file: File, metadata: ReceiptMetadata = {}) {
  originalDays.set(file, nativeDay(file, metadata));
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
