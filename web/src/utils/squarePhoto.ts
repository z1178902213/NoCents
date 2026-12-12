export async function squarePhoto(file: File): Promise<string> {
  if (!file.type.startsWith('image/') || file.size > 20 * 1024 * 1024) throw new Error('请选择 20 MB 以内的图片');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    if (!side) throw new Error('无法读取该图片');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 192;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法处理图片');
    context.fillStyle = '#ffffff'; context.fillRect(0, 0, 192, 192);
    context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, 192, 192);
    const result = canvas.toDataURL('image/jpeg', .82);
    if (!result.startsWith('data:image/jpeg;base64,') || result.length > 160000) throw new Error('图片处理失败，请更换图片');
    return result;
  } finally { URL.revokeObjectURL(url); }
}
