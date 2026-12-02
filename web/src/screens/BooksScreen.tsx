import { useEffect, useState } from 'react';
import { BookOpen, Check, Pencil, Plus, Trash2 } from 'lucide-react';
import { useApp } from '../AppContext';
import type { Book } from '../types';
import { Button, Field, IconButton, Sheet, TopBar } from '../components/ui';

export function BooksScreen() {
  const { api, books, book, route, switchBook, refreshBooks, updatePreferences, notify, preferences } = useApp();
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<Book | null>(null);
  const [name, setName] = useState('');
  const [currency, setCurrency] = useState('CNY');
  const [deleting, setDeleting] = useState<Book | null>(null);
  const [busy, setBusy] = useState(false);
  const openEditor = (target?: Book) => {
    setEditing(target || null);
    setName(target?.name.replace('示例账本 · ', '') || '');
    setCurrency(target?.currency || 'CNY');
    setEditorOpen(true);
  };
  useEffect(() => {
    if (route.id !== 'new') return;
    setEditing(null);
    setName('');
    setCurrency('CNY');
    setEditorOpen(true);
  }, [route.id]);
  const save = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      if (editing) {
        await api.updateBook(editing.id, { name: preferences.demoMode && !name.startsWith('示例账本') ? `示例账本 · ${name.trim()}` : name.trim() });
        notify('账本已改名', 'success');
      } else {
        const created = await api.createBook({ name: name.trim(), currency });
        updatePreferences({ selectedBookId: created.id });
        notify('账本已创建', 'success');
      }
      await refreshBooks();
      setEditorOpen(false);
    } catch (error) {
      notify(error instanceof Error ? error.message : '保存失败', 'error');
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await api.deleteBook(deleting.id);
      await refreshBooks();
      notify('账本已删除', 'success');
      setDeleting(null);
    } catch (error) {
      notify(error instanceof Error ? error.message : '删除失败', 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="page">
      <TopBar title="账本管理" back action={<IconButton label="新建账本" onClick={() => openEditor()}><Plus size={23} /></IconButton>} />
      {preferences.demoMode && <p className="page-intro">这里仅管理本地示例，不会修改服务器账本。</p>}
      <div className="card settings-list book-management-list">
        {books.map((item) => (
          <div className="book-management-row" key={item.id}>
            <button type="button" className="book-management-main" onClick={() => switchBook(item.id)}>
              <span className="book-mark"><BookOpen size={21} /></span>
              <span><strong>{item.name}</strong><span>{item.currency}{item.id === book?.id ? ' · 当前账本' : ''}</span></span>
              {item.id === book?.id && <Check size={20} />}
            </button>
            <IconButton label={`编辑${item.name}`} onClick={() => openEditor(item)}><Pencil size={20} /></IconButton>
            <IconButton label={`删除${item.name}`} onClick={() => setDeleting(item)}><Trash2 size={20} /></IconButton>
          </div>
        ))}
      </div>
      <Button icon={<Plus size={20} />} onClick={() => openEditor()}>新建账本</Button>
      <Sheet open={editorOpen} onClose={() => setEditorOpen(false)} title={editing ? '编辑账本' : '新建账本'} footer={<Button size="large" loading={busy} disabled={!name.trim()} onClick={save}>{editing ? '保存' : '创建账本'}</Button>}>
        <Field label="账本名称"><input value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：旅行" autoFocus /></Field>
        <Field label="默认币种"><select value={currency} onChange={(event) => setCurrency(event.target.value)} disabled={Boolean(editing)}><option>CNY</option><option>USD</option><option>HKD</option><option>EUR</option><option>JPY</option></select></Field>

      </Sheet>
      <Sheet open={Boolean(deleting)} onClose={() => setDeleting(null)} title="删除账本？" footer={<Button size="large" variant="danger" loading={busy} onClick={remove}>永久删除账本</Button>}>
        <p className="confirm-copy">“{deleting?.name}”中的账户、记录和识别任务将一并删除。此操作不能撤销，建议先导出备份。</p>
        <Button variant="ghost" onClick={() => setDeleting(null)}>取消</Button>
      </Sheet>
    </main>
  );
}
