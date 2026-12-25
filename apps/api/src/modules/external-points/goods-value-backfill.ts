import type { Prisma, PrismaClient } from '@prisma/client';
import { goodsReadings, goodsValue } from './external-order.mapper';
import { claimPoints } from './external-points-rate';

type Data = Record<string, unknown>;

export interface GoodsValueChange {
  id: string;
  before: number | null;
  after: number | null;
  /** `pancakeUpdatedAt` lúc lập kế hoạch: Pancake gửi bản mới hơn thì dòng này đã được tính lại, bỏ qua. */
  at: string | null;
}

export interface BasisTotal {
  orders: number;
  goods: number;
  points: number;
}

export interface GoodsValuePlan {
  version: 1;
  changes: GoodsValueChange[];
  summary: {
    orders: number;
    nullBefore: number;
    nullAfter: number;
    lowered: number;
    /** Tổng trên mọi đơn sàn đã lưu (kể cả đơn huỷ), chưa áp trần tháng: để so mức giữa các cách tính, không phải điểm sẽ phát. */
    byBasis: Record<'list' | 'lines' | 'pancake' | 'lowest', BasisTotal>;
  };
}

const isRecord = (v: unknown): v is Data => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Tính lại tiền hàng của mọi đơn sàn từ `lastPayload` đã lưu. Chỉ đọc. */
export async function planGoodsValueBackfill(prisma: Pick<PrismaClient, 'externalOrder'>, earnPct: number): Promise<GoodsValuePlan> {
  const rows = await prisma.externalOrder.findMany({
    where: { source: 'MARKETPLACE' },
    select: { id: true, goodsValue: true, lastPayload: true, pancakeUpdatedAt: true },
    orderBy: { id: 'asc' },
  });
  const zero = (): BasisTotal => ({ orders: 0, goods: 0, points: 0 });
  const byBasis = { list: zero(), lines: zero(), pancake: zero(), lowest: zero() };
  const add = (t: BasisTotal, goods: number | null) => {
    if (goods === null || goods <= 0) return;
    t.orders += 1;
    t.goods += goods;
    t.points += claimPoints(goods, earnPct) ?? 0;
  };
  const changes: GoodsValueChange[] = [];
  let nullAfter = 0;
  let lowered = 0;
  for (const row of rows) {
    const payload = isRecord(row.lastPayload) ? (row.lastPayload as Data) : {};
    const readings = goodsReadings(payload);
    // Bản lưu không đủ dòng hàng để kết luận (vd đơn chỉ có webhook một phần): giữ số đang có.
    const computed = goodsValue(payload);
    // Thiếu số của Pancake: chỉ hạ, không nâng số đang có (cùng luật với lúc nạp đơn).
    const keepLower = readings?.pancake === null && row.goodsValue !== null && computed !== null && computed > row.goodsValue;
    const after = readings && !keepLower ? computed : row.goodsValue;
    if (after === null) nullAfter += 1;
    if (row.goodsValue !== null && after !== null && after < row.goodsValue) lowered += 1;
    if (after !== row.goodsValue) changes.push({ id: row.id, before: row.goodsValue, after, at: row.pancakeUpdatedAt?.toISOString() ?? null });
    add(byBasis.list, readings?.list ?? null);
    add(byBasis.lines, readings?.lines ?? null);
    add(byBasis.pancake, readings?.pancake ?? null);
    add(byBasis.lowest, after);
  }
  return { version: 1, changes, summary: { orders: rows.length, nullBefore: rows.filter((r) => r.goodsValue === null).length, nullAfter, lowered, byBasis } };
}

const isGoods = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 2_147_483_647);

/** Đọc lại tệp kế hoạch: sai một dòng thì dừng, không ghi phần còn lại. */
export function assertGoodsValuePlan(file: unknown): GoodsValueChange[] {
  if (!isRecord(file) || file['version'] !== 1 || !Array.isArray(file['changes'])) throw new Error('Không phải tệp kế hoạch tính lại tiền hàng (cần version 1 và "changes")');
  const seen = new Set<string>();
  return file['changes'].map((raw: unknown) => {
    const c = (isRecord(raw) ? raw : {}) as Partial<GoodsValueChange>;
    const atOk = c.at === null || (typeof c.at === 'string' && !Number.isNaN(Date.parse(c.at)));
    if (typeof c.id !== 'string' || !c.id || seen.has(c.id) || !isGoods(c.before) || !isGoods(c.after) || !atOk) throw new Error(`Dòng kế hoạch hỏng hoặc lặp: ${JSON.stringify(raw)}`);
    seen.add(c.id);
    return { id: c.id, before: c.before, after: c.after, at: c.at as string | null };
  });
}

/**
 * Ghi (`apply`) hoặc trả lại (`undo`) đúng các dòng của kế hoạch trong một giao dịch: hoặc ghi hết, hoặc không ghi gì. Chỉ đổi `goodsValue`; không tạo claim,
 * không cộng điểm, không gửi tin. Bỏ qua dòng đã khác lúc lập kế hoạch và đơn có claim đã cộng điểm. Chạy lại không ghi thêm. Trả id đã ghi.
 */
export async function writeGoodsValues(prisma: Pick<PrismaClient, '$transaction'>, changes: readonly GoodsValueChange[], mode: 'apply' | 'undo'): Promise<string[]> {
  const rows = changes.map((c) => ({ id: c.id, from: mode === 'apply' ? c.before : c.after, to: mode === 'apply' ? c.after : c.before, at: c.at }));
  return prisma.$transaction((tx) => writeRows(tx, rows), { timeout: 60_000, maxWait: 10_000 });
}

async function writeRows(tx: Prisma.TransactionClient, rows: readonly { id: string; from: number | null; to: number | null; at: string | null }[]): Promise<string[]> {
  // Khoá đơn ở câu riêng: cron cộng điểm giữ đơn FOR SHARE mà không sửa dòng đơn, nên chỉ câu lệnh SAU khi chờ khoá mới thấy claim vừa CREDITED.
  await tx.$queryRaw`SELECT "id" FROM "external_orders" WHERE "id" = ANY(${rows.map((r) => r.id)}::text[]) ORDER BY "id" FOR UPDATE`;
  const written = await tx.$queryRaw<{ id: string }[]>`
    UPDATE "external_orders" o SET "goodsValue" = p."to"
      FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS p("id" text, "from" int, "to" int, "at" timestamptz)
     WHERE o."id" = p."id"
       AND o."goodsValue" IS NOT DISTINCT FROM p."from"
       AND o."pancakeUpdatedAt" IS NOT DISTINCT FROM (p."at" AT TIME ZONE 'UTC')
       AND NOT EXISTS (SELECT 1 FROM "external_points_claims" c WHERE c."externalOrderId" = o."id" AND c."state" = 'CREDITED')
    RETURNING o."id"`;
  return written.map((r) => r.id);
}
