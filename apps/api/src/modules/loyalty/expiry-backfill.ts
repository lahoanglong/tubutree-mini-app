import { Prisma, type PrismaClient } from '@prisma/client';

/**
 * Backfill một lần: mã giảm giá cá nhân tự cấp và lô điểm tạo trước khi hạn được chốt "hết ngày" (23:59:59.999 giờ VN)
 * còn mang hạn giữa ngày (now + N ngày). Khách đã được nói "dùng tới ngày D" nên phải dùng được hết ngày D.
 *
 * Quy tắc an toàn:
 *  - CHỈ kéo dài: hạn mới = cuối ngày VN của chính ngày hết hạn hiện tại, và chỉ ghi khi hạn mới > hạn cũ. Không rút ngắn dòng nào.
 *  - CHỈ dòng còn hạn (hạn > now). Dòng đã hết hạn không đụng: cron đã trừ điểm / mã đã không dùng được, kéo lại sẽ hồi sinh.
 *  - Idempotent: dòng đã ở cuối ngày không còn khớp điều kiện, chạy lần hai = 0 dòng.
 *  - Mặc định chỉ đếm (dry-run). `apply` ghi trong 1 transaction có statement_timeout.
 *
 * Phạm vi mã: chỉ mã cá nhân do VouchersService.grant cấp (scope USER_GROUP, scopeMeta có userId + reason, không thuộc lô thẻ in, admin chưa sửa).
 * Mã admin tạo tay, mã admin đã sửa hạn, mã lô in giữ nguyên hạn người tạo đã chọn. Mã vòng quay, vườn, mua chung và voucher đổi điểm (không có reason)
 * KHÔNG nằm trong phạm vi: chờ chủ quyết. Không chạy --apply trong 10 phút quanh 00:00 giờ VN (cron hết hạn điểm chạy 00:00:30).
 * Phạm vi điểm: points_transactions delta > 0 có expiresAt; lô CONVERTED không có hạn nên không bao giờ khớp.
 *
 * Cột DateTime của Prisma là `timestamp(3)` không múi giờ lưu UTC: phải gắn 'UTC' trước rồi mới đổi sang giờ VN.
 */
export const EXPIRY_BACKFILL_TZ = 'Asia/Ho_Chi_Minh';
export const EXPIRY_BACKFILL_SAMPLE = 5;
export const EXPIRY_BACKFILL_STATEMENT_TIMEOUT_MS = 60_000;

export type ExpiryBackfillTable = 'coupons' | 'points_transactions';

export interface ExpiryBackfillTableReport {
  table: ExpiryBackfillTable;
  /** Số dòng sẽ được kéo dài (dry-run) hoặc đã kéo dài (apply). */
  rows: number;
  /** Tối đa 5 id mẫu, KHÔNG kèm số điện thoại hay tên khách. */
  sampleIds: string[];
}

export interface ExpiryBackfillReport {
  applied: boolean;
  now: Date;
  tables: ExpiryBackfillTableReport[];
}

// Cuối ngày VN của ngày chứa `col`, trả lại kiểu timestamp UTC (cùng kiểu cột Prisma).
const eodVn = (col: string) =>
  Prisma.raw(
    `((((${col} AT TIME ZONE 'UTC') AT TIME ZONE '${EXPIRY_BACKFILL_TZ}')::date + 1)::timestamp AT TIME ZONE '${EXPIRY_BACKFILL_TZ}') AT TIME ZONE 'UTC' - interval '1 millisecond'`,
  );

// Prisma binds a raw Date as timestamptz; comparing it with a timestamp column would cast through the session TimeZone. Convert explicitly to UTC wall time.
const nowUtc = (now: Date) => Prisma.sql`(${now}::timestamptz AT TIME ZONE 'UTC')`;

function couponWhere(now: Date) {
  const target = eodVn('"endAt"');
  return Prisma.sql`"scope" = 'USER_GROUP' AND "batch" IS NULL
    AND "scopeMeta" ? 'userId' AND "scopeMeta" ? 'reason'
    AND "updatedById" IS NULL
    AND "endAt" > ${nowUtc(now)} AND ${target} > "endAt"`;
}

function lotWhere(now: Date) {
  const target = eodVn('"expiresAt"');
  return Prisma.sql`"delta" > 0 AND "lot" <> 'CONVERTED' AND "expiresAt" IS NOT NULL
    AND "expiresAt" > ${nowUtc(now)} AND ${target} > "expiresAt"`;
}

/** The expiry cron runs at 00:00:30 VN and reads lots in READ COMMITTED: a backfill that commits while it runs can make it deduct a lot twice. */
export const EXPIRY_BACKFILL_QUIET_MINUTES = 10;

export function isNearVnMidnight(now: Date): boolean {
  const vnMinutes = (Math.floor(now.getTime() / 60_000) + 7 * 60) % (24 * 60);
  return vnMinutes >= 24 * 60 - EXPIRY_BACKFILL_QUIET_MINUTES || vnMinutes < EXPIRY_BACKFILL_QUIET_MINUTES;
}

export async function runExpiryBackfill(
  prisma: PrismaClient,
  opts: { apply?: boolean; now?: Date } = {},
): Promise<ExpiryBackfillReport> {
  const apply = opts.apply === true;
  const now = opts.now ?? new Date();
  if (apply && isNearVnMidnight(now)) {
    throw new Error(`Refusing --apply within ${EXPIRY_BACKFILL_QUIET_MINUTES} minutes of 00:00 Vietnam time: the points expiry cron runs at 00:00:30. Run again outside that window.`);
  }

  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${EXPIRY_BACKFILL_STATEMENT_TIMEOUT_MS}`);
      const tables: ExpiryBackfillTableReport[] = [];

      const couponSel = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "coupons" WHERE ${couponWhere(now)} ORDER BY "id"`,
      );
      const lotSel = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "points_transactions" WHERE ${lotWhere(now)} ORDER BY "id"`,
      );

      let couponRows = couponSel;
      let lotRows = lotSel;
      if (apply) {
        // Report what the UPDATE really changed, not what the earlier SELECT saw.
        couponRows = await tx.$queryRaw<{ id: string }[]>(
          Prisma.sql`UPDATE "coupons" SET "endAt" = ${eodVn('"endAt"')} WHERE ${couponWhere(now)} RETURNING "id"`,
        );
        lotRows = await tx.$queryRaw<{ id: string }[]>(
          Prisma.sql`UPDATE "points_transactions" SET "expiresAt" = ${eodVn('"expiresAt"')} WHERE ${lotWhere(now)} RETURNING "id"`,
        );
      }

      for (const [table, rows] of [
        ['coupons', couponRows],
        ['points_transactions', lotRows],
      ] as const) {
        tables.push({
          table,
          rows: rows.length,
          sampleIds: rows.slice(0, EXPIRY_BACKFILL_SAMPLE).map((r) => r.id),
        });
      }
      return { applied: apply, now, tables };
    },
    { timeout: EXPIRY_BACKFILL_STATEMENT_TIMEOUT_MS * 3 },
  );
}
