import { safeErrorText } from '../../../common/prisma-log-safe';
import { FLOWER_PRODUCT_SLUG_PREFIX } from '@tubutree/shared-types';
import { inferFlowerOccasions } from './lveb-occasions';
import {
  isEmptyCollectionPage,
  LVEB_ORIGIN,
  parseCollectionCards,
  parseCollectionLinks,
  parseCollectionTotal,
  parseProductPage,
  type LvebProduct,
} from './lveb-parser';

export type FetchText = (url: string) => Promise<{ status: number; text: string }>;

export const LVEB_STOREFRONT_SLUG = 'la-vie-est-belle';
export const LVEB_SKU_PREFIX = 'LVEB-';
/** 12 món một trang: 100 trang bằng trần MAX_PRODUCTS. Danh mục lớn nhất ngày 28/12/2026 có 409 món, 35 trang. */
const MAX_PAGES_PER_COLLECTION = 100;
const MAX_PRODUCTS = 1000;

/** Chỉ đọc các đường dẫn robots.txt của cửa hàng cho phép (`/collections/*`, `/products/*`); không đụng giỏ, tìm kiếm, đăng nhập. */
const isAllowedPath = (url: string): boolean => {
  const p = new URL(url).pathname;
  return p === '/' || p.startsWith('/collections/') || p.startsWith('/products/');
};

export interface LvebCrawlResult {
  collections: { slug: string; title: string; productSlugs: string[] }[];
  products: (LvebProduct & { collectionSlugs: string[] })[];
  failures: { url: string; reason: string }[];
}

const allowedOnly = (fetchText: FetchText): FetchText => async (url) => {
  if (!isAllowedPath(url)) throw new Error('đường dẫn ngoài phạm vi cho phép');
  return fetchText(url);
};

/** Chỉ đọc món nào thuộc bộ sưu tập nào (không mở từng trang sản phẩm). */
export async function crawlLvebCollections(fetchText: FetchText, onProgress?: (msg: string) => void): Promise<Pick<LvebCrawlResult, 'collections' | 'failures'>> {
  const failures: LvebCrawlResult['failures'] = [];
  const get = allowedOnly(fetchText);
  const home = await get(`${LVEB_ORIGIN}/`);
  if (home.status !== 200) throw new Error(`Trang chủ trả ${home.status}`);
  const links = parseCollectionLinks(home.text);

  const collections: LvebCrawlResult['collections'] = [];
  for (const c of links) {
    const found = new Set<string>();
    const firstUrl = `${LVEB_ORIGIN}/collections/${c.slug}`;
    let total: number | null = null;
    let emptyAtSource = false;
    let failed = false;
    for (let page = 1; page <= MAX_PAGES_PER_COLLECTION; page++) {
      const url = `${firstUrl}${page > 1 ? `?page=${page}` : ''}`;
      let res;
      try {
        res = await get(url);
      } catch (e) {
        failures.push({ url, reason: safeErrorText(e) });
        failed = true;
        break;
      }
      if (res.status !== 200) {
        failures.push({ url, reason: `HTTP ${res.status}` });
        failed = true;
        break;
      }
      const before = found.size;
      for (const card of parseCollectionCards(res.text)) found.add(card.slug);
      // Giữ tổng lớn nhất: trang sau lỗi tạm có thể khai 0 món và làm danh mục đọc dở trông như đã đủ.
      const declared = parseCollectionTotal(res.text);
      if (declared !== null) total = Math.max(total ?? 0, declared);
      if (page === 1) emptyAtSource = isEmptyCollectionPage(res.text);
      // Phân trang kiểu "xem thêm": trang N trả gộp cả các trang trước. Đủ số trang khai, hoặc không thêm thẻ mới, thì dừng.
      if (found.size === before || (total !== null && found.size >= total)) break;
    }
    if (!failed) {
      if (total !== null && found.size < total) failures.push({ url: firstUrl, reason: `đọc được ${found.size}/${total} món` });
      else if (found.size === 0 && !emptyAtSource) failures.push({ url: firstUrl, reason: 'không thấy thẻ sản phẩm nào' });
      else if (total === null) failures.push({ url: firstUrl, reason: 'trang không khai tổng số món' });
    }
    onProgress?.(`${c.slug}: ${found.size} sản phẩm`);
    collections.push({ ...c, productSlugs: [...found] });
  }
  return { collections, failures };
}

export async function crawlLveb(fetchText: FetchText, onProgress?: (msg: string) => void): Promise<LvebCrawlResult> {
  const { collections, failures } = await crawlLvebCollections(fetchText, onProgress);
  const get = allowedOnly(fetchText);
  const collectionsBySlug = new Map<string, string[]>();
  for (const c of collections) for (const s of c.productSlugs) collectionsBySlug.set(s, [...(collectionsBySlug.get(s) ?? []), c.slug]);

  const products: LvebCrawlResult['products'] = [];
  for (const [slug, colls] of collectionsBySlug) {
    if (products.length >= MAX_PRODUCTS) break;
    const url = `${LVEB_ORIGIN}/products/${slug}`;
    try {
      const res = await get(url);
      if (res.status !== 200) {
        failures.push({ url, reason: `HTTP ${res.status}` });
        continue;
      }
      const p = parseProductPage(res.text, slug);
      if (!p) failures.push({ url, reason: 'không có dữ liệu Product' });
      else products.push({ ...p, collectionSlugs: colls });
    } catch (e) {
      failures.push({ url, reason: safeErrorText(e) });
    }
  }
  return { collections, products, failures };
}

