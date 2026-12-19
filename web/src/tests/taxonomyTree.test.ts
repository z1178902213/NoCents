import { describe, expect, it } from 'vitest';
import { categoryChoices } from '../utils/recordCategories';
import { buildBranches, tagChoices, visibleBranches, toggleBranch } from '../utils/taxonomyTree';
import { choiceMatches } from '../utils/choiceMatches';

const categories = [
  { id: 'cup', name: '咖啡', parent_id: 'drink' },
  { id: 'food', name: '餐饮' },
  { id: 'drink', name: '饮品', parent_id: 'food' },
  { id: 'work', name: '工作 / 定制' },
  { id: 'other', name: '咖啡', parent_id: 'work' },
];

describe('分类和标签的分组', () => {
  it('默认只显示顶层，每次展开一级，收起父级不会误收其他组', () => {
    const tree = buildBranches(categoryChoices(categories));
    let expanded = new Set<string>();
    const titles = () => visibleBranches(tree, expanded).map(({ node }) => node.title);
    expect(titles()).toEqual(['餐饮', '工作 / 定制']);
    expanded = toggleBranch(expanded, tree[0]);
    expect(titles()).toEqual(['餐饮', '饮品', '工作 / 定制']);
    expanded = toggleBranch(expanded, tree[0].children[0]);
    expanded = toggleBranch(expanded, tree[1]);
    expect(titles()).toEqual(['餐饮', '饮品', '咖啡', '工作 / 定制', '咖啡']);
    expanded = toggleBranch(expanded, tree[0]);
    expect(titles()).toEqual(['餐饮', '工作 / 定制', '咖啡']);
    expect(expanded.size).toBe(1);
    expect(choiceMatches(categoryChoices(categories), '餐饮 咖啡', []).map(x => x.value)).toEqual(['cup']);
  });
  it('主分类从关联分类剔除后，仍可展开它的下级，但不能再次选择它', () => {
    const tree = buildBranches(categoryChoices(categories).filter(item => item.value !== 'food'));
    expect(tree[0].option).toBeUndefined();
    expect(tree[0].children[0].option?.value).toBe('drink');
    expect(tree[0].children[0].children[0].option?.value).toBe('cup');
  });
  it('预置标签分主题折叠，自定义和历史标签可找回，所有值保持不变', () => {
    const tags = ['旅行', '网购', '旧标签', '午餐', '外卖', 'AA制'];
    const tree = buildBranches(tagChoices(tags));
    expect(tree.flatMap(node => node.children.map(child => child.option?.value)).sort()).toEqual([...tags].sort());
    expect(tree.find(node => node.title === '自定义标签')?.children[0].title).toBe('旧标签');
    expect(tree.find(node => node.title === '餐饮与食材')?.children.map(child => child.title)).toEqual(['午餐', '外卖']);
    expect(visibleBranches(tree, new Set()).every(row => row.depth === 0)).toBe(true);
  });
});
