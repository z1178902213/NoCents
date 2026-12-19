import { Capacitor, registerPlugin } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import type { SharedImage } from '../types';
import { nativeReceipt } from '../utils/receiptDates';

interface PickerResult {
  images?: (Omit<SharedImage, 'data'> & { uri: string })[];
  useFile?: boolean;
  cancelled?: boolean;
}

interface ReceiptSharePlugin {
  consume(): Promise<{ images?: SharedImage[] } | SharedImage[]>;
  pick(): Promise<PickerResult>;
}

const ReceiptShare = registerPlugin<ReceiptSharePlugin>('ReceiptShare');

/** Invalidate callbacks from the previous book/server/page, including the HTML picker fallback. */
export function createReceiptPicker() {
  let active: symbol | undefined;
  let fallback: ((files: File[]) => void) | undefined;
  return {
    cancel() { active = undefined; fallback = undefined; },
    input(files: File[]) {
      const receive = fallback;
      fallback = undefined;
      if (files.length) receive?.(files);
    },
    async pick(...[selected, useFile, onError]: Parameters<typeof pickReceiptImages>) {
      if (active) return;
      const token = active = Symbol();
      fallback = undefined;
      try {
        await pickReceiptImages(
          files => { if (active === token) selected(files); },
          () => { if (active === token) { fallback = selected; useFile(); } },
          message => { if (active === token) onError(message); },
        );
      } finally {
        if (active === token) active = undefined;
      }
    },
  };
}

export async function pickReceiptImages(
  selected: (files: File[]) => void,
  useFile: () => void,
  onError: (message: string) => void,
) {
  if (!Capacitor.isNativePlatform()) return useFile();
  const files: File[] = [];
  try {
    const result = await ReceiptShare.pick();
    if (result.useFile) return useFile();
    if (result.cancelled) return;
    // Read granted URIs through Capacitor one at a time. Avoid a batch of base64 full-size photos.
    for (const item of result.images || []) {
      if (!item.uri.startsWith('content://')) throw Error();
      const response = await fetch(Capacitor.convertFileSrc(item.uri), { cache: 'no-store' });
      if (!response.ok) throw Error();
      const blob = await response.blob();
      if (!blob.size) throw Error();
      const file = new File([blob], item.name, { type: item.mime, lastModified: 0 });
      files.push(nativeReceipt(file, item.metadata));
    }
    if (!files.length) throw Error();
  } catch (error) {
    if ((error as { code?: string })?.code === 'UNIMPLEMENTED') return useFile();
    return onError('无法读取所选图片，请确认原图已下载后重试');
  }
  selected(files);
}

export function sharedImageFiles(items: SharedImage[]): File[] {
  return items.map((item, index) => {
    if (!item.data) throw Error('分享图片缺失');
    const binary = atob(item.data);
    const bytes = new Uint8Array(binary.length);
    for (let offset = 0; offset < binary.length; offset += 1) bytes[offset] = binary.charCodeAt(offset);
    const file = new File([bytes], item.name || `分享图片-${index + 1}.jpg`, { type: item.mime || 'image/jpeg', lastModified: 0 });
    return nativeReceipt(file, item.metadata);
  });
}

export async function consumeSharedImages(): Promise<File[]> {
  if (!Capacitor.isNativePlatform()) return [];
  try {
    const pending = await ReceiptShare.consume();
    const images = Array.isArray(pending) ? pending : pending.images || [];
    return sharedImageFiles(images);
  } catch {
    throw new Error('分享的图片未能全部读取，请从相册重新选择');
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('文件读取失败'));
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.readAsDataURL(blob);
  });
}

export async function saveBlob(blob: Blob, filename: string): Promise<'shared' | 'saved' | 'downloaded'> {
  if (Capacitor.isNativePlatform()) {
    const result = await Filesystem.writeFile({
      path: `简账/${filename}`,
      data: await blobToBase64(blob),
      directory: Directory.Documents,
      recursive: true,
    });
    try {
      await Share.share({
        title: filename,
        text: '智账导出文件',
        url: result.uri,
        dialogTitle: '保存或分享',
      });
      return 'shared';
    } catch {
      // The file is already saved even if sharing is cancelled or unavailable.
      return 'saved';
    }
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'downloaded';
}

export function openExternal(url: string) {
  window.open(url, '_blank', 'noopener,noreferrer');
}
