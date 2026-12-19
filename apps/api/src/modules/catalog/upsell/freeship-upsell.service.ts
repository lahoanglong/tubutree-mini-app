import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { FreeshipUpsellZone } from '@tubutree/shared-types';
import { PrismaService } from '../../../prisma/prisma.service';
import { SystemConfigService } from '../../system-config/system-config.service';
import { CHODELI_STOREFRONT_ID_KEY } from '../../integrations/chodeli/chodeli-flags';
import { CARD_VARIATION_SELECT } from '../card-select';
import { CatalogService } from '../catalog.service';
import { LAUNCH_STOREFRONT_SLUG } from '../pilot/verticals-launch-plan';
import { PUBLIC_PRODUCT_WHERE } from '../public-product';
import { VARIATION_ORDER_BY, cardPriceWithFlash } from '../variation-order';
import { closedZones } from '../zone-internal-preview';
import { ZONE_STOREFRONTS_KEY, zoneIdsOfZone } from '../zone-storefronts';
import {
  FREESHIP_BOOSTER_ENABLED_KEY,
  rankFreeshipUpsell,
  type FreeshipUpsellRow,
} from './freeship-upsell';
import { PUBLIC_VARIATION_WHERE } from '../price-hygiene';

/** Kho ứng viên (mọi món còn hàng của một phạm vi kèm giá thẻ) đọc lại sau chừng này: mỗi lần mở giỏ chỉ lọc trong bộ nhớ, không quét lại catalog. */
export const FREESHIP_UPSELL_POOL_TTL_MS = 30_000;

/** Phạm vi của kho: hàng Tubu Tree giao, hoặc hàng của gian hàng một khu (Thực phẩm, Hoa). */
type PoolScope = 'tubu' | FreeshipUpsellZone;
/** Món trong kho kèm gian hàng: khu có nhiều gian hàng thì lọc đúng gian hàng của kiện trong bộ nhớ, một kho cho cả khu. */
type PoolRow = FreeshipUpsellRow & { storefrontId: string | null };

