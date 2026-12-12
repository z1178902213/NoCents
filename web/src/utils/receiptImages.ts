import type { Candidate, RecognitionTask } from '../types';

export function withReceiptImages(candidate: Candidate, images: string[]): Candidate {
  return { ...candidate, images, uncertain: candidate.uncertain.filter(field => field !== 'images') };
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