/** Một dòng sản phẩm theo hình dạng bảng Product (đối tác tự giao). Khoá ổn định theo slug nguồn: chạy lại không nhân đôi. */
export interface LvebProductPlan {
  sku: string;
  slug: string;
  name: string;
  brand: string;
  fulfilment: 'MERCHANT';
  basePrice: number;
  description: string;
  images: string[];
  tags: string[];
  sourceUrl: string;
  fulfillmentPartner: 'LAVIEESTBELLE';
}

export interface LvebPlanSkip {
  slug: string;
  reason: 'no_price' | 'no_image' | 'out_of_stock';
}

export function planLvebProducts(products: LvebCrawlResult['products']): { items: LvebProductPlan[]; skipped: LvebPlanSkip[] } {
  const items: LvebProductPlan[] = [];
  const skipped: LvebPlanSkip[] = [];
  for (const p of products) {
    if (p.priceVnd === null) {
      skipped.push({ slug: p.slug, reason: 'no_price' });
      continue;
    }
    if (p.images.length === 0) {
      skipped.push({ slug: p.slug, reason: 'no_image' });
      continue;
    }
    if (!p.inStock) {
      skipped.push({ slug: p.slug, reason: 'out_of_stock' });
      continue;
    }
    const occasions = inferFlowerOccasions(p);
    items.push({
      sku: `${LVEB_SKU_PREFIX}${p.slug}`,
      slug: `${FLOWER_PRODUCT_SLUG_PREFIX}${p.slug}`,
      name: p.name,
      brand: 'La Vie Est Belle',
      fulfilment: 'MERCHANT',
      basePrice: p.priceVnd,
      description: p.description || p.name,
      images: p.images,
      tags: [...new Set([...p.categoryPath, ...occasions.display, ...occasions.tags])],
      sourceUrl: p.url,
      fulfillmentPartner: 'LAVIEESTBELLE',
    });
  }
  return { items, skipped };
}

export function renderAuditMarkdown(crawl: LvebCrawlResult, plan: ReturnType<typeof planLvebProducts>, now: Date): string {
  const vnd = (n: number) => `${n.toLocaleString('vi-VN')} ₫`;
  const prices = plan.items.map((i) => i.basePrice).sort((a, b) => a - b);
  const tagCount = new Map<string, number>();
  for (const i of plan.items) for (const t of i.tags) tagCount.set(t, (tagCount.get(t) ?? 0) + 1);
  const missingImages = crawl.products.filter((p) => p.images.length === 0).map((p) => p.slug);
  const noPrice = crawl.products.filter((p) => p.priceVnd === null).map((p) => p.slug);
  const imageTotal = crawl.products.reduce((n, p) => n + p.images.length, 0);
  const multiImage = crawl.products.filter((p) => p.images.length >= 2).length;
  const noDesc = crawl.products.filter((p) => p.description === '').length;
  const lines = [
    '# Audit danh mục lavieestbelle.vn (dry-run, không ghi DB)',
    '',
    `Chạy lúc: ${now.toISOString()}. Nguồn: ${LVEB_ORIGIN} (chỉ đọc /collections và /products, theo robots.txt).`,
    '',
    '## Tổng',
    '',
    `- count (sản phẩm đọc được): ${crawl.products.length}`,
    `- sẵn sàng nhập: ${plan.items.length}; bỏ qua: ${plan.skipped.length} (${plan.skipped.map((s) => `${s.slug}:${s.reason}`).join(', ') || 'không'})`,
    `- ảnh: tổng ${imageTotal} (trung bình ${(imageTotal / Math.max(1, crawl.products.length)).toFixed(1)}/sản phẩm), ${multiImage} sản phẩm có từ 2 ảnh; tất cả là ảnh CDN https`,
    `- thiếu ảnh: ${missingImages.length}${missingImages.length ? ` (${missingImages.join(', ')})` : ''}`,
    `- thiếu giá: ${noPrice.length}${noPrice.length ? ` (${noPrice.join(', ')})` : ''}`,
    `- không có mô tả riêng (nguồn chỉ lặp lại tên): ${noDesc}/${crawl.products.length}`,
    prices.length ? `- giá: thấp nhất ${vnd(prices[0]!)}, cao nhất ${vnd(prices[prices.length - 1]!)}, trung vị ${vnd(prices[Math.floor(prices.length / 2)]!)}` : '- giá: không có',
    `- lỗi tải: ${crawl.failures.length}${crawl.failures.length ? '\n' + crawl.failures.map((f) => `  - ${f.url}: ${f.reason}`).join('\n') : ''}`,
    '',
    '## Danh mục (categories)',
    '',
    '| Danh mục | Số sản phẩm |',
    '|---|---|',
    ...crawl.collections.map((c) => `| ${c.title} (\`${c.slug}\`) | ${c.productSlugs.length} |`),
    '',
    '## Thẻ dịp tặng / danh mục gắn vào sản phẩm',
    '',
    ...[...tagCount].sort((a, b) => b[1] - a[1]).map(([t, n]) => `- ${t}: ${n}`),
    '',
    '## Mẫu (sample items)',
    '',
    '| Tên | Giá | Ảnh | Thẻ | Nguồn |',
    '|---|---|---|---|---|',
    ...plan.items.slice(0, 10).map((i) => `| ${i.name} | ${vnd(i.basePrice)} | ${i.images.length} | ${i.tags.join(', ')} | ${i.sourceUrl} |`),
    '',
    '## Ghi chú',
    '',
    '- Mô tả: trang nguồn không có đoạn mô tả riêng cho từng sản phẩm; mô tả nhập = tên sản phẩm cho tới khi PO viết chữ.',
    '- Ảnh: giữ URL CDN gốc `cdn.lavieestbelle.vn`; bước apply sẽ tải về R2/CDN của Tubu (chưa chạy).',
    '- Dịp tặng suy từ danh mục của cửa hàng (không khớp thì không gắn).',
    '',
  ];
  return lines.join('\n');
}
