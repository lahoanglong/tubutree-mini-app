import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { MEAL_KIT_FREESHIP_FALLBACK, type MealKit, type MealKitPeople } from '@tubutree/shared-types';
import { PrismaService } from '../../../prisma/prisma.service';
import { freeShipThreshold } from '../../pricing/pricing.service';
import { SystemConfigService } from '../../system-config/system-config.service';
import { PUBLIC_VARIATION_WHERE } from '../price-hygiene';
import { PUBLIC_PRODUCT_WHERE } from '../public-product';
import { VARIATION_ORDER_BY } from '../variation-order';
import { ZONE_FOOD_ENABLED_KEY } from '../zone-storefronts';
import { MEAL_KIT_ENABLED_KEY, planMealKits, type MealKitCandidate } from './meal-kit';

/** Kho món Thực phẩm còn hàng đọc lại sau chừng này; mỗi lần gọi chỉ ghép trong bộ nhớ. */
export const MEAL_KIT_POOL_TTL_MS = 30_000;
const FOOD_STOREFRONT_SLUG = 'cho-deli';

@Injectable()
export class MealKitService {
  private pool: { rows: MealKitCandidate[]; expiresAt: number } | null = null;
  private loading: Promise<MealKitCandidate[]> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly config?: SystemConfigService,
  ) {}

  /** Thực đơn cho `people` người. Cờ thực đơn hoặc khu Thực phẩm tắt thì 404: app coi mọi lỗi là "không có khối". */
  async kits(people: MealKitPeople): Promise<MealKit[]> {
    if (!this.config || (await this.config.get<unknown>(MEAL_KIT_ENABLED_KEY, false)) !== true || (await this.config.get<unknown>(ZONE_FOOD_ENABLED_KEY, false)) !== true) {
      throw new NotFoundException('Chưa có thực đơn gợi ý lúc này.');
    }
    const threshold = await freeShipThreshold(this.config, null).catch(() => MEAL_KIT_FREESHIP_FALLBACK);
    return planMealKits(people, await this.candidates(), threshold);
  }

  private async candidates(): Promise<MealKitCandidate[]> {
    const now = Date.now();
    if (this.pool && this.pool.expiresAt > now) return this.pool.rows;
    this.loading ??= this.load()
      .then((rows) => {
        this.pool = { rows, expiresAt: Date.now() + MEAL_KIT_POOL_TTL_MS };
        return rows;
      })
      .finally(() => {
        this.loading = null;
      });
    return this.loading;
  }

  /** Món công khai của gian hàng Chợ Deli, kho Tubu giao, không phải combo; phân loại đưa vào giỏ là phân loại rẻ nhất còn tồn. */
  private async load(): Promise<MealKitCandidate[]> {
    const products = await this.prisma.product.findMany({
      where: { ...PUBLIC_PRODUCT_WHERE, isCombo: false, storefront: { slug: FOOD_STOREFRONT_SLUG }, variations: { some: { isActive: true, stock: { gt: 0 } } } },
      select: {
        slug: true,
        name: true,
        thumbnail: true,
        soldApp: true,
        soldExternal: true,
        variations: { where: { ...PUBLIC_VARIATION_WHERE, stock: { gt: 0 } }, orderBy: VARIATION_ORDER_BY, take: 1, select: { id: true, retailPrice: true, salePrice: true, stock: true } },
      },
    });
    return products.flatMap((p) => {
      const v = p.variations[0];
      return v ? [{ slug: p.slug, name: p.name, thumbnail: p.thumbnail, variationId: v.id, price: v.salePrice ?? v.retailPrice, stock: v.stock, sold: p.soldApp + p.soldExternal }] : [];
    });
  }
}
