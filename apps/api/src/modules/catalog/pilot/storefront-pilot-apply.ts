import type { Prisma, PrismaClient } from '@prisma/client';
import type { PilotPlan } from './storefront-pilot-plan';

type Tx = Pick<PrismaClient, 'storefront' | 'product' | 'variation'>;

/**
 * Ghi kế hoạch gian hàng thử nghiệm: MỘT giao dịch, chỉ upsert (khoá slug gian hàng, slug sản phẩm, SKU) nên chạy lại không nhân đôi. Gian hàng tạo ở chế độ KHÔNG công khai và
 * khi cập nhật không đổi isPublished. Không đọc, không ghi cấu hình hệ thống (cờ khu do người vận hành bật sau khi chủ duyệt), không đụng cột Pancake hay giá đại lý.
 */
export async function applyPilotPlan(prisma: PrismaClient, plan: PilotPlan): Promise<{ storefronts: number; products: number; variations: number }> {
  return prisma.$transaction(async (tx: Tx) => {
    const sf = await tx.storefront.upsert({
      where: { slug: plan.storefront.slug },
      create: { slug: plan.storefront.slug, type: plan.storefront.type, isPartner: true, isPublished: false, title: plan.storefront.title, warehouseCity: plan.storefront.warehouseCity },
      update: { title: plan.storefront.title, warehouseCity: plan.storefront.warehouseCity },
      select: { id: true },
    });
    let variations = 0;
    for (const p of plan.products) {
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
        create: { ...data, slug: p.slug, forSegment: [], certifications: [], isActive: true, approvedAt: new Date() },
        update: data,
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
