import { FLOWER_PRODUCT_SLUG_PREFIX } from '@tubutree/shared-types';
import { isStorefrontImageValue } from '../../../common/uploaded-image';
import { crawlLveb, LVEB_SKU_PREFIX, type FetchText } from '../../catalog/lveb/lveb-import';
import { condolenceCollectionRead, inferFlowerOccasions } from '../../catalog/lveb/lveb-occasions';
import { LVEB_ORIGIN } from '../../catalog/lveb/lveb-parser';
import { ChodeliClientError, type ChodeliMenuClient } from '../chodeli/chodeli-client';
import { cleanText } from '../chodeli/chodeli-feed.schema';
import { b2cCatalogSchema, muaHoItemSchema } from '../chodeli/chodeli-muaho-plan';
import { photoWithdrawn } from '../chodeli/chodeli-photo';
import { CHODELI_SKU_PREFIX, isMuaHoSku } from '../chodeli/chodeli-plan';
import { validPrice, type PartnerFeed } from './partner-sync.plan';

const IMAGES_MAX = 4;
const DESCRIPTION_MAX = 5000;
const NAME_MAX = 200;

const httpsImages = (urls: readonly unknown[]): string[] =>
  [...new Set(urls.filter((u): u is string => typeof u === 'string' && u.startsWith('https://') && isStorefrontImageValue(u)))].slice(0, IMAGES_MAX);

const slugPart = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

/**
 * Danh mục B2C đã duyệt của ERP Chợ Deli. Giá chỉ lấy từ dòng `catalogType = "STANDARD"`; dòng Mua hộ (bộ đồng bộ riêng, sau cờ riêng) chỉ ghi
 * nhận là có mặt ở nguồn (`unreadable`), để món đó không bị coi là ngừng bán.
 * Mỗi dòng chỉ đọc các trường khai trong `muaHoItemSchema` (zod bỏ mọi trường khác), nên phí Mua hộ, giá vốn, NCC có lỡ xuất hiện trong
 * câu trả lời cũng không vào Tubu. Dòng STANDARD đã qua rào giá DAILY phía ERP, nên đơn gửi sang ERP (hợp đồng v2.0 mục C1) nhận được.
 */
export async function fetchChodeliFeed(client: ChodeliMenuClient, branchCode: string): Promise<PartnerFeed> {
  const raw = await client.fetchB2cCatalog(branchCode);
  const env = b2cCatalogSchema.safeParse(raw);
  if (!env.success) throw new ChodeliClientError('bad_json', 'Danh mục B2C Chợ Deli sai khuôn');
  if (env.data.branch.toUpperCase() !== branchCode.toUpperCase()) throw new ChodeliClientError('bad_branch', `Danh mục trả chi nhánh ${env.data.branch}, không phải ${branchCode}`);

  const feed: PartnerFeed = { items: [], complete: true, rejected: [], unreadable: [] };
  const counts = new Map<string, number>();
  // Dòng Mua hộ không cấp giá cho bộ này (đơn ERP chỉ nhận hàng của bảng giá ngày) nhưng món vẫn có ở nguồn: món Mua hộ
  // chưa đổi sang `CDL-MH-…` mang SKU cũ `CDL-<8 ký tự>` như hàng thường. Chỉ cần mã của dòng; dòng sai khuôn khác không làm nguồn hàng thường "không trọn".
  const standardRows: unknown[] = [];
  for (const raw of env.data.items) {
    const r = raw as { sku?: unknown; catalogType?: unknown } | null;
    if (r?.catalogType !== 'MUA_HO') standardRows.push(raw);
    else if (typeof r.sku === 'string' && r.sku.trim() !== '') feed.unreadable.push(`${CHODELI_SKU_PREFIX}${r.sku}`);
    else feed.complete = false;
  }
  const rows = standardRows.map((row) => muaHoItemSchema.safeParse(row));
  for (const p of rows) if (p.success) counts.set(p.data.sku, (counts.get(p.data.sku) ?? 0) + 1);
  for (const parsed of rows) {
    if (!parsed.success) {
      // Dòng không nhận ra mã: không biết món nào vắng thật, nên lượt này không ẩn món nào.
      feed.rejected.push({ key: null, reason: 'INVALID_ITEM' });
      feed.complete = false;
      continue;
    }
    const r = parsed.data;
    const sku = `${CHODELI_SKU_PREFIX}${r.sku}`;
    if (r.catalogType !== 'STANDARD' || isMuaHoSku(sku)) continue;
    if ((counts.get(r.sku) ?? 0) > 1) {
      // Mã trùng: không biết dòng nào đúng, bỏ cả hai nhưng vẫn coi là có mặt.
      feed.rejected.push({ key: r.sku, reason: 'DUPLICATE_KEY' });
      if (!feed.unreadable.includes(sku)) feed.unreadable.push(sku);
      continue;
    }
    const price = validPrice(r.price);
    if (price === null) {
      feed.rejected.push({ key: r.sku, reason: 'PRICE_INVALID' });
      feed.unreadable.push(sku);
      continue;
    }
    const category = slugPart(r.category);
    const images = httpsImages([...(r.images ?? []), r.imageUrl]);
    feed.items.push({
      key: r.sku,
      sku,
      name: r.name.slice(0, NAME_MAX),
      unit: r.unit,
      price,
      inStock: true,
      images,
      ...(images.length === 0 && !photoWithdrawn(r) ? { photoUnreadable: true as const } : {}),
      ...(images.length > 0 && r.isIllustrativeImage === true ? { illustrative: true } : {}),
      description: cleanText(r.description ?? r.shortDescription ?? '').slice(0, DESCRIPTION_MAX) || r.name,
      tags: ['thuc-pham-hcm', ...(category ? [category] : [])],
      slugBase: `cdl-${r.sku.toLowerCase()}`,
    });
  }
  return feed;
}

