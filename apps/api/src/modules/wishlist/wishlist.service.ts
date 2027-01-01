import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PRICE_ANOMALY_MAX_VND, WISHLIST_SAVED_PRICE_ENABLED_KEY, isPreorderVariations } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { PUBLIC_VARIATION_WHERE } from '../catalog/price-hygiene';
import { PUBLIC_PRODUCT_WHERE, isPublicProduct } from '../catalog/public-product';
import { RESTRICTION_FACTS_SELECT, channelProductWhere, isChannelVisible } from '../catalog/miniapp-restricted';
import { CARD_VARIATION_SELECT } from '../catalog/card-select';
import { cardPrices, representativeVariation } from '../catalog/variation-order';
import { CARD_PRODUCT_SELECT, cardInStock, withCoverImages } from '../catalog/card-select';
import { publicProductThumb } from '../../common/public-image';
import { cardsWithoutSold } from '../catalog/sold-by-size';

// Chặn tăng trưởng vô hạn: giới hạn hợp lý cho 1 wishlist (không ai cần thích quá số này).
const MAX_WISHLIST_ITEMS = 500;
const WISHLIST_FULL_MESSAGE = `Danh sách Yêu thích đã đủ ${MAX_WISHLIST_ITEMS} sản phẩm. Bỏ bớt rồi thêm lại nhé.`;

