import { describe, expect, it } from 'vitest';
import { categoryTree } from './categoryTree';

const node = (id: string, parent_id?: string) => ({ id, name: id, parent_id });

describe('imported category hierarchies', () => {
  it('orders all levels and prevents moving a branch below itself', () => {
    const categories = [node('leaf','middle'), node('other'), node('root'), node('middle','root')];
    const { rows, parents } = categoryTree(categories, 'root');
    expect(rows.map(({category, depth}) => [category.id, depth])).toEqual([
      ['other', 0], ['root', 0], ['middle', 1], ['leaf', 2],
    ]);
    expect(parents.map(row => row.category.id)).toEqual(['other']);
  });

  it('exposes orphans and cycles once and preserves imported parent ids', () => {
    const categories = [node('a','b'), node('b','a'), node('orphan','missing')];
    const { rows, parents } = categoryTree(categories, 'a');
    expect(rows.map(row => row.category.id)).toEqual(['orphan', 'a', 'b']);
    expect(rows[0].category.parent_id).toBe('missing');
    expect(parents.map(row => row.category.id)).toEqual(['orphan']);
  });
});
