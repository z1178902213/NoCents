import type { Candidate, RecognitionTask } from '../types';
import { formatMoney, isPositiveAmount } from './money';

type TaskState = Pick<RecognitionTask, 'id' | 'status'>;

export function canCancelRecognition(task: TaskState) {
  return task.status === 'failed' || task.status === 'done';
}

// The list can refresh while a confirmation is open. Never include new arrivals.
export function cancellationTargets<T extends TaskState & { book_id: string }>(
  current: readonly T[], bookId: string, selectedIds: readonly string[],
) {
  const selected = new Set(selectedIds);
  return current.filter(task => task.book_id === bookId && selected.has(task.id) && canCancelRecognition(task));
}

export function reviewKey(serverUrl: string, bookId: string, id: string) {
  return `jianzhang:review:v1:${serverUrl}/${bookId}/${id}`;
}

export function recognitionProgress(task: TaskState, count: number, seconds: number, reconnecting: boolean) {
  const time = [Math.floor(seconds / 60), seconds % 60].map(value => String(value).padStart(2, '0')).join(':');
  const images = count ? `${count} 张图片` : '图片';
  if (reconnecting) return { title: '正在重新连接', hint: '暂时无法获取进度，正在自动重试。', time };
  if (task.id.startsWith('local-')) return { title: `正在上传 ${images}`, hint: '上传完成前请保持应用打开。', time };
  if (task.status === 'queued') return { title: '正在排队', hint: `已收到 ${images}，等待 AI 识别。`, time };
  return {
    title: `AI 正在识别 ${images}`,
    hint: seconds < 15 ? '等待 AI 返回金额、日期等信息。' : '点「返回概览」后，识别会继续。完成后可在概览核对。',
    time,
  };
}

export function recognitionFeedback(rows: Pick<Candidate, 'uncertain' | 'duplicate_id'>[]) {
  const duplicates = rows.filter(row => row.duplicate_id).length;
  const fields = new Set(rows.flatMap(row => row.uncertain));
  const checks = [
    fields.has('amount') && '金额', fields.has('date') && '日期', fields.has('images') && '凭证',
    (fields.has('account') || fields.has('account_id') || fields.has('to_account_id')) && '账户',
    (fields.has('category') || fields.has('category_id')) && '分类',
  ].filter(Boolean);
  return [duplicates && `${duplicates} 笔可能重复`, checks.length && `请核对${checks.join('、')}`].filter(Boolean).join('，');
}

// Uncertainty is provenance. Only unresolved fields require intervention.
export function missingReceiptFields(row: Candidate, imageCount: number) {
  const missing: string[] = [];
  if (!isPositiveAmount(row.amount)) missing.push('amount');
  if (!row.date) missing.push('date');
  if (row.uncertain.includes('images') && imageCount && (imageCount > 1 || !row.images.length)) missing.push('images');
  return missing;
}

type FusionRow = Pick<Candidate, 'fusion_votes' | 'fusion_conflicts' | 'fusion_amounts' | 'fusion_dates'>;
type Runs = RecognitionTask['model_runs'];

export function modelFeedback(task: Pick<RecognitionTask, 'model_runs' | 'status'>) {
  const runs = task.model_runs;
  if (!runs || runs.length < 2) return null;
  const failed = runs.filter(run => run.status === 'failed').length;
  const complete = runs.filter(run => run.status === 'done').length;
  const waiting = runs.length - failed - complete;
  const failure = failed ? ` · ${failed} 个失败` : '';
  let summary: string;
  if (failed === runs.length) summary = `${failed} 个模型全部失败`;
  else if (task.status === 'failed') summary = '多模型识别未完成' + failure;
  else if (waiting) summary = `模型已返回 ${complete + failed}/${runs.length}` + failure;
  else if (complete === 1) summary = '1 个模型成功' + failure;
  else if (task.status === 'processing') summary = '正在融合识别结果' + failure;
  else summary = `已融合 ${complete} 个模型` + failure;
  return {
    summary, failed,
    rows: runs.map(({ model, status, count }) => ({
      model, status,
      detail: status === 'failed' ? '失败' : status === 'running' ? '识别中'
        : count === 0 ? '未识别到账目' : count ? `识别到 ${count} 笔` : '已完成',
    })),
  };
}

const conflictNames = new Map(Object.entries({
  type: '收支类型', currency: '币种', amount: '金额', date: '日期', transaction_time: '时间', account_id: '账户',
  to_account_id: '转入账户', to_amount: '转入金额', category_id: '分类', images: '凭证',
}));

export function fusionNotice(row: FusionRow, runs: Runs) {
  const fields = new Set(row.fusion_conflicts?.map(key => conflictNames.get(key) ?? '其他字段'));
  const single = row.fusion_votes === 1 && (runs?.filter(run => run.status === 'done').length ?? 0) > 1;
  const prices = row.fusion_amounts?.map(([amount, currency]) => formatMoney(amount, currency));
  const dates = row.fusion_dates?.map(date => date || '待补充');
  return [single && '仅 1 个模型识别到这笔', fields.size && `${[...fields].join('、')}识别不一致`,
    prices && prices.length > 1 && prices.join(' / '), dates && dates.length > 1 && dates.join(' / ')]
    .filter(Boolean).join('。');
}

export function pendingFusionReviews<T extends FusionRow & { id: string }>(selected: T[], runs: Runs, checked: Set<string>) {
  return selected.filter(row => !checked.has(row.id) && needsFusionReview(row, runs));
}

export function needsFusionReview(row: FusionRow, runs: Runs) {
  return Boolean(row.fusion_conflicts?.some(key => ['amount', 'type', 'currency', 'to_amount'].includes(key))
    || (row.fusion_votes === 1 && (runs?.filter(run => run.status === 'done').length ?? 0) > 1));
}

// Manually combined rows receive a new ID and retain all outstanding checks.
export function mergeFusionReview(rows: FusionRow[]): FusionRow {
  const votes = rows.flatMap(row => row.fusion_votes == null ? [] : [row.fusion_votes]);
  const conflicts = [...new Set(rows.flatMap(row => row.fusion_conflicts ?? []))];
  return {
    ...(votes.length ? { fusion_votes: Math.min(...votes) } : {}),
    ...(conflicts.length ? { fusion_conflicts: conflicts } : {}),
  };
}
