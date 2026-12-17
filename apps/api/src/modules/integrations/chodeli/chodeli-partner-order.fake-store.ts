/** Kho giả trong bộ nhớ cho bảng `partner_order_pushes` (chỉ dùng trong spec). */
export type FakePushRow = {
  orderCode: string;
  pushState: string;
  pushAttempts: number;
  pushInFlightUntil: Date | null;
  pushConfirmedAt: Date | null;
  cancelRequestedAt: Date | null;
  cancelConfirmedAt: Date | null;
  cancelResult: string | null;
  updatedAt: Date;
};

type Where = { orderCode?: string | { in: string[] }; cancelRequestedAt?: null; pushState?: string | { not: string }; updatedAt?: { lt: Date } };
const KNOWN_WHERE = new Set(['orderCode', 'cancelRequestedAt', 'pushState', 'updatedAt']);

export function fakePushStore(seed: Partial<FakePushRow>[] = []) {
  const rows = new Map<string, FakePushRow>();
  const blank = (orderCode: string): FakePushRow => ({ orderCode, pushState: 'UNKNOWN', pushAttempts: 0, pushInFlightUntil: null, pushConfirmedAt: null, cancelRequestedAt: null, cancelConfirmedAt: null, cancelResult: null, updatedAt: new Date() });
  for (const s of seed) rows.set(s.orderCode!, { ...blank(s.orderCode!), ...s });
  const apply = (row: FakePushRow, data: Record<string, unknown>) => {
    row.updatedAt = new Date();
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object' && !(v instanceof Date) && !('increment' in (v as object))) throw new Error(`fake-store: giá trị data không hiểu cho ${k}`);
      if (v && typeof v === 'object' && 'increment' in (v as object)) (row as unknown as Record<string, number>)[k] = ((row as unknown as Record<string, number>)[k] ?? 0) + (v as { increment: number }).increment;
      else (row as unknown as Record<string, unknown>)[k] = v;
    }
  };
  const match = (r: FakePushRow, where: Where) => {
    for (const k of Object.keys(where)) if (!KNOWN_WHERE.has(k)) throw new Error(`fake-store: điều kiện where không hiểu: ${k}`);
    if (where.cancelRequestedAt !== undefined && where.cancelRequestedAt !== null) throw new Error('fake-store: cancelRequestedAt chỉ hiểu null');
    if (where.pushState !== undefined && typeof where.pushState !== 'string' && !('not' in where.pushState)) throw new Error('fake-store: pushState chỉ hiểu chuỗi hoặc {not}');
    if (where.updatedAt && r.updatedAt.getTime() >= where.updatedAt.lt.getTime()) return false;
    const c = where.orderCode;
    if (typeof c === 'string' && r.orderCode !== c) return false;
    if (c && typeof c === 'object' && !c.in.includes(r.orderCode)) return false;
    if (where.cancelRequestedAt === null && r.cancelRequestedAt !== null) return false;
    if (typeof where.pushState === 'string' && r.pushState !== where.pushState) return false;
    if (where.pushState && typeof where.pushState === 'object' && r.pushState === where.pushState.not) return false;
    return true;
  };
  return {
    rows,
    findUnique: jest.fn(async ({ where }: { where: { orderCode: string } }) => rows.get(where.orderCode) ?? null),
    findMany: jest.fn(async ({ where }: { where: Where }) => [...rows.values()].filter((r) => match(r, where))),
    upsert: jest.fn(async ({ where, create, update }: { where: { orderCode: string }; create: Partial<FakePushRow>; update: Record<string, unknown> }) => {
      const existing = rows.get(where.orderCode);
      if (existing) apply(existing, update);
      else rows.set(where.orderCode, { ...blank(where.orderCode), ...create });
      return rows.get(where.orderCode);
    }),
    update: jest.fn(async ({ where, data }: { where: { orderCode: string }; data: Record<string, unknown> }) => {
      const r = rows.get(where.orderCode);
      if (!r) throw new Error('P2025');
      apply(r, data);
      return r;
    }),
    updateMany: jest.fn(async ({ where, data }: { where: Where; data: Record<string, unknown> }) => {
      const hit = [...rows.values()].filter((r) => match(r, where));
      for (const r of hit) apply(r, data);
      return { count: hit.length };
    }),
  };
}
