import { Logger } from '@nestjs/common';
import type { Campaign, CampaignAudience, CampaignLinkType, CampaignPlacement, Prisma } from '@prisma/client';
import { CAMPAIGN_WHEEL_TARGET } from '@tubutree/shared-types';
import type { PrismaService } from '../../prisma/prisma.service';
import { safeErrorText } from '../../common/prisma-log-safe';
import { publicImage } from '../../common/public-image';
import { hidesRestrictedProducts } from '../../common/client-channel';
import { PUBLIC_PRODUCT_WHERE } from '../catalog/public-product';
import { MINIAPP_RESTRICTED_BRANDS, MINIAPP_RESTRICTED_PRODUCT_WHERE, channelProductWhere, isMiniappRestrictedCategory } from '../catalog/miniapp-restricted';
import { findActiveWheelEvent } from '../event-wheel/active-wheel-event';
import type { ConfigReader } from '../referral/viral-config';

const logger = new Logger('CampaignBanners');

// Lấy dư số slide tối đa của carousel (5): app-core còn lọc đối tượng/lịch lần nữa trên máy khách nên cần chừa chỗ.
export const BANNER_FETCH_LIMIT = 10;

export interface CampaignBannerDTO {
  id: string;
  slug: string;
  title: string;
  image: string;
  linkType: CampaignLinkType;
  linkValue: string | null;
  audience: CampaignAudience;
  startAt: string;
  endAt: string;
}

type BannerRow = Pick<Campaign, 'id' | 'slug' | 'title' | 'image' | 'linkType' | 'linkValue' | 'audience' | 'startAt' | 'endAt'>;

/** Đang chạy: bật, đã tới `startAt` và chưa tới `endAt` (đúng lúc `endAt` là đã hết). Mốc là tức thời UTC nên "giờ VN" do admin nhập đã đổi sẵn. */
export function liveWhere(now: Date, placement?: CampaignPlacement): Prisma.CampaignWhereInput {
  return { ...(placement ? { placement } : {}), isActive: true, startAt: { lte: now }, endAt: { gt: now } };
}

/** Khách NEW thấy ALL + NEW, khách RETURNING thấy ALL + RETURNING; không biết loại khách thì không lọc. */
export function audienceWhere(wanted?: 'NEW' | 'RETURNING'): Prisma.CampaignWhereInput {
  return wanted ? { audience: { in: ['ALL', wanted] } } : {};
}

/** Ảnh banner phục vụ được (hoặc null) cho `toBannerDTO`. Kiểm sức khoẻ không gọi hàm này mà phân loại 32 ký tự đầu ảnh ở DB, theo cùng danh sách mime (`served-image.ts`). */
export const bannerImage = (id: string, image: string | null | undefined): string | null => publicImage('campaign', id, 'cover', image);

/** Banner công khai; null khi ảnh không phục vụ được (rỗng, SVG, base64 hỏng): bỏ chiến dịch đó thay vì để lọt một slide trống. */
export function toBannerDTO(c: BannerRow): CampaignBannerDTO | null {
  const image = bannerImage(c.id, c.image);
  if (!image) return null;
  return {
    id: c.id,
    slug: c.slug,
    title: c.title,
    image,
    linkType: c.linkType,
    linkValue: c.linkValue,
    audience: c.audience,
    startAt: c.startAt.toISOString(),
    endAt: c.endAt.toISOString(),
  };
}

export const BANNER_ORDER_BY: Prisma.CampaignOrderByWithRelationInput[] = [{ sortOrder: 'asc' }, { startAt: 'desc' }, { id: 'asc' }];

/** Thứ tự hiển thị banner (`orderBy` của listLiveBanners viết thành hàm so sánh): sortOrder tăng, startAt mới trước, id tăng. */
export function compareBannerOrder(a: { id: string; sortOrder: number; startAt: Date }, b: { id: string; sortOrder: number; startAt: Date }): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  if (a.startAt.getTime() !== b.startAt.getTime()) return b.startAt.getTime() - a.startAt.getTime();
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

type BannerPrisma = Pick<PrismaService, 'campaign'> & Partial<Pick<PrismaService, 'product' | 'category' | 'brand' | 'campaignProduct' | 'seasonalEvent'>>;

