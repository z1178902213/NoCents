import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, ImageOff } from 'lucide-react';
import { useApp } from '../AppContext';
import { realApi } from '../api/client';
import { IconButton, Sheet } from './ui';

export function SmartImage({ src, alt, className = '' }: { src: string; alt: string; className?: string }) {
  const { preferences } = useApp();
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    let generated = '';
    setFailed(false);
    setUrl('');
    realApi
      .imageBlob(src)
      .then((result) => {
        if (!active) return;
        // Local draft URLs belong to the draft; only revoke URLs created by this request.
        generated = result.startsWith('blob:') && result !== src ? result : '';
        setUrl(result);
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
      if (generated) URL.revokeObjectURL(generated);
    };
  }, [preferences.accessKey, preferences.serverUrl, src]);
  if (failed) {
    return (
      <span className={`image-fallback ${className}`} role="img" aria-label={`${alt}加载失败`}>
        <ImageOff size={22} />
      </span>
    );
  }
  return url ? <img className={className} src={url} alt={alt} loading="lazy" /> : <span className={`image-placeholder ${className}`} />;
}

export function ImageGrid({ images, title = '账目图片', className = '' }: { images: string[]; title?: string; className?: string }) {
  const [selected, setSelected] = useState<number | null>(null);
  if (!images.length) return null;
  return (
    <>
      <div className={`image-grid ${images.length === 1 ? 'single' : ''} ${className}`}>
        {images.map((image, index) => (
          <button type="button" key={`${image}-${index}`} onClick={() => setSelected(index)} aria-label={`查看${title} ${index + 1}`}>
            <SmartImage src={image} alt={`${title} ${index + 1}`} />
          </button>
        ))}
      </div>
      <Sheet open={selected !== null} onClose={() => setSelected(null)} title={title} wide>
        {selected !== null && (
          <div className="image-viewer">
            <SmartImage src={images[selected]} alt={`${title} ${selected + 1}`} />
            {images.length > 1 && (
              <div className="viewer-actions">
                <IconButton label="上一张" disabled={selected === 0} onClick={() => setSelected((value) => Math.max(0, (value || 0) - 1))}>
                  <ChevronLeft size={22} />
                </IconButton>
                <span>{selected + 1} / {images.length}</span>
                <IconButton label="下一张" disabled={selected === images.length - 1} onClick={() => setSelected((value) => Math.min(images.length - 1, (value || 0) + 1))}>
                  <ChevronRight size={22} />
                </IconButton>
              </div>
            )}
          </div>
        )}
      </Sheet>
    </>
  );
}
