/** Danh mục cha → các con trực tiếp, từ các dòng `{ id, parentId }`. */
export function childrenByParent(rows: readonly { id: string; parentId: string | null }[]): Map<string, string[]> {
  const children = new Map<string, string[]>();
  for (const r of rows) {
    if (!r.parentId) continue;
    const list = children.get(r.parentId) ?? [];
    list.push(r.id);
    children.set(r.parentId, list);
  }
  return children;
}

/** `[id, ...mọi con cháu]` của một danh mục; id lạ hoặc danh mục lá trả `[id]`. Có `visited` nên vòng `parentId` không treo. */
export function expandCategoryScope(children: ReadonlyMap<string, string[]>, id: string): string[] {
  const scope = [id];
  const visited = new Set(scope);
  for (let i = 0; i < scope.length; i++) {
    for (const child of children.get(scope[i]!) ?? []) {
      if (visited.has(child)) continue;
      visited.add(child);
      scope.push(child);
    }
  }
  return scope;
}

/**
 * Vệt danh mục của sản phẩm (gốc → nhóm sát nhất): trong các id được gán, lấy nhóm nằm sâu nhất trong cây; bằng sâu thì id đứng trước. Id đã xoá thì bỏ
 * qua, không còn nhóm nào thì rỗng. Cha đã xoá hay trỏ vào chính mình coi như gốc (như cây `/categories`); nhóm nằm trong vòng `parentId` không có gốc nên cũng bỏ qua.
 */
export function deepestCategoryTrail<T extends { id: string; parentId: string | null }>(byId: ReadonlyMap<string, T>, ids: readonly string[]): T[] {
  let best: T[] = [];
  for (const id of ids) {
    const trail: T[] = [];
    const visited = new Set<string>();
    let cur = byId.get(id);
    while (cur && !visited.has(cur.id)) {
      visited.add(cur.id);
      trail.unshift(cur);
      cur = cur.parentId && cur.parentId !== cur.id ? byId.get(cur.parentId) : undefined;
    }
    if (!cur && trail.length > best.length) best = trail;
  }
  return best;
}
