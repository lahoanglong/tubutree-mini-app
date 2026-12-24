import { childrenByParent, deepestCategoryTrail, expandCategoryScope } from './category-scope';

const rows = [
  { id: 'cha', parentId: null },
  { id: 'c1', parentId: 'cha' },
  { id: 'c2', parentId: 'cha' },
  { id: 'c1a', parentId: 'c1' },
  { id: 'la', parentId: null },
];

describe('expandCategoryScope', () => {
  const children = childrenByParent(rows);

  it('danh mục cha trả cha và mọi con cháu', () => {
    expect(expandCategoryScope(children, 'cha').sort()).toEqual(['c1', 'c1a', 'c2', 'cha']);
  });

  it('danh mục lá hoặc id lạ trả đúng [id]', () => {
    expect(expandCategoryScope(children, 'la')).toEqual(['la']);
    expect(expandCategoryScope(children, 'khong-co')).toEqual(['khong-co']);
  });

  it('vòng parentId không treo', () => {
    const loop = childrenByParent([
      { id: 'a', parentId: 'b' },
      { id: 'b', parentId: 'a' },
    ]);
    expect(expandCategoryScope(loop, 'a').sort()).toEqual(['a', 'b']);
  });
});

describe('deepestCategoryTrail', () => {
  type Row = { id: string; parentId: string | null };
  const trail = (ids: string[], list: Row[] = rows) => deepestCategoryTrail(new Map(list.map((r) => [r.id, r])), ids).map((c) => c.id);

  it('lấy nhóm sâu nhất dù gán kèm cha hay gốc khác; bằng sâu thì id đứng trước', () => {
    expect(trail(['la', 'cha', 'c1a', 'c2'])).toEqual(['cha', 'c1', 'c1a']);
    expect(trail(['c2', 'c1'])).toEqual(['cha', 'c2']);
  });

  it('id đã xoá bị bỏ qua; không còn nhóm nào thì rỗng', () => {
    expect(trail(['da-xoa', 'la'])).toEqual(['la']);
    expect(trail(['da-xoa'])).toEqual([]);
    expect(trail([])).toEqual([]);
  });

  it('nhóm tự trỏ vào chính nó là gốc, như cây /categories: nó và nhóm con vẫn có vệt', () => {
    const self: Row[] = [{ id: 'x', parentId: 'x' }, { id: 'y', parentId: 'x' }];
    expect(trail(['x'], self)).toEqual(['x']);
    expect(trail(['y'], self)).toEqual(['x', 'y']);
  });

  it('cha đã xoá coi như gốc; vòng parentId không treo và không thành vệt', () => {
    expect(trail(['x'], [{ id: 'x', parentId: 'da-xoa' }])).toEqual(['x']);
    expect(trail(['a', 'c'], [{ id: 'a', parentId: 'b' }, { id: 'b', parentId: 'a' }, { id: 'c', parentId: 'a' }])).toEqual([]);
  });
});
