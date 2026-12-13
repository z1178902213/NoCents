import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatStyle, loadCompanion, tones } from '../utils/companionPrefs';
import { openings, partnerLine } from '../utils/partnerLine';
import type { Tone } from '../utils/companionAdvice';

const personalities = Object.keys(tones) as Tone[];
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('搭档台词', () => {
  it('六种性格各有一百句，适合短气泡，没有跨性格重复', () => {
    expect(Object.values(tones)).toEqual(['温柔', '严格', '傲娇', '腹黑', '元气', '高冷']);
    const all = personalities.flatMap(t => [...openings[t]]);
    expect(all.every(text => text.length >= 5 && text.length <= 20)).toBe(true);
    expect(new Set(all.map(text => text.replace(/\p{P}/gu, ''))).size).toBe(600);
  });

  it.each(personalities)('%s 连续两轮无重复，穿插四类话题，跨轮避免最近十二句', tone => {
    const cycle = () => Array.from({ length: 100 }, (_, i) => partnerLine(i % 2 ? 'hello' : 'unfold', tone));
    const first = cycle();
    const second = cycle();
    const source: readonly string[] = openings[tone];
    for (const lines of [first, second]) {
      expect(new Set(lines)).toEqual(new Set(source));
      for (let i = 0; i < 100; i += 4) {
        expect(new Set(lines.slice(i, i + 4).map(x => Math.floor(source.indexOf(x) / 25))).size).toBe(4);
      }
    }
    expect(second.slice(0, 12).every(x => !first.slice(-12).includes(x))).toBe(true);
    const receipts = Array.from({ length: 10 }, () => partnerLine('saved', tone));
    expect(new Set(receipts).size).toBe(10);
    expect(receipts.some(x => source.includes(x))).toBe(false);
  });

  it('重开后续上进度，不受写入确认和其他性格影响，离线可用', async () => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k), setItem: (k: string, v: string) => data.set(k, v) });
    vi.stubGlobal('fetch', vi.fn());
    vi.spyOn(Math, 'random').mockReturnValue(.3);
    vi.resetModules();
    const first = await import('../utils/partnerLine');
    const lines = Array.from({ length: 30 }, () => first.partnerLine('unfold', 'tease'));
    first.partnerLine('saved', 'tease');
    first.partnerLine('unfold', 'cool');
    vi.resetModules();
    const second = await import('../utils/partnerLine');
    lines.push(...Array.from({ length: 70 }, () => second.partnerLine('unfold', 'tease')));
    expect(new Set(lines).size).toBe(100);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('旧版恋人陪伴映射到温柔，保留称呼与自定义内容', () => {
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ tone: 'warm', nickname: '小明', instructions: '自然些' }) });
    expect(loadCompanion()).toMatchObject({ tone: 'gentle', nickname: '小明', instructions: '自然些' });
  });

  it.each(personalities)('%s 的可选 AI 对话兼容已有服务，保留原始偏好', tone => {
    const style = chatStyle({ tone, instructions: '自然些' });
    expect(['gentle', 'tease', 'strict', 'warm']).toContain(style.tone);
    expect(style.instructions).toContain(tones[tone]);
    const full = '字'.repeat(1500);
    expect(chatStyle({ tone, instructions: full }).instructions).toBe(full);
  });
});
