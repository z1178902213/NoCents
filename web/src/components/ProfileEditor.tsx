import { useState } from 'react';
import { Check, ImagePlus } from 'lucide-react';
import { useApp } from '../AppContext';
import { icons } from '../api/launcherIcon';
import { squarePhoto } from '../utils/squarePhoto';
import { Button, Field, Sheet } from './ui';

export function avatarSrc(value: string, fallback: string) {
  if (value.startsWith('data:image/jpeg;base64,')) return value;
  return value === 'male' || value === 'classic' || value === 'female' ? icons[value].src : fallback;
}

export function ProfileEditor({ name, avatar, onSave, onClose }: {
  name: string; avatar: string; onSave: (name: string, avatar: string) => void; onClose: () => void;
}) {
  const { launcher, notify } = useApp();
  const [draft, setDraft] = useState(name);
  const [choice, setChoice] = useState(avatar);
  const [busy, setBusy] = useState(false);
  async function upload(file?: File) {
    if (!file) return;
    setBusy(true);
    try { setChoice(await squarePhoto(file)); }
    catch { notify('无法读取头像，请选择 20 MB 以内的图片', 'error'); }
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
    <img className="profile-preview" src={avatarSrc(choice, launcher.src)} alt="头像预览" />
    <div className="profile-choices" role="group" aria-label="头像">
      {(['auto','female','male','classic'] as const).map(key => <button key={key} type="button"
        disabled={busy} aria-pressed={choice === key} onClick={() => setChoice(key)}>
        <img src={avatarSrc(key, launcher.src)} alt="" />
        {choice === key && <Check size={16} />}
        {key === 'auto' ? '跟随应用' : icons[key].title}
      </button>)}
      <label><span><ImagePlus size={22} /></span>相册
        <input className="visually-hidden" type="file" accept="image/*" aria-label="相册选头像" disabled={busy}
          onChange={e => { void upload(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
      </label>
    </div>
    <Field label="昵称"><input maxLength={20} placeholder="记账人" value={draft} onChange={e => setDraft(e.target.value)} /></Field>
  </Sheet>;
}
