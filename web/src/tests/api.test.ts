import { afterEach, describe, expect, it, vi } from 'vitest';
import { RealApi } from '../api/client';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('服务器响应与安卓首次启动', () => {
  it('供应商沿用原入口，代理设置申请独立的网络页入口', async () => {
    const requests: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const endpoint = new URL(url, 'http://localhost');
      requests.push(init.method + ' ' + endpoint.pathname + endpoint.search);
      return Response.json({ url: '/magpie/launch?ticket=test' });
    });
    const api = new RealApi();
    await api.openMagpieWeb();
    await api.openMagpieWeb('network');
    expect(requests).toEqual(['POST /api/magpie/web-session', 'POST /api/magpie/web-session?target=network']);
  });

  it('识别请求保留已有图片的位置，随新图提供本地日期与可信截图日期', async () => {
    let body = new FormData();
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      body = init.body as FormData;
      return Response.json({ images: [] });
    });
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(2026, 11, 19, 0, 5));
      const file = new File(['sample'], 'Screenshot_20261218_183019.png', { type: 'image/png' });
      await new RealApi().recognize('book', [file], '咖啡', ['existing']);
      expect(JSON.parse(String(body.get('date_context')))).toEqual({
        local_day: '2026-12-19',
        image_days: [null, { day: '2026-12-18', time: '18:30', source: 'filename' }],
      });
      expect(body.get('note')).toBe('咖啡');
      expect(body.get('images')).toBe('["existing"]');
      expect(body.getAll('files')).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('本地 HTML 回退页不能被当作账本列表', async () => {
    vi.stubGlobal('fetch', async () => new Response('<html>app shell</html>', { headers: { 'content-type': 'text/html' } }));
    await expect(new RealApi().listBooks()).rejects.toThrow('智账服务器');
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

  it('旧版服务器的账本外观可本地保存，并在升级后显式同步', async () => {
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) || null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) });
    const original = { id: 'book', name: '旅行', currency: 'CNY', categories: [], tags: [], budget: '0' };
    let upgraded = false;
    let saved: object = {};
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH' && upgraded) saved = JSON.parse(String(init.body));
      const book = upgraded ? { ...original, description: '', icon: 'book', cover_image: null, ...saved } : original;
      return Response.json(init?.method === 'PATCH' ? book : [book]);
    });
    const api = new RealApi();
    api.configure('http://server-a', '');
    const appearance = { description: '周末', icon: 'travel' as const, cover_image: null };
    await expect(api.updateBook('book', appearance)).resolves.toMatchObject({ ...appearance, appearance_local: true });
    await expect(api.listBooks()).resolves.toEqual([{ ...original, ...appearance, appearance_local: true }]);
    api.configure('http://server-b', '');
    await expect(api.listBooks()).resolves.toEqual([original]);
    api.configure('http://server-a', '');
    upgraded = true;
    await expect(api.listBooks()).resolves.toEqual([{ ...original, ...appearance, appearance_local: true }]);
    await expect(api.updateBook('book', appearance)).resolves.toEqual({ ...original, ...appearance });
    expect(storage.size).toBe(0);
  });
});

it('旧服务按地址隔离账户图标，支持恢复自动匹配与黄金升级提示', async () => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) || null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  const original = { id: 'first', book_id: 'book', name: '卡' };
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) =>
    url.endsWith('/gold') ? Response.json({}, { status: 404 }) : Response.json(init?.method ? original : [original]));
  const api = new RealApi();
  api.configure('http://old', '');
  await api.updateAccount('book', 'first', { icon: 'icbc' });
  expect((await api.listAccounts('book'))[0].icon).toBe('icbc');
  api.configure('http://other', '');
  expect((await api.listAccounts('book'))[0].icon).toBeUndefined();
  api.configure('http://old', '');
  await api.updateAccount('book', 'first', { icon: '' });
  expect(storage.size).toBe(0);
  expect(await api.listGold('book')).toEqual([]);
  await expect(api.saveGold('book', { name: '黄金', grams: '5', icon: '' })).rejects.toThrow('更新智账服务');
});
