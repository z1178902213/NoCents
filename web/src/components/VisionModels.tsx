import { useState } from 'react';
import { Plus } from 'lucide-react';
import type { AiSettings } from '../types';
import { modelOptions } from '../utils/aiModels';
import { ChoiceField } from './ChoiceField';
import { HelpBubble } from './HelpBubble';
import { Segmented } from './ui';

export function VisionModels({ settings, models, onChange }: {
  settings: AiSettings;
  models: string[] | null;
  onChange: (primary: string, others: string[]) => void;
}) {
  const magpie = settings.ai_provider === 'magpie';
  const supported = magpie && Array.isArray(settings.ai_fusion_models);
  const selected = [settings.ai_model, ...(supported ? settings.ai_fusion_models ?? [] : [])];
  const fusion = selected.length > 1;
  const [manual, setManual] = useState<boolean[]>([]);
  const replace = (index: number, model: string) => {
    const next = [...selected];
    next[index] = model;
    onChange(next[0], next.slice(1));
  };
  const choosePrimary = (index: number) => {
    const next = [...selected];
    [next[index], next[0]] = [next[0], next[index]];
    const fields = [...manual];
    [fields[index], fields[0]] = [fields[0], fields[index]];
    setManual(fields);
    onChange(next[0], next.slice(1));
  };
  const remove = (index: number) => {
    setManual(manual.filter((_, i) => i !== index));
    onChange(selected[0], selected.filter((_, i) => i > 0 && i !== index));
  };
  return <div className="vision-models">
    {supported && <div className="vision-mode"><Segmented label="识别方式" value={fusion ? 'fusion' : 'single'}
      options={[{ value: 'single', label: '单模型' }, { value: 'fusion', label: '多模型融合' }]}
      onChange={mode => {
        if ((mode === 'fusion') === fusion) return;
        setManual(manual.slice(0, 1));
        onChange(selected[0], mode === 'fusion' ? [''] : []);
      }} />
      <HelpBubble label="多模型融合说明">选择 2 至 3 个模型同时识别，结果自动合并。意见不一致时请核对原图。每个模型都会收到图片、补充说明和账本上下文，可能分别计费。</HelpBubble>
    </div>}
    {selected.map((model, index) => {
      const label = !fusion ? '识别模型' : index === 0 ? '主模型' : `辅助模型 ${index}`;
      const name = index === 0 ? 'ai_model' : `ai_fusion_model_${index}`;
      const options = modelOptions(models ?? [], model, selected.filter((_, i) => i !== index), magpie);
      return <div key={index} className="vision-model">
        <div className="vision-row">
          <span className="field-label">{label}</span>
          {index > 0 && <div className="vision-model-actions">
            {model.trim() && <button type="button" className="text-button" aria-label={label + '设为主模型'}
              onClick={() => choosePrimary(index)}>设为主模型</button>}
            {selected.length > 2 && <button type="button" className="text-button" aria-label={'移除' + label}
              onClick={() => remove(index)}>移除</button>}
          </div>}
        </div>
        <ChoiceField name={name} label={model || manual[index] ? label : '选择' + label}
          value={manual[index] ? 'custom' : model ? 'model:' + model : ''}
          options={options} onChange={value => {
            setManual(selected.map((_, i) => i === index ? value === 'custom' : !!manual[i]));
            if (value !== 'custom') replace(index, value.slice(6));
          }} />
        {manual[index] ? <input name={index ? 'custom_' + name : 'custom_model'} aria-label={label + '自定义型号'}
          value={model} onChange={event => replace(index, event.target.value)} autoCapitalize="none"
          spellCheck={false} placeholder={magpie ? '供应商 ID/模型 ID' : '输入模型 ID'} />
          : model && models && !models.includes(model) &&
            <p className="vision-hint" role="status">当前型号不在列表中，请核对供应商和型号</p>}
      </div>;
    })}
    {selected.length === 2 && <button type="button" className="text-button vision-add-model"
      onClick={() => onChange(selected[0], [selected[1], ''])}><Plus aria-hidden size={16} />添加辅助模型</button>}
  </div>;
}
