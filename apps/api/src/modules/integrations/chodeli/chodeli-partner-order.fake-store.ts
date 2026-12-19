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
  createdAt: Date;
  ackedAt: Date | null;
  cancelAckedAt: Date | null;
};

type Where = {
  orderCode?: string | { in: string[] };
  cancelRequestedAt?: null;
  pushState?: string | { not: string };
  updatedAt?: { lt: Date };
  cancelConfirmedAt?: null;
  createdAt?: { gte: Date };
  cancelResult?: null;
  ackedAt?: null;
  OR?: { cancelResult: null | { notIn: string[] } }[];
};
const KNOWN_WHERE = new Set([
  'orderCode',
  'cancelRequestedAt',
  'cancelConfirmedAt',
  'pushState',
  'updatedAt',
  'createdAt',
  'OR',
  'cancelResult',
  'ackedAt',
]);
const KNOWN_FIND = new Set(['where', 'select', 'orderBy', 'take']);

export function fakePushStore(seed: Partial<FakePushRow>[] = []) {
  const rows = new Map<string, FakePushRow>();
  const blank = (orderCode: string): FakePushRow => ({
    orderCode,
    pushState: 'UNKNOWN',
    pushAttempts: 0,
    pushInFlightUntil: null,
    pushConfirmedAt: null,
    cancelRequestedAt: null,
    cancelConfirmedAt: null,
    cancelResult: null,
    updatedAt: new Date(),
    createdAt: new Date(),
    ackedAt: null,
    cancelAckedAt: null,
  });
  // Dòng gieo sẵn là dòng đã nhận lượt POST ít nhất một lần (pushAttempts 0 chỉ có giữa upsert và lúc nhận lượt); muốn ca đó thì gieo rõ pushAttempts: 0.
  for (const s of seed) rows.set(s.orderCode!, { ...blank(s.orderCode!), pushAttempts: 1, ...s });
  const apply = (row: FakePushRow, data: Record<string, unknown>) => {
    row.updatedAt = new Date();
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object' && !(v instanceof Date) && !('increment' in (v as object)))
        throw new Error(`fake-store: giá trị data không hiểu cho ${k}`);
      if (v && typeof v === 'object' && 'increment' in (v as object))
        (row as unknown as Record<string, number>)[k] =
          ((row as unknown as Record<string, number>)[k] ?? 0) +
          (v as { increment: number }).increment;
      else (row as unknown as Record<string, unknown>)[k] = v;
    }
  };
  const match = (r: FakePushRow, where: Where) => {
    for (const k of Object.keys(where))
      if (!KNOWN_WHERE.has(k)) throw new Error(`fake-store: điều kiện where không hiểu: ${k}`);
    if (where.cancelRequestedAt !== undefined && where.cancelRequestedAt !== null)
      throw new Error('fake-store: cancelRequestedAt chỉ hiểu null');
    if (
      where.pushState !== undefined &&
      typeof where.pushState !== 'string' &&
      !('not' in where.pushState)
    )
      throw new Error('fake-store: pushState chỉ hiểu chuỗi hoặc {not}');
    if (
      where.OR &&
      !where.OR.some((c) =>
        c.cancelResult === null
          ? r.cancelResult === null
          : !c.cancelResult.notIn.includes(r.cancelResult ?? ''),
      )
    )
      return false;
    if (where.ackedAt === null && r.ackedAt !== null) return false;
    if (where.cancelResult !== undefined && where.cancelResult !== null)
      throw new Error('fake-store: cancelResult chỉ hiểu null');
    if (where.cancelResult === null && r.cancelResult !== null) return false;
    if (where.cancelConfirmedAt === null && r.cancelConfirmedAt !== null) return false;
    if (where.createdAt && r.createdAt.getTime() < where.createdAt.gte.getTime()) return false;
    if (where.updatedAt && r.updatedAt.getTime() >= where.updatedAt.lt.getTime()) return false;
    const c = where.orderCode;
    if (typeof c === 'string' && r.orderCode !== c) return false;
    if (c && typeof c === 'object' && !c.in.includes(r.orderCode)) return false;
    if (where.cancelRequestedAt === null && r.cancelRequestedAt !== null) return false;
    if (typeof where.pushState === 'string' && r.pushState !== where.pushState) return false;
    if (
      where.pushState &&
      typeof where.pushState === 'object' &&
      r.pushState === where.pushState.not
    )
      return false;
    return true;
  };
  return {
    rows,
    findUnique: jest.fn(
      async ({ where }: { where: { orderCode: string } }) => rows.get(where.orderCode) ?? null,
    ),
    findMany: jest.fn(
      async (args: {
        where: Where;
        select?: unknown;
        orderBy?: { updatedAt: 'asc' | 'desc' };
        take?: number;
      }) => {
        for (const k of Object.keys(args))
          if (!KNOWN_FIND.has(k)) throw new Error(`fake-store: tham số findMany không hiểu: ${k}`);
        let out = [...rows.values()].filter((r) => match(r, args.where));
        if (args.orderBy)
          out = out.sort(
            (a, b) =>
              (a.updatedAt.getTime() - b.updatedAt.getTime()) *
              (args.orderBy!.updatedAt === 'asc' ? 1 : -1),
          );
        return args.take ? out.slice(0, args.take) : out;
      },
    ),
    upsert: jest.fn(
      async ({
        where,
        create,
        update,
      }: {
        where: { orderCode: string };
        create: Partial<FakePushRow>;
        update: Record<string, unknown>;
      }) => {
        const existing = rows.get(where.orderCode);
        if (existing) apply(existing, update);
        else rows.set(where.orderCode, { ...blank(where.orderCode), ...create });
        return rows.get(where.orderCode);
      },
    ),
    update: jest.fn(
      async ({ where, data }: { where: { orderCode: string }; data: Record<string, unknown> }) => {
        const r = rows.get(where.orderCode);
        if (!r) throw new Error('P2025');
        apply(r, data);
        return r;
      },
    ),
    updateMany: jest.fn(
      async ({ where, data }: { where: Where; data: Record<string, unknown> }) => {
        const hit = [...rows.values()].filter((r) => match(r, where));
        for (const r of hit) apply(r, data);
        return { count: hit.length };
      },
    ),
  };
}
