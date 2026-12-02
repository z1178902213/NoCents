import { useEffect, useState } from 'react';
import { ChevronRight, FolderTree, Pencil, Plus, Tag, Trash2 } from 'lucide-react';
import { useApp } from '../AppContext';
import type { Category } from '../types';
import { newId } from '../utils/money';
import { Button, Field, IconButton, InlineNotice, Sheet, TopBar } from '../components/ui';

const colors = ['#4c91a8', '#e7a23b', '#5e9b79', '#9473b8', '#bd6268', '#7086a0', '#9299a4'];

export function TaxonomyScreen() {
  const { api, book, records, refreshBooks, refreshBook, notify } = useApp();
  const [categories, setCategories] = useState<Category[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [categoryForm, setCategoryForm] = useState({ name: '', parent_id: '', color: colors[0] });
  const [tagOpen, setTagOpen] = useState(false);
  const [editingTag, setEditingTag] = useState('');
  const [tagName, setTagName] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setCategories(book?.categories || []);
    setTags(book?.tags || []);
  }, [book]);
  if (!book) return null;
  const persist = async (nextCategories: Category[], nextTags: string[], message: string) => {
    setBusy(true);
    try {
      await api.updateBook(book.id, { categories: nextCategories, tags: nextTags });
      setCategories(nextCategories);
      setTags(nextTags);
      await refreshBooks();
      await refreshBook();
      notify(message, 'success');
      return true;
    } catch (error) {
      notify(error instanceof Error ? error.message : '保存失败', 'error');
      return false;
    } finally {
      setBusy(false);
    }
  };
  const openCategory = (category?: Category) => {
    setEditingCategory(category || null);
    setCategoryForm({ name: category?.name || '', parent_id: category?.parent_id || '', color: category?.color || colors[0] });
    setCategoryOpen(true);
  };
  const saveCategory = async () => {
    const name = categoryForm.name.trim();
    if (!name) return;
    const next = editingCategory
      ? categories.map((item) => item.id === editingCategory.id ? { ...item, name, parent_id: categoryForm.parent_id || null, color: categoryForm.color } : item)
      : [...categories, { id: newId(), name, parent_id: categoryForm.parent_id || null, color: categoryForm.color }];
    if (await persist(next, tags, editingCategory ? '分类已保存' : '分类已添加')) setCategoryOpen(false);
  };
  const deleteCategory = async (category: Category) => {
    if (categories.some((item) => item.parent_id === category.id)) return notify('请先移动或删除其子分类', 'error');
    if (records.some((record) => record.category_id === category.id || record.items?.some((item) => item.category_id === category.id))) return notify('分类已被记录使用，请先修改相关记录', 'error');
    await persist(categories.filter((item) => item.id !== category.id), tags, '分类已删除');
  };
  const saveTag = async () => {
    const name = tagName.trim();
    if (!name) return;
    if (tags.includes(name) && name !== editingTag) return notify('标签已存在', 'error');
    const next = editingTag ? tags.map((tag) => tag === editingTag ? name : tag) : [...tags, name];
    if (await persist(categories, next, editingTag ? '标签已保存' : '标签已添加')) setTagOpen(false);
  };
  return (
    <main className="page">
      <TopBar title="分类与标签" back />
      <p className="page-intro">只修改“{book.name}”的预设。历史记录中的标签名称不会因预设改名而重写。</p>
      <section className="detail-section">
        <div className="section-heading"><h2>主分类</h2><Button size="small" variant="ghost" icon={<Plus size={18} />} onClick={() => openCategory()}>添加</Button></div>
        <div className="card taxonomy-list">
          {categories.map((category) => {
            const parent = categories.find((item) => item.id === category.parent_id);
            return <div key={category.id}><span className="category-color" style={{ backgroundColor: category.color || 'var(--accent)' }} /><span><strong>{category.name}</strong><span>{parent ? `属于 ${parent.name}` : '一级分类'}</span></span><IconButton label={`编辑${category.name}`} onClick={() => openCategory(category)}><Pencil size={19} /></IconButton><IconButton label={`删除${category.name}`} onClick={() => void deleteCategory(category)}><Trash2 size={19} /></IconButton></div>;
          })}
        </div>
      </section>
      <section className="detail-section">
        <div className="section-heading"><h2>标签</h2><Button size="small" variant="ghost" icon={<Plus size={18} />} onClick={() => { setEditingTag(''); setTagName(''); setTagOpen(true); }}>添加</Button></div>
        <div className="card taxonomy-list">
          {tags.map((tag) => <div key={tag}><Tag size={20} className="accent-icon" /><span><strong>{tag}</strong><span>{records.filter((record) => record.tags.includes(tag)).length} 笔历史记录</span></span><IconButton label={`编辑${tag}`} onClick={() => { setEditingTag(tag); setTagName(tag); setTagOpen(true); }}><Pencil size={19} /></IconButton><IconButton label={`删除${tag}`} onClick={() => void persist(categories, tags.filter((item) => item !== tag), '标签预设已删除')}><Trash2 size={19} /></IconButton></div>)}
        </div>
      </section>
      <InlineNotice><FolderTree size={21} /><span>父子分类是归属关系。统计时下钻查看子分类，不会把父类和子类重复相加。</span></InlineNotice>
      <Sheet open={categoryOpen} onClose={() => setCategoryOpen(false)} title={editingCategory ? '编辑分类' : '添加分类'} footer={<Button size="large" loading={busy} disabled={!categoryForm.name.trim()} onClick={saveCategory}>保存分类</Button>}>
        <Field label="分类名称"><input value={categoryForm.name} onChange={(event) => setCategoryForm((previous) => ({ ...previous, name: event.target.value }))} /></Field>
        <Field label="上级分类"><select value={categoryForm.parent_id} onChange={(event) => setCategoryForm((previous) => ({ ...previous, parent_id: event.target.value }))}><option value="">无，作为一级分类</option>{categories.filter((item) => item.id !== editingCategory?.id && !item.parent_id).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
        <div className="field"><span className="field-label">小色块</span><div className="color-picker">{colors.map((color) => <button type="button" key={color} aria-label={`选择颜色${color}`} className={categoryForm.color === color ? 'selected' : ''} style={{ backgroundColor: color }} onClick={() => setCategoryForm((previous) => ({ ...previous, color }))} />)}</div></div>
      </Sheet>
      <Sheet open={tagOpen} onClose={() => setTagOpen(false)} title={editingTag ? '编辑标签' : '添加标签'} footer={<Button size="large" loading={busy} disabled={!tagName.trim()} onClick={saveTag}>保存标签</Button>}>
        <Field label="标签名称"><input value={tagName} onChange={(event) => setTagName(event.target.value)} /></Field>
        {editingTag && <p className="form-help"><ChevronRight size={17} />仅修改以后可选的预设，不批量修改历史记录。</p>}
      </Sheet>
    </main>
  );
}
