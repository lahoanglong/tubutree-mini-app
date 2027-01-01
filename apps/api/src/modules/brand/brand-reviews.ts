import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import { channelProductWhere, isChannelVisible } from '../catalog/miniapp-restricted';
import { PUBLIC_PRODUCT_WHERE } from '../catalog/public-product';
import { hiddenReviewImages } from '../reviews/review-image-hide';
import { reviewAuthorName, reviewImageRefFromVersion } from '../reviews/reviews.service';
import type { SystemConfigService } from '../system-config/system-config.service';

/** Số đánh giá mới nhất hiện trên trang nhãn (có lời nhận xét thật). */
export const BRAND_REVIEWS_SHOWN = 6;

export interface BrandReviewsView {
  /** Điểm trung bình và số đánh giá tính trên TẤT CẢ đánh giá đang hiện của sản phẩm công khai của nhãn (không chọn lọc), 0 khi chưa có. */
  average: number;
  count: number;
  distribution: Record<1 | 2 | 3 | 4 | 5, number>;
  items: {
    id: string;
    rating: number;
    comment: string;
    author: string;
    images: string[];
    createdAt: string;
    product: { name: string; slug: string };
    source: string;
    sourceShopName: string | null;
  }[];
}

/**
 * Đánh giá của nhãn (tubu-w141): gộp đánh giá đang hiện của các sản phẩm công khai thuộc nhãn. Chỉ dữ liệu thật: không chọn riêng đánh giá tốt (mới nhất trước,
 * mọi số sao), không thêm đánh giá, tên người viết rút gọn như trang sản phẩm. Nhãn chưa đăng hay bị ẩn ở kênh thì 404 như `getPublicBySlug`.
 */
export async function getBrandReviews(
  prisma: Pick<PrismaService, 'brand' | 'product' | 'review' | 'reviewImageAssessment'>,
  slug: string,
  config?: Pick<SystemConfigService, 'get'>,
): Promise<BrandReviewsView> {
  const brand = await prisma.brand.findFirst({ where: { slug, isPublished: true } });
  if (!brand || !isChannelVisible({ brand: brand.name })) throw new NotFoundException('Thương hiệu không tồn tại hoặc chưa đăng.');
  const products = await prisma.product.findMany({ where: channelProductWhere({ brandId: brand.id, ...PUBLIC_PRODUCT_WHERE }), select: { id: true } });
  const productIds = products.map((p) => p.id);
  const empty: BrandReviewsView = { average: 0, count: 0, distribution: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 }, items: [] };
  if (productIds.length === 0) return empty;
  const where = { productId: { in: productIds }, isVisible: true };
  const [groups, rows] = await Promise.all([
    prisma.review.groupBy({ by: ['rating'], where, _count: { _all: true } }),
    prisma.review.findMany({
      where: { ...where, comment: { not: null } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: BRAND_REVIEWS_SHOWN * 3,
      select: {
        id: true,
        rating: true,
        comment: true,
        imageVersions: true,
        source: true,
        sourceShopName: true,
        externalAuthorName: true,
        guestAuthorName: true,
        createdAt: true,
        user: { select: { fullName: true } },
        product: { select: { name: true, slug: true } },
      },
    }),
  ]);
  const distribution = { ...empty.distribution };
  let count = 0;
  let sum = 0;
  for (const g of groups) {
    const r = g.rating as 1 | 2 | 3 | 4 | 5;
    if (r in distribution) distribution[r] += g._count._all;
    count += g._count._all;
    sum += g.rating * g._count._all;
  }
  // Bỏ nhận xét chỉ có khoảng trắng; lấy BRAND_REVIEWS_SHOWN đầu (đã mới nhất trước).
  const shown = rows.filter((r) => (r.comment ?? '').trim().length > 0).slice(0, BRAND_REVIEWS_SHOWN);
  // Cùng luật ẩn ảnh với trang sản phẩm (cờ tắt hoặc không có config thì không đọc gì). Giữ chỉ số gốc `i` trong đường dẫn ảnh.
  const hidden = await hiddenReviewImages(prisma, config, shown.map((r) => r.id));
  const items = shown
    .map((r) => ({
      id: r.id,
      rating: r.rating,
      comment: (r.comment ?? '').trim(),
      author: reviewAuthorName(r),
      images: r.imageVersions
        .flatMap((entry, i) => (hidden.get(r.id)?.has(entry) ? [] : [reviewImageRefFromVersion(r.id, i, entry)]))
        .slice(0, 3),
      createdAt: r.createdAt.toISOString(),
      product: { name: r.product.name, slug: r.product.slug },
      source: r.source,
      sourceShopName: r.sourceShopName ?? null,
    }));
  return { average: count > 0 ? Math.round((sum / count) * 10) / 10 : 0, count, distribution, items };
}
