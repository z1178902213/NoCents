import { afterEach, describe, expect, it, vi } from 'vitest';
import { RealApi } from '../api/client';
import type { AiSettings } from '../types';
import {
  checkLedger, checkVision, connectionChanged, visionBlock,
  clearVisionTest, lastVisionTest, rememberVisionTest, restoreVisionTest,
} from '../utils/serviceChecks';

const saved: AiSettings = {
  ai_provider: 'direct', ai_model: 'chosen-by-hand', ai_base_url: 'https://model.invalid/v1',
  ai_key_set: true, ai_api_key: '', magpie_url: '', magpie_workbuddy_agent: '',
};

afterEach(() => vi.unstubAllGlobals());

describe('账本、模型列表、图片能力分别检查', () => {
  it('连接检查只读健康状态和账本，权限失败时不能提示连接成功', async () => {
    const requests: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      requests.push(`${init.method || 'GET'} ${url}`);
      return url.endsWith('/health') ? Response.json({ status: 'ok', version: 'test' })
        : Response.json({ detail: '访问密钥错误' }, { status: 401 });
    });
    await expect(checkLedger(new RealApi())).resolves.toEqual({ ok: false, message: '访问密钥错误' });
    expect(requests).toEqual(['GET /api/health', 'GET /api/books']);
  });

  it('已保存的手动型号可单独测试图片，不要求刷新模型，也不写设置', async () => {
    const requests: unknown[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      requests.push([url, init.method, JSON.parse(String(init.body))]);
      return Response.json({ ok: false, message: '模型无法读取图片' });
    });
    await expect(checkVision(new RealApi(), saved, saved, false)).resolves.toEqual({ ok: false, message: '模型无法读取图片' });
    expect(requests).toEqual([['/api/ai/test', 'POST', { vision: true }]]);
  });

  it('更改提供方、密钥、型号或代理后不能用旧设置测试，不产生网络请求', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    for (const patch of [
      { ai_provider: 'magpie' as const }, { ai_api_key: 'changed' }, { ai_base_url: 'https://other.invalid' },
      { ai_model: 'other' }, { magpie_workbuddy_agent: 'other' },
    ]) {
      const result = await checkVision(new RealApi(), { ...saved, ...patch }, saved, false);
      expect(result.ok).toBe(false);
      expect(result.message).toContain('保存');
    }
    expect(visionBlock(saved, saved, true)).toContain('保存');
    expect(visionBlock({ ...saved, ai_model: '' }, saved, false)).toContain('型号');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('只改型号保留同一服务的列表，切换网关或清除密钥才重置', () => {
    expect(connectionChanged({ ...saved, ai_model: 'next' }, saved, false)).toBe(false);
    expect(connectionChanged(saved, saved, true)).toBe(true);
    const magpie: AiSettings = { ...saved, ai_provider: 'magpie', magpie_url: 'https://gateway.invalid' };
    expect(connectionChanged({ ...magpie, magpie_url: '' }, magpie, false)).toBe(true);
    expect(connectionChanged({ ...magpie, magpie_admin_key: 'changed' }, magpie, false)).toBe(true);
  });
});

describe('会话中的图片测试结果', () => {
  afterEach(() => clearVisionTest());
  it('只修改辅助模型顺序也必须保存后重测，不清空供应商列表', async () => {
    const before: AiSettings = { ...saved, ai_provider: 'magpie', ai_fusion_models: ['a', 'b'] };
    const after = { ...before, ai_fusion_models: ['b', 'a'] };
    const testAi = vi.fn();
    expect(connectionChanged(after, before, false)).toBe(false);
    expect((await checkVision({ testAi }, after, before, false)).message).toContain('保存');
    expect(testAi).not.toHaveBeenCalled();
    rememberVisionTest('', before, { ok: true, message: '通过' });
    expect(restoreVisionTest('', after)).toBeNull();
    expect(visionBlock({ ...before, ai_fusion_models: ['a', 'a'] }, before, false)).toContain('重复');
  });
  it('组合测试逐项提示未通过的模型，隐藏任意上游原文', async () => {
    const group: AiSettings = { ...saved, ai_provider: 'magpie', ai_fusion_models: ['a', 'b'] };
    const result = await checkVision({
      testAi: async () => ({ ok: false, message: 'private-example', probes: [true, false, true] }),
    }, group, group, false);
    const failure = rememberVisionTest('', group, result);
    expect(failure.message).toContain('辅助模型 1');
    expect(failure.message).toContain('2/3');
    expect(JSON.stringify(lastVisionTest())).not.toContain('private-example');
    expect(rememberVisionTest('', group, { ok: true, message: '', probes: [true, true, true] }).message).toContain('3/3');
  });
  it('重新打开相同连接和型号可复核失败类别，不能保存上游原文或敏感内容', () => {
    const failure = { ok: false, message: '识别接口返回 HTTP 401，token=private-example' };
    rememberVisionTest('https://books.invalid', saved, failure);
    expect(restoreVisionTest('https://books.invalid', { ...saved })).toEqual({
      ok: false, message: '识别接口返回 HTTP 401，请检查授权',
    });
    expect(JSON.stringify(lastVisionTest())).not.toContain('private-example');
    rememberVisionTest('', saved, { ok: false, message: 'private-example' });
    expect(lastVisionTest()?.message).toBe('图片测试失败，请检查所选模型');
  });

  it('推理超限和读图失败有不同提示，重新测试会覆盖结果', () => {
    rememberVisionTest('', saved, { ok: false, message: '模型推理耗尽了输出额度，请减少图片数量后重试' });
    expect(lastVisionTest()?.message).toContain('输出额度');
    rememberVisionTest('', saved, { ok: false, message: '模型读错测试图数字，视觉能力未验证' });
    expect(lastVisionTest()?.message).toContain('测试图');
    rememberVisionTest('', saved, { ok: true, message: 'private-example' });
    expect(lastVisionTest()).toEqual({ ok: true, message: '已通过图片测试' });
    clearVisionTest();
    expect(lastVisionTest()).toBeNull();
  });

  it('更换服务器、型号、端点或提供方会丢弃旧结果，切回也不会恢复', () => {
    const server = 'https://books.invalid';
    for (const patch of [
      { ai_model: 'other' }, { ai_provider: 'magpie' as const }, { ai_base_url: 'https://model.invalid/v2' },
    ]) {
      rememberVisionTest(server, saved, { ok: true, message: '通过' });
      expect(restoreVisionTest(server, { ...saved, ...patch })).toBeNull();
      expect(restoreVisionTest(server, saved)).toBeNull();
    }
    rememberVisionTest(server, saved, { ok: true, message: '通过' });
    expect(restoreVisionTest('https://other.invalid', saved)).toBeNull();
    expect(lastVisionTest()).toBeNull();
  });
});
