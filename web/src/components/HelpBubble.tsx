import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CircleHelp } from 'lucide-react';
import '../styles/help-bubble.css';

export function HelpBubble({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const anchor = useRef<HTMLButtonElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const button = anchor.current!;
    const box = bubble.current!;
    const place = () => {
      const rect = button.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      const margin = 14;
      const left = Math.max(margin, Math.min(x - 23, window.innerWidth - box.offsetWidth - margin));
      const above = y - 20 - box.offsetHeight;
      const below = y + 20;
      const side = above >= margin ? 'above' : below + box.offsetHeight <= window.innerHeight - margin ? 'below' : 'center';
      box.dataset.side = side;
      box.style.top = (side === 'above' ? above : side === 'below' ? below : (window.innerHeight - box.offsetHeight) / 2) + 'px';
      box.style.left = (side === 'center' ? (window.innerWidth - box.offsetWidth) / 2 : left) + 'px';
      box.style.setProperty('--tip', Math.max(16, Math.min(x - left, box.offsetWidth - 16)) + 'px');
    };
    const dismiss = (e: Event) => {
      if (e instanceof KeyboardEvent && !['Escape', 'Tab'].includes(e.key)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setOpen(false);
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(box);
    window.addEventListener('resize', place);
    window.addEventListener('keydown', dismiss, true);
    window.addEventListener('jianzhang:back', dismiss, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('keydown', dismiss, true);
      window.removeEventListener('jianzhang:back', dismiss, true);
      if (button.isConnected && button.matches(':focus-visible')) button.focus({ preventScroll: true });
    };
  }, [open]);
  return <>
    <button className="help-trigger" type="button" ref={anchor} aria-label={label} aria-expanded={open}
      aria-describedby={open ? id : undefined} onClick={event => {
        event.stopPropagation();
        setOpen(value => !value);
      }}><CircleHelp aria-hidden size={17} strokeWidth={1.7} /></button>
    {open && createPortal(<div className="help-layer" onClick={event => {
      event.stopPropagation();
      if (event.target === event.currentTarget) setOpen(false);
    }}>
      <div className="help-popover" ref={bubble} id={id} role="tooltip">
        <div>{children}</div>
      </div>
    </div>, document.body)}
  </>;
}
