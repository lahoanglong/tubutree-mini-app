/**
 * Đường dẫn sản phẩm đã đổi tên: cũ → mới. Web trả 301 và API vẫn mở được đường cũ, nhưng chỉ khi sản phẩm đã mang đường dẫn mới
 * trong DB (công cụ `anh:doi` đổi), nên mã này lên trước hay sau lúc đổi đều không làm chết trang.
 */
export const PRODUCT_SLUG_RENAMES: Readonly<Record<string, string>> = {
  'nuoc-dong-trung-ha-thao-hector-collagen-plus-dep-da-chong-lao-hoa-70ml-x-10-chai-d0c0e1':
    'nuoc-dong-trung-ha-thao-hector-collagen-plus-70ml-x-10-chai-d0c0e1',
  'nuoc-dong-trung-ha-thao-hector-lite-thanh-loc-co-the-70ml-x-10-chai-dieu-hoa-duong-huyet-db096e':
    'nuoc-dong-trung-ha-thao-hector-lite-70ml-x-10-chai-db096e',
  'dau-goi-thao-duoc-sam-visante-tri-gau-giam-bet-dau-500ml-cho-toc-gau-bet-dau-chiet-xuat-sam-29bafc':
    'dau-goi-thao-duoc-sam-visante-cho-toc-gau-bet-dau-500ml-29bafc',
  'nuoc-uong-dong-trung-ha-thao-hector-thao-moc-25ml-x-10-goi-boi-bo-co-the-tang-suc-de-khang-ea3d0e':
    'nuoc-uong-dong-trung-ha-thao-hector-thao-moc-25ml-x-10-goi-ea3d0e',
  'sua-tam-ngua-mun-visante-50ml-6eed88': 'sua-tam-visante-50ml-6eed88',
};

export const renamedProductSlug = (slug: string): string | null =>
  Object.prototype.hasOwnProperty.call(PRODUCT_SLUG_RENAMES, slug) ? PRODUCT_SLUG_RENAMES[slug]! : null;

/** Đường dẫn kia của cùng món, theo cả hai chiều: sau khi lùi, liên kết tới đường mới (301 còn trong bộ đệm) vẫn mở được. */
export const otherProductSlug = (slug: string): string | null =>
  renamedProductSlug(slug) ?? Object.keys(PRODUCT_SLUG_RENAMES).find((old) => PRODUCT_SLUG_RENAMES[old] === slug) ?? null;
