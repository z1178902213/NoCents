import { useId, useLayoutEffect, useRef } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, ArrowLeft, Check, CheckCircle2, Info, LoaderCircle, X } from 'lucide-react';
import { useApp } from '../AppContext';

const sheetStack: string[] = [];
let previousBodyOverflow = '';

function updateSheetInteraction() {
  const activeId = sheetStack[sheetStack.length - 1];
  document.querySelectorAll<HTMLElement>('.route-background, .sheet-layer').forEach(surface => {
    const inactive = Boolean(activeId && surface.dataset.sheetId !== activeId);
    surface.inert = inactive;
    if (inactive) surface.setAttribute('aria-hidden', 'true');
    else surface.removeAttribute('aria-hidden');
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

export function TopBar({ title, back = false, action, children }: { title: string; back?: boolean; action?: ReactNode; children?: ReactNode }) {
  const { goBack } = useApp();
  return (
    <header className="top-bar">
      <div className="top-bar-main">
        {back && (
          <IconButton label="返回" onClick={goBack} className="back-button">
            <ArrowLeft size={24} />
          </IconButton>
        )}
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
  children,
  footer,
  wide = false,
  className = '',
  dismissDisabled = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  className?: string;
  dismissDisabled?: boolean;
}) {
  const titleId = useId();
  const panel = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = () => { if (!dismissDisabled) onClose(); };
  useLayoutEffect(() => {
    if (!open) return;
    if (!sheetStack.length) previousBodyOverflow = document.body.style.overflow;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = 'hidden';
    sheetStack.push(titleId);
    updateSheetInteraction();
    const isTopmost = () => sheetStack[sheetStack.length - 1] === titleId;
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus({ preventScroll: true });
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
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    const onNativeBack = (event: Event) => {
      if (!isTopmost()) return;
      event.preventDefault();
      closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('jianzhang:back', onNativeBack);
    return () => {
      const wasTop = isTopmost();
      const index = sheetStack.lastIndexOf(titleId);
      if (index >= 0) sheetStack.splice(index, 1);
      updateSheetInteraction();
      if (!sheetStack.length) document.body.style.overflow = previousBodyOverflow;
      if (wasTop && trigger?.isConnected) trigger.focus({ preventScroll: true });
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('jianzhang:back', onNativeBack);
      resize.disconnect();
    };
  }, [open, titleId]);
  if (!open) return null;
  return createPortal(
    <div className="sheet-layer" role="presentation" data-sheet-id={titleId}>
      <button className="sheet-backdrop" type="button" tabIndex={-1} aria-hidden="true" disabled={dismissDisabled} onClick={() => closeRef.current()} />
      <section ref={panel} tabIndex={-1} className={`sheet ${wide ? 'sheet-wide' : ''} ${className}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="sheet-handle" aria-hidden />
        <div className="sheet-heading">
          <h2 id={titleId}>{title}</h2>
          <IconButton label="关闭" disabled={dismissDisabled} onClick={() => closeRef.current()}>
            <X size={22} />
          </IconButton>
        </div>
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-footer">{footer}</div>}
      </section>
    </div>,
    document.body,
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {error ? <span className="field-error">{error}</span> : hint ? <span className="field-hint">{hint}</span> : null}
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

export function EmptyState({ icon, title, action, children }: { icon?: ReactNode; title: string; action?: ReactNode; children?: ReactNode }) {
  return (
    <div className="empty-state">
      {icon && <div className="empty-icon">{icon}</div>}
      <strong>{title}</strong>
      {children && <p>{children}</p>}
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
      <Icon size={24} aria-hidden />
      <span className="toast-message">{toast.text}</span>
      <IconButton label="关闭消息" onClick={dismissToast}><X size={21} /></IconButton>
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
