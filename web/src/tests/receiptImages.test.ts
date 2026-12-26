import { describe, expect, it } from 'vitest';
import type { Candidate } from '../types';
import { reviewCandidates, withReceiptDate, withReceiptImages, withConfirmedDate, mergeReceiptDate, receiptInput, keepReviewedTask } from '../utils/receiptImages';
import { todayISO } from '../utils/date';

const candidate = (images: string[]): Candidate => ({
  id: 'a', source_id: 'task:0', title: '午餐', type: 'expense', amount: '1.00',
  currency: 'CNY', date: '2026-12-12', tags: [], images, uncertain: ['account_id'],
});

describe('按笔核对凭证', () => {
  it('缺少票面日期时先用对应图片，再用选图日或本机当天，手选值保持不变', () => {
    const task = { images: ['a', 'b'], date_context: { local_day: '2026-12-19', image_days: [
      { source: 'media' as const, day: '2026-12-12' }, null,
    ] } };
    const missing = { ...candidate(['a']), date: '' };
    expect(withReceiptDate(missing, task)).toMatchObject({ date: '2026-12-12', date_source: 'media' });
    expect(withReceiptDate({ ...missing, images: ['b'] }, task).date).toBe('2026-12-19');
    expect(withReceiptDate(missing, { images: ['a'] }).date).toBe(todayISO());
    const manual = withConfirmedDate(missing, '2026-03-02');
    expect(withReceiptDate(manual, task)).toBe(manual);
  });
  it('模型反馈仅用于核对，不写入流水', () => {
    const input = receiptInput({ ...candidate([]), fusion_votes: 2, fusion_conflicts: ['date'],
      fusion_amounts: [['1.50','CNY']], fusion_dates: ['2026-01-01','2026-02-01'] });
    expect(input).not.toHaveProperty('fusion_votes');
    expect(input).not.toHaveProperty('fusion_conflicts');
    expect(input).not.toHaveProperty('fusion_amounts');
    expect(input).not.toHaveProperty('fusion_dates');
  });
  it('合并同日候选保留后手确认的日期', () => {
    const first: Candidate = { ...candidate(['a']), date_source: 'media' };
    const manual = withConfirmedDate(candidate(['b']), first.date);
    expect(mergeReceiptDate([first, manual]).date_source).toBe('manual');
  });
  it('已编辑、已入账或移除过的原任务不会随新图重跑', () => {
    const rows = [candidate(['a']), { ...candidate(['b']), source_id: 'task:1' }];
    expect(keepReviewedTask(rows, rows, false)).toBe(false);
    expect(keepReviewedTask(rows, rows, true)).toBe(true);
    expect(keepReviewedTask(rows, rows.slice(1), false)).toBe(true);
  });
  it('日期线索不齐时要核对，异日合并后调整凭证仍须手选日期', () => {
    const task = { images: ['a', 'b'], date_context: { local_day: '2026-12-19', image_days: [
      { source: 'media' as const, day: '2026-12-12' }, null,
    ] } };
    const inferred: Candidate = { ...candidate(['a']), date_source: 'media' };
    expect(withReceiptImages(inferred, ['a', 'b'], task).uncertain).toContain('date');
    const merged: Candidate = { ...candidate(['a', 'b']), mergedSourceIds: ['task:1'],
      date_source: 'unknown', date: '', uncertain: ['date'] };
    expect(withReceiptImages(merged, ['a'], task)).toMatchObject({ date: '', uncertain: ['date'] });
  });
  it('换凭证后重算图片推断日，不沿用旧的查重结果', () => {
    const row: Candidate = { ...candidate(['a']), date_source: 'media', duplicate_id: 'old' };
    const task = { images: ['a', 'b'], date_context: { local_day: '2026-12-19', image_days: [
      { source: 'media' as const, day: '2026-12-12' }, { source: 'exif' as const, day: '2026-12-17' },
    ] } };
    expect(withReceiptImages(row, ['b'], task)).toMatchObject({ date: '2026-12-17', date_source: 'exif', duplicate_id: null });
    expect(withReceiptImages({ ...row, date_source: 'manual' }, ['b'], task).date).toBe('2026-12-12');
    expect(withReceiptImages({ ...row, date_source: 'explicit' }, ['b'], task).date).toBe('2026-12-12');
  });
  it('手动确认清除日期提醒，提交时不泄漏推断字段', () => {
    const row: Candidate = { ...candidate(['a']), date_source: 'local', uncertain: ['date', 'account_id'] };
    const result = withConfirmedDate(row, '2026-12-12');
    expect(result).toMatchObject({ date_source: 'manual', uncertain: ['account_id'] });
    expect(receiptInput(result)).not.toHaveProperty('date_source');
    expect(receiptInput(result).source_id).toBe(row.source_id);
  });
  it('多笔合并遇到日期冲突要重新选日期，同日保留不确定提示', () => {
    const first = candidate(['a']);
    expect(mergeReceiptDate([first, { ...first, date: '2026-12-13' }])).toMatchObject({ date: '', needsReview: true });
    expect(mergeReceiptDate([first, { ...first, uncertain: ['date'] }])).toMatchObject({ date: first.date, needsReview: true });
  });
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
