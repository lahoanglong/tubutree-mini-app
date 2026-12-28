import { baseSlug } from '@tubutree/shared-types';

/**
 * Slug gốc của các món có câu chuyện đủ 5 phần. Tách khỏi `story-presets-launch.ts` vì gói đầu của Mini App đọc danh sách này (dải Story Trang chủ)
 * mà không được kéo theo chữ và ảnh. `story-parts.spec.ts` giữ hai bên khớp nhau.
 */
export const STORY_SLUGS: readonly string[] = [
  'nuoc-rua-chen-fuwa3e-100ml',
  'nuoc-rua-chen-fuwa3e-500ml',
  'nuoc-rua-chen-fuwa3e-3-8l',
  'refill-nuoc-rua-chen-fuwa3e-10l',
  'nuoc-ngam-rua-thuc-pham-fuwa3e-1l',
  'nuoc-ngam-rua-thuc-pham-fuwa3e-3-8l',
  'refill-nuoc-ngam-rua-thuc-pham-fuwa3e-10l',
  'gel-rua-chen-cho-may-fuwa3e-500ml',
  'gel-rua-chen-cho-may-fuwa3e-2000ml',
  'refill-gel-rua-chen-cho-may-fuwa3e-10l',
  'nuoc-lau-da-nang-fuwa3e-500ml',
  'lau-da-nang-fuwa3e-2l',
  'refill-lau-da-nang-fuwa3e-10l',
  'nuoc-rua-tay-dang-bot-fuwa3e-300ml',
  'nuoc-rua-tay-dang-bot-fuwa3e-3-8l',
  'nuoc-ho-tro-xa-lam-bong-fuwa3e-500ml',
  'dau-goi-thao-duoc-po-lang-300g',
  'dau-rua-mat-po-lang-100ml-55ml',
  'bo-3-chai-du-lich-po-lang-sua-rua-mat-nuoc-tay-trang-dau-goi',
  'banh-mam-hat-yen-mach-bh-nong',
  'ca-phe-sau-rieng-thom-beo-durica-le-plateau-hop-g-x-10-goi',
  'duong-hoa-dua-sokfarm',
];

const SET: ReadonlySet<string> = new Set(STORY_SLUGS);

export const hasStorySlug = (slug: string): boolean => SET.has(baseSlug(slug));
