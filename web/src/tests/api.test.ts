import { afterEach, describe, expect, it, vi } from 'vitest';
import { RealApi } from '../api/client';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('服务器响应与安卓首次启动', () => {
  it('本地 HTML 回退页不能被当作账本列表', async () => {
    vi.stubGlobal('fetch', async () => new Response('<html>app shell</html>', { headers: { 'content-type': 'text/html' } }));
    await expect(new RealApi().listBooks()).rejects.toThrow('简账服务器');
  });

  it('错误地址返回的 JSON 对象不能进入账本列表状态', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ status: 'ok' }));
    await expect(new RealApi().listBooks()).rejects.toThrow('账本列表');
  });

  it('正确的空账本列表可正常读取', async () => {
    vi.stubGlobal('fetch', async () => Response.json([]));
    await expect(new RealApi().listBooks()).resolves.toEqual([]);
  });

  it.each(['summary', 'records'] as const)('旧 WebView 没有 size 属性时仍发送 %s 日期筛选', async (kind) => {
    vi.spyOn(URLSearchParams.prototype, 'size', 'get').mockReturnValue(undefined as unknown as number);
    let requested = '';
    vi.stubGlobal('fetch', async (url: string) => {
      requested = url;
      return Response.json(kind === 'records' ? [] : {});
    });
    const api = new RealApi();
    if (kind === 'summary') await api.getSummary('book', '2026-12-01', '2026-12-31');
    else await api.listRecords('book', { start: '2026-12-01', end: '2026-12-31', query: '咖啡' });
    const url = new URL(requested, 'http://localhost');
    expect(url.searchParams.get('start')).toBe('2026-12-01');
    expect(url.searchParams.get('end')).toBe('2026-12-31');
    if (kind === 'records') expect(url.searchParams.get('query')).toBe('咖啡');
  });

  it('导出文件仍按二进制接收', async () => {
    vi.stubGlobal('fetch', async () => new Response('日期,金额\n2026-12-02,500.00', { headers: { 'content-type': 'text/csv' } }));
    const file = await new RealApi().download('/books/test/export?format=csv');
    expect(await file.text()).toContain('500.00');
  });
});
