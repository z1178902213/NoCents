// Look for a column of equally spaced amounts with separate labels to the left.
// The phone reads only a small luminance sample. This hint never decides what to post.
export function hasStatementRows(width: number, height: number, pixels: Uint8ClampedArray) {
  if (!width || height < width) return false;
  if (height / width >= 2.65) return true;
  const lines: number[] = [];
  const brightness = (x: number, y: number) => {
    const index = (y * width + x) * 4;
    return (pixels[index] + pixels[index + 1] * 2 + pixels[index + 2]) / 4;
  };
  let start = 0;
  for (let y = Math.floor(height * .09); y < height * .96; y++) {
    const background = brightness(width - 3, y);
    let label = 0, amount = 0, gap = 0;
    for (let x = Math.floor(.14 * width); x < .98 * width; x++) {
      if (Math.abs(brightness(x, y) - background) < 39) continue;
      if (x < .55 * width) label++;
      else if (x > .75 * width) amount++;
      else gap++;
    }
    if (label >= 4 && amount >= 4 && gap <= 3) {
      if (!start) start = y;
    } else if (start) {
      if (y - start >= 2 && y - start < width * .12) lines.push(start);
      start = 0;
    }
  }
  for (let i = 3; i < lines.length; i++) {
    const step = (lines[i] - lines[i - 3]) / 3;
    if (step >= width * .09 && step <= width * .43 &&
        Math.abs(lines[i - 2] - lines[i - 3] - step) <= step * .2 &&
        Math.abs(lines[i - 1] - lines[i] + step) <= step * .2) return true;
  }
  return false;
}

export async function preferStatement(files: File[]) {
  if (files.length !== 1) return files.length > 1;
  const [file] = files;
  if (/账单|交易明细|交易记录|资金明细|流水明细|收支明细|长截[图屏]|statement|longscreenshot/i.test(file.name)) return true;
  if (typeof Image === 'undefined') return false;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const ratio = img.naturalHeight / img.naturalWidth;
    if (ratio >= 2.65) return true;
    if (ratio < 1) return false;
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = Math.round(canvas.width * ratio);
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return hasStatementRows(canvas.width, canvas.height, ctx.getImageData(0, 0, canvas.width, canvas.height).data);
  } catch {
    // Unsupported local image formats may still be recognized by the regular service.
    return false;
  } finally {
    URL.revokeObjectURL(url);
  }
}
