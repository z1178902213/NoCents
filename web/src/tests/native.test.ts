import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({ write: vi.fn(), share: vi.fn(), pick: vi.fn(), consume: vi.fn() }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, convertFileSrc: (uri: string) => 'http://localhost/' + uri },
  registerPlugin: () => ({ pick: native.pick, consume: native.consume }),
}));
vi.mock('@capacitor/filesystem', () => ({ Directory: { Documents: 'DOCUMENTS' }, Filesystem: { writeFile: native.write } }));
vi.mock('@capacitor/share', () => ({ Share: { share: native.share } }));
import { saveBlob, sharedImageFiles, pickReceiptImages, createReceiptPicker, consumeSharedImages } from '../api/native';
import { receiptDateContext, cameraReceipt } from '../utils/receiptDates';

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
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('相册、相机和系统分享', () => {
  it('多图分享读取不完整时整批提示重选，下次不重放', async () => {
    const item = { name: '图.jpg', mime: 'image/jpeg', data: btoa('image') };
    native.consume.mockResolvedValueOnce({ images: [item, { ...item, data: '' }] })
      .mockRejectedValueOnce(new Error('missing')).mockResolvedValueOnce({ images: [] });
    await expect(consumeSharedImages()).rejects.toThrow('重新选择');
    await expect(consumeSharedImages()).rejects.toThrow('重新选择');
    await expect(consumeSharedImages()).resolves.toEqual([]);
  });

  it('多次点选只打开一次，切换页面后旧结果作废，新结果可正常提交', async () => {
    const picker = createReceiptPicker();
    const result = { images: [{ uri: 'content://item/1', name: '图.jpg', mime: 'image/jpeg' }] };
    let finish!: (value: typeof result) => void;
    native.pick.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValue(result);
    vi.stubGlobal('fetch', async () => new Response('new'));
    const actions: string[] = [];
    const open = (label: string) => picker.pick(() => actions.push(label), () => {}, () => actions.push('error'));
    const pending = open('old');
    await open('double');
    expect(native.pick).toHaveBeenCalledTimes(1);
    picker.cancel();
    await open('new');
    finish(result);
    await pending;
    await open('again');
    expect(actions).toEqual(['new', 'again']);
  });

  it('浏览器回退选图仅限当前页面，重复触发 change 不重复提交', async () => {
    native.pick.mockResolvedValue({ useFile: true });
    const picker = createReceiptPicker();
    const actions: string[] = [];
    const open = (label: string) => picker.pick(() => actions.push(label), () => {}, () => actions.push('error'));
    const files = [new File(['sample'], 'photo.jpg')];
    await open('old');
    picker.cancel();
    picker.input(files);
    await open('current');
    picker.input(files);
    picker.input(files);
    expect(actions).toEqual(['current']);
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 19, 0, 10));
    native.pick.mockReset();
  });

  it('分享优先保留原始拍摄日，其次是系统拍摄时间、截图文件名和弱修改时间', () => {
    const common = { name: '分享图片-1.jpg', mime: 'image/jpeg', data: btoa('sample') };
    const takenAt = new Date(2026, 11, 17, 0, 2).getTime();
    const files = sharedImageFiles([
      { ...common, metadata: { exifDay: '2026-12-16', exifTime: '23:42', takenAt } },
      { ...common, metadata: { exifDay: '2026-02-29', takenAt } },
      { ...common, metadata: { exifDay: '2026-12-15', exifTime: '24:00', takenAt } },
      { ...common, metadata: { exifDay: '2026-12-17', exifTime: '14:60', takenAt } },
      { ...common, metadata: { displayName: 'Screenshot_20261214_080210.png', modifiedAt: takenAt } },
      { ...common, metadata: { takenAt: 0, modifiedAt: takenAt } },
      common,
    ]);
    vi.setSystemTime(new Date(2026, 11, 20));
    expect(receiptDateContext(files).image_days).toEqual([
      { day: '2026-12-16', time: '23:42', source: 'exif' }, { day: '2026-12-17', time: '00:02', source: 'media' },
      { day: '2026-12-15', source: 'exif' }, { day: '2026-12-17', time: '00:02', source: 'media' },
      { day: '2026-12-14', time: '08:02', source: 'filename' }, { day: '2026-12-17', source: 'modified' }, null,
    ]);
  });

  it('相机保留拍摄时手机本地日，跨日再提交也不更改', () => {
    const captured = cameraReceipt(new File(['photo'], 'capture.jpg', { lastModified: Date.now() }));
    vi.setSystemTime(new Date(2026, 11, 20));
    expect(receiptDateContext([captured]).image_days).toEqual([{ day: '2026-12-19', time: '00:10', source: 'capture' }]);
  });

  it('无法打开相机而退回普通选图时，不把旧截图和旧照片标成今天拍摄', () => {
    const screenshot = cameraReceipt(new File(['a'], 'Screenshot_20261213_114040.png'));
    const oldPhoto = cameraReceipt(new File(['b'], 'photo.jpg', { lastModified: new Date(2026, 11, 18, 23, 58).getTime() }));
    const today = cameraReceipt(new File(['c'], 'Screenshot_20261219.png'));
    expect(receiptDateContext([screenshot, oldPhoto, today]).image_days).toEqual([
      { day: '2026-12-13', time: '11:40', source: 'filename' }, { day: '2026-12-18', source: 'modified' },
      { day: '2026-12-19', source: 'filename' },
    ]);
  });

  it('多选保留原图顺序、字节和日期，不把 URI 或原文件名作为上传文件名', async () => {
    native.pick.mockResolvedValue({ images: [
      { uri: 'content://item/2', name: '相册图片-1.jpg', mime: 'image/jpeg', metadata: { exifDay: '2026-12-13', exifTime: '19:02' } },
      { uri: 'content://item/1', name: '相册图片-2.png', mime: 'image/png', metadata: { displayName: '截图2026-12-16私人.png' } },
    ] });
    vi.stubGlobal('fetch', async (url: string) => new Response(url.endsWith('/2') ? 'first' : 'second'));
    let selected: File[] = [];
    await pickReceiptImages(files => { selected = files; }, () => { throw Error('不应二次打开相册'); }, message => { throw Error(message); });
    expect(await Promise.all(selected.map(file => file.text()))).toEqual(['first', 'second']);
    expect(selected.map(file => file.name)).toEqual(['相册图片-1.jpg', '相册图片-2.png']);
    expect(receiptDateContext(selected).image_days).toEqual([
      { day: '2026-12-13', time: '19:02', source: 'exif' }, { day: '2026-12-16', source: 'filename' },
    ]);
  });

  it('取消不重开相册，原生接口不支持时才回退，部分文件不可读时不漏图提交', async () => {
    const events: string[] = [];
    const pick = () => pickReceiptImages(() => events.push('上传'), () => events.push('回退'), () => events.push('读图失败'));
    native.pick.mockResolvedValueOnce({ cancelled: true }).mockResolvedValueOnce({ useFile: true })
      .mockResolvedValueOnce({ images: [{ uri: 'content://item/1' }, { uri: 'content://item/2' }] });
    vi.stubGlobal('fetch', async (url: string) => url.endsWith('/1') ? new Response('ok') : new Response('', { status: 404 }));
    await pick();
    expect(events).toEqual([]);
    await pick();
    await pick();
    expect(events).toEqual(['回退', '读图失败']);
  });
});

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
