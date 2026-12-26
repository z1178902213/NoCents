import { describe, expect, it } from 'vitest';
import { cancellationTargets, fusionNotice, mergeFusionReview, missingReceiptFields, modelFeedback, pendingFusionReviews,
  recognitionFeedback, recognitionProgress } from '../utils/recognitionStatus';

describe('取消识图任务', () => {
  const tasks = [
    { book_id: 'a', id: 'failed', status: 'failed' },
    { book_id: 'a', id: 'local-upload', status: 'failed' },
    { book_id: 'a', id: 'review', status: 'done' },
    { book_id: 'a', id: 'empty', status: 'done' },
    { book_id: 'a', id: 'queued', status: 'queued' },
    { book_id: 'a', id: 'working', status: 'processing' },
    { book_id: 'b', id: 'other', status: 'failed' },
  ] as const;
  it('只处理确认时选中的本账本任务，保留排队和识别中的图片', () => {
    expect(cancellationTargets(tasks, 'a', tasks.map(t => t.id)).map(t => t.id))
      .toEqual(['failed', 'local-upload', 'review', 'empty']);
    expect(cancellationTargets(tasks, 'a', ['review', 'other', 'gone']).map(t => t.id)).toEqual(['review']);
    expect(cancellationTargets(tasks, 'b', ['review'])).toEqual([]);
  });
});

describe('识图反馈', () => {
  it('上传、排队、AI 识别和断线重连来自实际状态，等待时间不当作完成率', () => {
    expect(recognitionProgress({ id: 'local-1', status: 'queued' }, 2, 0, false).title).toContain('上传');
    expect(recognitionProgress({ id: '1', status: 'queued' }, 2, 6, false).title).toContain('排队');
    const progress = recognitionProgress({ id: '1', status: 'processing' }, 2, 65, false);
    expect(progress.title).toContain('2 张');
    expect(progress.time).toBe('01:05');
    expect(progress.hint).toContain('概览');
    expect(recognitionProgress({ id: '1', status: 'processing' }, 1, 12, true).title).toContain('重新连接');
  });
  it('只汇总可核对的字段，不显示任意模型文本或重复字段', () => {
    expect(recognitionFeedback([
      { uncertain: ['date', 'amount', 'images', '任意文本'], duplicate_id: '1' },
      { uncertain: ['date', 'account_id'] },
    ])).toBe('1 笔可能重复，请核对金额、日期、凭证、账户');
    expect(recognitionFeedback([{ uncertain: ['无法映射'] }])).toBe('');
    expect(recognitionFeedback([{ uncertain: ['date'] }])).toBe('请核对日期');
  });
});

describe('多模型反馈和提交前核对', () => {
  const first = { model: 'a/vision', status: 'done', count: 1 } as const;
  const second = { model: 'b/vision', status: 'done', count: 0 } as const;
  const failed = { model: 'c/vision', status: 'failed', error: '原始接口信息' } as const;
  const success = [first, second];
  it('已有日期、金额、分类和凭证即可提交，只有关键分歧和无法归属的多图需处理', () => {
    const row = { id: 'sample', source_id: 'task:1', title: '早餐', amount: '3.50', type: 'expense' as const, currency: 'CNY',
      date: '2026-12-01', account_id: 'bank', category_id: 'breakfast', images: ['a'], tags: [],
      fusion_votes: 2, fusion_conflicts: ['category_id', 'date', 'account_id'],
      uncertain: ['amount', 'date', 'category_id', 'account_id', 'images'] };
    expect(missingReceiptFields(row, 1)).toEqual([]);
    expect(pendingFusionReviews([row], success, new Set())).toEqual([]);
    expect(missingReceiptFields({ ...row, images: [], amount: '' }, 2)).toEqual(['amount', 'images']);
    for (const field of ['amount', 'currency', 'type', 'to_amount']) {
      expect(pendingFusionReviews([{ ...row, fusion_conflicts: [field] }], success, new Set())).toHaveLength(1);
    }
  });
  it('分歧显示规范化的金额和日期，便于对照原图', () => {
    const notice = fusionNotice({ fusion_conflicts: ['amount','date'],
      fusion_amounts: [['1.20','CNY'],['12.00','CNY']], fusion_dates: ['2026-04-01','2026-04-02'] }, success);
    expect(notice).toContain('¥1.20 / ¥12.00');
    expect(notice).toContain('2026-04-01 / 2026-04-02');
  });
  it('旧任务和单模型不占用额外空间，识别中显示各模型实际进度', () => {
    expect(modelFeedback({ status: 'done' })).toBeNull();
    expect(modelFeedback({ status: 'done', model_runs: [first] })).toBeNull();
    const progress = modelFeedback({ status: 'processing', model_runs: [first, { model: 'b/v', status: 'running' }] });
    expect(progress?.summary).toContain('1/2');
    expect(progress?.rows.map(row => row.detail)).toEqual(['识别到 1 笔', '识别中']);
  });
  it('区分空结果、部分失败、全部失败，不展示上游原始报错', () => {
    const partial = modelFeedback({ status: 'done', model_runs: [...success, failed] });
    expect(partial?.summary).toContain('1 个失败');
    expect(partial?.rows.map(row => row.detail)).toEqual(['识别到 1 笔', '未识别到账目', '失败']);
    expect(JSON.stringify(partial)).not.toContain(failed.error);
    expect(modelFeedback({ status: 'failed', model_runs: [failed, failed] })?.summary).toContain('全部失败');
    expect(modelFeedback({ status: 'done', model_runs: [first, failed] })?.summary).not.toContain('融合');
  });
  it('只有一个模型成功时提示失败即可，另一个成功但漏掉同一笔时要求核对', () => {
    expect(fusionNotice({ fusion_votes: 1 }, [first, failed])).toBe('');
    expect(fusionNotice({ fusion_votes: 1 }, success)).toContain('仅 1 个模型');
    expect(fusionNotice({}, undefined)).toBe('');
    expect(fusionNotice({ fusion_votes: 2 }, success)).toBe('');
  });
  it('关键字段分歧只展示本地文案，已核对的候选才放行', () => {
    const row = { id: 'a', fusion_votes: 2, fusion_conflicts: ['amount', 'date', 'account_id', 'account_id', '任意内容'] };
    const message = fusionNotice(row, success);
    expect(message).toContain('金额、日期、账户');
    expect(message).not.toContain('任意内容');
    expect(message.match(/账户/g)).toHaveLength(1);
    expect(pendingFusionReviews([row, { id: 'b', fusion_votes: 1 }, { id: 'c' }], success, new Set(['b']))).toEqual([row]);
    expect(pendingFusionReviews([row], success, new Set(['a']))).toEqual([]);
  });
  it('手动合并不会丢掉其他候选的核对要求', () => {
    const combined = mergeFusionReview([{ fusion_votes: 2 }, { fusion_votes: 1, fusion_conflicts: ['date'] }]);
    expect(combined.fusion_conflicts).toEqual(['date']);
    expect(fusionNotice(combined, success)).toContain('日期');
    expect(fusionNotice(mergeFusionReview([{ fusion_votes: 2 }, { fusion_votes: 1 }]), success)).toContain('仅 1 个模型');
    expect(mergeFusionReview([{}, {}])).toEqual({});
  });
});
