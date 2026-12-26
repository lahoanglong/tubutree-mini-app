import type { PrismaClient } from '@prisma/client';
import { deliveredAt, isZonelessTime, pancakeTime } from './external-order.mapper';

type Data = Record<string, unknown>;

const SHIFT_MS = 7 * 3_600_000;
const DAY_MS = 864e5;
const PAGE = 500;
const COLUMNS = ['pancakeInsertedAt', 'pancakeUpdatedAt', 'deliveredAt'] as const;
type Column = (typeof COLUMNS)[number];

export interface TimeMove {
  from: string;
  to: string;
}

/** null ở một cột là không đổi cột đó. */
export type PancakeTimeChange = { id: string; claim: (TimeMove & { id: string }) | null } & Record<Column, TimeMove | null>;

/** `utc`: sửa dòng do bản API cũ ghi. `legacy`: đưa về cách đọc cũ, chỉ dùng ngay trước khi lùi API về bản đọc +07:00. */
export type PancakeTimeTarget = 'utc' | 'legacy';

export interface PancakeTimePlan {
  version: 1;
  to: PancakeTimeTarget;
  changes: PancakeTimeChange[];
  summary: {
    orders: number;
    alreadyRight: number;
    columns: Record<Column, number>;
    claims: number;
    /** Đơn có mốc giao mà lịch sử Pancake không có: mốc là đồng hồ máy chủ, không dời. */
    serverClockDelivered: number;
    /** Đơn có ít nhất một cột không khớp cách đọc nào của payload đã lưu: cột đó để nguyên. */
    unresolved: number;
    /** Đơn có ngày tạo theo giờ Việt Nam đổi sau khi dời. */
    wrongVnDay: number;
  };
}

const isRecord = (v: unknown): v is Data => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Cách đọc của bản API cũ: chuỗi không múi giờ là +07:00. */
function legacyTime(v: unknown): Date | null {
  const at = pancakeTime(v);
  return at && isZonelessTime(v) ? new Date(at.getTime() - SHIFT_MS) : at;
}

const vnDay = (iso: string): string => new Date(Date.parse(iso) + SHIFT_MS).toISOString().slice(0, 10);

/**
 * Tìm các cột còn mang cách đọc kia, bằng cách đọc lại `lastPayload`. Chỉ đọc. Một cột chỉ được dời khi giá trị đang lưu ĐÚNG BẰNG cách đọc kia của
 * payload, nên dòng đã sửa, dòng API mới vừa ghi và mốc đồng hồ máy chủ đều không bao giờ bị dời.
 */
