import { Injectable, NotFoundException } from '@nestjs/common';
import type { QuantityTier } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { FlashSaleService } from '../flash-sale/flash-sale.service';
import { effectiveQuantityTiers, loadDefaultQuantityTiers } from '../pricing/quantity-tiers';
import { SystemConfigService } from '../system-config/system-config.service';
import { MemberPricingService } from './member-pricing.service';

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** Trần số dòng nhật ký đổi luật giá trả về một lần. */
export const PRICING_PREVIEW_CHANGES_MAX = 50;
const VALUE_MAX = 300;

export interface PreviewVariation {
  variationId: string;
  sku: string;
  name: string | null;
  stock: number;
  /** Khách CHƯA đăng nhập: cùng giá bán và giá gạch như trang sản phẩm. */
  guest: { price: number; strike: number | null };
  /** Khách đã đăng nhập: giá bán thường trực kèm giá gạch khi có giá khuyến mãi. */
  loggedIn: { price: number; strike: number | null };
  /** Giờ vàng đang chạy cho biến thể này (giá thật của máy chủ), null khi không có. */
  flash: { price: number; endAt: string; left: number } | null;
}

export type PreviewMember = { state: 'not_eligible' } | { state: 'flag_off' } | { state: 'eligible'; variationId: string; price: number; retailPrice: number; voucherCode: string | null };

export interface PricingPreview {
  productId: string;
  name: string;
  variations: PreviewVariation[];
  /** Bậc "Mua nhiều giảm sâu" hiệu lực của sản phẩm (riêng, hay mặc định cấu hình, hay rỗng cho hàng đối tác). */
  tiers: QuantityTier[];
  /** Chỉ có khi chọn một khách để xem; null khi không chọn. Dùng đúng hàm giá thành viên mà khách thấy. */
  member: PreviewMember | null;
}

export interface PricingRuleChange {
  id: string;
  key: string;
  oldValue: string;
  newValue: string;
  changedBy: string;
  changedAt: string;
}

const show = (v: unknown): string => {
  const s = typeof v === 'string' ? v : JSON.stringify(v) ?? 'null';
  return s.length > VALUE_MAX ? `${s.slice(0, VALUE_MAX)}…` : s;
};

/**
 * Xem trước giá của MỘT sản phẩm cho mọi trạng thái khách (chưa đăng nhập / đã đăng nhập / Giờ vàng / bậc số lượng / thành viên của một khách cụ thể) và
 * nhật ký đổi luật giá (ai đổi, lúc nào). CHỈ ĐỌC: dùng lại đúng hàm giá của máy chủ (giá thành viên, Giờ vàng, bậc số lượng) nên số ở đây là số khách thấy.
 */
@Injectable()
export class PricingPreviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flashSale: FlashSaleService,
    private readonly config: SystemConfigService,
    private readonly memberPricing: MemberPricingService,
  ) {}

  async preview(productId: string, asUserId?: string): Promise<PricingPreview> {
    if (!ID_RE.test(productId) || (asUserId !== undefined && !ID_RE.test(asUserId))) throw new NotFoundException('Không tìm thấy sản phẩm');
    const product = await this.prisma.product.findUnique({ where: { id: productId }, select: { id: true, name: true, fulfilment: true, storefrontId: true, quantityTiers: true } });
    if (!product) throw new NotFoundException('Không tìm thấy sản phẩm');
    const variations = await this.prisma.variation.findMany({
      where: { productId },
      select: { id: true, sku: true, name: true, retailPrice: true, salePrice: true, stock: true },
      orderBy: { retailPrice: 'asc' },
    });
    const [flash, defaults] = await Promise.all([
      this.flashSale.resolveEffective(
        variations.map((v) => v.id),
        new Date(),
      ),
      product.quantityTiers == null ? loadDefaultQuantityTiers(this.config) : Promise.resolve([] as QuantityTier[]),
    ]);
    return {
      productId: product.id,
      name: product.name,
      variations: variations.map((v) => {
        const standing = v.salePrice != null && v.salePrice < v.retailPrice ? v.salePrice : v.retailPrice;
        const f = flash.get(v.id);
        return {
          variationId: v.id,
          sku: v.sku,
          name: v.name ?? null,
          stock: v.stock,
          guest: { price: standing, strike: standing < v.retailPrice ? v.retailPrice : null },
          loggedIn: { price: standing, strike: standing < v.retailPrice ? v.retailPrice : null },
          flash: f ? { price: f.flashPrice, endAt: f.endAt.toISOString(), left: Math.max(0, f.quota - f.soldCount) } : null,
        };
      }),
      tiers: effectiveQuantityTiers(product, defaults),
      member: asUserId === undefined ? null : await this.memberOf(asUserId, product.id),
    };
  }

  private async memberOf(userId: string, productId: string): Promise<PreviewMember> {
    try {
      const res = await this.memberPricing.prices(userId, [productId]);
      const item = res.eligible ? res.items.find((i) => i.productId === productId) : undefined;
      if (!item) return { state: 'not_eligible' };
      return { state: 'eligible', variationId: item.variationId, price: item.price, retailPrice: item.retailPrice, voucherCode: item.voucher?.code ?? null };
    } catch (err) {
      // Cờ giá thành viên tắt: móc giá trả 404. Nói rõ cờ tắt thay vì làm hỏng cả bản xem trước.
      if (err instanceof NotFoundException) return { state: 'flag_off' };
      throw err;
    }
  }

  /** Các lần đổi cấu hình giá (khoá `pricing.*` và `flash.*`), mới nhất trước, kèm tên người đổi. Giá trị dài bị cắt. */
  async recentChanges(): Promise<PricingRuleChange[]> {
    const rows = await this.prisma.systemConfigHistory.findMany({
      where: { OR: [{ key: { startsWith: 'pricing.' } }, { key: { startsWith: 'flash.' } }] },
      orderBy: { changedAt: 'desc' },
      take: PRICING_PREVIEW_CHANGES_MAX,
    });
    const ids = [...new Set(rows.map((r) => r.changedBy))];
    const users = ids.length > 0 ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } }) : [];
    const nameOf = new Map(users.map((u) => [u.id, u.fullName]));
    return rows.map((r) => ({
      id: r.id,
      key: r.key,
      oldValue: show(r.oldValue),
      newValue: show(r.newValue),
      changedBy: nameOf.get(r.changedBy) || '(không rõ)',
      changedAt: r.changedAt.toISOString(),
    }));
  }
}
