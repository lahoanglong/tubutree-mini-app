import type { PublicConfig } from '../api/config';
import { fetchActiveWheel, fetchWheelGifts } from '../api/event-wheel';
import type { HttpClient } from '../http';

/**
 * Lối vào trang quay quà và Túi quà (cờ `event_wheel.entry_enabled`), dùng chung Mini App và web: một dòng ở Tài khoản, một dòng ở màn Đặt hàng
 * thành công. Chỉ có khi máy chủ báo sự kiện đang mở hoặc khách còn quà. Dòng về muộn hơn trang nên luôn đặt CUỐI khối, để không đẩy gì đang hiện.
 */

/** Màn đặt lối vào → `src` của link: bàn quản trị vòng quay đếm lượt quay theo nguồn này. */
const SRC = { account: 'tai-khoan', order: 'dat-hang-xong' } as const;
export type WheelEntrySurface = keyof typeof SRC;

export interface WheelEntryData {
  open: boolean;
  gifts: number;
}

export const wheelEntryOn = (cfg: Pick<PublicConfig, 'eventWheelEntryEnabled'> | null | undefined): boolean => cfg?.eventWheelEntryEnabled === true;

/** Một trong hai đường lỗi là cả lượt lỗi: màn ẩn dòng thay vì nói sai số quà. `refetchOnMount`: quà vừa quay trúng hay vừa đi theo đơn phải đúng ngay. */
export const wheelEntryQuery = (http: HttpClient, authed: boolean) => ({
  queryKey: ['event-wheel', 'entry', authed] as const,
  queryFn: async (): Promise<WheelEntryData> => {
    const [active, mine] = await Promise.all([fetchActiveWheel(http), authed ? fetchWheelGifts(http) : { gifts: [] }]);
    return { open: !!active.slug, gifts: mine.gifts.filter((g) => g.live).length };
  },
  retry: false,
  refetchOnMount: 'always' as const,
});

export function wheelEntryView(d: WheelEntryData | null | undefined, surface: WheelEntrySurface): { label: string; hint: string; to: string } | null {
  if (!d || (!d.open && d.gifts < 1)) return null;
  const to = `/quay-qua?src=${SRC[surface]}`;
  if (d.gifts < 1) return { label: 'Vòng quay quà tặng', hint: 'Đang mở', to };
  return { label: 'Quà của tôi', hint: `${d.gifts} quà còn hạn${d.open ? ' · Vòng quay đang mở' : ''}`, to };
}