/** Wishlist / Yêu thích (Build Spec §6.14.10). Lưu cặp user↔product. */
@Injectable()
export class WishlistService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  /** Danh sách sản phẩm đã thích, shape ProductCard (dùng chung FE). */
  async list(userId: string) {
    const rows = await this.prisma.wishlist.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: MAX_WISHLIST_ITEMS,
    });
    if (rows.length === 0) return [];
    const withSaved = (await this.config.get<boolean>(WISHLIST_SAVED_PRICE_ENABLED_KEY, false)) === true;
    const savedById = new Map(rows.map((r) => [r.productId, { price: r.priceAtSave ?? null, variationId: r.variationIdAtSave ?? null }]));

    const products = await withCoverImages(
      this.prisma,
      await this.prisma.product.findMany({
        where: channelProductWhere({ id: { in: rows.map((r) => r.productId) }, ...PUBLIC_PRODUCT_WHERE }),
        select: CARD_PRODUCT_SELECT,
      }),
    );
    const byId = new Map(products.map((p) => [p.id, p]));
    const savedFor = (p: { id: string; variations: Parameters<typeof cardPrices>[1] }) => {
      const saved = savedById.get(p.id);
      return saved?.price != null && saved.variationId != null && saved.variationId === cardPrices({ basePrice: 0, salePrice: null }, p.variations).repVariationId ? saved.price : null;
    };
    const noSold = await cardsWithoutSold(this.prisma, this.config, products.map((p) => p.id));
    // Giữ thứ tự thêm gần nhất, bỏ sản phẩm đã ẩn/xóa hoặc thuộc nhóm hạn chế trên Mini App.
    return rows
      .map((r) => byId.get(r.productId))
      .filter((p): p is NonNullable<typeof p> => p != null)
      .map((p) => ({
        id: p.id,
        slug: p.slug,
        brand: p.brand,
        name: p.name,
        thumbnail: publicProductThumb(p),
        ...cardPrices(p, p.variations),
        isFeatured: p.isFeatured,
        inStock: cardInStock(p.variations),
        // Đồng bộ với CatalogService.toCard() — thiếu các field này khiến card wishlist
        // không hiển thị sao đánh giá/đã bán như card catalog cùng sản phẩm.
        ratingAvg: p.ratingAvg,
        reviewCount: p.reviewCount,
        sold: noSold.has(p.id) ? 0 : (p.soldExternal ?? 0) + (p.soldApp ?? 0),
        ...(noSold.has(p.id) ? { soldRank: (p.soldExternal ?? 0) + (p.soldApp ?? 0) } : {}),
        createdAt: p.createdAt?.toISOString(),
        ...(p.imageIllustrative === true ? { illustrative: true } : {}),
        ...(isPreorderVariations(p.variations) ? { preorder: true } : {}),
        // Giá lúc lưu (null ở dòng lưu trước khi có cột, không điền ngược). Chỉ trả khi cờ bật, và chỉ khi thẻ hôm nay vẫn đại diện bằng ĐÚNG phân loại
        // đã lưu: không thì hai giá thuộc hai phân loại khác nhau (vd. thêm cỡ nhỏ rẻ hơn) và nhãn "giảm" sẽ nói sai.
        ...(withSaved ? { savedPrice: savedFor(p) } : {}),
      }));
  }

  /** ID các sản phẩm đã thích — cho FE tô tim nhanh. */
  async ids(userId: string) {
    const rows = await this.prisma.wishlist.findMany({
      where: { userId },
      select: { productId: true },
      orderBy: { createdAt: 'desc' },
      take: MAX_WISHLIST_ITEMS,
    });
    if (rows.length === 0) return [];
    // Cùng điều kiện với list() (công khai + hợp kênh): hai endpoint không bất nhất về cùng một sản phẩm.
    const active = await this.prisma.product.findMany({
      where: channelProductWhere({ id: { in: rows.map((r) => r.productId) }, ...PUBLIC_PRODUCT_WHERE }),
      select: { id: true },
    });
    return active.map((p) => p.id);
  }

  async add(userId: string, productId: string) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: { id: true, isActive: true, approvalStatus: true, ...RESTRICTION_FACTS_SELECT, variations: { where: PUBLIC_VARIATION_WHERE, select: CARD_VARIATION_SELECT } },
    });
    // SP đối tác chưa duyệt/bị từ chối vẫn isActive: chỉ SP công khai mới thích được (cùng điều kiện với catalog).
    // Mini App ẩn nhóm hạn chế: SP đó coi như không có, khớp PDP.
    if (!product || !isPublicProduct(product) || !isChannelVisible(product)) throw new NotFoundException('Không tìm thấy sản phẩm.');
    // Trần mềm: đã đủ thì chỉ SP đã có trong danh sách mới "thêm" được (idempotent); không thì list/ids (lấy 500 mới nhất) sẽ im lặng bỏ dòng cũ nhất.
    if ((await this.prisma.wishlist.count({ where: { userId } })) >= MAX_WISHLIST_ITEMS) {
      const existing = await this.prisma.wishlist.findUnique({ where: { userId_productId: { userId, productId } }, select: { id: true } });
      if (existing) return { ok: true };
      throw new ConflictException({ statusCode: 409, error: 'Conflict', code: 'WISHLIST_FULL', message: WISHLIST_FULL_MESSAGE });
    }
    // Mốc do máy chủ tính (không nhận từ client): giá đang bán của phân loại đại diện của thẻ (cùng luật với thẻ), không tính Giờ vàng.
    // Dòng đã có thì update rỗng giữ mốc cũ.
    const rep = representativeVariation(product.variations ?? []);
    const priceAtSave = rep && (rep.salePrice ?? rep.retailPrice) > PRICE_ANOMALY_MAX_VND ? (rep.salePrice ?? rep.retailPrice) : null;
    const variationIdAtSave = priceAtSave != null ? rep!.id : null;
    try {
      await this.prisma.wishlist.upsert({
        where: { userId_productId: { userId, productId } },
        create: { userId, productId, priceAtSave, variationIdAtSave },
        update: {},
      });
    } catch (err) {
      // Upsert không nguyên tử: hai request cùng lúc cùng thấy chưa có dòng, request thua nhận P2002 — dòng đã có nên là thành công.
      if (typeof err !== 'object' || err === null || (err as { code?: string }).code !== 'P2002') throw err;
    }
    return { ok: true };
  }

  async remove(userId: string, productId: string) {
    await this.prisma.wishlist.deleteMany({ where: { userId, productId } });
    return { ok: true };
  }
}
