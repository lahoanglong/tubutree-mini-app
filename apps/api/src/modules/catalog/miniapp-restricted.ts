import { Prisma } from '@prisma/client';
import { hidesRestrictedProducts } from '../../common/client-channel';

/**
 * Nhóm hàng Zalo xếp vào "ngành đặc thù" (Mỹ phẩm, thực phẩm bảo vệ sức khoẻ): Mini App chỉ được bán khi nộp hồ sơ từng sản phẩm.
 * Lần duyệt v39 bị trả vì nhóm này, nên Mini App tạm ẩn chúng tới khi có hồ sơ; web vẫn bán như cũ.
 *
 * Bật/tắt bằng cờ `miniapp.hide_restricted_products` (mặc định bật, admin tắt ở tab Cấu hình khi Zalo đã duyệt hồ sơ).
 * Danh sách đối chiếu catalog PROD ngày 01/12/2026 (135 sản phẩm đang bán, ẩn 53).
 */
export const MINIAPP_HIDE_RESTRICTED_KEY = 'miniapp.hide_restricted_products';

/** Danh mục ẩn trọn: mọi sản phẩm gán vào đây (kể cả gán thêm danh mục khác) đều ẩn, danh mục cũng không hiện ở Mini App. */
export const MINIAPP_RESTRICTED_CATEGORY_IDS: readonly string[] = [
  'cat-skincare', // Mỹ phẩm thiên nhiên
  'cat-personal', // Chăm sóc cá nhân: dầu gội, sữa tắm, xịt thơm miệng
];

/** Thương hiệu chỉ bán mỹ phẩm hoặc thực phẩm bảo vệ sức khoẻ: sản phẩm mới của họ ẩn ngay cả khi chưa gán danh mục. */
export const MINIAPP_RESTRICTED_BRANDS: readonly string[] = [
  'Hector', // nước đông trùng hạ thảo có công dụng (collagen đẹp da, điều hoà đường huyết, tăng đề kháng)
  'Pơ Lang', // mỹ phẩm
  'Visante', // mỹ phẩm
  'Anbinest', // yến sào
];

/** Sản phẩm ẩn đích danh vì nằm ngoài hai danh mục trên (chưa gán danh mục, hoặc gán Cho bé / Tẩy rửa / Đồ uống). */
export const MINIAPP_RESTRICTED_SLUGS: readonly string[] = [
  // Hector: thực phẩm bảo vệ sức khoẻ
  'nuoc-nam-dong-trung-ha-thao-hector-basic-dang-tui-25ml-x-10-goi-34b72c',
  'nuoc-nam-dong-trung-ha-thao-hector-collagen-50ml-x-10-bo-sung-collagen-ho-tro-dep-da-93445f',
  'nuoc-dong-trung-ha-thao-hector-collagen-plus-dep-da-chong-lao-hoa-70ml-x-10-chai-d0c0e1',
  'nuoc-dong-trung-ha-thao-hector-lite-thanh-loc-co-the-70ml-x-10-chai-dieu-hoa-duong-huyet-db096e',
  'nuoc-dong-trung-ha-thao-hector-sam-tang-cuong-suc-khoe-70ml-x-10-chai-192b87',
  'nuoc-uong-sang-da-hector-white-collagen-dong-trung-ha-thao-50ml-x-10-lo-22ada5',
  'nuoc-uong-dong-trung-ha-thao-hector-thao-moc-25ml-x-10-goi-boi-bo-co-the-tang-suc-de-khang-ea3d0e',
  // Pơ Lang: mỹ phẩm chưa gán danh mục
  'combo-sach-diu-nhe-po-lang-srm-tt-757657',
  'dau-bo-tuoi-po-lang-30ml-10ml-40349e',
  'nuoc-mui-gia-po-lang-160ml-458227',
  // Fuselab (thương hiệu ghi "Tubu Tree"): dầu gội, dầu xả chưa gán danh mục
  'dau-goi-fuselab-hoa-cam-50g-04e0e6',
  'dau-goi-fuselab-huong-thao-50g-206757',
  'dau-xa-fuselab-hoa-cam-50g-957e0d',
  'dau-xa-fuselab-huong-thao-50g-f06998',
  // Cho bé: bôi/tắm lên da là mỹ phẩm
  'xit-tram-cho-be-pineboo-50ml-6db661',
  'sua-tam-goi-cho-be-visante-250ml-ae159d',
  'bot-rua-tay-cho-be-pineboo-300ml-de31c8',
  // Nước rửa tay: công bố mỹ phẩm dù nằm trong Tẩy rửa sinh học
  'combo-3-chai-nuoc-rua-tay-dang-gel-fuwa3e-300ml-eb381a',
  'nuoc-rua-tay-dang-bot-fuwa3e-3-8l-948cc5',
  'nuoc-rua-tay-dang-bot-fuwa3e-300ml-fdf345',
  'nuoc-rua-tay-dang-gel-fuwa3e-3-8l-74a392',
  'nuoc-rua-tay-dang-gel-fuwa3e-300ml-37dfc0',
  'refill-nuoc-rua-tay-dang-bot-fuwa3e-10l-ab8688',
  'refill-nuoc-rua-tay-dang-gel-fuwa3e-10l-f3ac3e',
  'nuoc-rua-tay-dang-bot-fuwa3e-2l-361ad0',
  'nuoc-rua-tay-fuwa3e-2l-f3f8b0',
];

