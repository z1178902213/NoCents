import { useMemo, type Dispatch, type SetStateAction } from 'react';
import { Check, ChevronRight, Pencil, Tags } from 'lucide-react';
import { buildBranches, toggleBranch, visibleBranches, type TreeOption } from '../utils/taxonomyTree';
import '../styles/taxonomy-tree.css';

export function TaxonomyTree({ options, expanded, setExpanded, selected, tagCounts, onChoose }: {
  options: TreeOption[];
  expanded: Set<string>;
  setExpanded: Dispatch<SetStateAction<Set<string>>>;
  selected?: string[];
  tagCounts?: Map<string, number>;
  onChoose: (id: string) => void;
}) {
  const tree = useMemo(() => buildBranches(options), [options]);
  const rows = useMemo(() => visibleBranches(tree, expanded), [tree, expanded]);
  const chosen = new Set(selected);
  const counts = new Map<string, number>();
  if (chosen.size) {
    for (const option of options) {
      if (!chosen.has(option.value)) continue;
      for (const part of option.trail?.slice(0, -1) ?? []) counts.set(part.key, (counts.get(part.key) ?? 0) + 1);
    }
  }
  return <div className="taxonomy-tree">
    {rows.map(({ node, depth }) => {
      const { option, title, key } = node;
      const open = expanded.has(key);
      const active = !!option && chosen.has(option.value);
      const count = counts.get(key);
      const hasChildren = node.children.length > 0;
      const marker = node.color
        ? <i aria-hidden style={{ background: node.color }} />
        : key.startsWith('group:') ? <Tags size={16} aria-hidden /> : null;
      const select = (item: TreeOption) => <button type="button"
        className={hasChildren ? 'tree-action' : 'tree-leaf'} disabled={item.disabled}
        aria-label={selected ? (hasChildren ? `选择本级 ${item.label}` : item.label) : `编辑${item.label}`}
        aria-pressed={selected ? active : undefined} onClick={() => onChoose(item.value)}>
        {!hasChildren && <>{marker}<span>{title}</span>
          {tagCounts && <small>{tagCounts.get(item.value) ?? 0} 笔</small>}</>}
        {selected ? (active ? <Check size={18} aria-hidden /> : hasChildren ? '选本级' : null)
          : <Pencil size={15} aria-hidden />}
      </button>;
      return <div key={key} className="tree-row" data-level={depth ? 'child' : 'root'}
        style={{ paddingInlineStart: `${Math.min(depth, 4) * 1.18}rem` }}>
        {hasChildren && <button type="button" className="tree-branch" aria-expanded={open}
          aria-label={`${open ? '收起' : '展开'}${title}`}
          onClick={() => setExpanded(previous => toggleBranch(previous, node))}>
          <ChevronRight className="tree-chevron" size={17} aria-hidden />
          {marker}<span>{title}</span>
          <small className={count ? 'tree-picked' : ''}>{count ? `已选 ${count}` : node.children.length}</small>
        </button>}
        {option && select(option)}
      </div>;
    })}
  </div>;
}
