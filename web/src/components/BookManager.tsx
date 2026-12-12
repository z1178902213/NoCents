import { useState } from 'react';
import { ArrowLeft, BookOpen, BriefcaseBusiness, Check, Coffee, Heart, House, ImagePlus, Leaf, Pencil, Plane, Plus, ShoppingBag, Star, Trash2, Wallet } from 'lucide-react';
import { useApp } from '../AppContext';
import type { Book, BookIcon } from '../types';
import { Button, Field, IconButton, Sheet } from './ui';
import './book-manager.css';

const icons = [
  { id: 'book', label: '账本', Icon: BookOpen }, { id: 'home', label: '居家', Icon: House },
  { id: 'wallet', label: '日常', Icon: Wallet }, { id: 'travel', label: '旅行', Icon: Plane },
  { id: 'coffee', label: '生活', Icon: Coffee }, { id: 'heart', label: '心愿', Icon: Heart },
  { id: 'shopping', label: '购物', Icon: ShoppingBag }, { id: 'briefcase', label: '工作', Icon: BriefcaseBusiness },
  { id: 'leaf', label: '成长', Icon: Leaf }, { id: 'star', label: '收藏', Icon: Star },
] as const;

type Draft = { name: string; description: string; icon: BookIcon; cover_image: string | null };
const draftFor = (book?: Book | null): Draft => ({ name: book?.name || '', description: book?.description || '', icon: book?.icon || 'book', cover_image: book?.cover_image || null });

export function BookBadge({ book, large = false }: { book?: Pick<Book, 'icon' | 'cover_image'> | null; large?: boolean }) {
  const Icon = icons.find(item => item.id === book?.icon)?.Icon || BookOpen;
  const photo = book?.cover_image?.startsWith('data:image/jpeg;base64,') ? book.cover_image : null;
  return <span className={`book-badge${large ? ' book-badge-large' : ''}`} aria-hidden="true">{photo ? <img src={photo} alt="" /> : <Icon size={large ? 32 : 22} strokeWidth={1.7} />}</span>;
}

async function makeBookCover(file: File): Promise<string> {
  if (!file.type.startsWith('image/') || file.size > 20 * 1024 * 1024) throw new Error('请选择 20 MB 以内的图片');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    if (!side) throw new Error('无法读取该图片');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 192;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法处理图片');
    context.fillStyle = '#ffffff'; context.fillRect(0, 0, 192, 192);
    context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, 192, 192);
    const result = canvas.toDataURL('image/jpeg', .82);
    if (!result.startsWith('data:image/jpeg;base64,') || result.length > 160000) throw new Error('图片处理失败，请更换图片');
    return result;
  } finally { URL.revokeObjectURL(url); }
}

