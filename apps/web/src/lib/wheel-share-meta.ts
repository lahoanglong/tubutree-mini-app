import type { Metadata } from 'next';
import { wheelFxCopy, wheelShareCardTitle } from '@tubutree/app-core/commerce/wheel-fx';
import { ogBase } from './og';

/** Thẻ chia sẻ một lượt trúng do API trả (`GET /event-wheel/events/:slug/share/:spinId`): chỉ quà và sự kiện, không có gì của khách. */
export interface WheelShareCard {
  prize: string;
  themeKey: string;
  eventTitle: string;
  image: string | null;
}

/** Mã lượt quay (cuid), cùng khuôn máy chủ nhận: chuỗi lạ trong `?w=` không gọi API. */
const SPIN_ID = /^[a-z0-9]{20,40}$/;

const PLAIN: Metadata = { title: 'Quay quà', robots: { index: false } };

/**
 * Metadata trang `/su-kien/<slug>`. Link chia sẻ sau khi trúng mang `?w=<mã lượt>`: thẻ Zalo/Facebook hiện "Mình vừa trúng <quà> ở …"
 * và ảnh quà (thiếu thì ảnh sự kiện, rồi ảnh mặc định). Không có mã, mã sai, không tìm thấy hay API lỗi thì thẻ chung: trang vẫn mở.
 * Trang noindex nên openGraph không khai `url`.
 */
export async function wheelShareMetadata(
  slug: string,
  w: string | string[] | undefined,
  load: (slug: string, spinId: string) => Promise<WheelShareCard | null>,
): Promise<Metadata> {
  if (typeof w !== 'string' || !SPIN_ID.test(w)) return PLAIN;
  const card = await load(slug, w).catch(() => null);
  if (!card) return PLAIN;
  const title = wheelShareCardTitle(card.prize, card.themeKey);
  const description = wheelFxCopy.shareText;
  const images = card.image ? [{ url: card.image, alt: card.prize }] : ogBase.images;
  return {
    title: { absolute: title },
    description,
    robots: { index: false },
    openGraph: { ...ogBase, title, description, images },
    twitter: { card: 'summary_large_image', title, description, images: images.map((i) => i.url) },
  };
}
