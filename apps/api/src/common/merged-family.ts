import type { Prisma } from '@prisma/client';

type UserDb = Pick<Prisma.TransactionClient, 'user'>;

const MAX_DEPTH = 8;

/**
 * Họ tài khoản đã gộp, theo lô. `roots` có thể lẫn id nguồn và id đích: mỗi id được quy về tài khoản ĐÍCH trước (canonicalIds), rồi với mỗi đích trả
 * [đích, mọi tài khoản có chuỗi mergedIntoId về đích] (tối đa 8 bước, duyệt từng tầng, một truy vấn mỗi tầng cho cả lô). `family` có khoá cho cả id
 * truyền vào lẫn đích (id nguồn trỏ tới họ của đích); `owner` quy mọi id trong họ về đích. notification_logs của tài khoản nguồn nằm lại ở nguồn khi
 * gộp, nên mọi chỗ chống gửi trùng tra log theo user phải tra theo cả họ này, không chỉ id đích.
 */
export async function mergedFamilies(db: UserDb, roots: readonly string[]): Promise<{ family: Map<string, string[]>; owner: Map<string, string> }> {
  const canon = await canonicalIds(db, roots);
  const targets = [...new Set([...canon.values()])];
  const owner = new Map<string, string>();
  for (const r of targets) owner.set(r, r);
  let frontier = [...targets];
  for (let depth = 0; depth < MAX_DEPTH && frontier.length > 0; depth++) {
    const rows = await db.user.findMany({ where: { mergedIntoId: { in: frontier } }, select: { id: true, mergedIntoId: true } });
    frontier = [];
    for (const row of rows) {
      if (owner.has(row.id) || !row.mergedIntoId) continue;
      owner.set(row.id, owner.get(row.mergedIntoId)!);
      frontier.push(row.id);
    }
  }
  const family = new Map<string, string[]>();
  for (const r of targets) family.set(r, [r]);
  for (const [id, root] of owner) if (id !== root) family.get(root)!.push(id);
  for (const r of roots) if (!family.has(r)) family.set(r, family.get(canon.get(r) ?? r)!);
  for (const r of roots) owner.set(r, canon.get(r) ?? r);
  return { family, owner };
}

/** Quy từng id về tài khoản đích (id không gộp thì giữ nguyên); theo lô, tối đa 8 bước. */
export async function canonicalIds(db: UserDb, ids: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  let pending = new Map<string, string>(ids.map((id) => [id, id]));
  for (let depth = 0; depth < MAX_DEPTH && pending.size > 0; depth++) {
    const rows = await db.user.findMany({ where: { id: { in: [...new Set(pending.values())] } }, select: { id: true, mergedIntoId: true } });
    const next = new Map<string, string>();
    const parent = new Map(rows.map((r) => [r.id, r.mergedIntoId]));
    for (const [orig, cur] of pending) {
      const up = parent.get(cur);
      if (up && up !== cur) next.set(orig, up);
      else out.set(orig, cur);
    }
    pending = next;
  }
  for (const [orig, cur] of pending) out.set(orig, cur);
  return out;
}
