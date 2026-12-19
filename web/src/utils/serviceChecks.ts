import type { RealApi } from '../api/client';
import type { AiSettings } from '../types';
import { assistants, fusionIssue } from './aiModels';

export interface ServiceResult {
  ok: boolean;
  message: string;
  probes?: boolean[];
}

// One in-memory result, shared by the settings list and the AI form. Never keep
// the settings object, URL credentials, query parameters or upstream response.
let latest: { scope: string; result: ServiceResult } | null = null;
const listeners = new Set<() => void>();
export function subscribeVisionTest(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const lastVisionTest = () => latest?.result ?? null;

function testScope(server: string, settings: AiSettings) {
  const endpoint = (address: string) => {
    if (!address) return '';
    try {
      const url = new URL(address);
      return url.origin + url.pathname;
    } catch { return ''; }
  };
  const target = settings.ai_provider === 'direct' ? settings.ai_base_url : settings.magpie_url;
  return JSON.stringify([endpoint(server), settings.ai_provider, endpoint(target), settings.ai_model,
    settings.ai_key_set, settings.magpie_bundled, settings.magpie_workbuddy_agent, assistants(settings)]);
}

function safeTestMessage({ ok, message, probes }: ServiceResult, settings: AiSettings) {
  if (Array.isArray(probes) && probes.length > 1 && probes.length === assistants(settings).length + 1 &&
      probes.every(flag => typeof flag === 'boolean') && probes.every(Boolean) === ok) {
    const failed = probes.flatMap((passed, i) => passed ? [] : [i === 0 ? '主模型' : `辅助模型 ${i}`]);
    const summary = `${probes.length - failed.length}/${probes.length} 个模型通过`;
    return failed.length ? `${summary}，${failed.join('、')}未通过` : summary;
  }
  if (ok) return '已通过图片测试';
  const code = message.match(/HTTP\s+([45]\d\d)\b/i)?.[1];
  if (code) return `识别接口返回 HTTP ${code}` + (['401', '403'].includes(code) ? '，请检查授权' : '');
  if (/输出额度|截断/.test(message)) return '模型用尽输出额度，请调整模型设置';
  if (/测试图|视觉能力|无法读取图片/.test(message)) return '模型未能读对测试图，请核对型号';
  if (/授权|密钥/.test(message)) return '请检查服务授权和密钥';
  if (/连接|超时|timeout|网络/i.test(message)) return '识别服务连接失败，请检查网络';
  if (/JSON|响应/.test(message)) return '模型返回格式异常，请检查型号';
  return '图片测试失败，请检查所选模型';
}

export function clearVisionTest() {
  if (!latest) return;
  latest = null;
  listeners.forEach(listener => listener());
}

export function restoreVisionTest(server: string, settings: AiSettings) {
  if (latest && latest.scope !== testScope(server, settings)) clearVisionTest();
  return lastVisionTest();
}

export function rememberVisionTest(server: string, settings: AiSettings, response: ServiceResult) {
  const result = { ok: response.ok, message: safeTestMessage(response, settings) };
  latest = { scope: testScope(server, settings), result };
  listeners.forEach(listener => listener());
  return result;
}

export function connectionChanged(current: AiSettings, saved: AiSettings, clearKey: boolean) {
  if (current.ai_provider !== saved.ai_provider) return true;
  if (current.ai_provider === 'magpie' && current.magpie_bundled) return false;
  if (clearKey || current.ai_api_key) return true;
  return current.ai_provider === 'direct'
    ? current.ai_base_url.trim() !== saved.ai_base_url
    : current.magpie_url.trim() !== saved.magpie_url || Boolean(current.magpie_admin_key);
}

export function visionBlock(current: AiSettings, saved: AiSettings, clearKey: boolean) {
  const issue = fusionIssue(current.ai_model, assistants(current));
  if (issue) return issue;
  if (!current.ai_model.trim()) return '请先选择或输入型号';
  if (connectionChanged(current, saved, clearKey) || current.ai_model.trim() !== saved.ai_model ||
    JSON.stringify(assistants(current)) !== JSON.stringify(assistants(saved)) ||
    (current.magpie_workbuddy_agent?.trim() || '') !== (saved.magpie_workbuddy_agent || '')) return '请先保存 AI 设置';
  return '';
}

export async function checkLedger(api: Pick<RealApi, 'health' | 'listBooks'>): Promise<ServiceResult> {
  try {
    const health = await api.health();
    if (health.status !== 'ok') return { ok: false, message: '账本服务异常，请检查服务器地址' };
    await api.listBooks();
    return { ok: true, message: `账本可访问 · 服务版本 ${health.version}` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '连接失败，请检查地址和访问密钥' };
  }
}

// The server probes its saved model. Never replace it as a side effect of testing.
export async function checkVision(api: Pick<RealApi, 'testAi'>, current: AiSettings, saved: AiSettings, clearKey: boolean): Promise<ServiceResult> {
  const block = visionBlock(current, saved, clearKey);
  if (block) return { ok: false, message: block };
  try {
    const { ok, message, probes } = await api.testAi(true);
    return { ok, message, ...(probes ? { probes } : {}) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '图片测试失败，请检查所选模型' };
  }
}
