import { describe, expect, it } from 'vitest';
import type { Route } from '../types';
import { historyAfterNavigation } from '../utils/mainNavigation';

const home: Route = { name: 'home' };
const review: Route = { name: 'recognition', id: 'task-1' };
const records: Route = { name: 'records' };
const earlier = [{ route: home, scrollY: 100 }, { route: records, scrollY: 222 }];

describe('图片记账的返回路径', () => {
  it('从次级页面分享图片并再次追加后，返回不再经过旧任务', () => {
    const first = historyAfterNavigation(earlier, { name: 'settings' }, review, 77);
    const retry = historyAfterNavigation(first, review, { name: 'recognition', id: 'task-2' }, 37);
    expect(retry).toEqual([]); // goBack falls back to the overview.
  });
  it('从已处理任务查看流水后直接退回概览', () => {
    expect(historyAfterNavigation(earlier, review, records, 20)).toEqual([]);
  });
  it('查看旧账详情仍能退回正在核对的任务，成功入账后清空历史', () => {
    const detail: Route = { name: 'record', id: 'old' };
    const history = historyAfterNavigation([], review, detail, 290);
    expect(history.at(-1)).toEqual({ route: review, scrollY: 290 });
    expect(historyAfterNavigation(history, review, home, 3)).toEqual([]);
  });
  it('概览主动进入全部流水仍可返回，保留滚动位置', () => {
    expect(historyAfterNavigation([], home, records, 315)).toEqual([{ route: home, scrollY: 315 }]);
  });
});
