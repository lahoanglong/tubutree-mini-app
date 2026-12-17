import { fetchProducts, type ProductCard } from '@tubutree/app-core/api/catalog';
import type { createServerHttp } from '@/lib/core-http-server';

/** API cho tối đa 100 món một trang. 12 trang phủ 1.200 món, đủ cho khu lớn nhất (793 món) với chỗ dư. */
const CATALOG_PAGE_SIZE = 100;
const CATALOG_MAX_PAGES = 12;

/**
 * Cả danh mục của một khu, đọc từng trang 100 món (trang đầu rồi các trang còn lại song song; kết quả nằm trong cache 5 phút của Next).
 * Nhóm con đoán từ tên món, nên số món và bộ lọc phải tính trên toàn bộ danh mục chứ không chỉ trang đang mở. Trang lỗi bị bỏ qua, không làm sập trang.
 */
export async function fetchWholeZoneCatalog(http: ReturnType<typeof createServerHttp>, query: Record<string, string | number>): Promise<ProductCard[]> {
  const first = await fetchProducts(http, { ...query, limit: CATALOG_PAGE_SIZE, page: 1 }).catch(() => undefined);
  if (!first) return [];
  const pages = Math.min(CATALOG_MAX_PAGES, Math.ceil((first.meta?.total ?? first.data.length) / CATALOG_PAGE_SIZE));
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, pages - 1) }, (_, i) => fetchProducts(http, { ...query, limit: CATALOG_PAGE_SIZE, page: i + 2 }).then((r) => r.data).catch(() => [] as ProductCard[])),
  );
  return [...first.data, ...rest.flat()];
}

/** Cắt một trang từ danh sách đã lọc; `wanted` vượt số trang thật thì kẹp ở trang cuối. */
export function sliceZonePage<T>(items: readonly T[], wanted: number, size: number): { slice: T[]; page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const page = Math.min(Math.max(1, wanted), pages);
  return { slice: items.slice((page - 1) * size, page * size), page, pages };
}