/** `config` để biết vòng quay sự kiện có đang mở không; thiếu thì banner trỏ trang quay quà không được trả. */
export async function listLiveBanners(
  prisma: BannerPrisma,
  placement: CampaignPlacement,
  opts: { now?: Date; audience?: 'NEW' | 'RETURNING'; config?: ConfigReader } = {},
): Promise<CampaignBannerDTO[]> {
  const now = opts.now ?? new Date();
  const found = await prisma.campaign.findMany({
    where: { ...liveWhere(now, placement), ...audienceWhere(opts.audience) },
    orderBy: BANNER_ORDER_BY,
    take: BANNER_FETCH_LIMIT,
    select: { id: true, slug: true, title: true, image: true, linkType: true, linkValue: true, audience: true, startAt: true, endAt: true },
  });
  const rows = await onlyOpenWheelBanners(prisma, opts.config, found, now);
  const shown = hidesRestrictedProducts() ? await dropRestrictedBanners(prisma, rows) : rows;
  return shown.map(toBannerDTO).filter((b): b is CampaignBannerDTO => b !== null);
}

const toWheel = (r: Pick<BannerRow, 'linkType' | 'linkValue'>) => r.linkType === 'URL_INTERNAL' && r.linkValue === CAMPAIGN_WHEEL_TARGET;

/**
 * Banner trỏ trang quay quà chỉ còn khi có sự kiện đang mở, và hết hạn cùng sự kiện: máy khách lọc theo `endAt` mỗi lần mở trang, nên bản đang nằm
 * trong cache hay HTML dựng sẵn không hiện sau giờ đó (trang đang mở sẵn thì tới lần tải sau). Đọc sự kiện lỗi thì chỉ bỏ banner này, không kéo mất
 * các banner khác.
 */
async function onlyOpenWheelBanners<R extends BannerRow>(prisma: BannerPrisma, config: ConfigReader | undefined, rows: R[], now: Date): Promise<R[]> {
  if (!rows.some(toWheel)) return rows;
  const { seasonalEvent } = prisma;
  const event =
    seasonalEvent && config
      ? await findActiveWheelEvent({ seasonalEvent }, config, now).catch((err: unknown) => {
          logger.warn(`Không đọc được sự kiện quay quà, tạm bỏ banner trỏ tới nó: ${safeErrorText(err)}`);
          return null;
        })
      : null;
  return rows.flatMap((r) => {
    if (!toWheel(r)) return [r];
    if (!event) return [];
    return [event.endsAt < r.endAt ? { ...r, endAt: event.endsAt } : r];
  });
}

