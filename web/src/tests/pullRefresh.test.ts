import { describe, expect, it, vi } from 'vitest';
import type { BusinessApi } from '../api/client';
import { readMainData } from '../api/mainRefresh';
import type { AccountRecord } from '../types';
import { todayISO } from '../utils/date';
import { canPull, pullDirection, pullDistance, refreshThreshold } from '../utils/pullRefresh';

describe('主页面下拉刷新', () => {
  it('下拉前保留轻触、横滑、斜滑和原生上滑', () => {
    expect(pullDirection(5, 9)).toBe('pending');
    expect(pullDirection(40, 15)).toBe('scroll');
    expect(pullDirection(-40, 43)).toBe('scroll');
    expect(pullDirection(1, -120)).toBe('scroll');
    expect(pullDirection(-3, 18)).toBe('pull');
  });

  it('顶部可以从空白处下拉，非顶部或受保护的控件不接管', () => {
    const panel = { contains: () => true, closest: () => null, scrollTop: 0 } as unknown as HTMLElement;
    expect(canPull(panel, panel)).toBe(true);
    panel.scrollTop = 1;
    expect(canPull(panel, panel)).toBe(false);
    panel.scrollTop = 0;
    const chart = { closest: (selector: string) => selector.includes('[role="slider"]') ? panel : null } as Element;
    expect(canPull(chart, panel)).toBe(true);
    const child = { parentElement: panel, scrollTop: 0, scrollWidth: 500, clientWidth: 100, closest: (selector: string) =>
      selector.includes('select') || selector.includes('[data-no-page-swipe]') ? panel : null } as unknown as HTMLElement;
    expect(canPull(child, panel)).toBe(true);
    vi.stubGlobal('getComputedStyle', () => ({ overflowY: 'auto' }));
    try {
      child.scrollTop = 20;
      expect(canPull(child, panel)).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(canPull({ closest: () => panel } as unknown as Element, panel)).toBe(false);
  });

  it('指示器随手下拉，达到阈值后逐渐增加阻力', () => {
    expect(pullDistance(-50)).toBe(0);
    expect(pullDistance(refreshThreshold / 2)).toBe(30);
    expect(pullDistance(refreshThreshold)).toBe(60);
    expect(pullDistance(10000)).toBeLessThanOrEqual(84);
  });
});

function dataSource(books = [{ id: 'a' }, { id: 'b' }]) {
  const rows = async () => [{ book_id: 'b' }, { book_id: 'other' }];
  return {
    listBooks: vi.fn(async () => books),
    listGold: vi.fn(rows), listAccounts: vi.fn(rows), listRecords: vi.fn(rows), listTasks: vi.fn(rows),
    getSummary: vi.fn(async () => ({ count: 1 })),
  } as unknown as BusinessApi;
}

describe('刷新数据', () => {
  it('使用当前账本和统计时段，过滤来自其他账本的数据', async () => {
    const api = dataSource();
    const query = { start: '2026-04-01', end: '2026-06-30' };
    const { signal } = new AbortController();
    const next = await readMainData(api, 'b', query, signal);
    expect(next?.book?.id).toBe('b');
    expect(next?.summary?.value.count).toBe(1);
    expect(api.listBooks).toHaveBeenCalledWith(signal);
    expect(api.getSummary).toHaveBeenCalledWith('b', query.start, query.end, signal);
    expect(api.listRecords).toHaveBeenCalledWith('b', undefined, signal);
    for (const list of [api.listAccounts, api.listTasks]) expect(list).toHaveBeenCalledWith('b', signal);
    for (const rows of Object.values(next!.data!)) expect(rows).toEqual([{ book_id: 'b' }]);
  });

  it('全部时段按本次返回的最早流水更新起始日，只请求一次汇总', async () => {
    const api = dataSource();
    vi.mocked(api.listRecords).mockResolvedValue([
      { book_id: 'a', date: '2010-04-10' }, { book_id: 'b', date: '2023-01-07' },
      { book_id: 'b', date: '2020-03-01' },
    ] as AccountRecord[]);
    const next = await readMainData(api, 'b', { start: '2023-01-07', end: todayISO(), fromBookStart: true });
    expect(api.getSummary).toHaveBeenCalledOnce();
    expect(api.getSummary).toHaveBeenCalledWith('b', '2020-03-01', todayISO(), undefined);
    expect(next?.summary?.start).toBe('2020-03-01');
  });

  it('断线重连时可恢复首个账本，空账本列表不请求流水，取消会阻止后续请求', async () => {
    const api = dataSource();
    expect((await readMainData(api, ''))?.book?.id).toBe('a');
    expect(api.getSummary).not.toHaveBeenCalled();
    const controller = new AbortController();
    controller.abort();
    expect(await readMainData(api, 'b', undefined, controller.signal)).toBeUndefined();
    expect(api.listRecords).toHaveBeenCalledOnce();
    const empty = dataSource([]);
    expect((await readMainData(empty, ''))?.book).toBeNull();
    expect(empty.listRecords).not.toHaveBeenCalled();
  });

  it('统计请求失败时不交付部分数据', async () => {
    const api = dataSource();
    vi.mocked(api.getSummary).mockRejectedValue(new Error('统计读取失败'));
    await expect(readMainData(api, 'b', {})).rejects.toThrow('统计读取失败');
  });
});
