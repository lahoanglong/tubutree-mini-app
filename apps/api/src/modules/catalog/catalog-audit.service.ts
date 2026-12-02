import { Injectable } from '@nestjs/common';
import type { CatalogAuditBrandDto, CatalogAuditProductDto, CatalogAuditResponse } from '@tubutree/shared-types';
import { publicProductThumb } from '../../common/public-image';
import { PrismaService } from '../../prisma/prisma.service';
import { ingredientNames } from './ingredient-names';
import { VARIATION_ORDER_BY } from './variation-order';
import { readZeroPrice, type ZeroPriceSummary } from '../integrations/pancake/pancake-zero-price';

/** Trần số sản phẩm một lần đọc; vượt thì `truncated`. Catalog Tubu hiện vài trăm SKU nên trần này chỉ để bảo vệ máy chủ. */
export const CATALOG_AUDIT_MAX = 2000;

/** Tên bảng `brands` thắng chuỗi Pancake (`products.brand` có thể lệch hoa thường hay viết tắt); cả hai trống thì không có nhãn. */
export function auditBrand(raw: string | null, ref: { name: string; slug: string } | null): CatalogAuditBrandDto | null {
  const refName = ref?.name.trim() ?? '';
  if (ref && refName !== '') return { name: refName, slug: ref.slug };
  const name = (raw ?? '').trim();
  return name === '' ? null : { name, slug: null };
}

/**
 * Dữ liệu cho bàn làm việc chất lượng catalog của admin: mọi sản phẩm của Tubu (không phải của đối tác) kể cả đang ẩn hay bị Pancake giữ lại,
 * kèm cả biến thể đã tắt. Lý do lấy cả hàng ẩn: SKU ẩn giá 0 là thứ gây nhiễu đồng bộ nên admin cần thấy để dọn.
 * Chỉ đọc; chỉ select cột cần (không `images`, vì ảnh base64 có thể tới ~1,5 triệu ký tự mỗi ảnh).
 */
@Injectable()
export class CatalogAuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** SKU Pancake đang báo giá 0đ (Tubu đã giữ giá cũ hoặc chưa mở bán): danh sách do lượt đồng bộ ghi, màn "Kiểm tra catalog" hiển thị. */
  pancakeZeroPrice(): Promise<ZeroPriceSummary> {
    return readZeroPrice(this.prisma);
  }

  async audit(): Promise<CatalogAuditResponse> {
    const rows = await this.prisma.product.findMany({
      where: { storefrontId: null },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: CATALOG_AUDIT_MAX + 1,
      select: {
        id: true,
        slug: true,
        name: true,
        pancakeId: true,
        isActive: true,
        brand: true,
        brandRef: { select: { name: true, slug: true } },
        thumbnail: true,
        description: true,
        shortDesc: true,
        ingredients: true,
        // Chỉ để biết có hay không (đếm phủ Story Studio); nội dung cấu hình không đi ra.
        storyConfig: true,
        variations: {
          orderBy: VARIATION_ORDER_BY,
          select: { id: true, pancakeId: true, sku: true, name: true, stock: true, retailPrice: true, salePrice: true, isActive: true },
        },
      },
    });
    const truncated = rows.length > CATALOG_AUDIT_MAX;
    const products: CatalogAuditProductDto[] = rows.slice(0, CATALOG_AUDIT_MAX).map((p) => ({
      id: p.id,
      slug: p.slug,
      name: p.name,
      pancakeId: p.pancakeId,
      isActive: p.isActive,
      brand: auditBrand(p.brand, p.brandRef),
      thumbnail: publicProductThumb({ id: p.id, thumbnail: p.thumbnail }),
      description: p.description,
      shortDesc: p.shortDesc,
      hasIngredients: ingredientNames(p.ingredients).length > 0,
      hasStoryConfig: p.storyConfig !== null,
      inStock: p.isActive && p.variations.some((v) => v.isActive && v.stock > 0),
      variations: p.variations,
    }));
    return { products, truncated };
  }
}
