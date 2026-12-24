/**
 * Bộ lọc của khu Hoa (/hoa-tuoi) và khu Thực phẩm (/thuc-pham). Hàm thuần: đọc `searchParams` của trang, chỉ nhận giá trị trong danh sách trắng
 * (khoá lạ bị bỏ, không bao giờ đi thẳng vào truy vấn), đổi ra tham số `/products` và đường dẫn bộ lọc. Chỉ web dùng; Mini App không import tệp này.
 */
import { FLOWER_OCCASION_SOURCE_TAGS } from '@tubutree/shared-types';
import { chodeliNonFoodKind } from './commerce/chodeli-goods';
import { FLOWER_OCCASIONS, type FlowerOccasionKey } from './flower-zone';
import { FLOWER_SUBCATEGORIES, FOOD_SUBCATEGORIES, type FlowerSubKey, type FoodSubKey } from './zone-subcategories';

export type SearchParamsLike = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

export interface PriceBand {
  key: string;
  label: string;
  minPrice?: number;
  maxPrice?: number;
}

/** <500k / 500k–1tr / >1tr: biên 500.000 và 1.000.000 thuộc dải "500k–1tr". */
export const FLOWER_PRICE_BANDS: readonly PriceBand[] = [
  { key: 'duoi-500k', label: 'Dưới 500k', maxPrice: 499_999 },
  { key: '500k-1tr', label: '500k – 1tr', minPrice: 500_000, maxPrice: 1_000_000 },
  { key: 'tren-1tr', label: 'Trên 1tr', minPrice: 1_000_001 },
];

/**
 * Nhóm thực phẩm (`?nhom=`): danh mục con tự đoán từ tên món (`zone-subcategories.ts`), không cần gắn thẻ. Lọc chạy trên danh sách đã tải
 * của gian hàng, nên không thêm tham số `/products`.
 */
export const FOOD_GROUPS = FOOD_SUBCATEGORIES;
export type FoodGroupKey = FoodSubKey;
/** Hình thức hoa (`?loai=`): bó, giỏ, lan hồ điệp, kệ, thông Noel; cùng cách đoán theo tên. */
export const FLOWER_KINDS = FLOWER_SUBCATEGORIES;

export interface FlowerFilter {
  occasion: FlowerOccasionKey | null;
  band: string | null;
  kind: FlowerSubKey | null;
}
export interface FoodFilter {
  group: FoodGroupKey | null;
}

export function parseFlowerFilter(sp: SearchParamsLike | undefined): FlowerFilter {
  const dip = first(sp?.dip);
  const gia = first(sp?.gia);
  const loai = first(sp?.loai);
  return {
    occasion: FLOWER_OCCASIONS.find((o) => o.key === dip)?.key ?? null,
    band: FLOWER_PRICE_BANDS.find((b) => b.key === gia)?.key ?? null,
    kind: FLOWER_KINDS.find((k) => k.key === loai)?.key ?? null,
  };
}
export function parseFoodFilter(sp: SearchParamsLike | undefined): FoodFilter {
  const nhom = first(sp?.nhom);
  return { group: FOOD_GROUPS.find((g) => g.key === nhom)?.key ?? null };
}

/** Tham số `/products` thêm vào khi có bộ lọc; không lọc gì thì {} (cuộc gọi y như trước). Thẻ đi qua `tags` (hoặc), không qua ô tìm chữ. */
export function flowerFilterQuery(f: FlowerFilter): Record<string, string | number> {
  const q: Record<string, string | number> = {};
  const occ = FLOWER_OCCASIONS.find((o) => o.key === f.occasion);
  if (occ) q.tags = [occ.tag, ...FLOWER_OCCASION_SOURCE_TAGS[occ.key]].join(',');
  const band = FLOWER_PRICE_BANDS.find((b) => b.key === f.band);
  if (band?.minPrice !== undefined) q.minPrice = band.minPrice;
  if (band?.maxPrice !== undefined) q.maxPrice = band.maxPrice;
  return q;
}
/** Nhóm thực phẩm lọc trên danh sách đã tải, không qua API: luôn {}. Giữ hàm để hai khu có cùng hình dạng. */
export const foodFilterQuery = (_f: FoodFilter): Record<string, string | number> => ({});

