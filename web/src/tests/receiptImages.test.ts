import { describe, expect, it } from 'vitest';
import type { Candidate } from '../types';
import { reviewCandidates, withReceiptImages } from '../utils/receiptImages';

const candidate = (images: string[]): Candidate => ({
  id: 'a', source_id: 'task:0', title: '午餐', type: 'expense', amount: '1.00',
  currency: 'CNY', date: '2026-12-12', tags: [], images, uncertain: ['account_id'],
});

describe('按笔核对凭证', () => {
  it('旧任务全量重复挂图时先解除默认勾选，独立选图不改变其他候选或任务原图', () => {
    const images = ['a', 'b'];
    const rows = reviewCandidates({ images, result: [candidate(images), candidate(['b', 'a'])] });
    expect(rows.map(row => row.images)).toEqual([[], []]);
    expect(rows[1].uncertain).toContain('images');
    expect(withReceiptImages(rows[0], ['b'])).toMatchObject({ images: ['b'], uncertain: ['account_id'] });
    expect(withReceiptImages(rows[1], [])).toMatchObject({ images: [], uncertain: ['account_id'] });
    expect(images).toEqual(['a', 'b']);
  });

  it('仅一笔被分到整批图片时，也要单独核对，保留其他笔的图片', () => {
    const images = ['a', 'b'];
    const rows = reviewCandidates({ images, result: [candidate(images), candidate(['a'])] });
    expect(rows.map(row => row.images)).toEqual([[], ['a']]);
    expect(rows[0].uncertain).toContain('images');
    expect(rows[1].uncertain).not.toContain('images');
  });

  it('保留单笔多图、一图多笔和明确分配的图片', () => {
    const images = ['a', 'b'];
    for (const task of [
      { images, result: [candidate(images)] },
      { images: ['a'], result: [candidate(['a']), candidate(['a'])] },
      { images, result: [candidate(['b']), candidate(['a'])] },
    ]) expect(reviewCandidates(task)).toBe(task.result);
  });
});
