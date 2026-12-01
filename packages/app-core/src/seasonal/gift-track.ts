/**
 * Sự kiện `gift_open`: khách mở quà mùa lễ và máy chủ đã nhận lần mở (hôm nay chưa nhận). Dùng chung cho Noel và Tết: giao diện theo mùa nào thì gửi
 * mùa đó. Danh sách trùng `GIFT_OPEN_SEASONS` / `GIFT_OPEN_SURFACES` ở apps/api/src/modules/analytics/event-props.ts (spec so hai bên); API bỏ mọi giá trị
 * ngoài danh sách. Không mang mã khách, số điểm hay món quà.
 */
export const GIFT_OPEN_SEASONS = ['christmas', 'tet'] as const;
export type GiftSeason = (typeof GIFT_OPEN_SEASONS)[number];
export const GIFT_OPEN_SURFACES = ['home'] as const;
export type GiftSurface = (typeof GIFT_OPEN_SURFACES)[number];

export type GiftOpenProps = { season: GiftSeason; surface: GiftSurface };

export function giftOpenProps(season: GiftSeason, surface: GiftSurface = 'home'): GiftOpenProps {
  return { season, surface };
}
