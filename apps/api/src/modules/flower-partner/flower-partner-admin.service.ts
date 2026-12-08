import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { FLOWER_BADGE_TEXT, FLOWER_STOREFRONT_SLUG, parseStoredFlower } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { touchOrderMirror } from '../integrations/mss/mss-order-mirror.touch';
import { SystemConfigService } from '../system-config/system-config.service';
import { ZONE_STOREFRONTS_KEY, ZONES_ENABLED_KEY, zoneStorefrontIds } from '../catalog/zone-storefronts';
import {
  FLOWER_MADE_TO_ORDER_STOCK,
  FLOWER_MAX_ITEMS,
  FLOWER_SKU_PREFIX,
  planFlowerCatalog,
  summarizeFlowerPlan,
  type FlowerCatalogPlan,
  type FlowerExistingProduct,
} from './flower-catalog-plan';
import { buildFlowerReconciliation, type FlowerReconcileOrder } from './flower-reconcile';

const MAX_PHOTO_URL = 500;
const MAX_RECONCILE_ORDERS = 5000;
const VN_OFFSET_MS = 7 * 3_600_000;

type HoldAttr = { lvebHold?: unknown };
const holdOf = (attributes: unknown): 'MISSING_FROM_FEED' | null =>
  attributes && typeof attributes === 'object' && (attributes as HoldAttr).lvebHold === 'MISSING_FROM_FEED' ? 'MISSING_FROM_FEED' : null;

