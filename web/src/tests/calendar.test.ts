import { describe, expect, it } from 'vitest';
import { calendarDays, stepDay, stepMonth } from '../utils/calendar';

describe('日期选择器', () => {
  it('从星期一开始排满六周，跨年日期可选', () => {
    const january = calendarDays('2023-01');
    expect(january).toHaveLength(42);
    expect(january[0]).toBe('2022-12-26');
    expect(january[6]).toBe('2023-01-01');
    expect(january[41]).toBe('2023-02-05');
    expect(calendarDays('2024-01')[0]).toBe('2024-01-01');
  });

  it('区分闰年、世纪平年和整四百年', () => {
    for (const [year, count] of [[2023, 28], [2024, 29], [1900, 28], [2000, 29]]) {
      const february = `${year}-02`;
      expect(calendarDays(february).filter(day => day.startsWith(february))).toHaveLength(count);
    }
  });

  it('月末跨月停在目标月最后一天，年末和闰日可用方向键跨越', () => {
    expect(stepMonth('2024-01-31', 1)).toBe('2024-02-29');
    expect(stepMonth('2024-02-29', 12)).toBe('2025-02-28');
    expect(stepMonth('2025-01-31', -1)).toBe('2024-12-31');
    expect(stepDay('2024-03-01', -1)).toBe('2024-02-29');
    expect(stepDay('2025-12-30', 7)).toBe('2026-01-06');
  });

  it('四位年份边界不会越界或出现重复日期', () => {
    expect(stepMonth('0001-01-01', -12)).toBe('0001-01-01');
    expect(stepDay('9999-12-31', 1)).toBe('9999-12-31');
    const dates = calendarDays('9999-12').filter(Boolean);
    expect(new Set(dates).size).toBe(dates.length);
    expect(dates.at(-1)).toBe('9999-12-31');
  });
});
