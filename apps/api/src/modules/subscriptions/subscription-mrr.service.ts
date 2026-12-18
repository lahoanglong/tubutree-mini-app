import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { SUBSCRIBE_PROGRAMS } from './partner-programs';

/** Nhóm báo cáo: hàng Tubu (Refill Sống Xanh, gói có `program` null) và hai chương trình đối tác. */
export const MRR_GROUPS = ['refill', ...SUBSCRIBE_PROGRAMS] as const;
export type MrrGroup = (typeof MRR_GROUPS)[number];

export interface MrrRow {
  group: MrrGroup;
  active: number;
  paused: number;
  /** Doanh thu hàng lặp lại mỗi tháng (đồng) của gói ĐANG CHẠY: tiền hàng sau giảm × số kỳ trung bình một tháng. Không gồm phí giao. */
  mrr: number;
  new30d: number;
  cancelled30d: number;
}

export interface MrrReport {
  generatedAt: string;
  rows: MrrRow[];
  totalMrr: number;
  totalActive: number;
}

/** Bảng nhỏ đọc lại mỗi lần mở tab là đủ; giữ 60 giây để mở/đóng tab liên tục không quét bảng mỗi lần. */
const CACHE_MS = 60_000;

/**
 * MRR của Đặt định kỳ cho admin. Hai câu SQL gộp ở DB (không nạp từng gói lên bộ nhớ): một câu theo trạng thái gói còn mở, một câu cho
 * gói mới / huỷ 30 ngày. Gói hàng Tubu giảm theo thang bậc từng khách nên dùng bậc thấp nhất (ước tính thận trọng); gói đối tác dùng
 * đúng % đã chốt.
 */
@Injectable()
export class SubscriptionMrrService {
  private cache: { at: number; report: MrrReport } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  async report(now: Date = new Date()): Promise<MrrReport> {
    if (this.cache && now.getTime() - this.cache.at < CACHE_MS) return this.cache.report;
    const basePct = await this.tubuBasePct();
    // Cột timestamp(3) lưu giờ UTC không múi: so với mốc ép về UTC, không để Postgres đổi theo TimeZone của phiên.
    const since = new Date(now.getTime() - 30 * 86_400_000).toISOString();
    const [open, flow] = await Promise.all([
      this.prisma.$queryRaw<{ grp: string; status: string; subs: number; mrr: number }[]>`
        SELECT COALESCE(s."program", 'refill') AS "grp", s."status" AS "status", COUNT(*)::int AS "subs",
               COALESCE(SUM(
                 FLOOR(COALESCE(v."salePrice", v."retailPrice")::numeric * s."quantity" * (1 - COALESCE(s."discountPct", ${basePct}::numeric)))
                 * 52 / 12 / s."intervalWeeks"
               ), 0)::float8 AS "mrr"
        FROM "subscriptions" s JOIN "variations" v ON v."id" = s."variationId"
        WHERE s."status" IN ('ACTIVE', 'PAUSED')
        GROUP BY 1, 2`,
      // Gói đã huỷ không sửa được nữa (chỉ gộp tài khoản đổi userId), nên updatedAt của gói CANCELLED là lúc huỷ.
      this.prisma.$queryRaw<{ grp: string; created: number; cancelled: number }[]>`
        SELECT COALESCE("program", 'refill') AS "grp",
               COUNT(*) FILTER (WHERE "createdAt" >= (${since}::timestamptz AT TIME ZONE 'UTC'))::int AS "created",
               COUNT(*) FILTER (WHERE "status" = 'CANCELLED' AND "updatedAt" >= (${since}::timestamptz AT TIME ZONE 'UTC'))::int AS "cancelled"
        FROM "subscriptions"
        WHERE "createdAt" >= (${since}::timestamptz AT TIME ZONE 'UTC') OR ("status" = 'CANCELLED' AND "updatedAt" >= (${since}::timestamptz AT TIME ZONE 'UTC'))
        GROUP BY 1`,
    ]);
    const report = buildMrrReport(open, flow, now);
    this.cache = { at: now.getTime(), report };
    return report;
  }

  /** Bậc thấp nhất của `subscribe.discount_tiers` (bậc khách một gói nhận), rơi về `subscribe.discount_pct`. Giá trị lạ thì 0 (MRR không bị thổi lên). */
  private async tubuBasePct(): Promise<number> {
    const base = await this.config.get<unknown>('subscribe.discount_pct', 0.12);
    const tiers = await this.config.get<unknown>('subscribe.discount_tiers', null);
    const fromTiers = Array.isArray(tiers)
      ? tiers
          .filter(
            (t): t is { minActive: number; pct: number } =>
              !!t &&
              Number.isInteger(t.minActive) &&
              typeof t.pct === 'number' &&
              t.pct >= 0 &&
              t.pct <= 1,
          )
          .sort((a, b) => a.minActive - b.minActive)[0]?.pct
      : undefined;
    const pct = fromTiers ?? base;
    return typeof pct === 'number' && pct >= 0 && pct <= 1 ? pct : 0;
  }
}

/** Gộp kết quả SQL thành đủ ba nhóm (nhóm chưa có gói hiện 0), MRR làm tròn đồng. Hàm thuần để test. */
export function buildMrrReport(
  open: readonly { grp: string; status: string; subs: number; mrr: number }[],
  flow: readonly { grp: string; created: number; cancelled: number }[],
  now: Date,
): MrrReport {
  const rows: MrrRow[] = MRR_GROUPS.map((group) => {
    const active = open.find((r) => r.grp === group && r.status === 'ACTIVE');
    const paused = open.find((r) => r.grp === group && r.status === 'PAUSED');
    const f = flow.find((r) => r.grp === group);
    return {
      group,
      active: Number(active?.subs ?? 0),
      paused: Number(paused?.subs ?? 0),
      mrr: Math.round(Number(active?.mrr ?? 0)),
      new30d: Number(f?.created ?? 0),
      cancelled30d: Number(f?.cancelled ?? 0),
    };
  });
  return {
    generatedAt: now.toISOString(),
    rows,
    totalMrr: rows.reduce((s, r) => s + r.mrr, 0),
    totalActive: rows.reduce((s, r) => s + r.active, 0),
  };
}
