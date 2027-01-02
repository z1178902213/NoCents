import { describe, expect, it } from 'vitest';
import { hasStatementRows, preferStatement } from '../utils/statementImages';
import { historyAfterNavigation } from '../utils/mainNavigation';
import type { Route } from '../types';

describe('选图后的记账方式', () => {
  it('多图、带账单文件名或长图默认进入批量，普通单张回到原识图流程', async () => {
    const single = new File(['photo'], 'IMG_0133.jpg');
    await expect(preferStatement([single, single])).resolves.toBe(true);
    await expect(preferStatement([new File(['photo'], '我的交易明细.png')])).resolves.toBe(true);
    await expect(preferStatement([new File(['photo'], '微信账单截图.jpg')])).resolves.toBe(true);
    await expect(preferStatement([single])).resolves.toBe(false);
    expect(hasStatementRows(140, 580, new Uint8ClampedArray())).toBe(true);
  });

  it('识别亮色或暗色单屏列表的多行对齐金额，单笔详情、无规律照片与整块横幅不触发', () => {
    function screenshot(rows: number[], dark: boolean, banner = false) {
      const width = 160, height = 340;
      const image = new Uint8ClampedArray(width * height * 4).fill(dark ? 22 : 244);
      for (const y of rows) {
        for (let line = y; line < y + 6; line += 1) {
          for (let x = 27; x < 151; x += 1) {
            if (!banner && x >= 76 && x < 127) continue;
            const i = (line * width + x) * 4;
            image.fill(dark ? 243 : 17, i, i + 3);
          }
        }
      }
      return hasStatementRows(width, height, image);
    }
    expect(screenshot([72, 107, 142, 177, 212], false)).toBe(true);
    expect(screenshot([65, 97, 129, 161], true)).toBe(true);
    expect(screenshot([98, 120], false)).toBe(false);
    expect(screenshot([31, 53, 61, 111, 203], false)).toBe(false);
    expect(screenshot([72, 107, 142, 177, 212], false, true)).toBe(false);
  });
});

describe('批次返回路径', () => {
  const account: Route = { name: 'account', id: 'bank' };
  const review: Route = { name: 'batch', id: 'batch1' };
  it('从账户对账后返回账户详情，跳过已经上传的表单', () => {
    const stack = [{ route: account, scrollY: 233 }];
    expect(historyAfterNavigation(stack, { name: 'reconcile', id: 'bank' }, review, 400)).toEqual(stack);
  });
  it('从单笔改批量后返回概览，批次历史打开详情仍返回原列表', () => {
    const current: Route = { name: 'statement', id: 'picked' };
    expect(historyAfterNavigation([{ route: { name: 'recognition', id: 'task' }, scrollY: 9 }], current, review, 17)).toEqual([]);
    const list: Route = { name: 'batches' };
    expect(historyAfterNavigation([], list, review, 42)).toEqual([{ route: list, scrollY: 42 }]);
  });
});