/** Admin: nhập/đồng bộ danh mục La Vie Est Belle vào khu Hoa, ảnh bó hoa trước khi giao, báo cáo đối soát chiết khấu. */
@Injectable()
export class FlowerPartnerAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  private async storefront() {
    const store = await this.prisma.storefront.findFirst({ where: { slug: FLOWER_STOREFRONT_SLUG }, select: { id: true, type: true, isPartner: true, title: true } });
    if (!store) throw new NotFoundException(`Chưa có gian hàng "${FLOWER_STOREFRONT_SLUG}". Tạo gian hàng đối tác trước khi nhập danh mục.`);
    if (store.type !== 'MERCHANT' || !store.isPartner) throw new ConflictException('Gian hàng hoa phải là gian hàng đối tác (MERCHANT, isPartner).');
    return store;
  }

  /** Đọc hiện trạng danh mục LVEB- của gian hàng hoa và slug lveb-* do sản phẩm khác giữ. */
  private async loadState(storefrontId: string, items: readonly unknown[]) {
    const rows = await this.prisma.product.findMany({
      where: { storefrontId, variations: { some: { sku: { startsWith: FLOWER_SKU_PREFIX } } } },
      select: {
        id: true,
        slug: true,
        name: true,
        description: true,
        basePrice: true,
        images: true,
        tags: true,
        isActive: true,
        variations: { where: { sku: { startsWith: FLOWER_SKU_PREFIX } }, select: { id: true, sku: true, attributes: true }, take: 1 },
      },
    });
    const existing: FlowerExistingProduct[] = rows.flatMap((p) => {
      const v = p.variations[0];
      return v
        ? [{ productId: p.id, variationId: v.id, sku: v.sku, slug: p.slug, name: p.name, description: p.description, basePrice: p.basePrice, images: p.images, tags: p.tags, isActive: p.isActive, hold: holdOf(v.attributes) }]
        : [];
    });
    const slugs = items.flatMap((i) => (i && typeof i === 'object' && typeof (i as { slug?: unknown }).slug === 'string' ? [(i as { slug: string }).slug] : []));
    const owned = new Set(existing.map((e) => e.slug));
    const clash = slugs.length ? await this.prisma.product.findMany({ where: { slug: { in: slugs } }, select: { slug: true, id: true } }) : [];
    const slugOwners = new Map(clash.filter((c) => !owned.has(c.slug)).map((c) => [c.slug, c.id]));
    return { existing, slugOwners };
  }

  private assertItems(items: unknown): asserts items is unknown[] {
    if (!Array.isArray(items)) throw new BadRequestException('items phải là danh sách.');
    if (items.length > FLOWER_MAX_ITEMS) throw new BadRequestException(`Tối đa ${FLOWER_MAX_ITEMS} sản phẩm một lần.`);
  }

  async dryRun(items: unknown) {
    this.assertItems(items);
    const store = await this.storefront();
    const { existing, slugOwners } = await this.loadState(store.id, items);
    const plan = planFlowerCatalog(items, existing, slugOwners);
    return { storefront: store.title, summary: summarizeFlowerPlan(plan), plan };
  }

  /** Sản phẩm nhập về phải nằm trong danh sách ẩn của khu Hoa, nếu không 653 mẫu hoa lọt vào catalog chung của Tubu. */
  private async assertZoneHidden(storefrontId: string) {
    const enabled = (await this.config.get<unknown>(ZONES_ENABLED_KEY, false)) === true;
    const hidden = zoneStorefrontIds(await this.config.get<unknown>(ZONE_STOREFRONTS_KEY, {}));
    if (!enabled || !hidden.includes(storefrontId)) {
      throw new ConflictException(`Chưa ẩn gian hàng hoa khỏi catalog chung: đặt ${ZONES_ENABLED_KEY}=true và ${ZONE_STOREFRONTS_KEY}.flower="${storefrontId}" trước khi nhập.`);
    }
  }

  /**
   * Nhập thật. `expect` là bản tóm tắt admin vừa xem ở dry-run: kế hoạch lúc nhập lệch thì từ chối (dữ liệu đổi giữa hai lần bấm).
   * Hàng mới vào APPROVED, tồn 99 (hoa làm theo đơn), gắn gian hàng hoa. Ngừng bán sản phẩm vắng khỏi nguồn kèm dấu lvebHold.
   */
  async apply(items: unknown, expect: Record<string, unknown> | undefined) {
    this.assertItems(items);
    const store = await this.storefront();
    await this.assertZoneHidden(store.id);
    const { existing, slugOwners } = await this.loadState(store.id, items);
    const plan = planFlowerCatalog(items, existing, slugOwners);
    if (plan.halted) throw new ConflictException(`Dừng nhập: ${plan.halted}. Không ghi gì.`);
    const summary = summarizeFlowerPlan(plan);
    if (!expect || JSON.stringify(expect) !== JSON.stringify(summary)) {
      throw new ConflictException({ message: 'Kế hoạch đã đổi so với bản dry-run bạn xem. Chạy lại dry-run rồi nhập.', summary });
    }
    await this.write(store, plan);
    return { applied: true, summary };
  }

  private async write(store: { id: string; title: string }, plan: FlowerCatalogPlan) {
    await this.prisma.$transaction(
      async (tx) => {
        for (const c of plan.creates) {
          await tx.product.create({
            data: {
              name: c.name,
              slug: c.slug,
              pancakeId: null,
              fulfilment: 'MERCHANT',
              brand: store.title,
              description: c.description,
              basePrice: c.basePrice,
              images: c.images,
              thumbnail: c.images[0] ?? null,
              categoryIds: [],
              tags: c.tags,
              forSegment: [],
              certifications: [],
              storefrontId: store.id,
              approvalStatus: 'APPROVED',
              isActive: true,
              variations: {
                create: { pancakeId: null, sku: c.sku, name: 'Mặc định', attributes: { lvebSource: c.sourceUrl } as Prisma.InputJsonValue, retailPrice: c.basePrice, salePrice: null, stock: FLOWER_MADE_TO_ORDER_STOCK, isActive: true },
              },
            },
          });
        }
        for (const u of plan.updates) {
          const ch = u.changes;
          await tx.product.update({
            where: { id: u.productId },
            data: {
              ...(ch.name !== undefined ? { name: ch.name } : {}),
              ...(ch.description !== undefined ? { description: ch.description } : {}),
              ...(ch.basePrice !== undefined ? { basePrice: ch.basePrice } : {}),
              ...(ch.images !== undefined ? { images: ch.images, thumbnail: ch.images[0] ?? null } : {}),
              ...(ch.tags !== undefined ? { tags: ch.tags } : {}),
              ...(ch.reactivate ? { isActive: true } : {}),
            },
          });
          if (ch.basePrice !== undefined || ch.reactivate) {
            const v = await tx.variation.findUniqueOrThrow({ where: { id: u.variationId }, select: { attributes: true } });
            const { lvebHold: _drop, ...rest } = (v.attributes && typeof v.attributes === 'object' ? v.attributes : {}) as Record<string, unknown>;
            await tx.variation.update({
              where: { id: u.variationId },
              data: { ...(ch.basePrice !== undefined ? { retailPrice: ch.basePrice } : {}), ...(ch.reactivate ? { isActive: true, attributes: rest as Prisma.InputJsonValue } : {}) },
            });
          }
        }
        for (const d of plan.deactivates) {
          await tx.product.update({ where: { id: d.productId }, data: { isActive: false } });
          const v = await tx.variation.findUniqueOrThrow({ where: { id: d.variationId }, select: { attributes: true } });
          const attrs = { ...((v.attributes && typeof v.attributes === 'object' ? v.attributes : {}) as Record<string, unknown>), lvebHold: d.hold };
          await tx.variation.update({ where: { id: d.variationId }, data: { isActive: false, attributes: attrs as Prisma.InputJsonValue } });
        }
      },
      { maxWait: 15_000, timeout: 120_000 },
    );
  }

  /**
   * Đính ảnh bó hoa trước khi giao vào đơn hoa. Chỉ đơn của gian hàng hoa, có dữ liệu hoa hợp lệ, khách đã xin ảnh, chưa giao xong.
   * Ghi vào shippingAddress.flowerPhoto (không cần migration); gửi ảnh cho khách là bước sau.
   */
  async attachPreDeliveryPhoto(orderCode: string, url: string, adminId: string | null) {
    if (typeof url !== 'string' || url.length > MAX_PHOTO_URL || !/^https:\/\/[^\s"'<>]+$/.test(url)) throw new BadRequestException('Ảnh phải là đường dẫn https hợp lệ.');
    const store = await this.storefront();
    const order = await this.prisma.order.findFirst({ where: { code: orderCode, fulfillerStorefrontId: store.id }, select: { id: true, status: true, shippingAddress: true } });
    if (!order) throw new NotFoundException('Không thấy đơn hoa này.');
    const flower = parseStoredFlower(order.shippingAddress);
    if (!flower) throw new ConflictException('Đơn này không có thông tin giao hoa.');
    if (!flower.photoBeforeDelivery) throw new ConflictException('Khách không xin ảnh trước khi giao.');
    if (['DELIVERED', 'CANCELLED', 'RETURNED'].includes(order.status)) throw new ConflictException('Đơn đã kết thúc, không đính ảnh được nữa.');
    const addr = { ...(order.shippingAddress as Record<string, unknown>), flowerPhoto: { url, at: new Date().toISOString(), by: adminId } };
    await this.prisma.order.update({ where: { id: order.id }, data: { shippingAddress: addr as Prisma.InputJsonValue } });
    await touchOrderMirror(order.id);
    return { orderCode, photoUrl: url };
  }

  /** Báo cáo đối soát chiết khấu theo ngày giao (giờ VN) `from`..`to` (YYYY-MM-DD, gồm cả hai đầu). */
  async reconciliation(from: string, to: string) {
    const re = /^\d{4}-\d{2}-\d{2}$/;
    if (!re.test(from) || !re.test(to) || from > to) throw new BadRequestException('from/to phải là YYYY-MM-DD và from ≤ to.');
    const start = new Date(Date.parse(`${from}T00:00:00Z`) - VN_OFFSET_MS);
    const end = new Date(Date.parse(`${to}T00:00:00Z`) + 24 * 3_600_000 - VN_OFFSET_MS);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw new BadRequestException('Ngày không hợp lệ.');
    const store = await this.storefront();
    const orders = await this.prisma.order.findMany({
      where: { fulfiller: 'MERCHANT', fulfillerStorefrontId: store.id, status: 'DELIVERED', deliveredAt: { gte: start, lt: end }, OR: [{ paymentStatus: 'PAID' }, { paymentMethod: 'COD' }] },
      select: {
        id: true,
        code: true,
        paymentMethod: true,
        total: true,
        shippingFee: true,
        merchantCommissionPct: true,
        deliveredAt: true,
        shippingAddress: true,
        items: { select: { id: true, total: true, paidTotal: true } },
      },
      orderBy: { deliveredAt: 'asc' },
      take: MAX_RECONCILE_ORDERS + 1,
    });
    if (orders.length > MAX_RECONCILE_ORDERS) throw new BadRequestException(`Quá ${MAX_RECONCILE_ORDERS} đơn trong khoảng này, hãy chia nhỏ.`);
    return { partner: FLOWER_BADGE_TEXT, from, to, ...buildFlowerReconciliation(orders as FlowerReconcileOrder[]) };
  }
}
