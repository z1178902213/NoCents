import { describe, expect, it } from 'vitest';
import { partnerStatus } from '../utils/partner';

const row = (date: string, book_id = 'current') => ({ book_id, date });
const status = (...rows: ReturnType<typeof row>[]) => partnerStatus(rows, 'current', '2026-01-01');

describe('记账搭档', () => {
  it('没有当日和历史流水时不猜测间隔', () => {
    expect(status(row('2026-01-02'), row('2025-12-31', 'other'))).toBe('今天有想记的一笔吗？');
  });
  it('按本账本日期统计今天的笔数', () => {
    expect(status(row('2026-01-01'), row('2026-01-01T03:00:00'), row('2026-01-01', 'other'))).toBe('今天有 2 笔流水');
  });
  it('用最近一笔流水的日期计算跨年间隔', () => {
    expect(status(row('2025-12-31'))).toBe('最近一笔在昨天');
    expect(status(row('2025-12-25'), row('2025-12-28'), row('2025-12-15'))).toBe('最近一笔在 4 天前');
  });
});
