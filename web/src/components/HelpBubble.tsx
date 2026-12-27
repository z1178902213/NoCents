import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CircleHelp } from 'lucide-react';
import { tipPosition } from '../utils/tipPosition';
import '../styles/help-bubble.css';

export function HelpBubble({ label, children }: { label: string; children: ReactNode }) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const id = useId();
  const dismiss = useCallback(() => setAnchor(null), []);
  return <>
    <button className="help-trigger" type="button" aria-label={label} aria-expanded={!!anchor}
      aria-describedby={anchor ? id : undefined} onClick={event => {
        event.stopPropagation();
        setAnchor(anchor ? null : event.currentTarget);
      }}><CircleHelp aria-hidden size={17} strokeWidth={1.7} /></button>
    {anchor && <TipBubble anchor={anchor} id={id} onDismiss={dismiss}>{children}</TipBubble>}
  </>;
}

// A peek leaves neighbouring targets reachable, e.g. a whole week of calendar cells.
export function TipBubble({ anchor, id, children, onDismiss, peek = false }: {
  anchor: HTMLButtonElement; id: string; children: ReactNode; onDismiss: () => void; peek?: boolean;
}) {
  const bubble = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = bubble.current!;
    const content = box.firstElementChild as HTMLElement;
    const place = () => {
      if (!anchor.isConnected) { onDismiss(); return; }
      const pos = tipPosition(anchor.getBoundingClientRect(),
        { width: box.offsetWidth, height: box.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight }, peek);
      box.dataset.side = pos.side;
      box.style.top = pos.top + 'px';
      box.style.left = pos.left + 'px';
      box.style.setProperty('--tip', pos.tip + 'px');
    };
    const dismiss = (event: Event) => {
      if (event instanceof KeyboardEvent) {
        if (peek && (event.key === 'PageUp' || event.key === 'PageDown')) {
          content.scrollTop += (event.key === 'PageUp' ? -1 : 1) * content.clientHeight * .8;
          event.preventDefault();
          return;
        }
        if (event.key !== 'Escape' && event.key !== 'Tab') return;
        if (peek && event.key === 'Tab') { onDismiss(); return; }
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      onDismiss();
    };
    const outside = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Node) || box.contains(target)) return;
      if (event.type === 'click' && anchor.contains(target)) return;
      // One tap on the backdrop should only dismiss the tip, not the parent sheet.
      if (event.type === 'click' && target instanceof Element && target.closest('.sheet-backdrop')) dismiss(event);
      else onDismiss();
    };
    // Selecting a date can reflow the header and automatically scroll its parent.
    // Follow that adjustment. Only a real outside gesture should dismiss the tip.
    const reposition = (event: Event) => {
      if (!(event.target instanceof Element) || !event.target.contains(anchor)) return;
      const viewport = event.target.getBoundingClientRect();
      const rect = anchor.getBoundingClientRect();
      if (rect.right <= viewport.left || rect.left >= viewport.right ||
          rect.bottom <= viewport.top || rect.top >= viewport.bottom) onDismiss();
      else place();
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(box);
    observer.observe(anchor);
    window.addEventListener('resize', place);
    window.addEventListener('keydown', dismiss, true);
    window.addEventListener('jianzhang:back', dismiss, true);
    if (peek) {
      window.addEventListener('click', outside, true);
      window.addEventListener('touchmove', outside, { capture: true, passive: true });
      window.addEventListener('wheel', outside, { capture: true, passive: true });
      window.addEventListener('scroll', reposition, true);
    }
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('keydown', dismiss, true);
      window.removeEventListener('jianzhang:back', dismiss, true);
      window.removeEventListener('click', outside, true);
      window.removeEventListener('touchmove', outside, true);
      window.removeEventListener('wheel', outside, true);
      window.removeEventListener('scroll', reposition, true);
      if (!peek && anchor.isConnected && anchor.matches(':focus-visible')) anchor.focus({ preventScroll: true });
    };
  }, [anchor, onDismiss, peek]);
  return createPortal(<div className={peek ? 'help-layer help-peek' : 'help-layer'} onClick={event => {
    event.stopPropagation();
    if (event.target === event.currentTarget) onDismiss();
  }}>
    <div className="help-popover" ref={bubble} id={id} role="tooltip">
      <div>{children}</div>
    </div>
  </div>, document.body);
}
