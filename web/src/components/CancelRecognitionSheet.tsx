import { useRef } from 'react';
import { useApp } from '../AppContext';
import { cancellationTargets } from '../utils/recognitionStatus';
import { Button, Sheet } from './ui';

export function CancelRecognitionSheet({ ids, onClose, onCancelled }: {
  ids: string[]; onClose: () => void; onCancelled?: () => void;
}) {
  const { book, tasks, finishRecognitionTasks, notify } = useApp();
  const dismiss = useRef<() => boolean>(null);
  const confirmed = useRef(false);
  const targets = cancellationTargets(tasks, book?.id ?? '', ids);
  const count = targets.length;
  const close = () => {
    onClose();
    if (!confirmed.current || !count) return;
    finishRecognitionTasks(targets);
    notify(count > 1 ? `已取消 ${count} 组任务` : '已取消任务', 'success');
    onCancelled?.();
  };
  return <Sheet open title={count > 1 ? `取消这 ${count} 组任务？` : '取消这组任务？'}
    dismissRef={dismiss} onClose={close}
    footer={<div className="draft-exit-actions">
      <Button variant="secondary" onClick={() => dismiss.current?.()}>保留任务</Button>
      <Button variant="danger" disabled={!count} onClick={() => {
        confirmed.current = true;
        if (!dismiss.current?.()) confirmed.current = false;
      }}>确认取消</Button>
    </div>}>
    <p className="cancel-recognition-copy">{!count ? '任务状态已更新，请返回查看。' :
      '将从本机待处理列表移除，未入账的内容将被放弃。已入账的流水和相册原图都会保留。'}</p>
  </Sheet>;
}
