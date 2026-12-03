import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PRICE_ANOMALY_MAX_VND } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CRON_TZ } from '../../common/cron-tz';
import { SIGNED_IN_USER_SQL } from '../../common/real-user';
import { vnDateKey } from '../../common/vn-time';
import { MINIAPP_HIDE_RESTRICTED_KEY, RESTRICTION_FACTS_SELECT, isMiniappRestricted } from '../catalog/miniapp-restricted';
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

/** `notified` = số khách đã gọi gửi; khách tắt nhóm tin khuyến mãi hay đã có tin hôm nay thì `notify` bỏ qua nên số tin thật có thể thấp hơn. */
export type BrandDigestResult = { skipped: 'RUNNING' | 'LOCKED' | 'DISABLED' | 'ERROR' } | { users: number; notified: number };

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
  /** 200 × 100 = 20.000 khách/lượt. Chạm trần thì ghi cảnh báo (khách ở sau trần không được nêu; cần lưu con trỏ giữa các ngày nếu tới mức đó). */
  private static readonly MAX_PAGES = 100;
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

  async processAll(now: Date): Promise<{ users: number; notified: number }> {
    const candidates = await this.loadCandidates(now);
    if (candidates.length === 0) return { users: 0, notified: 0 };
    const byBrand = new Map<string, DigestCandidate[]>();
    for (const c of candidates) byBrand.set(c.brandId, [...(byBrand.get(c.brandId) ?? []), c]);
    const brandIds = [...byBrand.keys()];

    let users = 0;
    let notified = 0;
    let cursor = '';
    let exhausted = false;
    for (let page = 0; page < BrandFollowDigestService.MAX_PAGES; page++) {
      const followers = await this.prisma.$queryRaw<Follower[]>`
        SELECT bf."userId", array_agg(DISTINCT bf."brandId") AS "brandIds"
        FROM brand_follows bf
        WHERE bf."brandId" = ANY(${brandIds}::text[])
          -- Chỉ tài khoản đã đăng nhập thật (có chuông trong app); tài khoản guest_ không thấy tin.
          AND EXISTS (SELECT 1 FROM users u WHERE u.id = bf."userId" AND ${SIGNED_IN_USER_SQL} AND u."isBlocked" = false AND u."mergedIntoId" IS NULL)
          AND bf."userId" > ${cursor}
        GROUP BY bf."userId"
        ORDER BY bf."userId"
        LIMIT ${BrandFollowDigestService.PAGE}`;
      const seen = await this.seenProducts(followers.map((f) => f.userId), now);
      for (const f of followers) {
        users++;
        try {
          if (await this.digestOne(f, byBrand, seen.get(f.userId) ?? new Set(), now)) notified++;
        } catch (err) {
          // Một khách lỗi không dừng cả lô; không đánh dấu gì nên lượt sau (ngày sau) thử lại.
          this.logger.error(`Bản tin nhãn lỗi (user=${f.userId}): ${err instanceof Error ? err.message : err}`);
        }
      }
      if (followers.length < BrandFollowDigestService.PAGE) {
        exhausted = true;
        break;
      }
      cursor = followers[followers.length - 1]!.userId;
    }
    if (!exhausted) this.logger.warn(`Bản tin thương hiệu theo dõi: chạm trần ${BrandFollowDigestService.MAX_PAGES * BrandFollowDigestService.PAGE} khách, phần còn lại không được xét hôm nay.`);
    if (users) this.logger.log(`Bản tin thương hiệu theo dõi: gọi gửi ${notified}/${users} khách.`);
    return { users, notified };
  }

  /**
   * Món đáng nêu của thương hiệu đã xuất bản có người theo dõi: công khai, còn hàng với giá bán thật, và hoặc mới tạo hoặc đang giảm giá. Điều kiện "đáng nêu" nằm
   * trong SQL (không cắt 2.000 món mới nhất rồi mới lọc) nên món giảm giá lâu năm không bị đẩy ra khỏi danh sách bởi món mới. Mức giảm tính trên đúng
   * phân loại ĐẠI DIỆN mà thẻ và trang chi tiết hiển thị (giá đang bán thấp nhất trong các phân loại còn hàng, hoà thì sku rồi id): khách mở ra thấy đúng giá gạch ngang
   * mà tin nói. Cờ `miniapp.hide_restricted_products` bật (mặc định) thì bỏ nhóm hàng hạn chế của Mini App: hộp thông báo dùng chung hai kênh nên tin về
   * món/thương hiệu Mini App đang ẩn (Visante, Hector...) sẽ dẫn khách Mini tới trang 404.
   */
  private async loadCandidates(now: Date): Promise<DigestCandidate[]> {
    const newSince = new Date(now.getTime() - BRAND_DIGEST_NEW_DAYS * 864e5);
    const rows = await this.prisma.$queryRaw<DigestCandidate[]>`
      SELECT p.id, p."brandId", b.name AS "brandName", b.slug AS "brandSlug", p.slug, p."createdAt",
             CASE WHEN rep."salePrice" IS NOT NULL AND rep."salePrice" < rep."retailPrice"
                  THEN (100.0 * (rep."retailPrice" - rep."salePrice") / rep."retailPrice")::float ELSE 0::float END AS "discountPct"
      FROM products p
      JOIN brands b ON b.id = p."brandId" AND b."isPublished" = true
      JOIN LATERAL (
        SELECT v."retailPrice", v."salePrice"
        FROM variations v
        WHERE v."productId" = p.id AND v."isActive" = true AND v.stock > 0
          AND v."retailPrice" > ${PRICE_ANOMALY_MAX_VND} AND (v."salePrice" IS NULL OR v."salePrice" > ${PRICE_ANOMALY_MAX_VND})
        ORDER BY COALESCE(v."salePrice", v."retailPrice") ASC, v.sku ASC, v.id ASC
        LIMIT 1
      ) rep ON true
      WHERE p."isActive" = true AND p."approvalStatus"::text = 'APPROVED'
        AND EXISTS (SELECT 1 FROM brand_follows bf WHERE bf."brandId" = p."brandId")
        AND (
          p."createdAt" >= ${newSince}
          OR (rep."salePrice" IS NOT NULL AND rep."salePrice" < rep."retailPrice"
              AND 100.0 * (rep."retailPrice" - rep."salePrice") / rep."retailPrice" >= ${BRAND_DIGEST_MIN_DISCOUNT_PCT})
        )
      ORDER BY p."createdAt" DESC
      LIMIT ${BrandFollowDigestService.CANDIDATE_LIMIT}`;
    if (rows.length === 0 || (await this.config.get<boolean>(MINIAPP_HIDE_RESTRICTED_KEY, true)) === false) return rows;
    const facts = await this.prisma.product.findMany({ where: { id: { in: rows.map((r) => r.id) } }, select: { id: true, ...RESTRICTION_FACTS_SELECT } });
    const restricted = new Set(facts.filter((f) => isMiniappRestricted(f)).map((f) => f.id));
    return rows.filter((r) => !restricted.has(r.id));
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
    // Chỉ nêu (và đếm) đúng số món sẽ được ghi vào `product_ids`: món vượt trần không bị tính vào lời tin mà không được nhớ là đã nêu (ngày sau sẽ nêu nốt, không lặp).
    const keep = new Set([...fresh, ...onSale].slice(0, MAX_IDS_IN_DATA).map((c) => c.id));
    const freshKept = fresh.filter((c) => keep.has(c.id));
    const onSaleKept = onSale.filter((c) => keep.has(c.id));
    const picked = [...freshKept, ...onSaleKept];
    const brands = [...new Map(picked.map((c) => [c.brandId, c])).values()];
    const names = brands.slice(0, MAX_BRAND_NAMES).map((b) => b.brandName);
    const more = brands.length - names.length;
    const who = more > 0 ? `${names.join(', ')} và ${more} thương hiệu khác` : names.join(', ');
    const parts = [freshKept.length > 0 ? `${freshKept.length} món mới` : null, onSaleKept.length > 0 ? `${onSaleKept.length} món đang giảm giá` : null].filter(Boolean);
    const data: Record<string, string> = {
      summary: `${who} có ${parts.join(' và ')}`,
      product_ids: picked.map((c) => c.id).join(','),
    };
    // Một nhãn duy nhất thì tin dẫn tới trang nhãn; nhiều nhãn thì về Trang chủ (không chọn thay khách).
    if (brands.length === 1) data.brand_slug = brands[0]!.brandSlug;
    await this.notifications.notify(f.userId, BRAND_FOLLOW_DIGEST_TEMPLATE, data, { dedupeKey: brandDigestDedupeKey(now), inAppOnly: true });
    return true;
  }
}
