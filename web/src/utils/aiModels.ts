import type { AiSettings } from '../types';
import type { TreeOption } from './taxonomyTree';

const names = new Map([
  ['workbuddy', 'WorkBuddy'], ['workbuddy-ai', 'WorkBuddy AI'],
  ['codex', 'ChatGPT（Codex）'], ['chatgpt', 'ChatGPT'], ['openai', 'OpenAI'],
  ['claude', 'Claude'], ['gemini', 'Gemini'], ['copilot', 'GitHub Copilot'],
  ['group', '路由组'], ['auto', '自动路由'],
]);

function providerId(model: string) {
  const slash = model.indexOf('/');
  return slash > 0 ? model.slice(0, slash) : '';
}

function isRoute(model: string) {
  const id = providerId(model);
  return id === 'group' || id === 'auto';
}

export function modelCountLabel(models: string[], magpie: boolean) {
  const routes = magpie ? models.filter(isRoute).length : 0;
  return routes ? `${models.length - routes} 个型号 · ${routes} 条路由` : `已读取 ${models.length} 个型号`;
}

export function providerCounts(models: string[]) {
  const counts = new Map<string, number>();
  for (const model of new Set(models)) {
    const id = providerId(model);
    if (id && !isRoute(model)) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return Array.from(counts, ([id, count]) => ({ id, name: names.get(id) ?? id, count }));
}

export function modelOptions(models: string[], selected: string, used: string[], grouped: boolean): TreeOption[] {
  const ids = new Set(models);
  const excluded = new Set(used.map(id => id.trim()));
  const options: TreeOption[] = [];
  const routes: TreeOption[] = [];
  if (selected && !ids.has(selected)) options.push({ value: 'model:' + selected, label: selected });
  for (const model of ids) {
    if (model !== selected && excluded.has(model)) continue;
    const id = grouped && providerId(model);
    const value = 'model:' + model;
    const list = grouped && isRoute(model) ? routes : options;
    list.push({ value, label: model, trail: id ? [
      { key: 'provider:' + id, title: names.get(id) ?? id },
      { key: value, title: model.slice(id.length + 1) },
    ] : undefined });
  }
  options.push(...routes, { value: 'custom', label: '手动输入型号…' });
  return options;
}

export function assistants(settings: AiSettings) {
  return settings.ai_provider === 'magpie' ? (settings.ai_fusion_models ?? []).map(id => id.trim()) : [];
}

export function fusionIssue(primary: string, others: string[]) {
  if (!others.length) return '';
  if (others.length > 2) return '最多选择两个辅助模型';
  if (!primary.trim()) return '请选择主模型';
  if (others.some(id => !id.trim())) return '请选择辅助模型';
  if (new Set([primary, ...others].map(id => id.trim())).size !== others.length + 1) return '模型不能重复，请换一个型号';
  return '';
}