const href = (base: string, params: Record<string, string | null | undefined>): string => {
  const qs = Object.entries(params).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v as string)}`).join('&');
  return qs ? `${base}?${qs}` : base;
};
export const flowerFilterHref = (base: string, f: FlowerFilter): string => href(base, { dip: f.occasion, gia: f.band, loai: f.kind });
export const foodFilterHref = (base: string, f: FoodFilter): string => href(base, { nhom: f.group });
export const isFiltered = (f: FlowerFilter | FoodFilter): boolean => Object.values(f).some(Boolean);

/** Nhãn đọc được của bộ lọc đang chọn ("Sinh nhật · Dưới 500k"), để đặt vào tiêu đề và mô tả trang đã lọc. */
export function flowerFilterLabel(f: FlowerFilter): string {
  return [FLOWER_KINDS.find((k) => k.key === f.kind)?.label, FLOWER_OCCASIONS.find((o) => o.key === f.occasion)?.label, FLOWER_PRICE_BANDS.find((b) => b.key === f.band)?.label].filter(Boolean).join(' · ');
}
export const foodFilterLabel = (f: FoodFilter): string => FOOD_GROUPS.find((g) => g.key === f.group)?.label ?? '';

/** Đồ có cồn, khớp ở đầu tên như `chodeliNonFoodKind` ("Men rượu", "Chanh vàng" không phải đồ uống có cồn). */
const ALCOHOL = /^(bia|rượu|vang|strongbow|soju|vodka|whisky|whiskey|champagne)(?!\p{L})/u;

/**
 * Món được khai trong ItemList của khu Thực phẩm. Gian Chợ Deli bán kèm tẩy rửa, găng tay, túi rác và bia rượu: thẻ vẫn hiện cho khách, nhưng không
 * khai với Google như món của một trang thực phẩm. Nước ngọt, trà, cà phê vẫn khai.
 */
export function isFoodZoneLdItem(name: string): boolean {
  const kind = chodeliNonFoodKind(name);
  return kind !== 'cleaning' && kind !== 'supply' && !ALCOHOL.test(name.normalize('NFC').toLowerCase().trim());
}

export const COLLECTION_LD_MAX_ITEMS = 30;
/**
 * schema.org CollectionPage + ItemList (một `@graph`) của đúng các sản phẩm đang hiện trong HTML. Không khai giá: giá đổi theo dữ liệu
 * và crawler coi chỗ lệch là khai sai (cùng quy ước với `staticPageJsonLd`). Chỉ trang gốc (chưa lọc) khai CollectionPage; trang đã lọc
 * dùng `name` kèm nhãn lọc nhưng `url` vẫn là trang gốc (canonical). `maxItems` đặt bằng cỡ trang khi trang có hơn 30 thẻ; `crumbs` thêm BreadcrumbList.
 */
export function collectionPageJsonLd(o: {
  siteUrl: string;
  path: string;
  name: string;
  description: string;
  products: readonly { slug: string; name: string; thumbnail?: string | null }[];
  maxItems?: number;
  crumbs?: readonly { name: string; path: string }[];
}): Record<string, unknown> {
  const url = `${o.siteUrl}${o.path}`;
  const seen = new Set<string>();
  const items = o.products.filter((p) => p.slug && !seen.has(p.slug) && seen.add(p.slug)).slice(0, o.maxItems ?? COLLECTION_LD_MAX_ITEMS);
  const https = (u?: string | null) => (typeof u === 'string' && /^https:\/\/[^\s"<>]+$/.test(u) ? u : undefined);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': `${url}#collection`,
        url,
        name: o.name,
        description: o.description,
        inLanguage: 'vi',
        isPartOf: { '@id': `${o.siteUrl}/#website` },
        ...(o.crumbs ? { breadcrumb: { '@id': `${url}#breadcrumb` } } : {}),
        ...(items.length > 0 ? { mainEntity: { '@id': `${url}#items` } } : {}),
      },
      ...(items.length > 0
        ? [{
            '@type': 'ItemList',
            '@id': `${url}#items`,
            numberOfItems: items.length,
            itemListElement: items.map((p, i) => ({
              '@type': 'ListItem',
              position: i + 1,
              url: `${o.siteUrl}/san-pham/${encodeURIComponent(p.slug)}`,
              name: p.name,
              ...(https(p.thumbnail) ? { image: https(p.thumbnail) } : {}),
            })),
          }]
        : []),
      ...(o.crumbs
        ? [{
            '@type': 'BreadcrumbList',
            '@id': `${url}#breadcrumb`,
            itemListElement: o.crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: `${o.siteUrl}${c.path}` })),
          }]
        : []),
    ],
  };
}
