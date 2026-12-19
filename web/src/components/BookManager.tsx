import { squarePhoto } from '../utils/squarePhoto';
import { useState } from 'react';
import { ArrowLeft, BookOpen, BriefcaseBusiness, Check, ChevronLeft, Coffee, Heart, House, ImagePlus, Leaf, Pencil, Plane, Plus, ShoppingBag, Star, Trash2, Wallet } from 'lucide-react';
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

type Draft = { name: string; icon: BookIcon; cover_image: string | null };
const draftFor = (book?: Book | null): Draft => ({ name: book?.name || '', icon: book?.icon || 'book', cover_image: book?.cover_image || null });

export function BookBadge({ book, large = false }: { book?: Pick<Book, 'icon' | 'cover_image'> | null; large?: boolean }) {
  const Icon = icons.find(item => item.id === book?.icon)?.Icon || BookOpen;
  const photo = book?.cover_image?.startsWith('data:image/jpeg;base64,') ? book.cover_image : null;
  return <span className={`book-badge${large ? ' book-badge-large' : ''}`} aria-hidden="true">{photo ? <img src={photo} alt="" /> : <Icon size={large ? 32 : 22} strokeWidth={1.7} />}</span>;
}

export function BookManager({ open, onClose, initialCreate = false }: { open: boolean; onClose: () => void; initialCreate?: boolean }) {
  const { api, books, book, switchBook, refreshBooks, updatePreferences, notify, preferences } = useApp();
  const headerBack = !initialCreate && preferences.appearance !== 'classic';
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
    const payload = {
      ...draft, name: draft.name.trim(),
      // Carry legacy device-only data forward when the server gains appearance support.
      ...(editing?.appearance_local && editing.description ? { description: editing.description } : {}),
    };
    try {
      const saved = editing
        ? await api.updateBook(editing.id, { ...payload, name: preferences.demoMode && !payload.name.startsWith('示例账本') ? `示例账本 · ${payload.name}` : payload.name })
        : await api.createBook({ ...payload, currency: 'CNY' });
      if (!editing) updatePreferences({ selectedBookId: saved.id });
      await refreshBooks();
      notify(saved.appearance_local ? '账本外观仅存本机' : editing ? '账本已保存' : '账本已创建', 'success');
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
  return <Sheet open={open} onClose={onClose} dismissDisabled={busy} className="book-manager-sheet" title={mode === 'list' ? '切换账本' : mode === 'delete' ? '删除账本？' : editing ? '编辑账本' : '新建账本'}
    headingAction={mode === 'edit' && <>
      {headerBack && <IconButton label="返回账本列表" className="book-list-back" onClick={backToList} disabled={busy} data-no-popup-drag>
        <ChevronLeft size={23} strokeWidth={2.3} aria-hidden />
      </IconButton>}
      {editing && <IconButton label="删除账本" className="book-manager-delete" disabled={busy} data-no-popup-drag
        onClick={() => { setMode('delete'); setError(''); }}><Trash2 size={19} strokeWidth={1.8} /></IconButton>}
    </>}
    footer={footer}>
    {mode === 'list' ? <div className="book-manager-list">
      {!books.length && <p className="book-manager-empty">暂无账本</p>}
      {books.map(item => <div className={`book-manager-row${item.id === book?.id ? ' selected' : ''}`} key={item.id}>
        <button type="button" className="book-manager-select" aria-pressed={item.id === book?.id} onClick={() => { switchBook(item.id); onClose(); }}>
          <BookBadge book={item} /><span className="book-manager-copy"><strong>{item.name}</strong></span>
          <span className="book-manager-check" aria-hidden="true">{item.id === book?.id && <Check size={20} />}</span>
        </button>
        <IconButton label={`编辑${item.name}`} className="book-manager-edit" onClick={() => begin(item)}><Pencil size={18} strokeWidth={1.8} /></IconButton>
      </div>)}
    </div> : mode === 'edit' ? <div className="book-manager-editor">
      {!initialCreate && !headerBack && <button type="button" className="book-manager-back" onClick={backToList} disabled={busy}><ArrowLeft size={17} /> 返回账本列表</button>}
      <div className="book-manager-cover"><BookBadge book={draft} large /><div><label className="book-cover-upload"><ImagePlus size={18} /> {draft.cover_image ? '更换图片' : '选择图片'}<input aria-label="选择账本图片" type="file" accept="image/*" disabled={busy} onChange={async event => {
        const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (!file) return;
        setBusy(true); setError('');
        try { const cover_image = await squarePhoto(file); setDraft(prev => ({ ...prev, cover_image })); }
        catch (reason) { setError(reason instanceof Error ? reason.message : '无法读取该图片'); }
        finally { setBusy(false); }
      }} /></label>{draft.cover_image && <button type="button" className="book-manager-back" disabled={busy} onClick={() => setDraft(prev => ({ ...prev, cover_image: null }))}>使用图标</button>}</div></div>
      <div className="book-icon-picker" role="group" aria-label="账本图标">{icons.map(({ id, label, Icon }) => <button type="button" key={id} disabled={busy} className={`book-icon-choice${draft.icon === id && !draft.cover_image ? ' selected' : ''}`} aria-label={label} aria-pressed={draft.icon === id && !draft.cover_image} onClick={() => setDraft(previous => ({ ...previous, icon: id, cover_image: null }))}><Icon size={21} strokeWidth={1.7}/></button>)}</div>
      <Field label="账本名称"><input maxLength={80} value={draft.name} disabled={busy} onChange={event => setDraft(prev => ({ ...prev, name: event.target.value }))} /></Field>
    </div> : <p className="confirm-copy">“{editing?.name}”中的账户、记录及识别任务将一并删除，无法撤销。请先确认已备份。</p>}
    {error && <p className="book-manager-error" role="alert">{error}</p>}
  </Sheet>;
}
