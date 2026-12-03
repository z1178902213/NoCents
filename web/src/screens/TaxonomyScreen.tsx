import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronRight, Plus, Tag, Trash2 } from 'lucide-react';
import { useApp } from '../AppContext';
import type { Category } from '../types';
import { newId } from '../utils/money';
import { categoryTree } from '../utils/categoryTree';
import { Button, Field, Segmented, Sheet, TopBar } from '../components/ui';

const colors = ['#4c91a8', '#e7a23b', '#5e9b79', '#9473b8', '#bd6268', '#7086a0', '#9299a4'];

export function TaxonomyScreen() {
  const { api, book, records, refreshBooks, refreshBook, notify } = useApp();
  const [categories, setCategories] = useState<Category[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [tab, setTab] = useState<'categories' | 'tags'>('categories');
  const [removeTarget, setRemoveTarget] = useState<Category | string | null>(null);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [categoryForm, setCategoryForm] = useState({ name: '', parent_id: '', color: colors[0] });
  const [tagOpen, setTagOpen] = useState(false);
  const [editingTag, setEditingTag] = useState('');
  const [tagName, setTagName] = useState('');
  const [busy, setBusy] = useState(false);
  const tagCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const record of records) {
      const used = new Set([...record.tags, ...(record.items || []).flatMap(item => item.tags || [])]);
      for (const tag of used) counts.set(tag, (counts.get(tag) || 0) + 1);
    }
    return counts;
  }, [records]);
  useEffect(() => {
    setCategories(book?.categories || []);
    setTags(book?.tags || []);
  }, [book]);
  if (!book) return null;
  const persist = async (nextCategories: Category[], nextTags: string[], message: string) => {
    if (busy) return false;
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
    if (await persist(categories.filter((item) => item.id !== category.id), tags, '分类已删除')) setRemoveTarget(null);
  };
  const saveTag = async () => {
    const name = tagName.trim();
    if (!name) return;
    if (tags.includes(name) && name !== editingTag) return notify('标签已存在', 'error');
    const next = editingTag ? tags.map((tag) => tag === editingTag ? name : tag) : [...tags, name];
    if (await persist(categories, next, editingTag ? '标签已保存' : '标签已添加')) setTagOpen(false);
  };
  const { rows, parents } = categoryTree(categories, editingCategory?.id);
  const originalParent = editingCategory?.parent_id;
  const unavailableParent = originalParent && !parents.some(({category}) => category.id === originalParent);
  const openTag = (name = '') => { setEditingTag(name); setTagName(name); setTagOpen(true); };
  return (
    <main className="page utility-page taxonomy-page">
      <TopBar title="分类与标签" back />
      <Segmented label="管理内容" value={tab} options={[{ value: 'categories', label: '分类' }, { value: 'tags', label: '标签' }]} onChange={setTab} />
      <div className="utility-section-heading">
        <div><h2>{book.name}</h2><p>{tab === 'categories' ? `${categories.length} 个分类` : `${tags.length} 个预设标签`}</p></div>
        <Button variant="secondary" size="small" icon={<Plus size={16} />} onClick={() => tab === 'categories' ? openCategory() : openTag()}>{tab === 'categories' ? '添加分类' : '添加标签'}</Button>
      </div>
      <div className="utility-list">
        {tab === 'categories' ? rows.map(({category, depth}) => (
          <button className={depth ? 'utility-row subcategory' : 'utility-row'} style={depth ? { paddingInlineStart: `${Math.min(depth, 4) * 1.15}rem` } : undefined} key={category.id} onClick={() => openCategory(category)}>
            <span className="category-marker" style={{ background: category.color || 'var(--surface-track)' }} aria-hidden="true" />
            <span className="utility-row-name">{category.name}</span>
            <ChevronRight size={17} />
          </button>
        )) : tags.map(tag => (
          <button className="utility-row" key={tag} onClick={() => openTag(tag)}>
            <Tag size={17} /><span className="utility-row-name">{tag}</span><small>{tagCounts.get(tag) || 0} 笔</small><ChevronRight size={17} />
          </button>
        ))}
        {!(tab === 'categories' ? categories : tags).length && <p className="utility-empty">{tab === 'categories' ? '还没有分类' : '还没有预设标签'}</p>}
      </div>
      <Sheet open={categoryOpen} dismissDisabled={busy} onClose={() => setCategoryOpen(false)} title={editingCategory ? '编辑分类' : '添加分类'} footer={<Button size="large" loading={busy} disabled={!categoryForm.name.trim()} onClick={saveCategory}>保存分类</Button>}>
        <fieldset className="entry-fieldset" disabled={busy}>
          <Field label="分类名称"><input value={categoryForm.name} onChange={(event) => setCategoryForm((previous) => ({ ...previous, name: event.target.value }))} /></Field>
          <Field label="上级分类"><select value={categoryForm.parent_id} onChange={(event) => setCategoryForm((previous) => ({ ...previous, parent_id: event.target.value }))}>
            <option value="">无，作为一级分类</option>
            {unavailableParent && <option disabled value={originalParent}>原上级不可用</option>}
            {parents.map(({category, depth}) => <option key={category.id} value={category.id}>{'　'.repeat(Math.min(depth, 4))}{category.name}</option>)}
          </select></Field>
          <div className="field"><span className="field-label">分类颜色</span><div className="color-picker">{colors.map((color) => <button type="button" key={color} aria-label={`选择颜色${color}`} aria-pressed={categoryForm.color === color} className={categoryForm.color === color ? 'selected' : ''} style={{ backgroundColor: color }} onClick={() => setCategoryForm((previous) => ({ ...previous, color }))}>{categoryForm.color === color && <Check size={17} />}</button>)}</div></div>
          {editingCategory && <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => { setCategoryOpen(false); setRemoveTarget(editingCategory); }}>删除分类</Button>}
        </fieldset>
      </Sheet>
      <Sheet open={tagOpen} dismissDisabled={busy} onClose={() => setTagOpen(false)} title={editingTag ? '编辑标签' : '添加标签'} footer={<Button size="large" loading={busy} disabled={!tagName.trim()} onClick={saveTag}>保存标签</Button>}>
        <fieldset className="entry-fieldset" disabled={busy}>
          <Field label="标签名称"><input value={tagName} onChange={(event) => setTagName(event.target.value)} /></Field>
          {editingTag && <p className="form-help"><ChevronRight size={17} />仅修改以后可选的预设，不批量修改历史记录。</p>}
          {editingTag && <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => { setTagOpen(false); setRemoveTarget(editingTag); }}>删除标签</Button>}
        </fieldset>
      </Sheet>
      <Sheet open={removeTarget !== null} dismissDisabled={busy} onClose={() => setRemoveTarget(null)} title="删除这项预设？" footer={<Button variant="danger" loading={busy} onClick={async () => {
        if (typeof removeTarget === 'string') {
          if (await persist(categories, tags.filter(tag => tag !== removeTarget), '标签预设已删除')) setRemoveTarget(null);
        } else if (removeTarget) await deleteCategory(removeTarget);
      }}>确认删除</Button>}>
        <p className="confirm-copy">{typeof removeTarget === 'string' ? `“${removeTarget}”将从可选标签中移除，已有流水保留原标签。` : `移除“${removeTarget?.name || ''}”。已用于流水或仍有子分类的项目会保留。`}</p>
      </Sheet>
    </main>
  );
}
