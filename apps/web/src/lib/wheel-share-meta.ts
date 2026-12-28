import { createHash } from 'node:crypto';
import type { Metadata } from 'next';
import type { WheelState } from '@tubutree/app-core/api/event-wheel';
import { wheelDecor } from '@tubutree/app-core/commerce/wheel-decor';
import { wheelFacePalette, wheelLights } from '@tubutree/app-core/commerce/wheel-face';
import { WHEEL_SPIN_ID, wheelFxCopy, wheelShareCardTitle } from '@tubutree/app-core/commerce/wheel-fx';
import { OG_IMAGE, ogBase } from './og';

/** Thẻ chia sẻ một lượt trúng do API trả (`GET /event-wheel/events/:slug/share/:spinId`): chỉ quà và sự kiện, không có gì của khách. */
export interface WheelShareCard {
  prize: string;
  themeKey: string;
  eventTitle: string;
  image: string | null;
}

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
  // Chuỗi lạ trong `?w=` không gọi API.
  if (typeof w !== 'string' || !WHEEL_SPIN_ID.test(w)) return PLAIN;
  const card = await load(slug, w).catch(() => null);
  if (!card) return PLAIN;
  const title = wheelShareCardTitle(card.prize, card.themeKey, card.eventTitle);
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

/** Phần của `GET /event-wheel/events/:slug` (bản khách chưa đăng nhập) mà thẻ chia sẻ chung cần. */
export interface OpenWheel {
  event: Pick<WheelState['event'], 'slug' | 'themeKey' | 'endsAt' | 'open' | 'welcomeTickets'>;
  prizes: Pick<WheelState['prizes'][number], 'id' | 'type'>[];
}

export type WheelShareVariant = 'A' | 'B';

/** Phương án chữ đang dùng cho thẻ chia sẻ /quay-qua. */
export const WHEEL_SHARE_VARIANT: WheelShareVariant = 'A';

/** Tên mùa kèm dấu cách đứng trước; chủ đề khác (8/3, tuỳ chọn) để trống, không gọi nhầm là Giáng sinh. */
function seasonOf(themeKey: string): string {
  const k = themeKey.toLowerCase();
  if (/christmas|noel|xmas/.test(k)) return ' Giáng sinh';
  if (/^tet/.test(k)) return ' Tết';
  return '';
}

/** Ngày cuối theo giờ Việt Nam; kết thúc đúng 00:00 thì ngày cuối là hôm trước. */
function lastDay(endsAt: string): string {
  const [, month, day] = new Date(Date.parse(endsAt) - 1 + 7 * 3_600_000).toISOString().slice(0, 10).split('-');
  return `${day}/${month}`;
}

/**
 * Chữ của thẻ chia sẻ chung; sự kiện không có lượt chào mừng hay quà hiện vật thì bỏ phần đó. Không nêu mức miễn phí giao: kiện của gian
 * đối tác không theo mức của sự kiện. Chữ để ở đây chứ không ở `web-only-copy`: chỉ máy chủ dùng, bảng kia nằm trong gói tải về của khách.
 */
export function wheelShareText({ event, prizes }: OpenWheel, variant: WheelShareVariant): { title: string; description: string } {
  const season = seasonOf(event.themeKey);
  const day = lastDay(event.endsAt);
  const n = event.welcomeTickets ?? 0;
  const gift = prizes.some((p) => p.type === 'PHYSICAL_GIFT') ? ' Quà giao kèm đơn với giá 0đ.' : '';
  if (variant === 'B') {
    return {
      title: `Vòng quay${season} Tubu Tree${n > 0 ? `: ${n} lượt miễn phí` : ''}`,
      description: `Đăng nhập để quay, đến hết ${day}.${gift}`,
    };
  }
  return {
    title: `Quay quà${season} cùng Tubu Tree`,
    description: `${n > 0 ? `${n} lượt quay miễn phí` : 'Quay miễn phí'} đến hết ${day}.${gift}`,
  };
}

/** Mã nội dung thẻ, gắn vào địa chỉ ảnh: Facebook và Zalo nhớ ảnh theo địa chỉ nên nội dung đổi thì địa chỉ phải đổi. */
export function wheelShareVersion(wheel: OpenWheel): string {
  const { themeKey } = wheel.event;
  const decor = wheelDecor(themeKey);
  const drawn = [
    wheelShareText(wheel, WHEEL_SHARE_VARIANT),
    themeKey,
    wheel.prizes.map((p) => p.type),
    wheelFacePalette(themeKey),
    wheelLights(22, 156, !!decor),
    decor?.corners ?? [],
    decor?.rim ?? [],
  ];
  return createHash('sha256').update(JSON.stringify(drawn)).digest('hex').slice(0, 12);
}

/**
 * Metadata trang `/quay-qua`. Có sự kiện đang mở: thẻ theo sự kiện. Không có, đã đóng hay API lỗi: thẻ mặc định của cửa hàng.
 * Luôn noindex; canonical là đường dẫn trần nên `src`, `utm_*` không lọt vào. Không khai `og:url`: Facebook coi đó là địa chỉ chuẩn của bài
 * chia sẻ, khai vào thì dễ mất tham số nguồn. Canonical có gây việc tương tự hay không thì phải thử bằng bài đăng thật.
 */
export async function wheelPageMetadata(load: () => Promise<OpenWheel | null>): Promise<Metadata> {
  const base: Metadata = { ...PLAIN, alternates: { canonical: '/quay-qua' } };
  const wheel = await load().catch(() => null);
  if (!wheel) return base;
  const { title, description } = wheelShareText(wheel, WHEEL_SHARE_VARIANT);
  const url = `/quay-qua/anh-chia-se?v=${wheelShareVersion(wheel)}`;
  return {
    ...base,
    title: { absolute: title },
    description,
    openGraph: { ...ogBase, title, description, images: [{ ...OG_IMAGE, url, type: 'image/png', alt: title }] },
    twitter: { card: 'summary_large_image', title, description, images: [url] },
  };
}