/**
 * Sản phẩm thuộc nhóm hạn chế. Danh mục xét cả cột Tubu lẫn danh mục MSS (bất kể trạng thái), để bật cờ MSS không làm lọt hàng.
 * Thương hiệu so không phân biệt hoa thường trên cột `brand` (cột mà thẻ sản phẩm hiển thị).
 */
export const MINIAPP_RESTRICTED_PRODUCT_WHERE = {
  OR: [
    { categoryIds: { hasSome: [...MINIAPP_RESTRICTED_CATEGORY_IDS] } },
    { mssEnrichment: { is: { categoryIds: { hasSome: [...MINIAPP_RESTRICTED_CATEGORY_IDS] } } } },
    { brand: { in: [...MINIAPP_RESTRICTED_BRANDS], mode: 'insensitive' } },
    { slug: { in: [...MINIAPP_RESTRICTED_SLUGS] } },
  ],
} satisfies Prisma.ProductWhereInput;

const RESTRICTED_CATEGORY_SET = new Set(MINIAPP_RESTRICTED_CATEGORY_IDS);
const RESTRICTED_BRAND_SET = new Set(MINIAPP_RESTRICTED_BRANDS.map((b) => b.toLowerCase()));
const RESTRICTED_SLUG_SET = new Set(MINIAPP_RESTRICTED_SLUGS);

/**
 * Các cột `isMiniappRestricted` cần, chọn kèm khi kiểm trên dòng đã đọc. Thiếu `mssEnrichment` thì món chỉ được MSS xếp vào Mỹ phẩm lọt qua.
 * Nơi dùng phải bỏ `mssEnrichment` khỏi phản hồi nếu trả nguyên dòng.
 */
export const RESTRICTION_FACTS_SELECT = {
  slug: true,
  brand: true,
  categoryIds: true,
  mssEnrichment: { select: { categoryIds: true } },
} as const satisfies Prisma.ProductSelect;

/**
 * Quan hệ danh mục MSS cho select của một dòng sẽ kiểm bằng `isChannelVisible`: chỉ đọc khi kênh đang ẩn, web không tốn thêm lượt đọc.
 * Không dùng cho dữ liệu đệm dùng chung giữa hai kênh (đệm theo web thì Mini App thiếu danh mục MSS): ở đó chọn `RESTRICTION_FACTS_SELECT`.
 */
export function channelMssFactsSelect(): typeof RESTRICTION_FACTS_SELECT.mssEnrichment | false {
  return hidesRestrictedProducts() ? RESTRICTION_FACTS_SELECT.mssEnrichment : false;
}

export type RestrictionFacts = {
  slug?: string | null;
  brand?: string | null;
  categoryIds?: readonly string[] | null;
  mssEnrichment?: { categoryIds?: readonly string[] | null } | null;
};

