import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listPendingRecognitions, pendingFiles, savePendingRecognition } from '../api/offline';
import { receiptDateContext } from '../utils/receiptDates';

const file = (name: string, lastModified = 0) => new File(['test'], name, { lastModified, type: 'image/png' });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 19, 0, 1));
});
afterEach(() => { vi.useRealTimers(); });

describe('原图日期', () => {
  it('只采信可校验的截图文件名，普通文件仅把原修改时间作为弱线索', () => {
    const files = [
      file('截屏2024-02-29 00.07.20.png'),
      file('Screenshot_2026-12-16-15-09-18-31.png', new Date(2026, 11, 17).getTime()),
      file('Screenshot_20260230000000.png'),
      file('Screenshot_20270302_181715.png'),
      file('invoice_20261110.png', new Date(2026, 11, 18, 0, 5).getTime()),
      file('Screenshot_20261217883.png'),
      file('downloaded.png', Date.now()),
    ];
    expect(receiptDateContext(files).image_days).toEqual([
      { day: '2024-02-29', time: '00:07', source: 'filename' }, { day: '2026-12-16', time: '15:09', source: 'filename' },
      null, null, { day: '2026-12-18', source: 'modified' }, null, null,
    ]);
  });

  it('文件名只取完整有效的时分秒，修改时间即使精确到秒也不推断交易时间', () => {
    expect(receiptDateContext([
      file('IMG_20261217090205.jpg'),
      file('截图2026-12-17_246003.png'),
      file('Screenshot_20261217_120099.png'),
      file('IMG_20261217_1234567.jpg'),
      file('download.png', new Date(2026, 11, 17, 8, 30).getTime()),
    ]).image_days).toEqual([
      { day: '2026-12-17', time: '09:02', source: 'filename' },
      { day: '2026-12-17', source: 'filename' },
      { day: '2026-12-17', source: 'filename' },
      { day: '2026-12-17', source: 'filename' },
      { day: '2026-12-17', source: 'modified' },
    ]);
  });

  it('追加图片时按已有图片地址配对，重排或缺图时不误用其他图片的日期', () => {
    const context = receiptDateContext([file('Screenshot_20261219_000000.png')], ['b', 'other', 'a'], {
      id: 'uploaded', images: ['a', 'b'], created_at: '2026-12-16T16:02:00Z',
      date_context: { local_day: '2026-12-17', image_days: [{ day: '2026-12-15', time: '22:33', source: 'exif' }, null] },
    });
    expect(context).toEqual({
      local_day: '2026-12-17',
      image_days: [null, null, { day: '2026-12-15', time: '22:33', source: 'exif' },
        { day: '2026-12-19', time: '00:00', source: 'filename' }],
    });
  });

  it('离线草稿跨日重传保留既有图、待上传照片和空值的位置，只计算新增图片日期', async () => {
    await savePendingRecognition({
      id: 'local-old', bookId: 'offline-test', note: '', existingImages: ['uploaded'],
      createdAt: '2026-12-17T10:00:00Z',
      dateContext: { local_day: '2026-12-17', image_days: [
        { day: '2026-12-11', time: '00:01', source: 'media' }, { day: '2026-12-14', time: '23:59', source: 'exif' }, null,
      ] },
      files: ['a', 'b'].map(name => ({ name, type: 'image/png', blob: file(name) })),
    });
    const [draft] = await listPendingRecognitions('offline-test');
    const context = receiptDateContext([...pendingFiles(draft), file('Screenshot_20261218.png')], draft.existingImages, {
      id: draft.id, images: draft.existingImages, created_at: draft.createdAt, date_context: draft.dateContext,
    });
    expect(context).toEqual({
      local_day: '2026-12-17',
      image_days: [
        { day: '2026-12-11', time: '00:01', source: 'media' }, { day: '2026-12-14', time: '23:59', source: 'exif' }, null,
        { day: '2026-12-18', source: 'filename' },
      ],
    });
  });

  it('旧草稿没有日期快照时保留创建日，重建文件的时间不参与推断', () => {
    const draft = {
      id: 'local-old', bookId: 'book', note: '', existingImages: [], createdAt: new Date(2026, 11, 17, 0, 30).toISOString(),
      files: [{ name: '分享图片-1.jpg', type: 'image/jpeg', blob: new Blob(['data']) }],
    };
    const files = pendingFiles(draft);
    vi.setSystemTime(new Date(2026, 11, 20));
    expect(receiptDateContext(files, [], { id: draft.id, images: [], created_at: draft.createdAt }))
      .toEqual({ local_day: '2026-12-17', image_days: [null] });
  });
});
