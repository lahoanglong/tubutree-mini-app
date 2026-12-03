import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PRICE_ANOMALY_MAX_VND } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CRON_TZ } from '../../common/cron-tz';
import { SIGNED_IN_USER_SQL } from '../../common/real-user';
import { vnDateKey } from '../../common/vn-time';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { runExclusive } from '../../common/cron-leader/run-exclusive';

/** Cờ bật bản tin nhãn đã theo dõi (tin trong app, KHÔNG gửi ZNS/email/SMS). Mặc định TẮT. */
export const BRAND_FOLLOW_DIGEST_ENABLED_KEY = 'brands.follow_digest_enabled';
export const BRAND_FOLLOW_DIGEST_TEMPLATE = 'BRAND_FOLLOW_DIGEST';
/** Món tạo trong chừng này ngày gần đây là "hàng mới". */
export const BRAND_DIGEST_NEW_DAYS = 3;
/** Món đang giảm từ chừng này % (phân loại còn hàng giảm sâu nhất) mới tính là "đang giảm giá". */
export const BRAND_DIGEST_MIN_DISCOUNT_PCT = 10;
/** Món đã nêu trong bản tin của khách trong chừng này ngày thì không nêu lại (món đang giảm kéo dài không lặp mỗi ngày). */
export const BRAND_DIGEST_SEEN_DAYS = 7;
/** Tối đa mỗi khách một bản tin mỗi ngày (giờ VN): khoá khử trùng theo ngày. */
export const brandDigestDedupeKey = (now: Date): string => `brand-follow-digest:${vnDateKey(now)}`;
const MAX_IDS_IN_DATA = 30;
const MAX_BRAND_NAMES = 2;

export type BrandDigestResult = { skipped: 'RUNNING' | 'LOCKED' | 'DISABLED' | 'ERROR' } | { users: number; sent: number };

export interface DigestCandidate {
  id: string;
  brandId: string;
  brandName: string;
  brandSlug: string;
  slug: string;
  createdAt: Date;
  discountPct: number;
}
interface Follower {
  userId: string;
  brandIds: string[];
}

/**
 * Bản tin nhãn đã theo dõi, CHỈ trong app. Mỗi ngày một lượt (10h15 giờ VN): gom, cho từng khách đã đăng nhập, các món của nhãn họ theo dõi
 * (tạo mới trong {@link BRAND_DIGEST_NEW_DAYS} ngày, hoặc đang giảm từ {@link BRAND_DIGEST_MIN_DISCOUNT_PCT}%), loại món đã nêu trong bản tin
 * trong {@link BRAND_DIGEST_SEEN_DAYS} ngày, rồi gửi MỘT tin `BRAND_FOLLOW_DIGEST` ("Visante có 2 món mới và 1 món đang giảm giá").
 * Tối đa một tin mỗi khách mỗi ngày nhờ `dedupeKey` theo ngày; `inAppOnly` nên không bao giờ ra ZNS. Chỉ món công khai (đang bật, đã duyệt), còn hàng
 * với giá bán thật, của nhãn đã xuất bản. "Đang giảm giá" là tình trạng hiện tại (giá bán thấp hơn giá niêm yết), không khẳng định "vừa giảm":
 * hệ thống không lưu lịch sử giá. Khách tắt nhóm tin khuyến mãi thì `notify` tự bỏ qua. Cờ tắt thì không đọc và không gửi gì.
 */
@Injectable()
export class BrandFollowDigestService {
  private static readonly PAGE = 200;
  /** 200 × 10 = 2.000 khách/lượt; phần dư lượt sau lấy tiếp vì khoá theo ngày chặn gửi lại cho người đã nhận hôm nay. */
  private static readonly MAX_PAGES = 10;
  private static readonly CANDIDATE_LIMIT = 2000;
  private static readonly LOCK_KEY = 'cron:lifecycle.brand_follow_digest';

