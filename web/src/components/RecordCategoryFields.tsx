import { useMemo, useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { Category, RecordInput } from '../types';
import { categoryChoices, recordCategories } from '../utils/recordCategories';
import { ChoiceField, ChoiceSheet } from './ChoiceField';
import '../styles/record-categories.css';

export function RecordCategoryFields({ categories, value, onChange, invalid }: {
  categories: Category[]; value: RecordInput; onChange: (next: RecordInput) => void; invalid?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const options = useMemo(() => categoryChoices(categories), [categories]);
  const { category_id: primary, additional_category_ids: others } = recordCategories(value);
  const available = options.filter(option => option.value !== primary);
  const change = (category_id: string | null, additional_category_ids: string[]) => {
    const next = recordCategories({ category_id, additional_category_ids });
    if (next.category_id === primary && next.additional_category_ids.length === others.length
      && others.every((id, index) => id === next.additional_category_ids[index])) return;
    onChange({ ...value, ...next });
  };
  return <div className="field entry-categories">
    <div className="entry-category-heading">
      <span className="field-label">主分类</span>
      {available.length > 0 && <button type="button" className="text-button" name="additional_category_ids"
        aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        <Plus size={16} aria-hidden />关联分类
      </button>}
    </div>
    <ChoiceField label="主分类" name="category_id" invalid={invalid} value={primary || ''}
      onChange={id => change(id || null, others)}
      options={[
        { value: '', label: others.length ? '移除主分类，改用首个关联分类' : '未分类' },
        ...(primary && !options.some(item => item.value === primary)
          ? [{ value: primary, label: '原分类不可用', disabled: true }] : []),
        ...options,
      ]} />
    {others.length > 0 && <div className="entry-related-categories" role="group" aria-label="已关联分类">
      {others.map(id => {
        const label = options.find(option => option.value === id)?.label || '原分类不可用';
        return <button key={id} type="button" aria-label={`移除关联分类 ${label}`}
          onClick={() => change(primary, others.filter(item => item !== id))}>
          <span>{label}</span><X size={15} aria-hidden />
        </button>;
      })}
    </div>}
    {open && <ChoiceSheet multiple label="关联分类" options={available} value={others}
      hint={primary ? '可多选，账本总额只计算一次。' : '可多选，第一项将作为主分类。'}
      onChange={ids => change(primary, ids)} onClose={() => setOpen(false)} />}
  </div>;
}
