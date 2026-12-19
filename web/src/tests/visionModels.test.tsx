import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AiSettings } from '../types';
import { VisionModels } from '../components/VisionModels';

const basic: AiSettings = {
  ai_provider: 'magpie', ai_model: 'workbuddy/vision', ai_base_url: '', magpie_url: '',
  ai_api_key: '', ai_key_set: false,
};
const render = (settings: AiSettings) => renderToStaticMarkup(<VisionModels settings={settings}
  models={['workbuddy/vision', 'codex/gpt']} onChange={() => {}} />);

describe('图片识别模型选择', () => {
  it('仅支持融合的 Magpie 连接才显示模式选择', () => {
    expect(render(basic)).not.toContain('多模型融合');
    expect(render({ ...basic, ai_provider: 'direct', ai_fusion_models: ['other'] })).not.toContain('多模型融合');
    expect(render({ ...basic, ai_fusion_models: [] })).toContain('多模型融合');
    expect(render({ ...basic, ai_fusion_models: [] })).not.toContain('辅助模型');
  });
  it('融合说明默认收起，主辅顺序保持可见，最多两个辅助模型', () => {
    const two = render({ ...basic, ai_fusion_models: ['codex/gpt'] });
    expect(two).not.toContain('账本上下文');
    expect(two).not.toContain('多份费用');
    expect(two).toContain('aria-expanded="false"');
    for (const word of ['主模型', '辅助模型 1', 'codex/gpt', '添加辅助模型', '多模型融合说明']) {
      expect(two).toContain(word);
    }
    const three = render({ ...basic, ai_fusion_models: ['codex/gpt', 'other'] });
    expect(three).toContain('辅助模型 2');
    expect(three).not.toContain('添加辅助模型');
    expect(three).toContain('移除');
    expect(three).toContain('other');
    expect(three).toContain('不在');
  });
});