/**
 * Cửa hàng Hoa La Vie Est Belle: không có API, đọc web lavieestbelle.vn (chỉ `/collections/*`, `/products/*`, robots.txt cho phép).
 * Giá và còn/hết hàng lấy từ JSON-LD `Product` của từng trang sản phẩm. Trang danh mục lỗi thì nguồn không trọn: không ẩn món nào.
 */
export async function fetchLvebFeed(fetchText: FetchText): Promise<PartnerFeed> {
  const crawl = await crawlLveb(fetchText);
  const listed = new Set(crawl.collections.flatMap((c) => c.productSlugs));
  // Trang danh mục lỗi, bị chặn, hay trả thiếu món so với số trang tự khai đều là đọc không trọn: không ẩn oan món của danh mục đó.
  const errors =
    crawl.collections.length > 0
      ? [...crawl.failures.filter((f) => f.url.includes('/collections/')), ...crawl.failures.filter((f) => !f.url.includes('/collections/'))]
      : [{ url: `${LVEB_ORIGIN}/`, reason: 'không thấy danh mục nào trên menu' }];
  const complete = crawl.collections.length > 0 && !errors.some((f) => f.url.includes('/collections/'));
  const feed: PartnerFeed = { items: [], complete, rejected: [], unreadable: [], errors };
  const read = new Set<string>();
  const condolenceRead = condolenceCollectionRead(crawl.collections, crawl.failures);
  for (const p of crawl.products) {
    read.add(p.slug);
    const sku = `${LVEB_SKU_PREFIX}${p.slug}`;
    const price = validPrice(p.priceVnd);
    if (price === null) {
      feed.rejected.push({ key: p.slug, reason: 'PRICE_INVALID' });
      feed.unreadable.push(sku);
      continue;
    }
    // Chưa chắc món nào là hoa chia buồn thì chỉ xét theo tên, không gắn dịp nào từ bộ sưu tập; thẻ dịp vui của món mới để người duyệt bổ sung.
    const inferred = inferFlowerOccasions(p);
    const occasions = condolenceRead || inferred.tags.includes('dip-chia-buon') ? inferred : { tags: [], display: [] };
    feed.items.push({
      key: p.slug,
      sku,
      name: cleanText(p.name).slice(0, NAME_MAX),
      unit: null,
      price,
      inStock: p.inStock,
      images: httpsImages(p.images),
      description: cleanText(p.description).slice(0, DESCRIPTION_MAX) || cleanText(p.name),
      tags: [...new Set(['hoa-tuoi-hcm', ...p.categoryPath, ...occasions.display, ...occasions.tags])],
      slugBase: `${FLOWER_PRODUCT_SLUG_PREFIX}${p.slug}`,
    });
  }
  // Có trên danh mục mà trang chi tiết lỗi (hoặc quá trần số trang): cửa hàng vẫn bán, không được ẩn.
  for (const slug of listed) {
    if (read.has(slug)) continue;
    feed.rejected.push({ key: slug, reason: 'PAGE_UNREADABLE' });
    feed.unreadable.push(`${LVEB_SKU_PREFIX}${slug}`);
  }
  return feed;
}

/** HTML công khai của LVEB: GET, không cookie, không theo chuyển hướng, có hạn giờ và nhịp nghỉ giữa các trang để không dồn tải cửa hàng. */
export function lvebFetchText(opts: { timeoutMs?: number; pauseMs?: number; totalMs?: number; fetchImpl?: typeof fetch; now?: () => number } = {}): FetchText {
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const pauseMs = opts.pauseMs ?? 200;
  const doFetch = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now;
  // Hạn cả lượt: quá hạn thì mọi trang còn lại lỗi ngay. Trang danh mục lỗi = nguồn không trọn, trang sản phẩm lỗi = "không đọc được": không ẩn món nào oan.
  const deadline = now() + (opts.totalMs ?? 25 * 60_000);
  return async (url) => {
    if (now() > deadline) throw new Error('quá hạn đọc cả lượt');
    if (pauseMs > 0) await new Promise((r) => setTimeout(r, pauseMs));
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await doFetch(url, { method: 'GET', headers: { Accept: 'text/html', 'User-Agent': 'Mozilla/5.0 (compatible; catalog-sync/1.0)' }, signal: ctl.signal, redirect: 'error' });
      return { status: res.status, text: res.ok ? await res.text() : '' };
    } finally {
      clearTimeout(timer);
    }
  };
}