  private readonly logger = new Logger(BrandFollowDigestService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron('15 10 * * *', { timeZone: CRON_TZ })
  @TrackCron()
  async sendDigests(): Promise<BrandDigestResult> {
    if (this.running) {
      markCronSkipped('RUNNING');
      return { skipped: 'RUNNING' };
    }
    this.running = true;
    try {
      if ((await this.config.get<boolean>(BRAND_FOLLOW_DIGEST_ENABLED_KEY, false)) !== true) {
        markCronSkipped('DISABLED');
        return { skipped: 'DISABLED' };
      }
      const run = await runExclusive(this.prisma, BrandFollowDigestService.LOCK_KEY, () => this.processAll(new Date()));
      if (!run.acquired) {
        markCronSkipped('LOCKED');
        return { skipped: 'LOCKED' };
      }
      return run.value;
    } catch (err) {
      this.logger.error(`sendDigests lỗi: ${err instanceof Error ? err.message : err}`);
      return { skipped: 'ERROR' };
    } finally {
      this.running = false;
    }
  }

  async processAll(now: Date): Promise<{ users: number; sent: number }> {
    const candidates = await this.loadCandidates();
    if (candidates.length === 0) return { users: 0, sent: 0 };
    const byBrand = new Map<string, DigestCandidate[]>();
    for (const c of candidates) byBrand.set(c.brandId, [...(byBrand.get(c.brandId) ?? []), c]);
    const brandIds = [...byBrand.keys()];

    let users = 0;
    let sent = 0;
    let cursor = '';
    for (let page = 0; page < BrandFollowDigestService.MAX_PAGES; page++) {
      const followers = await this.prisma.$queryRaw<Follower[]>`
        SELECT bf."userId", array_agg(DISTINCT bf."brandId") AS "brandIds"
        FROM brand_follows bf
        WHERE bf."brandId" = ANY(${brandIds}::text[])
          -- Chỉ tài khoản đã đăng nhập thật (có chuông trong app); tài khoản guest_ không thấy tin.
          AND EXISTS (SELECT 1 FROM users u WHERE u.id = bf."userId" AND ${SIGNED_IN_USER_SQL})
          AND bf."userId" > ${cursor}
        GROUP BY bf."userId"
        ORDER BY bf."userId"
        LIMIT ${BrandFollowDigestService.PAGE}`;
      const seen = await this.seenProducts(followers.map((f) => f.userId), now);
      for (const f of followers) {
        users++;
        try {
          if (await this.digestOne(f, byBrand, seen.get(f.userId) ?? new Set(), now)) sent++;
        } catch (err) {
          // Một khách lỗi không dừng cả lô; không đánh dấu gì nên lượt sau (ngày sau) thử lại.
          this.logger.error(`Bản tin nhãn lỗi (user=${f.userId}): ${err instanceof Error ? err.message : err}`);
        }
      }
      if (followers.length < BrandFollowDigestService.PAGE) break;
      cursor = followers[followers.length - 1]!.userId;
    }
    if (users) this.logger.log(`Bản tin nhãn theo dõi: ${sent}/${users} khách.`);
    return { users, sent };
  }

  /** Món công khai của nhãn đã xuất bản có người theo dõi: còn hàng với giá bán thật, kèm mức giảm sâu nhất của phân loại còn hàng. */
  private loadCandidates(): Promise<DigestCandidate[]> {
    return this.prisma.$queryRaw<DigestCandidate[]>`
      SELECT p.id, p."brandId", b.name AS "brandName", b.slug AS "brandSlug", p.slug, p."createdAt",
             COALESCE((
               SELECT MAX(100.0 * (v."retailPrice" - v."salePrice") / v."retailPrice")
               FROM variations v
               WHERE v."productId" = p.id AND v."isActive" = true AND v.stock > 0
                 AND v."retailPrice" > ${PRICE_ANOMALY_MAX_VND}
                 AND v."salePrice" IS NOT NULL AND v."salePrice" > ${PRICE_ANOMALY_MAX_VND} AND v."salePrice" < v."retailPrice"
             ), 0)::float AS "discountPct"
      FROM products p
      JOIN brands b ON b.id = p."brandId" AND b."isPublished" = true
      WHERE p."isActive" = true AND p."approvalStatus"::text = 'APPROVED'
        AND EXISTS (SELECT 1 FROM brand_follows bf WHERE bf."brandId" = p."brandId")
        AND EXISTS (
          SELECT 1 FROM variations v
          WHERE v."productId" = p.id AND v."isActive" = true AND v.stock > 0
            AND v."retailPrice" > ${PRICE_ANOMALY_MAX_VND} AND (v."salePrice" IS NULL OR v."salePrice" > ${PRICE_ANOMALY_MAX_VND})
        )
      ORDER BY p."createdAt" DESC
      LIMIT ${BrandFollowDigestService.CANDIDATE_LIMIT}`;
  }

  /** Món đã nêu trong bản tin của từng khách trong `BRAND_DIGEST_SEEN_DAYS` ngày (đọc `data.product_ids` của log trong app). */
  private async seenProducts(userIds: string[], now: Date): Promise<Map<string, Set<string>>> {
    const out = new Map<string, Set<string>>();
    if (userIds.length === 0) return out;
    const logs = await this.prisma.notificationLog.findMany({
      where: { userId: { in: userIds }, templateCode: BRAND_FOLLOW_DIGEST_TEMPLATE, sentAt: { gte: new Date(now.getTime() - BRAND_DIGEST_SEEN_DAYS * 864e5) } },
      select: { userId: true, payload: true },
    });
    for (const l of logs) {
      const ids = (l.payload as { data?: { product_ids?: unknown } } | null)?.data?.product_ids;
      if (typeof ids !== 'string') continue;
      const set = out.get(l.userId) ?? new Set<string>();
      for (const id of ids.split(',')) if (id) set.add(id);
      out.set(l.userId, set);
    }
    return out;
  }

  /** Dựng và gửi bản tin của một khách; false khi không còn món nào chưa nêu. */
  private async digestOne(f: Follower, byBrand: Map<string, DigestCandidate[]>, seen: Set<string>, now: Date): Promise<boolean> {
    const newSince = now.getTime() - BRAND_DIGEST_NEW_DAYS * 864e5;
    const fresh: DigestCandidate[] = [];
    const onSale: DigestCandidate[] = [];
    for (const brandId of f.brandIds) {
      for (const c of byBrand.get(brandId) ?? []) {
        if (seen.has(c.id)) continue;
        if (c.createdAt.getTime() >= newSince) fresh.push(c);
        else if (c.discountPct >= BRAND_DIGEST_MIN_DISCOUNT_PCT) onSale.push(c);
      }
    }
    if (fresh.length === 0 && onSale.length === 0) return false;
    const picked = [...fresh, ...onSale];
    const brands = [...new Map(picked.map((c) => [c.brandId, c])).values()];
    const names = brands.slice(0, MAX_BRAND_NAMES).map((b) => b.brandName);
    const more = brands.length - names.length;
    const who = more > 0 ? `${names.join(', ')} và ${more} thương hiệu khác` : names.join(', ');
    const parts = [fresh.length > 0 ? `${fresh.length} món mới` : null, onSale.length > 0 ? `${onSale.length} món đang giảm giá` : null].filter(Boolean);
    const data: Record<string, string> = {
      summary: `${who} có ${parts.join(' và ')}`,
      product_ids: picked.slice(0, MAX_IDS_IN_DATA).map((c) => c.id).join(','),
    };
    // Một nhãn duy nhất thì tin dẫn tới trang nhãn; nhiều nhãn thì về Trang chủ (không chọn thay khách).
    if (brands.length === 1) data.brand_slug = brands[0]!.brandSlug;
    await this.notifications.notify(f.userId, BRAND_FOLLOW_DIGEST_TEMPLATE, data, { dedupeKey: brandDigestDedupeKey(now), inAppOnly: true });
    return true;
  }
}
