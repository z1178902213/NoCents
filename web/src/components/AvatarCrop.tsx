import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { ZoomIn, ZoomOut } from 'lucide-react';
import { drawCrop, encodeCrop, initialCrop, moveCrop } from '../utils/avatarCrop';
import { useApp } from '../AppContext';
import { Button, Sheet } from './ui';

type Point = { x: number; y: number };
function focus(points: Map<number, Point>) {
  const [a, b = a] = points.values();
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(b.x - a.x, b.y - a.y) };
}

export function AvatarCrop({ source, close, done }: {
  source: HTMLCanvasElement; close: () => void; done: (jpeg: string) => void;
}) {
  const { notify } = useApp();
  const canvas = useRef<HTMLCanvasElement>(null);
  const points = useRef(new Map<number, Point>()).current;
  const [crop, setCrop] = useState(() => initialCrop(source));
  useLayoutEffect(() => { if (canvas.current) drawCrop(source, crop, canvas.current); }, [source, crop]);

  function point(event: PointerEvent) {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height };
  }
  function move(event: PointerEvent) {
    if (!points.has(event.pointerId)) return;
    const before = focus(points);
    points.set(event.pointerId, point(event));
    const after = focus(points);
    const ratio = before.distance > .002 && after.distance > .002 ? after.distance / before.distance : 1;
    setCrop(prev => moveCrop(source, prev, prev.zoom * ratio, before, after));
  }
  function end(event: PointerEvent) { points.delete(event.pointerId); }
  function confirm() {
    try { done(encodeCrop(source, crop)); }
    catch (error) { notify(error instanceof Error ? error.message : '头像处理失败', 'error'); }
  }
  return <Sheet open title="裁剪头像" onClose={close} footer={<div className="crop-actions">
    <Button variant="secondary" onClick={() => setCrop(initialCrop(source))}>重置</Button>
    <Button onClick={confirm}>完成</Button>
  </div>}>
    <div className="crop-frame" data-no-popup-drag="" onPointerDown={event => {
      if (event.button !== 0 || points.size >= 2) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      points.set(event.pointerId, point(event));
    }} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}>
      <canvas width={640} height={640} ref={canvas} aria-label="头像取景框" />
    </div>
    <div className="crop-zoom" data-no-popup-drag="">
      <ZoomOut size={18} />
      <input aria-label="缩放头像" type="range" min={1} max={4} step={.01} value={crop.zoom}
        onChange={event => setCrop(moveCrop(source, crop, event.target.valueAsNumber))} />
      <ZoomIn size={18} />
    </div>
  </Sheet>;
}
