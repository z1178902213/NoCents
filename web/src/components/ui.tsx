import { useId, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, ArrowLeft, ChevronLeft, Check, CheckCircle2, Info, LoaderCircle, X } from 'lucide-react';
import { useApp } from '../AppContext';
import { bindPopupDrag } from '../utils/popupGesture';

const sheetStack: string[] = [];
let previousRootOverflow = '';

function updateSheetInteraction() {
  const activeId = sheetStack[sheetStack.length - 1];
  document.querySelectorAll<HTMLElement>('.route-background, .sheet-layer').forEach(surface => {
    const inactive = Boolean(activeId && surface.dataset.sheetId !== activeId);
    if (surface.inert !== inactive) surface.inert = inactive;
    if (inactive && surface.getAttribute('aria-hidden') !== 'true') surface.setAttribute('aria-hidden', 'true');
    else if (!inactive) surface.removeAttribute('aria-hidden');
  });
}

export function Button({
  variant = 'primary',
  size = 'normal',
  loading = false,
  icon,
  children,
  className = '',
  disabled,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'normal' | 'small' | 'large';
  loading?: boolean;
  icon?: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`button button-${variant} button-${size} ${className}`}
      disabled={disabled || loading}
      {...props}
    >
      {loading ? <LoaderCircle className="spin" size={20} aria-hidden /> : icon}
      {children && <span>{children}</span>}
    </button>
  );
}

export function IconButton({ label, children, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; children: ReactNode }) {
  return (
    <button type="button" className={`icon-button ${className}`} aria-label={label} title={label} {...props}>
      {children}
    </button>
  );
}

export function BackButton({ journal = false }: { journal?: boolean }) {
  const { goBack, preferences } = useApp();
  const Icon = !journal && preferences.appearance === 'classic' ? ArrowLeft : ChevronLeft;
  if (journal && preferences.appearance === 'classic') return <button type="button" aria-label="返回" className="journal-back" onClick={goBack}><Icon size={23} aria-hidden /></button>;
  return (
    <IconButton label="返回" onClick={goBack} className={journal ? 'journal-back' : 'back-button'}>
      <Icon size={24} strokeWidth={2.25} aria-hidden />
    </IconButton>
  );
}

export function TopBar({ title, back = false, action, children }: { title: string; back?: boolean; action?: ReactNode; children?: ReactNode }) {
  return (
    <header className="top-bar">
      <div className="top-bar-main">
        {back && <BackButton />}
        <h1>{title}</h1>
        {action && <div className="top-bar-action">{action}</div>}
      </div>
      {children}
    </header>
  );
}

