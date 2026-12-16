/**
 * Bộ lọc của khu Hoa (/hoa-tuoi) và khu Thực phẩm (/thuc-pham). Hàm thuần: đọc `searchParams` của trang, chỉ nhận giá trị trong danh sách trắng
 * (khoá lạ bị bỏ, không bao giờ đi thẳng vào truy vấn), đổi ra tham số `/products` và đường dẫn bộ lọc. Chỉ web dùng; Mini App không import tệp này.
 */
import { FLOWER_OCCASIONS, type FlowerOccasionKey } from './flower-zone';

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
 * Nhóm thực phẩm. Lọc theo thẻ sản phẩm `nhom-<key>` (cùng cách khu hoa lọc theo thẻ dịp tặng); sản phẩm Chợ Deli phải được gắn thẻ này
 * thì mới lọc được. Chưa gắn thì nhóm trả rỗng và trang hiện câu "chưa có món".
 */
export const FOOD_GROUPS = [
  { key: 'rau-cu', label: 'Rau củ', tag: 'nhom-rau-cu' },
  { key: 'thit-ca', label: 'Thịt cá', tag: 'nhom-thit-ca' },
  { key: 'do-kho', label: 'Đồ khô', tag: 'nhom-do-kho' },
  { key: 'bua-an-gia-dinh', label: 'Bữa ăn gia đình', tag: 'nhom-bua-an-gia-dinh' },
] as const;
export type FoodGroupKey = (typeof FOOD_GROUPS)[number]['key'];

export interface FlowerFilter {
  occasion: FlowerOccasionKey | null;
  band: string | null;
}
export interface FoodFilter {
  group: FoodGroupKey | null;
}

export function parseFlowerFilter(sp: SearchParamsLike | undefined): FlowerFilter {
  const dip = first(sp?.dip);
  const gia = first(sp?.gia);
  return {
    occasion: FLOWER_OCCASIONS.find((o) => o.key === dip)?.key ?? null,
    band: FLOWER_PRICE_BANDS.find((b) => b.key === gia)?.key ?? null,
  };
}
export function parseFoodFilter(sp: SearchParamsLike | undefined): FoodFilter {
  const nhom = first(sp?.nhom);
  return { group: FOOD_GROUPS.find((g) => g.key === nhom)?.key ?? null };
}

/** Tham số `/products` thêm vào khi có bộ lọc; không lọc gì thì {} (cuộc gọi y như trước). */
export function flowerFilterQuery(f: FlowerFilter): Record<string, string | number> {
  const q: Record<string, string | number> = {};
  const occ = FLOWER_OCCASIONS.find((o) => o.key === f.occasion);
  if (occ) q.q = occ.tag;
  const band = FLOWER_PRICE_BANDS.find((b) => b.key === f.band);
  if (band?.minPrice !== undefined) q.minPrice = band.minPrice;
  if (band?.maxPrice !== undefined) q.maxPrice = band.maxPrice;
  return q;
}
export function foodFilterQuery(f: FoodFilter): Record<string, string | number> {
  const g = FOOD_GROUPS.find((x) => x.key === f.group);
  return g ? { q: g.tag } : {};
}

const href = (base: string, params: Record<string, string | null | undefined>): string => {
  const qs = Object.entries(params).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v as string)}`).join('&');
  return qs ? `${base}?${qs}` : base;
};
export const flowerFilterHref = (base: string, f: FlowerFilter): string => href(base, { dip: f.occasion, gia: f.band });
export const foodFilterHref = (base: string, f: FoodFilter): string => href(base, { nhom: f.group });
export const isFiltered = (f: FlowerFilter | FoodFilter): boolean => Object.values(f).some(Boolean);

/** Nhãn đọc được của bộ lọc đang chọn ("Sinh nhật · Dưới 500k"), để đặt vào tiêu đề và mô tả trang đã lọc. */
export function flowerFilterLabel(f: FlowerFilter): string {
  return [FLOWER_OCCASIONS.find((o) => o.key === f.occasion)?.label, FLOWER_PRICE_BANDS.find((b) => b.key === f.band)?.label].filter(Boolean).join(' · ');
}
export const foodFilterLabel = (f: FoodFilter): string => FOOD_GROUPS.find((g) => g.key === f.group)?.label ?? '';

export const COLLECTION_LD_MAX_ITEMS = 30;
/**
 * schema.org CollectionPage + ItemList (một `@graph`) của đúng các sản phẩm đang hiện trong HTML. Không khai giá: giá đổi theo dữ liệu
 * và crawler coi chỗ lệch là khai sai (cùng quy ước với `staticPageJsonLd`). Chỉ trang gốc (chưa lọc) khai CollectionPage; trang đã lọc
 * dùng `name` kèm nhãn lọc nhưng `url` vẫn là trang gốc (canonical).
 */
export function collectionPageJsonLd(o: {
  siteUrl: string;
  path: string;
  name: string;
  description: string;
  products: readonly { slug: string; name: string; thumbnail?: string | null }[];
}): Record<string, unknown> {
  const url = `${o.siteUrl}${o.path}`;
  const seen = new Set<string>();
  const items = o.products.filter((p) => p.slug && !seen.has(p.slug) && seen.add(p.slug)).slice(0, COLLECTION_LD_MAX_ITEMS);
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
    ],
  };
}