export function BookManager({ open, onClose, initialCreate = false }: { open: boolean; onClose: () => void; initialCreate?: boolean }) {
  const { api, books, book, switchBook, refreshBooks, updatePreferences, notify, preferences } = useApp();
  const [mode, setMode] = useState<'list' | 'edit' | 'delete'>(initialCreate ? 'edit' : 'list');
  const [editing, setEditing] = useState<Book | null>(null);
  const [draft, setDraft] = useState<Draft>(() => draftFor());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const begin = (target?: Book) => {
    setEditing(target || null);
    const next = draftFor(target);
    if (preferences.demoMode) next.name = next.name.replace(/^示例账本 · /, '');
    setDraft(next); setError(''); setMode('edit');
  };
  const backToList = () => { setMode('list'); setEditing(null); setError(''); };
  const save = async () => {
    if (busy || !draft.name.trim()) return;
    setBusy(true); setError('');
    const payload = { ...draft, name: draft.name.trim(), description: draft.description.trim() };
    try {
      const saved = editing
        ? await api.updateBook(editing.id, { ...payload, name: preferences.demoMode && !payload.name.startsWith('示例账本') ? `示例账本 · ${payload.name}` : payload.name })
        : await api.createBook({ ...payload, currency: 'CNY' });
      if (!editing) updatePreferences({ selectedBookId: saved.id });
      await refreshBooks();
      notify(saved.appearance_local ? '名称已保存；外观和描述暂存在本机，服务器升级后可再次保存同步' : editing ? '账本已保存' : '账本已创建', 'success');
      if (initialCreate && !editing) onClose(); else backToList();
    } catch (reason) { setError(reason instanceof Error ? reason.message : '保存失败，请重试'); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    if (!editing || busy) return;
    setBusy(true); setError('');
    try {
      await api.deleteBook(editing.id);
      await refreshBooks();
      notify('账本已删除', 'success'); backToList();
    } catch (reason) { setError(reason instanceof Error ? reason.message : '删除失败，请重试'); }
    finally { setBusy(false); }
  };
  const footer = mode === 'list'
    ? <Button size="large" variant="secondary" icon={<Plus size={20} />} onClick={() => begin()}>新建账本</Button>
    : mode === 'edit'
      ? <Button size="large" disabled={!draft.name.trim()} loading={busy} onClick={save}>{editing ? '保存修改' : '创建账本'}</Button>
      : <div className="book-confirm-actions"><Button variant="secondary" disabled={busy} onClick={() => { setError(''); setMode('edit'); }}>取消</Button><Button variant="danger" loading={busy} onClick={remove}>永久删除</Button></div>;
  return <Sheet open={open} onClose={onClose} dismissDisabled={busy} className="book-manager-sheet" title={mode === 'list' ? '切换账本' : mode === 'delete' ? '删除账本？' : editing ? '编辑账本' : '新建账本'} footer={footer}>
    {mode === 'list' ? <div className="book-manager-list">
      {!books.length && <p className="book-manager-empty">还没有账本，新建一个开始记账。</p>}
      {books.map(item => <div className={`book-manager-row${item.id === book?.id ? ' selected' : ''}`} key={item.id}>
        <button type="button" className="book-manager-select" aria-pressed={item.id === book?.id} onClick={() => { switchBook(item.id); onClose(); }}>
          <BookBadge book={item} /><span className="book-manager-copy"><strong>{item.name}</strong>{item.description && <span>{item.description}</span>}</span>
          <span className="book-manager-check" aria-hidden="true">{item.id === book?.id && <Check size={20} />}</span>
        </button>
        <IconButton label={`编辑${item.name}`} className="book-manager-edit" onClick={() => begin(item)}><Pencil size={18} strokeWidth={1.8} /></IconButton>
      </div>)}
    </div> : mode === 'edit' ? <div className="book-manager-editor">
      {!initialCreate && <button type="button" className="book-manager-back" onClick={backToList} disabled={busy}><ArrowLeft size={17} /> 返回账本列表</button>}
      <div className="book-manager-cover"><BookBadge book={draft} large /><div><label className="book-cover-upload"><ImagePlus size={18} /> {draft.cover_image ? '更换图片' : '选择图片'}<input aria-label="选择账本图片" type="file" accept="image/*" disabled={busy} onChange={async event => {
        const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (!file) return;
        setBusy(true); setError('');
        try { const cover_image = await makeBookCover(file); setDraft(prev => ({ ...prev, cover_image })); }
        catch (reason) { setError(reason instanceof Error ? reason.message : '无法读取该图片'); }
        finally { setBusy(false); }
      }} /></label>{draft.cover_image && <button type="button" className="book-manager-back" disabled={busy} onClick={() => setDraft(prev => ({ ...prev, cover_image: null }))}>使用图标</button>}</div></div>
      <div className="book-icon-picker" role="group" aria-label="账本图标">{icons.map(({ id, label, Icon }) => <button type="button" key={id} disabled={busy} className={`book-icon-choice${draft.icon === id && !draft.cover_image ? ' selected' : ''}`} aria-label={label} aria-pressed={draft.icon === id && !draft.cover_image} onClick={() => setDraft(previous => ({ ...previous, icon: id, cover_image: null }))}><Icon size={21} strokeWidth={1.7}/></button>)}</div>
      <Field label="账本名称"><input maxLength={80} value={draft.name} disabled={busy} onChange={event => setDraft(prev => ({ ...prev, name: event.target.value }))} placeholder="例如：日常生活" /></Field>
      <Field label="描述（选填）"><textarea maxLength={240} rows={3} value={draft.description} disabled={busy} onChange={event => setDraft(prev => ({ ...prev, description: event.target.value }))} placeholder="给这个账本写一句备注" /></Field>
      {editing?.appearance_local && <p className="book-manager-note">外观与描述暂存在本机，服务器升级后再次保存即可同步。</p>}
      {editing && <button className="book-manager-delete" type="button" disabled={busy} onClick={() => { setMode('delete'); setError(''); }}><Trash2 size={17} /> 删除账本</button>}
    </div> : <p className="confirm-copy">“{editing?.name}”中的账户、记录及识别任务将一并删除，无法撤销。请先确认已备份。</p>}
    {error && <p className="book-manager-error" role="alert">{error}</p>}
  </Sheet>;
}