export async function planPancakeTimeBackfill(prisma: Pick<PrismaClient, 'externalOrder'>, to: PancakeTimeTarget = 'utc'): Promise<PancakeTimePlan> {
  const [readFrom, readTo] = to === 'utc' ? [legacyTime, pancakeTime] : [pancakeTime, legacyTime];
  const summary: PancakeTimePlan['summary'] = {
    orders: 0,
    alreadyRight: 0,
    columns: { pancakeInsertedAt: 0, pancakeUpdatedAt: 0, deliveredAt: 0 },
    claims: 0,
    serverClockDelivered: 0,
    unresolved: 0,
    wrongVnDay: 0,
  };
  const changes: PancakeTimeChange[] = [];
  let cursor: string | undefined;
  for (;;) {
    const rows = await prisma.externalOrder.findMany({
      select: {
        id: true,
        pancakeInsertedAt: true,
        pancakeUpdatedAt: true,
        deliveredAt: true,
        lastPayload: true,
        claim: { select: { id: true, state: true, releaseAt: true } },
      },
      orderBy: { id: 'asc' },
      take: PAGE,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    for (const row of rows) {
      summary.orders += 1;
      const data: Data = isRecord(row.lastPayload) ? row.lastPayload : {};
      const read = (time: (v: unknown) => Date | null): Record<Column, Date | null> => ({
        pancakeInsertedAt: time(data['inserted_at']),
        pancakeUpdatedAt: time(data['updated_at']),
        deliveredAt: deliveredAt(data, time),
      });
      const before = read(readFrom);
      const after = read(readTo);
      const change: PancakeTimeChange = { id: row.id, pancakeInsertedAt: null, pancakeUpdatedAt: null, deliveredAt: null, claim: null };
      let unresolved = false;
      for (const col of COLUMNS) {
        const stored = row[col];
        if (!stored) continue;
        const target = after[col];
        if (!target) {
          if (col === 'deliveredAt') summary.serverClockDelivered += 1;
          else unresolved = true;
        } else if (stored.getTime() === target.getTime()) {
          continue;
        } else if (stored.getTime() === before[col]?.getTime()) {
          change[col] = { from: stored.toISOString(), to: target.toISOString() };
          summary.columns[col] += 1;
        } else {
          unresolved = true;
        }
      }
      if (unresolved) summary.unresolved += 1;
      if (!COLUMNS.some((col) => change[col])) {
        if (!unresolved) summary.alreadyRight += 1;
        continue;
      }
      const inserted = change.pancakeInsertedAt;
      if (inserted && vnDay(inserted.from) !== vnDay(inserted.to)) summary.wrongVnDay += 1;
      // Mốc cộng của yêu cầu đang chờ = mốc giao + số ngày giữ. Cách mốc giao cũ không tròn ngày thì nhân viên đã đặt theo cách khác: để nguyên.
      const { claim } = row;
      if (change.deliveredAt && claim?.releaseAt && (claim.state === 'PENDING' || claim.state === 'REVIEW')) {
        const held = claim.releaseAt.getTime() - Date.parse(change.deliveredAt.from);
        if (held >= 0 && held % DAY_MS === 0) {
          change.claim = { id: claim.id, from: claim.releaseAt.toISOString(), to: new Date(Date.parse(change.deliveredAt.to) + held).toISOString() };
          summary.claims += 1;
        }
      }
      changes.push(change);
    }
    if (rows.length < PAGE) break;
    cursor = rows[rows.length - 1]!.id;
  }
  return { version: 1, to, changes, summary };
}

/** Đọc lại tệp kế hoạch: sai một dòng, hoặc có bước dời khác đúng 7 tiếng, thì dừng, không ghi phần còn lại. */
export function assertPancakeTimePlan(file: unknown): PancakeTimeChange[] {
  if (!isRecord(file) || file['version'] !== 1 || !Array.isArray(file['changes'])) throw new Error('Không phải tệp kế hoạch sửa giờ đơn sàn (cần version 1 và "changes")');
  const seen = new Set<string>();
  const directions = new Set<number>();
  const bad = (raw: unknown): never => {
    throw new Error(`Dòng kế hoạch hỏng hoặc lặp: ${JSON.stringify(raw)}`);
  };
  const move = (v: unknown, raw: unknown): TimeMove | null => {
    if (v === null) return null;
    if (!isRecord(v) || typeof v['from'] !== 'string' || typeof v['to'] !== 'string') return bad(raw);
    const shift = Date.parse(v['to']) - Date.parse(v['from']);
    if (Math.abs(shift) !== SHIFT_MS) return bad(raw);
    directions.add(shift);
    return { from: v['from'], to: v['to'] };
  };
  const changes = file['changes'].map((raw: unknown): PancakeTimeChange => {
    if (!isRecord(raw) || typeof raw['id'] !== 'string' || !raw['id'] || seen.has(raw['id'])) return bad(raw);
    seen.add(raw['id']);
    const claimId = isRecord(raw['claim']) ? raw['claim']['id'] : null;
    const claimMove = move(raw['claim'], raw);
    if (claimMove && (typeof claimId !== 'string' || !claimId)) return bad(raw);
    const change: PancakeTimeChange = {
      id: raw['id'],
      pancakeInsertedAt: move(raw['pancakeInsertedAt'], raw),
      pancakeUpdatedAt: move(raw['pancakeUpdatedAt'], raw),
      deliveredAt: move(raw['deliveredAt'], raw),
      claim: claimMove ? { id: claimId as string, ...claimMove } : null,
    };
    if (!COLUMNS.some((col) => change[col]) || (change.claim && !change.deliveredAt)) return bad(raw);
    return change;
  });
  if (directions.size > 1) throw new Error('Tệp kế hoạch lẫn hai chiều dời');
  return changes;
}

/**
 * Ghi (`apply`) hoặc trả lại (`undo`) đúng các dòng của kế hoạch trong một giao dịch. Chỉ ghi dòng mà mọi cột sắp đổi còn đúng giá trị lúc lập kế hoạch, nên
 * chạy lại không cộng thêm và không đè bản tin mới. Dùng SQL để không đẩy `updatedAt` (cron đơn chat và hạn xoá SĐT dựa vào cột đó). Không gửi tin,
 * không cộng điểm.
 */
export async function writePancakeTimes(
  prisma: Pick<PrismaClient, '$transaction'>,
  changes: readonly PancakeTimeChange[],
  mode: 'apply' | 'undo',
): Promise<{ orders: number; claims: number }> {
  const ends = (m: TimeMove | null) => (m ? (mode === 'apply' ? [m.from, m.to] : [m.to, m.from]) : [null, null]);
  const rows = changes.map((c) => {
    const [insFrom, insTo] = ends(c.pancakeInsertedAt);
    const [updFrom, updTo] = ends(c.pancakeUpdatedAt);
    const [delFrom, delTo] = ends(c.deliveredAt);
    const [relFrom, relTo] = ends(c.claim);
    return { id: c.id, insFrom, insTo, updFrom, updTo, delFrom, delTo, claimId: c.claim?.id ?? null, relFrom, relTo };
  });
  return prisma.$transaction(
    async (tx) => {
      // Cùng thứ tự khoá với cron cộng điểm (đơn trước, claim sau) và cùng thứ tự id giữa hai lượt chạy script.
      await tx.$queryRaw`SELECT "id" FROM "external_orders" WHERE "id" = ANY(${rows.map((r) => r.id)}::text[]) ORDER BY "id" FOR UPDATE`;
      const written = await tx.$queryRaw<{ id: string }[]>`
        UPDATE "external_orders" o
           SET "pancakeInsertedAt" = COALESCE(p."insTo" AT TIME ZONE 'UTC', o."pancakeInsertedAt"),
               "pancakeUpdatedAt" = COALESCE(p."updTo" AT TIME ZONE 'UTC', o."pancakeUpdatedAt"),
               "deliveredAt" = COALESCE(p."delTo" AT TIME ZONE 'UTC', o."deliveredAt")
          FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
            AS p("id" text, "insFrom" timestamptz, "insTo" timestamptz, "updFrom" timestamptz, "updTo" timestamptz, "delFrom" timestamptz, "delTo" timestamptz)
         WHERE o."id" = p."id"
           AND (p."insFrom" IS NULL OR o."pancakeInsertedAt" = p."insFrom" AT TIME ZONE 'UTC')
           AND (p."updFrom" IS NULL OR o."pancakeUpdatedAt" = p."updFrom" AT TIME ZONE 'UTC')
           AND (p."delFrom" IS NULL OR o."deliveredAt" = p."delFrom" AT TIME ZONE 'UTC')
        RETURNING o."id"`;
      const ids = new Set(written.map((r) => r.id));
      const claimRows = rows.filter((r) => r.claimId !== null && ids.has(r.id));
      if (claimRows.length === 0) return { orders: ids.size, claims: 0 };
      const claims = await tx.$executeRaw`
        UPDATE "external_points_claims" c SET "releaseAt" = p."relTo" AT TIME ZONE 'UTC'
          FROM jsonb_to_recordset(${JSON.stringify(claimRows)}::jsonb) AS p("claimId" text, "relFrom" timestamptz, "relTo" timestamptz)
         WHERE c."id" = p."claimId" AND c."state" IN ('PENDING', 'REVIEW') AND c."releaseAt" = p."relFrom" AT TIME ZONE 'UTC'`;
      return { orders: ids.size, claims };
    },
    { timeout: 60_000, maxWait: 10_000 },
  );
}
