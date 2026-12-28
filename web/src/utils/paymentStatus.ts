import type { PaymentStatus } from '../api/payments';

const results = new Map([
  ['posted', '已生成草稿并发送提醒'],
  ['recovered', '已补查到支付通知并保存草稿'],
  ['full', '本机草稿已满，请先处理后再补查'],
  ['blocked', '已保存草稿，提醒已关闭'],
  ['sendFailed', '已保存草稿，发送提醒失败'],
  ['duplicate', '已跳过重复提醒'],
  ['empty', '未读到内容，请检查通知详情设置'],
  ['ignored', '未识别到明确的消费或退款'],
  ['invalid', '通知格式不支持'],
  ['failed', '草稿保存失败，请检查可用空间'],
]);

export function paymentControls(status?: PaymentStatus) {
  const listening = !!(status?.enabled && status.access && status.connected);
  const canTest = !!(listening && status?.display && !status.channelBlocked);
  const recover = status?.enabled && status.access && !status.connected ? status.canRebind ? 'rebind' : 'settings' : null;
  const label = !status ? '正在检查' : !status.enabled ? '已关闭' : !status.access ? '等待授权'
    : recover ? '已授权，未连接' : canTest ? '正在监听' : '仅保存草稿';
  const event = status?.enabled && status.last;
  const reason = event && results.get(event.reason);
  const last = event && reason && Number.isFinite(event.at) ? { at: event.at, reason } : undefined;
  return { label, canTest, recover, last };
}

export function paymentMode(sample: boolean, ai: boolean, online: boolean) {
  return sample ? 'sample' : !online ? 'offline' : ai ? 'ai' : 'local';
}
