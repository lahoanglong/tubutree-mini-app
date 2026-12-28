/**
 * Bộ đọc trang lavieestbelle.vn (Hoa & Quà tặng). Thuần: nhận HTML, trả dữ liệu, không gọi mạng, không chạm DB.
 * Trang listing hiện thẻ `product-item-wrapper`; trang sản phẩm có JSON-LD `Product`. Cấu trúc đọc ngày 07/12/2026.
 */
export const LVEB_ORIGIN = 'https://lavieestbelle.vn';
export const LVEB_CDN_HOST = 'cdn.lavieestbelle.vn';

export interface LvebCard {
  slug: string;
  title: string;
  priceVnd: number | null;
  images: string[];
}

export interface LvebProduct {
  slug: string;
  url: string;
  name: string;
  sku: string | null;
  priceVnd: number | null;
  inStock: boolean;
  description: string;
  categoryPath: string[];
  images: string[];
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** "6.000.000 ₫" -> 6000000. Không số hợp lệ thì null (không đoán). */
export function parseVnd(text: string): number | null {
  const digits = decodeEntities(text).replace(/[^\d]/g, '');
  if (digits === '' || digits.length > 10) return null;
  const n = Number(digits);
  return n > 0 ? n : null;
}

/** Chỉ nhận ảnh nằm trong kho ảnh sản phẩm của cửa hàng (https, đúng host CDN hoặc đường dẫn tương đối). */
export function normalizeLvebImage(src: string): string | null {
  const raw = decodeEntities(src.trim());
  let url: URL;
  try {
    url = new URL(raw.startsWith('//') ? `https:${raw}` : raw, LVEB_ORIGIN);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.hostname !== LVEB_CDN_HOST && url.hostname !== 'lavieestbelle.vn') return null;
  if (!url.pathname.startsWith('/media/images/products/')) return null;
  return `https://${LVEB_CDN_HOST}${url.pathname}`;
}

const uniq = <T>(xs: T[]): T[] => [...new Set(xs)];

/** Thẻ sản phẩm của danh sách (bỏ khối "Sản phẩm liên quan" là swiper-slide ở trang sản phẩm). */
export function parseCollectionCards(html: string): LvebCard[] {
  const out: LvebCard[] = [];
  const seen = new Set<string>();
  const parts = html.split('product-item-wrapper').slice(1);
  for (const part of parts) {
    const chunk = part.slice(0, 4000);
    const href = /href=\/?(?:")?\/products\/([a-z0-9-]+)/i.exec(chunk) ?? /href="?\/products\/([a-z0-9-]+)/i.exec(chunk);
    if (!href) continue;
    const slug = href[1]!;
    if (seen.has(slug)) continue;
    seen.add(slug);
    const title = decodeEntities(/class="?product-title[^>]*>\s*<a[^>]*>([^<]+)</i.exec(chunk)?.[1] ?? slug).trim();
    const price = /class="?new-price"?>([^<]+)</i.exec(chunk)?.[1];
    const images = uniq([...chunk.matchAll(/<img[^>]*\ssrc="?([^" >]+)/gi)].map((m) => normalizeLvebImage(m[1]!)).filter((x): x is string => x !== null));
    out.push({ slug, title, priceVnd: price ? parseVnd(price) : null, images });
  }
  return out;
}

/** Tổng số món trang danh mục tự khai (`var totalitem='409'`). null khi trang không khai: trang chặn tạm, đổi giao diện. */
export function parseCollectionTotal(html: string): number | null {
  const m = /\btotalitem\s*=\s*['"]?(\d{1,6})\b/i.exec(html);
  return m ? Number(m[1]) : null;
}

/** Danh mục rỗng thật: trang khai 0 món VÀ hiện khối "Đang cập nhật". Thiếu một trong hai thì chưa chắc, coi như đọc hỏng. */
export const isEmptyCollectionPage = (html: string): boolean => parseCollectionTotal(html) === 0 && /class="?empty-wrapper\b/i.test(html);

function productJsonLd(html: string): Record<string, unknown> | null {
  for (const m of html.matchAll(/<script[^>]*ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const data = JSON.parse(m[1]!) as unknown;
      const list = Array.isArray(data) ? data : [data];
      const hit = list.find((x): x is Record<string, unknown> => !!x && typeof x === 'object' && (x as { '@type'?: unknown })['@type'] === 'Product');
      if (hit) return hit;
    } catch {
      /* JSON-LD khác hoặc hỏng: bỏ qua */
    }
  }
  return null;
}

/** Trang chi tiết sản phẩm. null khi không có JSON-LD Product (trang lỗi, không phải sản phẩm). */
export function parseProductPage(html: string, slug: string): LvebProduct | null {
  const ld = productJsonLd(html);
  if (!ld) return null;
  const name = typeof ld.name === 'string' ? decodeEntities(ld.name).trim() : '';
  if (name === '') return null;
  const offers = (ld.offers && typeof ld.offers === 'object' ? ld.offers : {}) as Record<string, unknown>;
  const priceRaw = offers.price;
  const priceVnd = priceRaw === undefined ? null : parseVnd(String(priceRaw));
  const category = typeof ld.category === 'string' ? ld.category.split('>').map((x) => decodeEntities(x).trim()).filter(Boolean) : [];
  // Phần cuối của category là chính tên sản phẩm.
  const categoryPath = category.length > 0 && category[category.length - 1] === name ? category.slice(0, -1) : category;
  const gallery = html.slice(0, html.indexOf('swiper-slide') > 0 ? html.indexOf('swiper-slide') : html.length);
  const images = uniq(
    [
      ...(typeof ld.image === 'string' ? [ld.image] : Array.isArray(ld.image) ? (ld.image as unknown[]).filter((x): x is string => typeof x === 'string') : []),
      ...[...gallery.matchAll(/<img[^>]*\ssrc="?([^" >]+)/gi)].map((m) => m[1]!),
    ]
      .map(normalizeLvebImage)
      .filter((x): x is string => x !== null),
  );
  const description = typeof ld.description === 'string' ? decodeEntities(ld.description).trim() : '';
  return {
    slug,
    url: `${LVEB_ORIGIN}/products/${slug}`,
    name,
    sku: typeof ld.sku === 'string' ? ld.sku : null,
    priceVnd,
    inStock: typeof offers.availability === 'string' ? offers.availability.endsWith('InStock') : true,
    description: description === name ? '' : description,
    categoryPath,
    images,
  };
}

