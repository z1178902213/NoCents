import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({ write: vi.fn(), share: vi.fn() }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true }, registerPlugin: () => ({}) }));
vi.mock('@capacitor/filesystem', () => ({ Directory: { Documents: 'DOCUMENTS' }, Filesystem: { writeFile: native.write } }));
vi.mock('@capacitor/share', () => ({ Share: { share: native.share } }));
import { saveBlob } from '../api/native';

class BrowserFileReader {
  result: string | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readAsDataURL(blob: Blob) {
    void blob.arrayBuffer().then((bytes) => {
      this.result = 'data:application/octet-stream;base64,' + btoa(String.fromCharCode(...new Uint8Array(bytes)));
      this.onload?.();
    }).catch(() => this.onerror?.());
  }
}

beforeEach(() => {
  vi.stubGlobal('FileReader', BrowserFileReader);
  native.write.mockReset().mockResolvedValue({ uri: 'file:///documents/test.xlsx' });
  native.share.mockReset().mockResolvedValue({ activityType: 'chosen' });
});
afterEach(() => vi.unstubAllGlobals());

describe('安卓导出完成与分享取消', () => {
  it('取消分享不会把已保存的文件报告为导出失败', async () => {
    native.share.mockRejectedValue(new Error('Share canceled'));
    await expect(saveBlob(new Blob(['test']), 'test.xlsx')).resolves.toBe('saved');
  });
  it('完成分享返回分享完成状态', async () => {
    await expect(saveBlob(new Blob(['test']), 'test.xlsx')).resolves.toBe('shared');
  });
  it('文件写入失败时仍报错且不打开分享', async () => {
    native.write.mockRejectedValue(new Error('Storage full'));
    await expect(saveBlob(new Blob(['test']), 'test.xlsx')).rejects.toThrow('Storage full');
    expect(native.share).not.toHaveBeenCalled();
  });
});
