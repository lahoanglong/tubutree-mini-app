/**
 * Cây loại hàng của hai khu đối tác, lưu trong bảng Category có sẵn (gốc = khu, con = nhóm). Id cố định nên API đọc ra nhóm của món mà không tra bảng.
 * Danh mục khu không vào `/categories` công khai: trang nhóm hàng chung loại hàng khu, nên hiện ở đó sẽ là nhóm trống.
 */
export type ZoneCategoryZone = 'food' | 'flower';

export interface ZoneCategoryGroup {
  key: string;
  id: string;
  slug: string;
  name: string;
}

export const ZONE_CATEGORY_ID_PREFIX = 'cat-zone-';
export const zoneCategoryId = (zone: ZoneCategoryZone, key: string): string => `${ZONE_CATEGORY_ID_PREFIX}${zone}-${key}`;

const tree = (zone: ZoneCategoryZone, slug: string, name: string, groups: readonly (readonly [key: string, name: string])[]) => ({
  id: `${ZONE_CATEGORY_ID_PREFIX}${zone}`,
  slug,
  name,
  groups: groups.map(([key, label]): ZoneCategoryGroup => ({ key, id: zoneCategoryId(zone, key), slug: `${slug}-${key}`, name: label })),
});

export const ZONE_CATEGORY_TREE = {
  food: tree('food', 'khu-thuc-pham', 'Khu Thực phẩm', [
    ['rau-cu', 'Rau củ'],
    ['trai-cay', 'Trái cây'],
    ['thit-tuoi', 'Thịt tươi'],
    ['hai-san', 'Hải sản'],
    ['trung', 'Trứng'],
    ['gia-vi', 'Gia vị & dầu ăn'],
    ['do-kho', 'Mì, bún & đồ khô'],
    ['do-uong', 'Đồ uống & sữa'],
  ]),
  flower: tree('flower', 'khu-hoa', 'Khu Hoa', [
    ['bo-hoa', 'Bó hoa'],
    ['gio-hoa', 'Giỏ hoa'],
    ['binh-hoa', 'Bình hoa'],
    ['hop-hoa', 'Hộp hoa'],
    ['lan-ho-diep', 'Lan hồ điệp'],
    ['ke-chuc-mung', 'Kệ chúc mừng'],
    ['thong-noel', 'Thông Noel'],
    ['nen-nuoc-hoa', 'Nến & nước hoa'],
  ]),
} as const satisfies Record<ZoneCategoryZone, { id: string; slug: string; name: string; groups: readonly ZoneCategoryGroup[] }>;

const KEY_BY_ID: ReadonlyMap<string, string> = new Map(Object.values(ZONE_CATEGORY_TREE).flatMap((z) => z.groups.map((g) => [g.id, g.key] as const)));

/** Danh mục của khu: dòng trong cây trên, hoặc mục admin tự tạo dưới một gốc khu (id tự sinh, chỉ nhận ra qua cha). */
export const isZoneCategory = (c: { id: string; parentId?: string | null }): boolean =>
  c.id.startsWith(ZONE_CATEGORY_ID_PREFIX) || Boolean(c.parentId?.startsWith(ZONE_CATEGORY_ID_PREFIX));

/** Khoá nhóm khu của món ("gia-vi"), đọc từ `categoryIds`; món chưa phân loại hay chỉ có danh mục Tubu thì không có. */
export function zoneGroupOf(categoryIds: readonly string[] | null | undefined): string | undefined {
  for (const id of categoryIds ?? []) {
    const key = KEY_BY_ID.get(id);
    if (key) return key;
  }
  return undefined;
}
