import { useRef, useState } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Check, ImagePlus } from 'lucide-react';
import { useApp } from '../AppContext';
import { icons } from '../api/launcherIcon';
import { photoPreview } from '../utils/squarePhoto';
import { AvatarCrop } from './AvatarCrop';
import { Button, Field, Sheet } from './ui';

const picker = registerPlugin<{ pick(): Promise<{ photo?: string; useFile?: boolean }> }>('AvatarPhoto');

export function avatarSrc(value: string, fallback: string) {
  if (value.startsWith('data:image/jpeg;base64,')) return value;
  return value === 'male' || value === 'female' ? icons[value].avatar : fallback;
}

export function ProfileEditor({ name, avatar, onSave, onClose }: {
  name: string; avatar: string; onSave: (name: string, avatar: string) => void; onClose: () => void;
}) {
  const { launcher, notify } = useApp();
  const [draft, setDraft] = useState(name);
  const [choice, setChoice] = useState(avatar === 'classic' ? 'auto' : avatar);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const [crop, setCrop] = useState<HTMLCanvasElement | null>(null);
  async function select(file?: File) {
    if (busy) return;
    setBusy(true);
    try {
      if (file) setCrop(await photoPreview(file));
      else if (Capacitor.isPluginAvailable('AvatarPhoto')) {
        const result = await picker.pick();
        if (result.useFile) input.current?.click();
        else if (result.photo) setCrop(await photoPreview(result.photo));
      } else input.current?.click();
    }
    catch (error) { notify(error instanceof Error ? error.message : '无法读取头像，请重新选择', 'error'); }
    finally { setBusy(false); }
  }
  function save() {
    try {
      localStorage.setItem('zhizhang:profile-avatar', choice);
      localStorage.setItem('zhizhang:profile-name', draft.trim());
      onSave(draft.trim(), choice);
    } catch { notify('本机空间不足，资料未保存', 'error'); }
  }
  return <Sheet open title="编辑资料" className="profile-editor" dismissDisabled={busy} onClose={onClose}
    footer={<Button disabled={busy} onClick={save}>保存</Button>}>
    <img className="profile-preview" src={avatarSrc(choice, launcher.avatar)} alt="头像预览" />
    <div className="profile-choices" role="group" aria-label="头像">
      {(['auto','female','male'] as const).map(key => <button key={key} type="button"
        disabled={busy} aria-pressed={choice === key} onClick={() => setChoice(key)}>
        <img src={avatarSrc(key, launcher.avatar)} alt="" />
        {choice === key && <Check size={16} />}
        {key === 'auto' ? '跟随应用' : icons[key].title}
      </button>)}
      <button type="button" disabled={busy} onClick={() => void select()}><span><ImagePlus size={22} /></span>{busy ? '读取中' : '相册'}</button>
      <input ref={input} hidden type="file" accept="image/*" aria-label="相册选头像"
        onChange={e => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (file) void select(file); }} />
    </div>
    <Field label="昵称"><input maxLength={20} placeholder="记账人" value={draft} onChange={e => setDraft(e.target.value)} /></Field>
    {crop && <AvatarCrop source={crop} close={() => setCrop(null)} done={photo => { setChoice(photo); setCrop(null); }} />}
  </Sheet>;
}