/** Danh mục trên menu: `/collections/<slug>` kèm tên hiển thị. */
export function parseCollectionLinks(html: string): { slug: string; title: string }[] {
  const out = new Map<string, string>();
  for (const m of html.matchAll(/href=\/?"?\/collections\/([a-z0-9-]+)"?\s+title="?([^">]+)"?>/gi)) out.set(m[1]!, decodeEntities(m[2]!).trim());
  return [...out].map(([slug, title]) => ({ slug, title }));
}

/** Dịp tặng suy từ tên danh mục của cửa hàng. Không khớp thì không gắn dịp (không đoán). */
export const OCCASION_BY_COLLECTION: Record<string, string[]> = {
  'ke-hoa-chia-buon': ['Chia buồn'],
  'ke-hoa-chuc-mung': ['Chúc mừng', 'Khai trương'],
  'hoa-cuoi': ['Cưới'],
  'hoa-tot-nghiep': ['Tốt nghiệp', 'Chúc mừng'],
  'hoa-trung-thu': ['Trung thu'],
  'hoa-su-kien': ['Sự kiện', 'Khai trương'],
  'thong-tuoi-noel': ['Noel'],
  'hoa-hong-ecuador': ['Sinh nhật', 'Kỷ niệm'],
  'bo-hoa': ['Sinh nhật'],
  'set-hoa-qua': ['Sinh nhật', 'Quà tặng'],
};

export function occasionsForCollections(collectionSlugs: readonly string[]): string[] {
  return uniq(collectionSlugs.flatMap((s) => OCCASION_BY_COLLECTION[s] ?? []));
}