export function Sheet({
  open,
  onClose,
  title,
  headingAction,
  dismissRef,
  children,
  footer,
  wide = false,
  className = '',
  dismissDisabled = false,
  beforeDismiss,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  headingAction?: ReactNode;
  dismissRef?: Ref<() => boolean>;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  className?: string;
  dismissDisabled?: boolean;
  beforeDismiss?: () => boolean;
}) {
  const titleId = useId();
  const panel = useRef<HTMLElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLButtonElement>(null);
  const closing = useRef(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const motion = useRef<Animation | null>(null);
  const dragBase = useRef(0);
  const dragHeight = useRef(1);
  const dragEnabled = useRef(!dismissDisabled);
  dragEnabled.current = !dismissDisabled;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const translate = (y: number) => `translate3d(0, ${y}px, 0)`;
  // Keep the transform on the compositor without measuring a just-mounted sheet.
  const offscreen = 'translate3d(0, calc(100% + 56px + max(var(--popup-inset), env(safe-area-inset-bottom))), 0)';
  const stopMotion = () => {
    motion.current?.cancel();
    motion.current = null;
  };
  const animatePanel = (from: string, to: string, duration: number, easing: string, finish?: () => void) => {
    const element = panel.current;
    stopMotion();
    if (!element) { finish?.(); return; }
    element.style.removeProperty('transform');
    if (reducedMotion() || !element.animate) { finish?.(); return; }
    const animation = element.animate([{ transform: from }, { transform: to }], { duration, easing, fill: closing.current ? 'forwards' : 'none' });
    motion.current = animation;
    animation.onfinish = () => {
      if (motion.current !== animation) return;
      if (!closing.current) motion.current = null;
      finish?.();
    };
  };
  const settleDrag = () => {
    const element = panel.current;
    if (!element || closing.current) return;
    const from = getComputedStyle(element).transform;
    layer.current?.removeAttribute('data-dragging');
    backdrop.current?.style.removeProperty('--popup-drag-scrim');
    animatePanel(from, translate(0), 240, 'cubic-bezier(.18,.85,.25,1.15)');
  };
  const closeRef = useRef<() => boolean>(() => false);
  useImperativeHandle(dismissRef, () => () => closeRef.current(), []);
  closeRef.current = () => {
    if (dismissDisabled || closing.current || beforeDismiss?.() === false) return false;
    const element = panel.current;
    if (!element || reducedMotion() || !element.animate) { onCloseRef.current(); return true; }
    const from = getComputedStyle(element).transform;
    closing.current = true;
    layer.current?.removeAttribute('data-dragging');
    layer.current?.setAttribute('data-closing', '');
    // Keep the slide's origin stable even if dismissing the keyboard resizes the WebView.
    if (layer.current) { layer.current.style.height = `${layer.current.getBoundingClientRect().height}px`; layer.current.style.bottom = 'auto'; }
    element.inert = true;
    let finished = false;
    const complete = () => {
      if (finished) return;
      finished = true;
      if (closeTimer.current !== null) clearTimeout(closeTimer.current);
      closeTimer.current = null;
      onCloseRef.current();
    };
    animatePanel(from, offscreen, 220, 'cubic-bezier(.4,0,.6,1)', complete);
    closeTimer.current = setTimeout(complete, 280);
    return true;
  };
  useLayoutEffect(() => {
    if (!open) return;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const keyboard = trigger && trigger !== document.body && trigger.matches(':focus-visible');
    if (!sheetStack.length) {
      // Lock the viewport. A scroll container on body would unpin sticky page headers.
      previousRootOverflow = document.documentElement.style.overflow;
      document.documentElement.style.overflow = 'hidden';
    }
    sheetStack.push(titleId);
    updateSheetInteraction();
    const isTopmost = () => sheetStack[sheetStack.length - 1] === titleId;
    const element = panel.current;
    let unbindDrag: (() => void) | undefined;
    if (element) {
      // A gentler initial slope keeps a tall receipt from jumping through the first frames.
      animatePanel(offscreen, translate(0), 270, 'cubic-bezier(.25,.45,.28,1)');
      const focusPanel = () => {
        if (element.isConnected && isTopmost() && !closing.current && !element.contains(document.activeElement)) {
          element.focus({ preventScroll: true });
        }
      };
      // On touch, focus() would synchronously lay out the new sheet before
      // its first paint. Keep immediate focus for keyboard and reduced motion.
      if (motion.current && !keyboard) {
        void motion.current.finished.then(focusPanel, () => {});
      } else focusPanel();
      unbindDrag = bindPopupDrag(element, {
        direction: 1,
        canStart: () => isTopmost() && dragEnabled.current && !closing.current,
        onStart: () => {
          const transform = getComputedStyle(element).transform;
          dragBase.current = transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m42;
          dragHeight.current = Math.max(element.offsetHeight, 1);
          stopMotion();
          element.style.transform = translate(dragBase.current);
          layer.current?.setAttribute('data-dragging', '');
        },
        onMove: offset => {
          if (closing.current) return;
          const y = dragBase.current + offset;
          element.style.transform = translate(y);
          backdrop.current?.style.setProperty('--popup-drag-scrim', String(1 - Math.min(.65, Math.max(0, y) / dragHeight.current)));
        },
        onEnd: dismiss => { if (!closing.current && (!dismiss || !closeRef.current())) settleDrag(); },
      });
    }
    const body = panel.current?.querySelector('.sheet-body');
    const resize = new ResizeObserver(() => {
      const focused = document.activeElement;
      if (isTopmost() && focused instanceof HTMLElement && body?.contains(focused)
        && focused.matches('input, select, textarea')) {
        focused.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    });
    if (body) resize.observe(body);
    const onKey = (event: KeyboardEvent) => {
      if (!isTopmost()) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRef.current();
      }
      if (event.key !== 'Tab' || !panel.current) return;
      const controls = Array.from(panel.current.querySelectorAll<HTMLElement>(
        'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]',
      )).filter(el => el.tabIndex >= 0 && el.getClientRects().length > 0);
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (!panel.current.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
        return;
      }
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    const onNativeBack = (event: Event) => {
      if (!isTopmost() || document.querySelector('.help-layer')) return;
      event.preventDefault();
      closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('jianzhang:back', onNativeBack);
    return () => {
      unbindDrag?.();
      stopMotion();
      if (closeTimer.current !== null) clearTimeout(closeTimer.current);
      closeTimer.current = null;
      closing.current = false;
      const wasTop = isTopmost();
      const index = sheetStack.lastIndexOf(titleId);
      if (index >= 0) sheetStack.splice(index, 1);
      updateSheetInteraction();
      if (!sheetStack.length) document.documentElement.style.overflow = previousRootOverflow;
      if (wasTop && trigger?.isConnected) trigger.focus({ preventScroll: true });
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('jianzhang:back', onNativeBack);
      resize.disconnect();
    };
  }, [open, titleId]);
  if (!open) return null;
  return createPortal(
    <div ref={layer} className="sheet-layer" role="presentation" data-sheet-id={titleId}>
      <button ref={backdrop} className="sheet-backdrop" type="button" tabIndex={-1} aria-hidden="true" disabled={dismissDisabled} onClick={() => closeRef.current()} />
      <section ref={panel} tabIndex={-1} className={`sheet ${wide ? 'sheet-wide' : ''} ${className}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="sheet-handle" aria-hidden />
        <div className="sheet-heading">
          <h2 id={titleId}>{title}</h2>
          {headingAction}
        </div>
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-footer">{footer}</div>}
      </section>
    </div>,
    document.body,
  );
}

export function Field({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {error && <span className="field-error">{error}</span>}
    </label>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          type="button"
          key={option.value}
          className={value === option.value ? 'selected' : ''}
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
        >
          {option.value === value && <Check size={17} aria-hidden />}
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function InlineNotice({ tone = 'neutral', children }: { tone?: 'neutral' | 'warning' | 'error' | 'success'; children: ReactNode }) {
  return <div className={`inline-notice notice-${tone}`}>{children}</div>;
}

export function EmptyState({ icon, title, action }: { icon?: ReactNode; title: string; action?: ReactNode }) {
  return (
    <div className="empty-state">
      {icon && <div className="empty-icon">{icon}</div>}
      <strong>{title}</strong>
      {action}
    </div>
  );
}

export function ToastViewport() {
  const { toast, dismissToast } = useApp();
  if (!toast) return null;
  const Icon = toast.tone === 'success' ? CheckCircle2 : toast.tone === 'error' ? AlertCircle : Info;
  return (
    <div className={`toast toast-${toast.tone}`} role={toast.tone === 'error' ? 'alert' : 'status'} aria-atomic="true" key={toast.id}>
      <Icon size={20} strokeWidth={2.2} aria-hidden />
      <span className="toast-message">{toast.text}</span>
      <IconButton label="关闭消息" onClick={dismissToast}><X size={17} /></IconButton>
    </div>
  );
}

export function LoadingBlock({ label = '正在加载' }: { label?: string }) {
  return (
    <div className="loading-block" role="status">
      <LoaderCircle size={24} className="spin" />
      <span>{label}</span>
    </div>
  );
}
