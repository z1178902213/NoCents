import { ChoiceField } from '../components/ChoiceField';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, Plus, Search, Tag, Trash2, X } from 'lucide-react';
import { useApp } from '../AppContext';
import type { Category } from '../types';
import { newId } from '../utils/money';
import { categoryTree } from '../utils/categoryTree';
import { categoryChoices } from '../utils/recordCategories';
import { tagChoices } from '../utils/taxonomyTree';
import { TaxonomyTree } from '../components/TaxonomyTree';
import { Button, Field, IconButton, Segmented, Sheet, TopBar } from '../components/ui';
import '../styles/record-categories.css';

const colors = ['#4c91a8', '#e7a23b', '#5e9b79', '#9473b8', '#bd6268', '#7086a0', '#9299a4'];
const pageSize = 60;

export function TaxonomyScreen() {
  const { api, book, records, refreshBooks, refreshBook, notify } = useApp();
  const [categories, setCategories] = useState<Category[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [tab, setTab] = useState<'categories' | 'tags'>('categories');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const [openCategories, setOpenCategories] = useState(new Set<string>());
  const [openTags, setOpenTags] = useState(new Set<string>());
  const [expanded, setExpanded] = tab === 'categories' ? [openCategories, setOpenCategories] : [openTags, setOpenTags];
  const searchInput = useRef<HTMLInputElement>(null);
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
  const { rows, parents } = useMemo(() => categoryTree(categories, editingCategory?.id), [categories, editingCategory?.id]);
  const categoryOptions = useMemo(() => categoryChoices(categories), [categories]);
  const tagOptions = useMemo(() => tagChoices(tags), [tags]);
  const paths = useMemo(() => new Map(categoryOptions.map(item => [item.value, item.label])), [categoryOptions]);
  const parentOptions = useMemo(() => {
    const allowed = new Set(parents.map(row => row.category.id));
    return categoryOptions.filter(item => allowed.has(item.value));
  }, [parents, categoryOptions]);
  const search = query.trim().toLowerCase();
  const results = useMemo(() => {
    const terms = search.split(/[\s/／]+/).filter(Boolean);
    return {
      categories: search && tab === 'categories' ? rows.filter(({ category }) => {
        const path = (paths.get(category.id) || category.name).toLowerCase();
        return terms.every(term => path.includes(term));
      }) : rows,
      tags: search && tab === 'tags' ? tags.filter(tag => tag.toLowerCase().includes(search)) : tags,
    };
  }, [rows, paths, tags, search, tab]);
  const count = results[tab].length;
  const searchLabel = tab === 'categories' ? '搜索分类或路径' : '搜索标签';
  const changeQuery = (text: string) => {
    setQuery(text);
    setLimit(pageSize);
  };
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
    if (records.some(record => record.category_id === category.id || record.additional_category_ids?.includes(category.id) ||
      record.items?.some(item => item.category_id === category.id))) return notify('分类已被记录使用，请先修改相关记录', 'error');
    if (await persist(categories.filter((item) => item.id !== category.id), tags, '分类已删除')) setRemoveTarget(null);
  };
  const saveTag = async () => {
    const name = tagName.trim();
    if (!name) return;
    if (tags.includes(name) && name !== editingTag) return notify('标签已存在', 'error');
    const next = editingTag ? tags.map((tag) => tag === editingTag ? name : tag) : [...tags, name];
    if (await persist(categories, next, editingTag ? '标签已保存' : '标签已添加')) setTagOpen(false);
  };
  const originalParent = editingCategory?.parent_id;
  const unavailableParent = originalParent && !parents.some(({category}) => category.id === originalParent);
  const openTag = (name = '') => { setEditingTag(name); setTagName(name); setTagOpen(true); };
  return (
    <main className="page utility-page taxonomy-page">
      <TopBar title="分类与标签" back />
      <Segmented label="管理内容" value={tab} options={[{ value: 'categories', label: '分类' }, { value: 'tags', label: '标签' }]}
        onChange={next => { if (next !== tab) { setTab(next); changeQuery(''); } }} />
      <div className="utility-section-heading">
        <div><h2>{book.name}</h2><p>{search ? `找到 ${count} 项` : tab === 'categories' ? `${categories.length} 个分类` : `${tags.length} 个预设标签`}</p></div>
        <Button variant="secondary" size="small" icon={<Plus size={16} />} onClick={() => tab === 'categories' ? openCategory() : openTag()}>{tab === 'categories' ? '添加分类' : '添加标签'}</Button>
      </div>
      <div className="tree-tools"><div className="ro-search-input choice-search">
        <Search size={17} aria-hidden />
        <input ref={searchInput} value={query} placeholder={searchLabel} aria-label={searchLabel}
          onChange={event => changeQuery(event.target.value)} />
        {query && <IconButton label="清空搜索" onClick={() => { changeQuery(''); searchInput.current?.focus(); }}><X size={17} /></IconButton>}
      </div>
        {!search && expanded.size > 0 && <button type="button" className="text-button" onClick={() => setExpanded(new Set())}>全部收起</button>}
      </div>
      <div className="utility-list">
        {!search ? <TaxonomyTree options={tab === 'categories' ? categoryOptions : tagOptions}
          expanded={expanded} setExpanded={setExpanded} tagCounts={tab === 'tags' ? tagCounts : undefined}
          onChoose={id => tab === 'categories' ? openCategory(categories.find(c => c.id === id)) : openTag(id)} />
          : tab === 'categories' ? results.categories.slice(0, limit).map(({category}) => (
          <button className="utility-row" key={category.id} onClick={() => openCategory(category)}>
            <span className="category-marker" style={{ background: category.color || 'var(--surface-track)' }} aria-hidden="true" />
            <span className="utility-row-name">{paths.get(category.id)}</span>
            <ChevronRight size={17} />
          </button>
        )) : results.tags.slice(0, limit).map(tag => (
          <button className="utility-row" key={tag} onClick={() => openTag(tag)}>
            <Tag size={17} /><span className="utility-row-name">{tag}</span><small>{tagCounts.get(tag) || 0} 笔</small><ChevronRight size={17} />
          </button>
        ))}
        {!count && <p className="utility-empty" role="status">{search ? '无匹配项' : tab === 'categories' ? '还没有分类' : '还没有预设标签'}</p>}
        {search && count > limit && <Button variant="ghost" onClick={() => setLimit(current => current + pageSize)}>显示更多（剩余 {count - limit} 项）</Button>}
      </div>
      <Sheet open={categoryOpen} dismissDisabled={busy} onClose={() => setCategoryOpen(false)} title={editingCategory ? '编辑分类' : '添加分类'} footer={<Button size="large" loading={busy} disabled={!categoryForm.name.trim()} onClick={saveCategory}>保存分类</Button>}>
        <fieldset className="entry-fieldset" disabled={busy}>
          <Field label="分类名称"><input value={categoryForm.name} onChange={(event) => setCategoryForm((previous) => ({ ...previous, name: event.target.value }))} /></Field>
          <Field label="上级分类">
            <ChoiceField label="上级分类" value={categoryForm.parent_id}
              onChange={parent_id => setCategoryForm(previous => ({ ...previous, parent_id }))}
              options={[
                { value: '', label: '无，作为一级分类' },
                ...(unavailableParent && originalParent ? [{ value: originalParent, label: '原上级不可用', disabled: true }] : []),
                ...parentOptions,
              ]} />
          </Field>
          <div className="field"><span className="field-label">分类颜色</span><div className="color-picker">{colors.map((color) => <button type="button" key={color} aria-label={`选择颜色${color}`} aria-pressed={categoryForm.color === color} className={categoryForm.color === color ? 'selected' : ''} style={{ backgroundColor: color }} onClick={() => setCategoryForm((previous) => ({ ...previous, color }))}>{categoryForm.color === color && <Check size={17} />}</button>)}</div></div>
          {editingCategory && <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => { setCategoryOpen(false); setRemoveTarget(editingCategory); }}>删除分类</Button>}
        </fieldset>
      </Sheet>
      <Sheet open={tagOpen} dismissDisabled={busy} onClose={() => setTagOpen(false)} title={editingTag ? '编辑标签' : '添加标签'} footer={<Button size="large" loading={busy} disabled={!tagName.trim()} onClick={saveTag}>保存标签</Button>}>
        <fieldset className="entry-fieldset" disabled={busy}>
          <Field label="标签名称"><input value={tagName} onChange={(event) => setTagName(event.target.value)} /></Field>
          {editingTag && <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => { setTagOpen(false); setRemoveTarget(editingTag); }}>删除标签</Button>}
        </fieldset>
      </Sheet>
      <Sheet open={removeTarget !== null} dismissDisabled={busy} onClose={() => setRemoveTarget(null)} title="删除这项预设？" footer={<Button variant="danger" loading={busy} onClick={async () => {
        if (typeof removeTarget === 'string') {
          if (await persist(categories, tags.filter(tag => tag !== removeTarget), '标签预设已删除')) setRemoveTarget(null);
        } else if (removeTarget) await deleteCategory(removeTarget);
      }}>确认删除</Button>}>
        <p className="confirm-copy">{typeof removeTarget === 'string' ? `“${removeTarget}”将从可选标签中移除，已有流水保留原标签。` : `移除“${removeTarget?.name || ''}”？`}</p>
      </Sheet>
    </main>
  );
}