@Injectable()
export class FreeshipUpsellService {
  private readonly pools = new Map<PoolScope, { rows: PoolRow[]; expiresAt: number }>();
  /** Lần nạp đang chạy theo phạm vi: nhiều giỏ mở cùng lúc khi kho vừa hết hạn chỉ quét catalog một lần. */
  private readonly loading = new Map<PoolScope, Promise<PoolRow[]>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogService,
    @Optional() private readonly config?: SystemConfigService,
  ) {}

  /**
   * Thẻ gợi ý bù đơn cho khoảng thiếu `gap`, theo thứ tự `rankFreeshipUpsell`, cùng dạng thẻ với `/products` (giá, phân loại đại diện, còn hàng, nơi giao)
   * để hai app vẽ và thêm vào giỏ như mọi thẻ khác. Cờ tắt thì 404: app coi mọi lỗi là "không có dải".
   * `zone` có thì chỉ gợi ý hàng của gian hàng khu đó (kiện riêng, mốc miễn phí giao riêng), `storefront` có thì chỉ hàng của đúng gian hàng đó (món gian hàng
   * khác thành kiện và phí giao thứ hai); khu đang đóng công khai thì trả rỗng, không lộ hàng của khu.
   */
  async addons(
    gap: number,
    exclude: ReadonlySet<string>,
    zone?: FreeshipUpsellZone,
    storefront?: string,
  ) {
    if (!(await this.enabled())) throw new NotFoundException('Chưa có gợi ý mua thêm lúc này.');
    if (zone && (await closedZones(this.config)).some((z) => z.zone === zone)) return [];
    const pool = await this.candidates(zone ?? 'tubu');
    const rows = zone && storefront ? pool.filter((r) => r.storefrontId === storefront) : pool;
    const ids = rankFreeshipUpsell(rows, { gap, exclude });
    return this.catalog.cardsByIds(ids);
  }

  private async enabled(): Promise<boolean> {
    if (!this.config) return false;
    return (await this.config.get<unknown>(FREESHIP_BOOSTER_ENABLED_KEY, false)) === true;
  }

  private async candidates(scope: PoolScope): Promise<PoolRow[]> {
    const pool = this.pools.get(scope);
    if (pool && pool.expiresAt > Date.now()) return pool.rows;
    let inFlight = this.loading.get(scope);
    if (!inFlight) {
      inFlight = this.load(scope)
        .then((rows) => {
          this.pools.set(scope, { rows, expiresAt: Date.now() + FREESHIP_UPSELL_POOL_TTL_MS });
          return rows;
        })
        .finally(() => this.loading.delete(scope));
      this.loading.set(scope, inFlight);
    }
    return inFlight;
  }

  /**
   * Hàng nào thuộc phạm vi. Tubu: kho Tubu giao (hàng gian hàng tự giao không được Miễn phí giao hàng của Tubu nên thêm vào không bù được khoảng thiếu).
   * Khu: hàng gian hàng tự giao của gian hàng khu, nhận ra như bộ lọc khu đóng (`catalog.zone_storefronts` hoặc slug gian hàng cố định); Thực phẩm thêm gian hàng
   * nhận hàng Chợ Deli (`food.chodeli_storefront_id`).
   */
  private async scopeWhere(scope: PoolScope): Promise<Prisma.ProductWhereInput> {
    if (scope === 'tubu') return { fulfilment: 'TUBU' };
    // Bản sao: `zoneIdsOfZone` trả chính mảng trong bộ nhớ đệm cấu hình, thêm id Chợ Deli vào đó sẽ đổi danh sách khu cho mọi nơi khác đọc.
    const ids = this.config
      ? [...zoneIdsOfZone(await this.config.get<unknown>(ZONE_STOREFRONTS_KEY, {}), scope)]
      : [];
    if (scope === 'food' && this.config) {
      const chodeli = await this.config.get<unknown>(CHODELI_STOREFRONT_ID_KEY, '');
      if (typeof chodeli === 'string' && chodeli !== '') ids.push(chodeli);
    }
    const slug = LAUNCH_STOREFRONT_SLUG[scope];
    return {
      fulfilment: 'MERCHANT',
      OR: [
        ...(ids.length > 0 ? [{ storefrontId: { in: ids } }] : []),
        { storefront: { is: { slug } } },
      ],
    };
  }

  /**
   * Món bán công khai của phạm vi, không phải combo, còn ít nhất một phân loại đang bán có tồn. Giá là giá thẻ gồm Giờ vàng đang thắng (`cardPriceWithFlash`),
   * cùng số hai app hiện trên thẻ.
   */
  private async load(scope: PoolScope): Promise<PoolRow[]> {
    const where: Prisma.ProductWhereInput = {
      ...PUBLIC_PRODUCT_WHERE,
      ...(await this.scopeWhere(scope)),
      isCombo: false,
      variations: { some: { isActive: true, stock: { gt: 0 } } },
    };
    const [products, offers] = await Promise.all([
      this.prisma.product.findMany({
        where,
        select: {
          id: true,
          slug: true,
          storefrontId: true,
          basePrice: true,
          salePrice: true,
          soldApp30d: true,
          soldApp: true,
          soldExternal: true,
          variations: {
            where: PUBLIC_VARIATION_WHERE,
            orderBy: VARIATION_ORDER_BY,
            select: CARD_VARIATION_SELECT,
          },
        },
      }),
      this.catalog.activeFlashOffers(),
    ]);
    return products.map((p) => ({
      id: p.id,
      slug: p.slug,
      storefrontId: p.storefrontId,
      price: cardPriceWithFlash(p, p.variations, offers.get(p.id)),
      soldApp30d: p.soldApp30d,
      sold: p.soldApp + p.soldExternal,
    }));
  }
}
