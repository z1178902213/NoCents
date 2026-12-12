// Lists and the detail sheet share a bounded preview. Zoom always uses the original.
self.onmessage = async ({ data }: MessageEvent<Blob>) => {
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(data);
    const scale = 1024 / Math.max(bitmap.width, bitmap.height);
    if (scale >= 1) return self.postMessage(undefined);
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
    const context = canvas.getContext('2d');
    if (!context) return self.postMessage(undefined);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    self.postMessage(await canvas.convertToBlob({ type: 'image/webp', quality: 0.85 }));
  } catch {
    self.postMessage(undefined);
  } finally {
    bitmap?.close();
  }
};