/** Cùng luật với `MINIAPP_RESTRICTED_PRODUCT_WHERE`, cho dòng đã đọc lên. Trường nào không có thì không xét trường đó. */
export function isMiniappRestricted(p: RestrictionFacts): boolean {
  if (p.slug && RESTRICTED_SLUG_SET.has(p.slug)) return true;
  if (p.brand && RESTRICTED_BRAND_SET.has(p.brand.toLowerCase())) return true;
  if (p.categoryIds?.some((id) => RESTRICTED_CATEGORY_SET.has(id))) return true;
  return Boolean(p.mssEnrichment?.categoryIds?.some((id) => RESTRICTED_CATEGORY_SET.has(id)));
}

export function isMiniappRestrictedCategory(categoryId: string): boolean {
  return RESTRICTED_CATEGORY_SET.has(categoryId);
}

/**
 * Bọc điều kiện sản phẩm của một truy vấn hướng khách: request Mini App đang ẩn nhóm hạn chế thì thêm `NOT`, còn lại trả nguyên.
 * Bọc bằng `AND` để không đè `OR`/`NOT`/`AND` có sẵn của nơi gọi.
 */
export function channelProductWhere(where: Prisma.ProductWhereInput): Prisma.ProductWhereInput {
  return hidesRestrictedProducts() ? { AND: [where, { NOT: MINIAPP_RESTRICTED_PRODUCT_WHERE }] } : where;
}

/**
 * Cho bảng trỏ tới sản phẩm (suất Giờ vàng, món combo, ghim kệ...): `visible` dựng điều kiện quan hệ từ điều kiện "sản phẩm không thuộc
 * nhóm hạn chế", vd `(p) => ({ variation: { product: p } })`. Kênh không ẩn thì trả nguyên `where`, câu SQL của web không đổi.
 */
export function channelAnd<W extends object>(where: W, visible: (notRestricted: Prisma.ProductWhereInput) => W): W {
  if (!hidesRestrictedProducts()) return where;
  return { AND: [where, visible({ NOT: MINIAPP_RESTRICTED_PRODUCT_WHERE })] } as unknown as W;
}

/** Dòng này khách của kênh hiện tại được thấy (web: luôn đúng). */
export function isChannelVisible(p: RestrictionFacts): boolean {
  return !hidesRestrictedProducts() || !isMiniappRestricted(p);
}

/**
 * Điều kiện SQL thô "sản phẩm `alias` KHÔNG thuộc nhóm hạn chế" khi kênh hiện tại đang ẩn; ngược lại là `TRUE`.
 * `alias` là tên bảng/bí danh của bảng products trong câu SQL (vd `p`).
 */
export function channelProductSql(alias: string): Prisma.Sql {
  if (!hidesRestrictedProducts()) return Prisma.sql`TRUE`;
  const t = Prisma.raw(`"${alias.replace(/"/g, '')}"`);
  return Prisma.sql`NOT (
    ${t}."categoryIds" && ${[...MINIAPP_RESTRICTED_CATEGORY_IDS]}::text[]
    OR lower(${t}."brand") = ANY(${MINIAPP_RESTRICTED_BRANDS.map((b) => b.toLowerCase())}::text[])
    OR ${t}."slug" = ANY(${[...MINIAPP_RESTRICTED_SLUGS]}::text[])
    OR EXISTS (SELECT 1 FROM "product_mss_enrichment" e WHERE e."productId" = ${t}."id" AND e."categoryIds" && ${[...MINIAPP_RESTRICTED_CATEGORY_IDS]}::text[])
  )`;
}

/** Như `channelProductSql` nhưng kèm sẵn `AND`, và rỗng hẳn ngoài kênh ẩn: câu SQL của web giữ nguyên từng chữ (có câu đi chỉ mục một phần). */
export function andChannelProductSql(alias: string): Prisma.Sql {
  return hidesRestrictedProducts() ? Prisma.sql`AND ${channelProductSql(alias)}` : Prisma.empty;
}