/** Đích của một banner, đọc từ `linkType` + `linkValue` (đường nội bộ Mini App: `/product/<slug>`, `/brand/<slug>`, `/browse?category=<id>`). */
function bannerTarget(r: Pick<BannerRow, 'linkType' | 'linkValue'>): { product?: string; category?: string; categoryId?: string; brand?: string } {
  const v = r.linkValue?.trim() ?? '';
  if (!v) return {};
  if (r.linkType === 'PRODUCT') return { product: v };
  if (r.linkType === 'CATEGORY') return { category: v };
  if (r.linkType !== 'URL_INTERNAL') return {};
  const product = /^\/product\/([^/?#]+)/.exec(v)?.[1];
  const brand = /^\/brand\/([^/?#]+)/.exec(v)?.[1];
  const categoryId = /[?&]category=([^&#]+)/.exec(v)?.[1];
  const dec = (x: string | undefined) => (x === undefined ? undefined : safeDecode(x));
  return { product: dec(product), brand: dec(brand), categoryId: dec(categoryId) };
}

function safeDecode(x: string): string {
  try {
    return decodeURIComponent(x);
  } catch {
    return x;
  }
}

/**
 * Mini App đang ẩn nhóm hàng hạn chế (catalog/miniapp-restricted.ts): bỏ banner dẫn tới sản phẩm, danh mục, thương hiệu của nhóm đó, và banner trang
 * chiến dịch có sản phẩm mà không còn món nào khách Mini App thấy được (ảnh banner thường chụp chính món hàng).
 */
async function dropRestrictedBanners<R extends BannerRow>(prisma: BannerPrisma, rows: R[]): Promise<R[]> {
  if (rows.length === 0 || !prisma.product || !prisma.category || !prisma.brand || !prisma.campaignProduct) return rows;
  const { product: products, category: categories, brand: brands, campaignProduct } = prisma;
  const targets = rows.map((r) => ({ r, t: bannerTarget(r) }));
  const productSlugs = [...new Set(targets.flatMap(({ t }) => (t.product ? [t.product] : [])))];
  const categorySlugs = [...new Set(targets.flatMap(({ t }) => (t.category ? [t.category] : [])))];
  const brandSlugs = [...new Set(targets.flatMap(({ t }) => (t.brand ? [t.brand] : [])))];
  const campaignIds = rows.filter((r) => r.linkType === 'CAMPAIGN_PAGE').map((r) => r.id);
  const restrictedBrandNames = new Set(MINIAPP_RESTRICTED_BRANDS.map((b) => b.toLowerCase()));
  const [hiddenProducts, cats, brandRows, campaignCounts] = await Promise.all([
    productSlugs.length > 0
      ? products.findMany({ where: { AND: [{ slug: { in: productSlugs } }, MINIAPP_RESTRICTED_PRODUCT_WHERE] }, select: { slug: true } })
      : Promise.resolve([] as { slug: string }[]),
    categorySlugs.length > 0 ? categories.findMany({ where: { slug: { in: categorySlugs } }, select: { id: true, slug: true } }) : Promise.resolve([] as { id: string; slug: string }[]),
    brandSlugs.length > 0 ? brands.findMany({ where: { slug: { in: brandSlugs } }, select: { slug: true, name: true } }) : Promise.resolve([] as { slug: string; name: string }[]),
    Promise.all(
      campaignIds.map(async (id) => {
        const [all, visible] = await Promise.all([
          campaignProduct.count({ where: { campaignId: id, product: PUBLIC_PRODUCT_WHERE } }),
          campaignProduct.count({ where: { campaignId: id, product: channelProductWhere(PUBLIC_PRODUCT_WHERE) } }),
        ]);
        return [id, all > 0 && visible === 0] as const;
      }),
    ),
  ]);
  const hiddenProductSlugs = new Set(hiddenProducts.map((p) => p.slug));
  const categoryIdBySlug = new Map(cats.map((c) => [c.slug, c.id]));
  const hiddenBrandSlugs = new Set(brandRows.filter((b) => restrictedBrandNames.has(b.name.toLowerCase())).map((b) => b.slug));
  const emptiedCampaigns = new Set(campaignCounts.filter(([, emptied]) => emptied).map(([id]) => id));
  return targets
    .filter(({ r, t }) => {
      if (t.product && hiddenProductSlugs.has(t.product)) return false;
      // Mini App mở `/browse?category=<linkValue>` theo id danh mục; banner cũ có thể ghi slug, nên xét cả hai.
      if (t.category && (isMiniappRestrictedCategory(t.category) || isMiniappRestrictedCategory(categoryIdBySlug.get(t.category) ?? ''))) return false;
      if (t.categoryId && isMiniappRestrictedCategory(t.categoryId)) return false;
      if (t.brand && hiddenBrandSlugs.has(t.brand)) return false;
      return !emptiedCampaigns.has(r.id);
    })
    .map(({ r }) => r);
}

/** Trần số slug cho sitemap: chiến dịch đang chạy cùng lúc chỉ vài chục, trần này chỉ để bảo vệ máy chủ (cùng mức 500 với sản phẩm và gian hàng của sitemap). */
export const PUBLIC_SLUGS_LIMIT = 500;

export interface CampaignSlugDTO {
  slug: string;
  /** Lần admin sửa gần nhất, dùng làm `lastmod` của sitemap. */
  updatedAt: string;
}

/**
 * Slug các trang /chien-dich/<slug> đang mở cho khách, cho sitemap web. Chỉ chiến dịch đang chạy (`liveWhere`) có trang riêng (`CAMPAIGN_PAGE`):
 * banner trỏ sản phẩm, danh mục hay màn nội bộ không có lối nào dẫn tới trang chiến dịch nên không nộp. Chỉ trả slug và ngày sửa, dựng lại từng
 * dòng thay vì trả thẳng dòng DB, để không lộ id, tiêu đề, mã giảm giá hay bản nháp.
 */
export async function listPublicCampaignSlugs(prisma: Pick<PrismaService, 'campaign'>, now: Date = new Date()): Promise<CampaignSlugDTO[]> {
  const rows = await prisma.campaign.findMany({
    where: { ...liveWhere(now), linkType: 'CAMPAIGN_PAGE' },
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    take: PUBLIC_SLUGS_LIMIT,
    select: { slug: true, updatedAt: true },
  });
  return rows.map((r) => ({ slug: r.slug, updatedAt: r.updatedAt.toISOString() }));
}
