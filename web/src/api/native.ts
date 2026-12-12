import { Capacitor, registerPlugin } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import type { SharedImage } from '../types';

interface ReceiptSharePlugin {
  consume(): Promise<{ images?: SharedImage[] } | SharedImage[]>;
}

const ReceiptShare = registerPlugin<ReceiptSharePlugin>('ReceiptShare');

export function sharedImageFiles(items: SharedImage[]): File[] {
  return items.map((item, index) => {
    const binary = atob(item.data);
    const bytes = new Uint8Array(binary.length);
    for (let offset = 0; offset < binary.length; offset += 1) bytes[offset] = binary.charCodeAt(offset);
    return new File([bytes], item.name || `分享图片-${index + 1}.jpg`, { type: item.mime || 'image/jpeg' });
  });
}

export async function consumeSharedImages(): Promise<File[]> {
  if (!Capacitor.isNativePlatform()) return [];
  try {
    const pending = await ReceiptShare.consume();
    const images = Array.isArray(pending) ? pending : pending.images || [];
    return sharedImageFiles(images);
  } catch {
    return [];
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
