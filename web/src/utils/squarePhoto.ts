import { encodeCrop, initialCrop } from './avatarCrop';

export async function photoPreview(source: File | string) {
  const url = typeof source === 'string' ? source : URL.createObjectURL(source);
  const image = new Image();
  try {
    image.src = url;
    try { await image.decode(); }
    catch { throw new Error('无法解码图片，请确认照片已下载或换一种格式'); }
    const { naturalWidth: w, naturalHeight: h } = image;
    if (!w || !h) throw new Error('无法读取图片尺寸');
    const factor = Math.min(1, 1600 / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * factor));
    canvas.height = Math.max(1, Math.round(h * factor));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('内存不足，无法处理图片');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    image.removeAttribute('src');
    if (typeof source !== 'string') URL.revokeObjectURL(url);
  }
}

export async function squarePhoto(file: File): Promise<string> {
  const source = await photoPreview(file);
  return encodeCrop(source, initialCrop(source), true);
}
