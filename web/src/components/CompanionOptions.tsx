import { useState } from 'react';
import { Check } from 'lucide-react';
import { ChoiceField } from './ChoiceField';
import { Button, Sheet } from './ui';
import { companionPose, tones, type CompanionPrefs, type CompanionRole } from '../utils/companionPrefs';

export function CompanionOptions({ value, onSave, onClose, busy, launcherRole }: {
  launcherRole: CompanionRole;
  value: CompanionPrefs; busy: boolean; onSave: (next: CompanionPrefs) => void; onClose: () => void;
}) {
  const [draft, set] = useState(value);
  function update<K extends keyof CompanionPrefs>(key: K, val: CompanionPrefs[K]) {
    set(previous => ({ ...previous, [key]: val }));
  }
  const toggle = (key: 'enabled' | 'speech' | 'ai' | 'shareSummary', label: string) =>
    <button type="button" className="partner-toggle" role="switch" aria-checked={draft[key]}
      onClick={() => update(key, !draft[key])}>{label}<i /></button>;
  const previewRole = draft.role === 'auto' ? launcherRole : draft.role;
  const roles = { auto: '跟随图标', female: '女生', male: '男生' };
  return <Sheet open title="记账搭档" className="partner-options" dismissDisabled={busy} onClose={onClose}
    footer={<Button loading={busy} onClick={() => onSave(draft)}>保存</Button>}>
    <fieldset className="entry-fieldset" disabled={busy}>
    {toggle('enabled', '显示悬浮搭档')}
    {draft.enabled && <>
      <div className="partner-options-grid" role="group" aria-label="形象">
        {(Object.keys(roles) as (keyof typeof roles)[]).map(role => (
          <button type="button" key={role} aria-pressed={draft.role === role} onClick={() => update('role', role)}>
            {role === 'auto' ? <span className="partner-pair">
              <img src={companionPose('female', draft.tone, 'idle')} alt="" />
              <img src={companionPose('male', draft.tone, 'idle')} alt="" />
            </span>
              : <img src={companionPose(role, draft.tone, 'idle')} alt="" />}
            {roles[role]}{draft.role === role && <Check size={16} aria-hidden />}
          </button>
        ))}
      </div>
      <div className="partner-prefs-line"><span>性格</span>
        <ChoiceField label="性格" value={draft.tone} options={(Object.keys(tones) as CompanionPrefs['tone'][]).map(tone => ({
            value: tone, label: tones[tone],
            preview: <img width="36" height="36" className="partner-tone-preview" alt=""
              src={companionPose(previewRole, tone, 'peek')} />,
          }))}
          onChange={value => update('tone', value as CompanionPrefs['tone'])} />
      </div>
      <div className="partner-prefs-line"><span>形象大小</span>
        <ChoiceField label="形象大小" value={String(draft.size)} options={[
          { value: '104', label: '小巧' }, { value: '136', label: '标准' }, { value: '174', label: '大号' },
        ]} onChange={value => update('size', Number(value))} />
      </div>
      {toggle('speech', '日常气泡')}
      <div className="partner-prefs-line"><span>主动提醒</span>
        <ChoiceField label="主动提醒" value={String(draft.interval)} options={[
          { value: '0', label: '关闭' }, { value: '30', label: '每半小时' }, { value: '120', label: '每两小时' }, { value: '360', label: '每六小时' },
        ]} onChange={value => update('interval', Number(value))} />
      </div>
      <label className="partner-prefs-line"><span>怎么称呼你</span>
        <input maxLength={40} value={draft.nickname} onChange={e => update('nickname', e.target.value)} placeholder="昵称" />
      </label>
      {toggle('ai', '使用 AI 服务聊天')}
      {draft.ai && <>
        {toggle('shareSummary', '向 AI 提供收支与预算汇总')}
        <label className="partner-prompt">自定义提示词
          <textarea rows={3} maxLength={1500} placeholder="例如，语气俏皮，超预算时直接提醒我。" value={draft.instructions}
            onChange={e => update('instructions', e.target.value)} />
        </label>
      </>}
    </>}
    </fieldset>
  </Sheet>;
}
