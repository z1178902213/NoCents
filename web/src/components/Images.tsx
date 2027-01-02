import { useCallback, useEffect, useRef, useState, type TouchEvent } from 'react';
import { ChevronLeft, ChevronRight, Expand, ImageOff, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useApp } from '../AppContext';
import { realApi } from '../api/client';
import { onImageCacheCleared, type ImageHandle } from '../api/imageCache';
import { IconButton, Sheet } from './ui';
import { sourceScrollTop } from '../utils/statements';

export function SmartImage({ src, alt, className = '', readablePortrait = false, fullSize = false, lazy = false, onFailure }: {
  src: string; alt: string; className?: string; readablePortrait?: boolean; fullSize?: boolean; lazy?: boolean; onFailure?: () => void;
}) {
  const { preferences } = useApp();
  const placeholder = useRef<HTMLSpanElement>(null);
  const ambient = useRef<HTMLCanvasElement>(null);
  const [image, setImage] = useState<ImageHandle>();
  const [failed, setFailed] = useState(false);
  const [cleared, setCleared] = useState(0);
  useEffect(() => {
    if (src.startsWith('/api/files/')) return onImageCacheCleared(() => {
      // Release mounted thumbnails, but only fetch again when the page is visible.
      setImage(undefined);
      setFailed(false);
      setCleared(value => value + 1);
    });
  }, [src]);
  useEffect(() => {
    let active = true;
    let handle: ImageHandle | undefined;
    setFailed(false);
    setImage(undefined);
    const load = () => realApi.openImage(src, fullSize)
      .then(result => {
        if (!active) return result.release();
        handle = result;
        setImage(result);
      })
      .catch(() => { if (active) { setFailed(true); onFailure?.(); } });
    let observer: IntersectionObserver | undefined;
    const start = () => {
      if (!active) return;
      if ((!lazy && !cleared) || !placeholder.current || typeof IntersectionObserver === 'undefined') {
        void load();
        return;
      }
      observer = new IntersectionObserver(entries => {
        if (!active || !entries.some(entry => entry.isIntersecting)) return;
        observer?.disconnect();
        void load();
      }, { rootMargin: '150px' });
      observer.observe(placeholder.current);
    };
    start();
    return () => {
      active = false;
      observer?.disconnect();
      handle?.release();
    };
  }, [preferences.accessKey, preferences.serverUrl, src, fullSize, lazy, cleared, onFailure]);
  if (failed) {
    return (
      <span className={`image-fallback ${className}`} role="img" aria-label={`${alt}加载失败`}>
        <ImageOff size={22} />
      </span>
    );
  }
  if (!image) return <span ref={placeholder} className={`image-placeholder ${className}`} />;
  return <>
    {readablePortrait && preferences.appearance === 'aurora' &&
      <canvas ref={ambient} className="image-ambient" width={12} height={12} aria-hidden="true" />}
    <img className={className} src={image.url} alt={alt} decoding="async"
      onLoad={readablePortrait ? event => {
        const photo = event.currentTarget;
        const veil = ambient.current;
        // Extend just the edge colours into the margins, using the already decoded image.
        if (veil?.offsetWidth) veil.getContext('2d')?.drawImage(photo, 0, 0, veil.width, veil.height);
        photo.toggleAttribute('data-long-portrait', photo.naturalWidth > 0 && photo.naturalHeight / photo.naturalWidth > 2.5);
      } : undefined}
      onError={() => { image.invalidate(); setFailed(true); onFailure?.(); }} />
  </>;
}

