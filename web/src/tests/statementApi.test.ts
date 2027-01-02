import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStatementApi, type Batch } from '../api/statements';

const sample: Batch = {
  id: 'result', book_id: 'book', mode: 'batch', status: 'ready',
  created_at: '2027-01-01', updated_at: '2027-01-01', progress: 100, message: '', files: ['list.csv'],
  pending: 0, applied: 0, revision: 3, options: { mode: 'batch' }, warnings: [],
  entries: [], mappings: [], changes: [], can_undo: false,
};
afterEach(() => vi.unstubAllGlobals());

describe('账单批次接口', () => {
  it('复用访问认证，上传多文件与日期线索，不传本机密码或多余字段', async () => {
    let upload!: FormData;
    let key = '', path = '';
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      key = new Headers(init.headers).get('X-Access-Key') || '';
      path = url;
      upload = init.body as FormData;
      return Response.json(sample);
    });
    const api = createStatementApi('https://test.invalid/api', 'sample-key', 'book');
    const opts = { mode: 'batch' as const, note: '一月', password: 'no', extra: true };
    await api.create([new File(['data'], 'list.csv'), new File(['data'], 'image.png')], opts);
    expect(key).toBe('sample-key');
    expect(path).toBe('https://test.invalid/api/books/book/batches');
    expect(upload.getAll('files').map(file => (file as File).name)).toEqual(['list.csv', 'image.png']);
    expect(JSON.parse(String(upload.get('options')))).toEqual({
      mode: 'batch', note: '一月', date_context: { local_day: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), image_days: [null, null] },
    });
  });

  it('试算、提交与撤销使用读取时的修订号，重试仅传改动选项', async () => {
    const requests: unknown[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      requests.push([init.method, url, init.body && JSON.parse(String(init.body))]);
      return Response.json(init.method === 'DELETE' ? { ok: true } : sample);
    });
    const api = createStatementApi('', '', 'book');
    const choices = [{ id: 'one', action: 'link' as const, target_id: 'record' }];
    await api.preview(sample, choices);
    await api.commit(sample, choices);
    await api.retry(sample.id, { opening: '100.01' });
    await api.adjust(sample, 'adjustment', '核对余额');
    await api.undo(sample);
    await expect(api.remove(sample.id)).resolves.toBeUndefined();
    expect(requests).toEqual([
      ['POST', '/api/books/book/batches/result/preview', { revision: 3, decisions: choices }],
      ['POST', '/api/books/book/batches/result/commit', { revision: 3, decisions: choices }],
      ['POST', '/api/books/book/batches/result/retry', { opening: '100.01' }],
      ['POST', '/api/books/book/batches/result/adjust', { revision: 3, type: 'adjustment', reason: '核对余额' }],
      ['POST', '/api/books/book/batches/result/undo', { revision: 3 }],
      ['DELETE', '/api/books/book/batches/result', undefined],
    ]);
  });

  it('不展示其他账本的批次或其他批次的响应，旧服务明确提示升级', async () => {
    const api = createStatementApi('', '', 'book');
    const other = { ...sample, book_id: 'another' };
    vi.stubGlobal('fetch', async () => Response.json([sample, other]));
    expect((await api.list()).map(item => item.book_id)).toEqual(['book']);
    vi.stubGlobal('fetch', async () => Response.json(other));
    await expect(api.get('result')).rejects.toThrow('账本');
    vi.stubGlobal('fetch', async () => Response.json(sample));
    await expect(api.get('not-result')).rejects.toThrow('批次');
    vi.stubGlobal('fetch', async () => Response.json({}, { status: 404 }));
    await expect(api.list()).rejects.toThrow('更新');
  });
});
