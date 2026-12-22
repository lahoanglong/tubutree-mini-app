import { SCAN_FUNNEL_STEPS, type ExternalClaimDailyFunnel, type ExternalClaimDailyFunnelDay, type ScanFunnelStep, type ScanShopStep } from '@tubutree/shared-types';
import { vnDateKey } from '../../common/vn-time';
import type { PrismaService } from '../../prisma/prisma.service';
import { SCAN_SHOP_STEPS } from '../analytics/event-props';

export const DAILY_FUNNEL_DAYS = 14;
export const DAILY_FUNNEL_CACHE_TTL_MS = 60_000;
const DAY_MS = 86_400_000;

type Count = number | bigint | null | undefined;
const num = (v: Count): number => (v == null ? 0 : Number(v));

interface AttemptRow {
  day: string;
  result: string;
  n: Count;
}
interface DayCountRow {
  day: string;
  n: Count;
}
interface TopStepRow {
  day: string;
  step: string;
  n: Count;
}
interface PhotoDecisionRow {
  day: string;
  state: string;
  n: Count;
}


const emptyTop = (): Record<ScanFunnelStep, number> => ({ view: 0, form: 0, camera: 0, manual: 0, decoded: 0 });

/** Ngày VN của 14 ngày gần nhất, cũ trước, kết thúc ở ngày của `now`. */
export function dailyFunnelDays(now: Date): string[] {
  return Array.from({ length: DAILY_FUNNEL_DAYS }, (_, i) => vnDateKey(new Date(now.getTime() - (DAILY_FUNNEL_DAYS - 1 - i) * DAY_MS)));
}

export async function loadExternalClaimDailyFunnel(
  prisma: Pick<PrismaService, '$queryRaw'>,
  now: Date,
): Promise<ExternalClaimDailyFunnel> {
  const keys = dailyFunnelDays(now);
  const firstKey = keys[0];
  // Mốc đầu: 00:00 VN của ngày đầu = 17:00 UTC hôm trước.
  const from = new Date(Date.parse(`${firstKey}T00:00:00.000Z`) - 7 * 3_600_000);
  const f = from.toISOString();

  const [attempts, review, photoSubmitted, photoDecided, topSteps] = await Promise.all([
    prisma.$queryRaw<AttemptRow[]>`
      SELECT a."dayKey" AS day, a.result AS result, count(*) AS n
        FROM "external_claim_attempts" a
       WHERE a."dayKey" >= ${firstKey}
       GROUP BY a."dayKey", a.result`,
    prisma.$queryRaw<DayCountRow[]>`
      SELECT to_char(ev."createdAt" + interval '7 hours', 'YYYY-MM-DD') AS day, count(DISTINCT ev."claimId") AS n
        FROM "external_claim_events" ev
        JOIN "external_points_claims" c ON c.id = ev."claimId"
       WHERE ev."toState" = 'REVIEW'
         AND c.kind = 'SCAN'
         AND ev."createdAt" >= ${f}::timestamp
       GROUP BY 1`,
    prisma.$queryRaw<DayCountRow[]>`
      SELECT p."dayKey" AS day, count(*) AS n
        FROM "external_photo_claims" p
       WHERE p."dayKey" >= ${firstKey}
       GROUP BY p."dayKey"`,
    prisma.$queryRaw<PhotoDecisionRow[]>`
      SELECT to_char(p."decidedAt" + interval '7 hours', 'YYYY-MM-DD') AS day, p.state::text AS state, count(*) AS n
        FROM "external_photo_claims" p
       WHERE p."decidedAt" >= ${f}::timestamp
         AND p.state IN ('HELD', 'CREDITED', 'VOIDED')
       GROUP BY 1, 2`,
    // Số PHIÊN ẩn danh theo bước (một phiên đếm một lần mỗi bước, dù gửi lặp): chỉ có khi cờ loyalty.scan_funnel_events_enabled bật.
    prisma.$queryRaw<TopStepRow[]>`
      SELECT to_char(e."occurredAt" + interval '7 hours', 'YYYY-MM-DD') AS day, e.props->>'step' AS step,
             count(DISTINCT COALESCE(e."sessionId", e."anonymousId", e."eventId")) AS n
        FROM "analytics_events" e
       WHERE e."eventName" = 'scan_funnel'
         AND e."occurredAt" >= ${f}::timestamp
       GROUP BY 1, 2`,
  ]);

  const byDay = new Map<string, ExternalClaimDailyFunnelDay>(
    keys.map((date) => [date, { date, submissions: 0, matched: 0, review: 0, errors: {}, photoSubmitted: 0, photoApproved: 0, photoRejected: 0, top: emptyTop() }]),
  );
  for (const r of attempts) {
    const d = byDay.get(r.day);
    if (!d) continue;
    const n = num(r.n);
    d.submissions += n;
    if (r.result === 'MATCHED') d.matched += n;
    else d.errors[r.result] = (d.errors[r.result] ?? 0) + n;
  }
  for (const r of review) {
    const d = byDay.get(r.day);
    if (d) d.review += num(r.n);
  }
  for (const r of photoSubmitted) {
    const d = byDay.get(r.day);
    if (d) d.photoSubmitted += num(r.n);
  }
  for (const r of photoDecided) {
    const d = byDay.get(r.day);
    if (!d) continue;
    if (r.state === 'VOIDED') d.photoRejected += num(r.n);
    else d.photoApproved += num(r.n);
  }
  const isStep = (v: string): v is ScanFunnelStep => (SCAN_FUNNEL_STEPS as readonly string[]).includes(v);
  const isShopStep = (v: string): v is ScanShopStep => (SCAN_SHOP_STEPS as readonly string[]).includes(v);
  for (const r of topSteps) {
    const d = byDay.get(r.day);
    if (!d) continue;
    if (isStep(r.step)) d.top[r.step] += num(r.n);
    else if (isShopStep(r.step)) {
      d.shop ??= { shelf: 0, add: 0, order: 0 };
      d.shop[r.step] += num(r.n);
    }
  }
  return { from: f, to: now.toISOString(), days: keys.map((k) => byDay.get(k) as ExternalClaimDailyFunnelDay) };
}

export class ExternalClaimDailyFunnelCache {
  private entry: { at: number; value: Promise<ExternalClaimDailyFunnel> } | null = null;

  constructor(private readonly ttlMs: number = DAILY_FUNNEL_CACHE_TTL_MS) {}

  get(now: Date, compute: () => Promise<ExternalClaimDailyFunnel>): Promise<ExternalClaimDailyFunnel> {
    const hit = this.entry;
    const age = hit ? now.getTime() - hit.at : -1;
    if (hit && age >= 0 && age < this.ttlMs) return hit.value;
    const entry = { at: now.getTime(), value: compute() };
    this.entry = entry;
    entry.value.catch(() => {
      if (this.entry === entry) this.entry = null;
    });
    return entry.value;
  }
}
