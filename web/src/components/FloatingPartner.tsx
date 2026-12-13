import { useEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import { X } from 'lucide-react';
import { companionPose, movePartner, type CompanionPrefs, type CompanionRole, type Position } from '../utils/companionPrefs';

type Props = {
  role: CompanionRole; tone: CompanionPrefs['tone']; height: number; bubble: string; onOpen: () => void; onDismiss: () => void;
  position: Position; temporary: boolean; onMove: (position: Position, preview?: boolean) => void;
};


export function FloatingPartner({ role, tone, height, bubble, onOpen, onDismiss, position, temporary, onMove }: Props) {
  const [bounds, setBounds] = useState({ width: 0, height: 0 });
  const zone = useRef<HTMLDivElement>(null);
  const item = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; startX: number; startY: number; moved: boolean } | null>(null);
  const ignoreClick = useRef(false);
  const { folded, x, y } = position;
  const left = x < .5;
  const pose = folded ? 'peek' : bubble ? 'talk' : 'idle';

  // Decode only the active pair of role and personality before the next action.
  useEffect(() => {
    const images = (['idle', 'talk', 'peek'] as const).map(state => {
      const image = new Image();
      image.src = companionPose(role, tone, state);
      void image.decode().catch(() => undefined);
      return image;
    });
    return () => images.forEach(image => image.removeAttribute('src'));
  }, [role, tone]);

  useEffect(() => {
    const element = zone.current!;
    const resize = () => setBounds({ width: element.clientWidth, height: element.clientHeight });
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!temporary || folded) return;
    function onPageClick(event: MouseEvent) {
      if (drag.current || !(event.target instanceof Element) || event.target.closest('.partner-handle')) return;
      onMove({ ...position, folded: true });
    }
    window.addEventListener('click', onPageClick, true);
    return () => window.removeEventListener('click', onPageClick, true);
  }, [temporary, folded, position, onMove]);
  const h = folded ? 82 : Math.min(height, bounds.height);
  const w = folded ? 48 : Math.max(48, h / 2);
  const dx = Math.max(0, bounds.width - w);
  const dy = Math.max(0, bounds.height - h);
  const space = (left ? 1 - x : x) * dx;
  const above = y * dy > 92 && space < 168;
  const bubbleWidth = above ? Math.min(300, bounds.width - 12) : Math.max(100, Math.min(300, space - 7));
  function move(event: PointerEvent<HTMLButtonElement>, release = false) {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    const mx = event.clientX - start.startX;
    const my = event.clientY - start.startY;
    if (!start.moved && Math.hypot(mx, my) < 5) return;
    if (!start.moved) {
      onDismiss();
      start.moved = true;
      ignoreClick.current = true;
    }
    const next = movePartner(x * dx + mx, y * dy + my, dx, dy, release);
    if (folded) {
      const inward = left ? mx : -mx;
      next.folded = !release || inward < 32 || next.x <= 0 || next.x >= 1;
      if (next.folded && (release || inward < 32)) next.x = next.x < .5 ? 0 : 1;
    }
    // A vertical adjustment along the edge keeps the tap-to-return behavior.
    if (release) onMove(next, temporary && !next.folded && next.x === x);
    else if (item.current) item.current.style.transform = `translate3d(${next.x * dx}px,${next.y * dy}px,0)`;
  }
  return <div className="partner-zone" ref={zone}>
    <div ref={item} className={`partner-float ${left ? 'left' : 'right'}${folded ? ' folded' : temporary ? ' visiting' : ''}`}
      style={{ transform: `translate3d(${x * dx}px,${y * dy}px,0)`, width: w, height: h, visibility: bounds.width ? 'visible' : 'hidden' }}>
      {!folded && bubble && <div className={`partner-bubble${above ? ' above' : ''} ${role}`}
        style={{ maxWidth: bubbleWidth, ...(above ? { left: Math.max(6 - x * dx, Math.min((w - bubbleWidth) / 2, bounds.width - x * dx - bubbleWidth - 6)), width: bubbleWidth } : {}) }}>
        <button type="button" className="speech-text" onClick={onOpen}><span role="status">{bubble}</span></button>
        <button type="button" className="speech-dismiss" onClick={onDismiss} aria-label="收起气泡"><X size={13} /></button>
      </div>}
      <button type="button" aria-label={folded ? '展开记账搭档' : '和搭档聊天'} className="partner-handle"
        onPointerDown={e => {
          if (!e.isPrimary || e.button !== 0) return;
          ignoreClick.current = false;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { id: e.pointerId, startX: e.clientX, startY: e.clientY, moved: false };
        }}
        onPointerMove={e => move(e)}
        onPointerUp={e => { move(e, true); drag.current = null; }}
        onPointerCancel={() => {
          drag.current = null;
          if (item.current) item.current.style.transform = `translate3d(${x * dx}px,${y * dy}px,0)`;
        }}
        onClick={e => {
          if (ignoreClick.current && e.detail !== 0) return;
          if (folded) onMove({ ...position, folded: false }, true);
          else onOpen();
        }}>
        <img className={folded ? 'partner-peek' : bubble ? 'speaking' : ''}
          src={companionPose(role, tone, pose)} alt="" draggable={false} />
      </button>
    </div>
  </div>;
}
