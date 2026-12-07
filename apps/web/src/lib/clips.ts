import type { Metadata } from 'next';
import { CLIP_PAGE_SIZE, clipIsoDuration, clipLabel, type ClipCard } from '@tubutree/app-core/api/clips';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { ogBase, OG_IMAGE, withBrand } from './og';
import { breadcrumbJsonLd } from './product-seo';
import { SITE_URL } from './site';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';

/** Mục "Video mẹo" của Cẩm nang (chỉ web; Mini App là màn lướt `/clips`). API ở `apps/api/src/modules/clips`. */
export const VIDEO_PATH = '/cam-nang/video';
export const VIDEO_PAGE_SIZE = CLIP_PAGE_SIZE;

export const VIDEO_SEO = {
  path: VIDEO_PATH,
  title: 'Video mẹo sống xanh',
  description: 'Video ngắn của Tubu Tree: mẹo dọn nhà, giặt giũ, chăm bé và sống xanh mỗi ngày, kèm gợi ý món dùng được ngay.',
} as const;

export { fetchClip, fetchClips, mergeClipPages } from '@tubutree/app-core/api/clips';
export type { ClipCard, ClipPage, ClipProduct } from '@tubutree/app-core/api/clips';

export const clipPath = (id: string): string => `${VIDEO_PATH}/${encodeURIComponent(id)}`;

/** Thân `/clips/public-ids` không phải mảng hay dòng thiếu id thì bỏ (không đoán URL). */
export const clipIdRows = (json: unknown): { id: string; updatedAt?: string }[] =>
  Array.isArray(json)
    ? json.filter((r): r is { id: string; updatedAt?: string } => typeof r === 'object' && r !== null && typeof (r as { id?: unknown }).id === 'string' && (r as { id: string }).id !== '')
    : [];

const titleOf = (c: Pick<ClipCard, 'title' | 'caption'>): string => clipLabel(c) || fillCopy('clip.title');

/**
 * Tiêu đề, mô tả, og kiểu video. Video chưa đủ chữ (`indexable` = false) vẫn mở được cho khách có link nhưng `noindex`, không khai canonical (trang mỏng
 * không được làm nặng cả web).
 */
export function clipMetadata(c: ClipCard): Metadata {
  const title = titleOf(c);
  const description = c.caption.trim() || fillWebCopy('clip.intro');
  if (!c.indexable) return { title, description, robots: { index: false, follow: true } };
  const path = clipPath(c.id);
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: { ...ogBase, type: 'video.other', url: path, title: withBrand(title), description, images: c.posterUrl ? [{ url: c.posterUrl, alt: title }] : [OG_IMAGE] },
  };
}

/** Vệt breadcrumb: Trang chủ › Cẩm nang › Video mẹo › tên video. */
export const clipCrumbs = (c: Pick<ClipCard, 'id' | 'title' | 'caption'>) => [
  { name: fillWebCopy('browse.crumbHome'), href: '/' },
  { name: fillCopy('guide.title'), href: '/cam-nang' },
  { name: fillCopy('clip.title'), href: VIDEO_PATH },
  { name: titleOf(c), href: clipPath(c.id) },
];

/**
 * VideoObject + BreadcrumbList (một `@graph`). Chỉ khai điều trang hiển thị: tên, mô tả, ảnh bìa, ngày đăng, độ dài (ISO 8601) và địa chỉ tệp video.
 * Chỉ gọi cho video `indexable`; video noindex không cần dữ liệu cấu trúc.
 */
export function clipJsonLd(c: ClipCard): Record<string, unknown> {
  const url = `${SITE_URL}${clipPath(c.id)}`;
  const { itemListElement } = breadcrumbJsonLd(clipCrumbs(c));
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'VideoObject',
        '@id': `${url}#video`,
        name: titleOf(c),
        description: c.caption.trim() || titleOf(c),
        thumbnailUrl: [c.posterUrl],
        uploadDate: c.publishedAt,
        duration: clipIsoDuration(c.durationSec),
        contentUrl: c.mp4Url,
        inLanguage: 'vi',
        isPartOf: { '@id': `${SITE_URL}/#website` },
      },
      { '@type': 'BreadcrumbList', '@id': `${url}#breadcrumb`, itemListElement },
    ],
  };
}
