import type { Candidate, ImageDay, RecognitionTask, RecordInput } from '../types';
import { todayISO } from './date';

export function receiptInput(candidate: Candidate): RecordInput {
  const { uncertain: _uncertain, duplicate_id: _duplicate, mergedSourceIds: _merged, date_source: _source,
    fusion_votes: _votes, fusion_conflicts: _conflicts,
    fusion_amounts: _amounts, fusion_dates: _dates,
    account_suggestion: _account, to_account_suggestion: _target, skippedAccountSides: _skipped, ...input } = candidate;
  return input;
}

export function withConfirmedDate(candidate: Candidate, date: string): Candidate {
  return { ...candidate, date, date_source: 'manual', uncertain: candidate.uncertain.filter(field => field !== 'date'),
    duplicate_id: candidate.date === date ? candidate.duplicate_id : null };
}

export function mergeReceiptDate([first, ...others]: Candidate[]) {
  const conflict = others.some(row => row.date.slice(0, 10) !== first.date.slice(0, 10));
  const sources = [first, ...others].map(row => row.date_source);
  const priority = (['manual', 'explicit', 'relative'] as const).find(source => sources.includes(source));
  return {
    date: conflict ? '' : first.date,
    date_source: conflict ? 'unknown' as const : priority ?? first.date_source,
    needsReview: conflict || [first, ...others].some(row => row.uncertain.includes('date')),
  };
}

// A fresh recognition issues new source IDs. Never resubmit the already
// reviewed batch as part of a new upload or silently replace local edits.
export function keepReviewedTask(original: Candidate[], visible: Candidate[], edited: boolean) {
  return edited || original.length !== visible.length;
}

type ReceiptSources = Pick<RecognitionTask, 'images' | 'date_context'>;

function imageDay(images: string[], task: ReceiptSources) {
  const days = images.map(src => task.date_context?.image_days[task.images.indexOf(src)]).filter((hint): hint is ImageDay => !!hint);
  const trusted = days.find(hint => ['exif', 'media', 'capture'].includes(hint.source));
  const hint = new Set(days.map(item => item.day)).size === 1 ? trusted ?? days[0] : undefined;
  return { date: hint?.day ?? task.date_context?.local_day ?? todayISO(), date_source: hint?.source ?? 'local' as const,
    uncertain: !hint || !trusted || days.length < images.length };
}

export function withReceiptDate(row: Candidate, task: ReceiptSources): Candidate {
  if (row.date || row.date_source === 'manual' || row.mergedSourceIds?.length) return row;
  const { date, date_source } = imageDay(row.images, task);
  return { ...row, date, date_source };
}

export function withReceiptImages(candidate: Candidate, images: string[], task?: ReceiptSources): Candidate {
  const row = { ...candidate, images, uncertain: candidate.uncertain.filter(field => field !== 'images') };
  const source = candidate.date_source;
  if (!task?.date_context || !source || source === 'manual' || source === 'explicit' ||
      (!candidate.date && candidate.mergedSourceIds?.length) ||
      (images.length === candidate.images.length && images.every(src => candidate.images.includes(src)))) return row;
  // A relative date depends on the original screenshot's text. Do not silently
  // replace it with the capture date when that screenshot changes.
  if (source === 'relative') return { ...row, uncertain: [...new Set([...row.uncertain, 'date'])] };
  const hint = imageDay(images, task);
  const { date, date_source } = hint;
  const uncertain = row.uncertain.filter(field => field !== 'date');
  if (hint.uncertain) uncertain.push('date');
  return { ...row, date, date_source, uncertain,
    duplicate_id: date === row.date ? row.duplicate_id : null };
}

// Older servers copied every source onto every candidate. Apply only to an
// unedited review, never to posted records or the user's explicit selections.
export function reviewCandidates({ images, result }: Pick<RecognitionTask, 'images' | 'result'>): Candidate[] {
  if (images.length < 2 || result.length < 2) return result;
  const wholeBatch = (row: Candidate) => images.every(src => row.images.includes(src));
  if (!result.some(wholeBatch)) return result;
  return result.map(row => wholeBatch(row)
    ? { ...row, images: [], uncertain: [...new Set([...row.uncertain, 'images'])] }
    : row);
}
