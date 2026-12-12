import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RealApi } from '../api/client';
import { clearImageCache, getImageCacheSize } from '../api/imageCache';
import { listPendingRecognitions, savePendingRecognition } from '../api/offline';

const src = '/api/files/book/receipt.jpg';
const response = () => new Response('jpeg', { headers: { 'Content-Type': 'image/jpeg' } });

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await clearImageCache();
});

describe('本地凭证缓存', () => {
  it('并发共享请求及预览，退出视图后释放 URL，重建客户端仍可离线读取', async () => {
    const fetchImage = vi.fn(async () => response());
    vi.stubGlobal('fetch', fetchImage);
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const api = new RealApi();
    const [first, second] = await Promise.all([api.openImage(src), api.openImage(src)]);
    expect(first.url).toBe(second.url);
    first.release();
    expect(revoke).not.toHaveBeenCalled();
    second.release();
    expect(revoke).toHaveBeenCalledWith(first.url);
    expect(await getImageCacheSize()).toBe(4);
    fetchImage.mockRejectedValue(new Error('offline'));
    const reopened = await new RealApi().openImage(src, true);
    expect(reopened.url).not.toBe(first.url);
    reopened.release();
    expect(fetchImage).toHaveBeenCalledTimes(1);
  });

  it('按服务器、密钥和账本隔离，不向外部地址或本机草稿发送请求', async () => {
    const fetchImage = vi.fn(async () => response());
    vi.stubGlobal('fetch', fetchImage);
    const api = new RealApi();
    api.configure('https://example.test', 'a');
    for (const source of ['blob:test', 'data:image/webp;base64,a', '/demo/coffee.jpg', 'https://other.test/a.jpg']) {
      const handle = await api.openImage(source);
      expect(handle.url).toBe(source);
      handle.release();
    }
    for (const [host, key, path] of [
      ['one', 'a', src], ['two', 'a', src], ['one', 'b', src], ['one', 'a', src.replace('/book/', '/other/')],
      ['one', 'a', src],
    ]) {
      api.configure('https://' + host, key);
      (await api.openImage(path)).release();
    }
    expect(fetchImage).toHaveBeenCalledTimes(4);
    expect(fetchImage).toHaveBeenCalledWith('https://one' + src, expect.objectContaining({ headers: { 'X-Access-Key': 'b' } }));
    expect(await getImageCacheSize()).toBe(16);
  });

  it('清除不会删除待上传草稿，清除前发出的下载也不能回填', async () => {
    const api = new RealApi();
    await savePendingRecognition({ id: 'draft', bookId: 'b', files: [{ name: '1.jpg', type: 'image/jpeg', blob: new Blob(['draft']) }],
      existingImages: [], note: '', createdAt: '2026-12-01' });
    let finish!: (response: Response) => void;
    const fetchImage = vi.fn(async () => response())
      .mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
    vi.stubGlobal('fetch', fetchImage);
    const pending = api.openImage(src);
    await vi.waitFor(() => expect(fetchImage).toHaveBeenCalledOnce());
    await clearImageCache();
    finish(response());
    (await pending).release();
    expect(await getImageCacheSize()).toBe(0);
    (await api.openImage(src)).release();
    expect(fetchImage).toHaveBeenCalledTimes(2);
    await clearImageCache();
    expect(await getImageCacheSize()).toBe(0);
    expect((await listPendingRecognitions('b'))[0].files[0].blob.size).toBe(5);
  });

  it('不缓存错误响应，解码失败时可以重新下载', async () => {
    const api = new RealApi();
    const fetchImage = vi.fn(async () => response())
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response('html', { headers: { 'Content-Type': 'text/html' } }));
    vi.stubGlobal('fetch', fetchImage);
    await expect(api.openImage(src)).rejects.toThrow();
    await expect(api.openImage(src)).rejects.toThrow();
    const broken = await api.openImage(src);
    broken.invalidate();
    broken.release();
    (await api.openImage(src)).release();
    expect(fetchImage).toHaveBeenCalledTimes(4);
  });

  it('局域网 HTTP 没有 Web Crypto 时仍可复用同一份缓存', async () => {
    const fetchImage = vi.fn(async () => response());
    vi.stubGlobal('fetch', fetchImage);
    (await new RealApi().openImage(src)).release();
    vi.stubGlobal('crypto', {});
    (await new RealApi().openImage(src)).release();
    expect(fetchImage).toHaveBeenCalledOnce();
  });

  it('清除前发出的上传完成后不能回填缓存', async () => {
    let finish!: (response: Response) => void;
    const fetchImage = vi.fn(async () => response())
      .mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
    vi.stubGlobal('fetch', fetchImage);
    const api = new RealApi();
    const pending = api.upload('book', [new File(['photo'], 'receipt.jpg')]);
    await clearImageCache();
    finish(Response.json({ images: [src] }));
    await pending;
    (await api.openImage(src)).release();
    expect(fetchImage).toHaveBeenCalledTimes(2);
    expect(await getImageCacheSize()).toBe(4);
  });

  it('追加识别只缓存新上传的图片，保留原图顺序', async () => {
    const api = new RealApi();
    const existing = '/api/files/book/old.jpg';
    const fetchImage = vi.fn(async () => Response.json({ images: [existing, src] }));
    vi.stubGlobal('fetch', fetchImage);
    await api.recognize('book', [new File(['photo'], 'receipt.jpg', { type: 'image/jpeg' })], '', [existing]);
    const image = await api.openImage(src);
    image.release();
    expect(fetchImage).toHaveBeenCalledOnce();
    expect(await getImageCacheSize()).toBe(5);
  });
});