export function ImageGrid({ images, title = '账目图片', className = '', compact = false, featured = false, onRemove, focusY }: { images: string[]; title?: string; className?: string; compact?: boolean; featured?: boolean; onRemove?: (index: number) => void; focusY?: number }) {
  const [selected, setSelected] = useState<number | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const [pageZoomed, setPageZoomed] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [retry, setRetry] = useState(0);
  const strip = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const locate = useCallback(() => {
    const el = stage.current;
    const img = el?.querySelector('img');
    if (el && img && focusY != null) el.scrollTop = sourceScrollTop(focusY, img.clientHeight, el.clientHeight);
  }, [focusY]);
  useEffect(() => { if (focusY != null) locate(); }, [zoomed, focusY, locate]);
  const [stripReady, setStripReady] = useState(false);
  useEffect(() => {
    if (!featured || images.length < 2 || stripReady) return;
    // Keep the strip's height stable, but wait for the sheet to arrive before
    // mounting observers, downloading images or decoding additional previews.
    let active = true;
    const show = () => { if (active) setStripReady(true); };
    const slide = strip.current?.closest('.sheet')?.getAnimations?.()[0];
    if (slide) void slide.finished.then(show, show);
    else show();
    return () => { active = false; };
  }, [featured, images.length, stripReady]);
  const imageFailed = useCallback(() => { setUnavailable(true); setZoomed(false); }, []);
  const touchStart = useRef<{ x: number; y: number; id: number } | null>(null);
  useEffect(() => { setSelected(value => value !== null && value >= images.length ? null : value); }, [images.length]);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (selected === null || !viewport) return;
    const update = () => setPageZoomed(viewport.scale > 1.01);
    update();
    viewport.addEventListener('resize', update);
    return () => viewport.removeEventListener('resize', update);
  }, [selected]);
  const view = (index: number) => {
    touchStart.current = null;
    setZoomed(false);
    setUnavailable(false);
    setSelected(index);
  };
  const startSwipe = (event: TouchEvent<HTMLDivElement>) => {
    const finger = event.touches[0];
    touchStart.current = !zoomed && !pageZoomed && images.length > 1 && event.touches.length === 1
      ? { x: finger.clientX, y: finger.clientY, id: finger.identifier } : null;
  };
  const finishSwipe = (event: TouchEvent<HTMLDivElement>) => {
    const start = touchStart.current;
    touchStart.current = null;
    const finger = event.changedTouches[0];
    if (!start || !finger || finger.identifier !== start.id || selected === null || zoomed || event.touches.length) return;
    const dx = finger.clientX - start.x;
    const dy = finger.clientY - start.y;
    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.6) return;
    const next = selected + (dx < 0 ? 1 : -1);
    if (next >= 0 && next < images.length) view(next);
  };
  if (!images.length) return null;
  return (
    <>
      {featured ? <div className={`ledger-evidence ${className}`}>
        <button type="button" className="ledger-evidence-lead" aria-label={`查看${title} 1`} onClick={() => view(0)}>
          <SmartImage src={images[0]} alt={`${title} 1`} readablePortrait />
          <span className="ledger-evidence-expand"><Expand size={14} />查看原图</span>
        </button>
        {images.length > 1 && <div ref={strip} className="ledger-evidence-strip">
          {stripReady && images.slice(1).map((src, i) => <button type="button" key={`${src}-${i}`} onClick={() => view(i + 1)} aria-label={`查看${title} ${i + 2}`}>
            <SmartImage lazy src={src} alt={`${title} ${i + 2}`} />
          </button>)}
        </div>}
      </div> : <div className={compact ? `ro-attachment-chips ledger-attachment-thumbs ${className}` : `image-grid ${images.length === 1 ? 'single' : ''} ${className}`}>
        {images.map((image, index) => compact ? (
          <span className="ro-attachment-chip" key={`${image}-${index}`}>
            <button type="button" className="ledger-thumb-open" onClick={() => view(index)} aria-label={`查看${title} ${index + 1}`}>
              <SmartImage lazy src={image} alt={`${title} ${index + 1}`} />
            </button>
            {onRemove && <button type="button" className="ro-attachment-remove" onClick={() => onRemove(index)} aria-label={`移除${title} ${index + 1}`}><X size={13} /></button>}
          </span>
        ) : (
          <button type="button" key={`${image}-${index}`} onClick={() => view(index)} aria-label={`查看${title} ${index + 1}`}>
            <SmartImage src={image} alt={`${title} ${index + 1}`} />
          </button>
        ))}
      </div>}
      <Sheet className="ledger-image-sheet" open={selected !== null} onClose={() => setSelected(null)} title={title} wide>
        {selected !== null && images[selected] && (
          <div className="image-viewer">
            <div key={selected} ref={stage} onLoadCapture={focusY == null ? undefined : locate}
              className={`ledger-image-stage ${zoomed ? 'is-zoomed' : ''}`} tabIndex={zoomed ? 0 : undefined}
              style={{ touchAction: zoomed || pageZoomed ? 'auto' : 'pan-y pinch-zoom' }}
              onTouchStart={startSwipe} onTouchCancel={() => { touchStart.current = null; }} onTouchEnd={finishSwipe}>
              {focusY != null && focusY >= 0 && focusY <= 1
                ? <div className="stmt-image-location">
                  <SmartImage key={retry} src={images[selected]} alt={title} fullSize onFailure={imageFailed} />
                  <span aria-hidden style={{ top: focusY * 100 + '%' }} />
                </div>
                : <SmartImage key={retry} src={images[selected]} alt={`${title} ${selected + 1}`} fullSize readablePortrait onFailure={imageFailed} />}
              {unavailable && <span className="ledger-image-error" role="status">原图加载失败</span>}
            </div>
              <div className="viewer-actions">
                {images.length > 1 && <IconButton label="上一张" disabled={selected === 0} onClick={() => view(selected - 1)}>
                  <ChevronLeft size={22} />
                </IconButton>}
                {images.length > 1 && <span aria-live="polite">{selected + 1} / {images.length}</span>}
                {images.length > 1 && <IconButton label="下一张" disabled={selected === images.length - 1} onClick={() => view(selected + 1)}>
                  <ChevronRight size={22} />
                </IconButton>}
                {unavailable ? <button type="button" className="ledger-zoom" onClick={() => { setUnavailable(false); setRetry(value => value + 1); }}><RotateCcw size={17} />重新加载</button> :
                <button type="button" className="ledger-zoom" aria-label={zoomed ? '适应屏幕' : '放大图片'} aria-pressed={zoomed} onClick={() => setZoomed(!zoomed)}>
                  {zoomed ? <ZoomOut size={18} /> : <ZoomIn size={18} />}{zoomed ? '适应屏幕' : '放大'}
                </button>}
              </div>
          </div>
        )}
      </Sheet>
    </>
  );
}
