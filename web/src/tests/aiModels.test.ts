import { describe, expect, it } from 'vitest';
import { choiceMatches } from '../utils/choiceMatches';
import { fusionIssue, modelCountLabel, modelOptions, providerCounts } from '../utils/aiModels';
import { buildBranches } from '../utils/taxonomyTree';

describe('Magpie 供应商与模型', () => {
  const models = ['workbuddy/fast', 'group/router', 'auto/fast', 'codex/gpt', 'workbuddy/fast',
    'workbuddy/nested/vision', 'local'];
  it('按真实供应商去重计数，内置路由和裸型号不冒充供应商', () => {
    expect(providerCounts(models)).toEqual([
      { id: 'workbuddy', name: 'WorkBuddy', count: 2 },
      { id: 'codex', name: 'ChatGPT（Codex）', count: 1 },
    ]);
  });
  it('Magpie 分开标示路由与普通型号，单一供应商排在别名前', () => {
    const catalog = ['auto/pick', 'group/router', 'workbuddy/fast'];
    expect(modelCountLabel(catalog, true)).toBe('1 个型号 · 2 条路由');
    expect(modelCountLabel(catalog, false)).toBe('已读取 3 个型号');
    expect(modelOptions(catalog, '', [], true)[0].trail?.[0].title).toBe('WorkBuddy');
  });
  it('主辅模型使用完整 ID，支持跨组搜索，不重复列出其他位置已选的模型', () => {
    const options = modelOptions(models, 'workbuddy/fast', ['codex/gpt'], true);
    const tree = buildBranches(options);
    expect(tree.find(node => node.title === 'WorkBuddy')?.children.map(child => child.title))
      .toEqual(['fast', 'nested/vision']);
    expect(options.some(option => option.value === 'model:codex/gpt')).toBe(false);
    expect(choiceMatches(options, 'workbuddy vision', []).map(option => option.value))
      .toEqual(['model:workbuddy/nested/vision']);
    expect(options.find(option => option.value === 'model:local')?.label).toBe('local');
    expect(options.find(option => option.value === 'model:group/router')?.trail?.[0].title).toContain('路由');
    expect(options.at(-1)?.value).toBe('custom');
  });
  it('未读取或列表过期时保留已选型号，直连时不按斜线拆分', () => {
    expect(modelOptions([], 'manual/model', [], true)[0].label).toBe('manual/model');
    expect(modelOptions(['other/m'], '', [], false).every(option => !option.trail)).toBe(true);
  });
  it('多模型要求主模型及一到两个不同的辅助模型，单模型可以留空用于先保存连接', () => {
    expect(fusionIssue('', [])).toBe('');
    expect(fusionIssue('a', ['b'])).toBe('');
    expect(fusionIssue('a', ['b', 'c'])).toBe('');
    expect(fusionIssue('', ['b'])).toContain('主模型');
    expect(fusionIssue('a', ['  '])).toContain('辅助模型');
    expect(fusionIssue('a', [' a '])).toContain('重复');
    expect(fusionIssue('a', ['b', ' b'])).toContain('重复');
    expect(fusionIssue('a', ['b', 'c', 'd'])).toContain('最多');
  });
});
