type Size = { width: number; height: number };
type Point = { x: number; y: number };
export type Crop = Point & { zoom: number };
const center = { x: .5, y: .5 };

export function initialCrop({ width, height }: Size): Crop {
  return { x: width / 2, y: height / 2, zoom: 1 };
}

export function cropSide(size: Size, zoom: number) {
  return Math.min(size.width, size.height) / zoom;
}

// Keep the photo under the fingers fixed while their midpoint moves.
export function moveCrop(size: Size, start: Crop, scale: number, from = center, to = center): Crop {
  const zoom = Math.max(1, Math.min(4, scale));
  const before = cropSide(size, start.zoom);
  const after = cropSide(size, zoom);
  function axis(key: keyof Point, length: number) {
    const value = start[key] + (from[key] - .5) * before - (to[key] - .5) * after;
    return Math.max(after / 2, Math.min(length - after / 2, value));
  }
  return { zoom, x: axis('x', size.width), y: axis('y', size.height) };
}

export function drawCrop(source: HTMLCanvasElement, crop: Crop, target: HTMLCanvasElement) {
  const context = target.getContext('2d');
  if (!context) throw new Error('无法处理图片');
  const side = cropSide(source, crop.zoom);
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, crop.x - side / 2, crop.y - side / 2, side, side, 0, 0, target.width, target.height);
}

export function encodeCrop(source: HTMLCanvasElement, crop: Crop, cover = false) {
  const canvas = document.createElement('canvas');
  for (const size of cover ? [192] : [384, 288, 192]) {
    canvas.width = canvas.height = size;
    drawCrop(source, crop, canvas);
    for (const quality of cover ? [.82] : [.92, .84, .76]) {
      const jpeg = canvas.toDataURL('image/jpeg', quality);
      if (jpeg.startsWith('data:image/jpeg;base64,') && jpeg.length <= 160000) return jpeg;
    }
  }
  throw new Error('无法压缩该图片，请换一张照片');
}
