import type { Prisma, PrismaClient } from '@prisma/client';
import { ZONES_ENABLED_KEY, ZONE_HCM_EXCLUDED_WARDS_KEY, ZONE_HCM_ONLY_ENABLED_KEY, ZONE_STOREFRONTS_KEY, hasValidExcludedWards, zoneIdsOfZone } from '../zone-storefronts';
import type { PilotPlan } from './storefront-pilot-plan';

type Tx = Pick<PrismaClient, 'storefront' | 'product' | 'variation' | 'systemConfig'>;

/**
 * Ghi kế hoạch gian hàng thử nghiệm: MỘT giao dịch, chỉ upsert (khoá slug gian hàng, slug sản phẩm, SKU) nên chạy lại không nhân đôi. Gian hàng tạo ở chế độ KHÔNG công khai và
 * khi cập nhật không đổi isPublished. Món tạo ra ở trạng thái TẮT (isActive false) vì danh sách công khai không kiểm gian hàng đã công khai hay chưa: chỉ `activate` mới bật món, và chỉ khi danh sách chung đã ẩn gian hàng khu (`zones.enabled` + `catalog.zone_storefronts`), TRƯỚC khi mở công khai (cờ khu `zones.food_enabled`/`zones.flower_enabled` còn tắt).
 * Chống ghi đè: nếu slug đã thuộc sản phẩm của gian hàng khác (hay không gian hàng nào, tức sản phẩm Tubu) hoặc SKU đã thuộc sản phẩm có slug khác thì DỪNG cả giao dịch, không ghi gì. Không đọc, không ghi cấu hình hệ thống (cờ khu do người vận hành bật sau khi chủ duyệt), không đụng cột Pancake hay giá đại lý.
 */
export async function applyPilotPlan(
  prisma: PrismaClient,
  plan: PilotPlan,
  opts: { activate?: boolean } = {},
): Promise<{ storefronts: number; products: number; variations: number }> {
  return prisma.$transaction(async (tx: Tx) => {
    // Kích hoạt món = hiện ra danh sách/tìm kiếm công khai (danh sách công khai không kiểm gian hàng đã công khai hay chưa). Chỉ khi hàng rào TP.HCM đủ: danh sách mã phường loại
    // hợp lệ và công tắc hcm_only không tắt, nếu không món Thực phẩm/Hoa bán được cho cả Bình Dương cũ và Bà Rịa-Vũng Tàu cũ.
    if (opts.activate) {
      const wards = (await tx.systemConfig.findUnique({ where: { key: ZONE_HCM_EXCLUDED_WARDS_KEY }, select: { value: true } }))?.value;
      const only = (await tx.systemConfig.findUnique({ where: { key: ZONE_HCM_ONLY_ENABLED_KEY }, select: { value: true } }))?.value;
      if (!hasValidExcludedWards(wards) || only === false) {
        throw new Error(`Dừng: chưa kích hoạt được món: "${ZONE_HCM_EXCLUDED_WARDS_KEY}" chưa có mã phường hợp lệ (84_VN79…) hoặc "${ZONE_HCM_ONLY_ENABLED_KEY}" đang tắt. Nạp danh sách bằng scripts/hcm-excluded-wards.ts trước.`);
      }
    }
    const sf = await tx.storefront.upsert({
      where: { slug: plan.storefront.slug },
      create: { slug: plan.storefront.slug, type: plan.storefront.type, isPartner: true, isPublished: false, title: plan.storefront.title, warehouseCity: plan.storefront.warehouseCity },
      update: { title: plan.storefront.title, warehouseCity: plan.storefront.warehouseCity },
      select: { id: true },
    });
    // Danh sách chung chỉ ẩn gian hàng khu khi `zones.enabled` true và `catalog.zone_storefronts` có mã gian hàng này: món bật trước đó lộ ra danh sách/tìm kiếm của khách
    // (trang chi tiết thì 404, thẻ hỏng). Cùng luật với scripts/seed-phase2-pilot-preview.ts; cờ CÔNG KHAI của khu vẫn tắt ở bước này.
    if (opts.activate) {
      const enabled = (await tx.systemConfig.findUnique({ where: { key: ZONES_ENABLED_KEY }, select: { value: true } }))?.value;
      const listed = (await tx.systemConfig.findUnique({ where: { key: ZONE_STOREFRONTS_KEY }, select: { value: true } }))?.value;
      if (enabled !== true || !zoneIdsOfZone(listed, plan.zone).includes(sf.id)) {
        throw new Error(`Dừng: chưa kích hoạt được món: "${ZONES_ENABLED_KEY}" chưa bật hoặc "${ZONE_STOREFRONTS_KEY}".${plan.zone} chưa có mã gian hàng ${sf.id}, món bật sẽ lộ ra danh sách/tìm kiếm của khách. Khai hai khoá này (cờ công khai của khu vẫn TẮT) rồi chạy lại.`);
      }
    }
    let variations = 0;
    for (const p of plan.products) {
      const owner = await tx.product.findUnique({ where: { slug: p.slug }, select: { storefrontId: true } });
      if (owner && owner.storefrontId !== sf.id) {
        throw new Error(`Dừng: slug "${p.slug}" đã thuộc một sản phẩm không phải của gian hàng ${plan.storefront.slug}; không ghi đè. Đổi tên món hoặc xử lý sản phẩm đó trước.`);
      }
      for (const v of p.variations) {
        const sku = await tx.variation.findUnique({ where: { sku: v.sku }, select: { product: { select: { slug: true } } } });
        if (sku && sku.product.slug !== p.slug) {
          throw new Error(`Dừng: SKU "${v.sku}" đã thuộc sản phẩm "${sku.product.slug}", không phải "${p.slug}"; không ghi đè.`);
        }
      }
      const data = {
        name: p.name,
        brand: p.brand,
        description: p.description,
        images: p.images,
        thumbnail: p.thumbnail,
        basePrice: p.basePrice,
        fulfilment: p.fulfilment,
        approvalStatus: p.approvalStatus,
        tags: p.tags,
        storefrontId: sf.id,
      } satisfies Prisma.ProductUncheckedUpdateInput;
      const product = await tx.product.upsert({
        where: { slug: p.slug },
        create: { ...data, slug: p.slug, forSegment: [], certifications: [], isActive: false, approvedAt: new Date() },
        update: opts.activate ? { ...data, isActive: true } : data,
        select: { id: true },
      });
      for (const v of p.variations) {
        await tx.variation.upsert({
          where: { sku: v.sku },
          create: { sku: v.sku, name: v.name, attributes: {}, retailPrice: v.retailPrice, stock: v.stock, productId: product.id },
          update: { name: v.name, retailPrice: v.retailPrice, stock: v.stock, productId: product.id },
          select: { id: true },
        });
        variations += 1;
      }
    }
    return { storefronts: 1, products: plan.products.length, variations };
  });
}
