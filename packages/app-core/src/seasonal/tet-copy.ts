import { formatVnNumber as num } from '../number-format';
import type { SeasonHeroCopy } from './season-hero';

/**
 * Chữ của giao diện Tết Xanh trên Trang chủ (Mini App và web): thẻ cây mai hái lộc và hàng đếm ngày tới Tết. Tách khỏi `shop-copy` như chữ Noel
 * (christmas-copy.ts) để chunk mùa lễ không kéo cả bảng chữ gian hàng; trần độ dài ở tet.spec (thẻ rộng 288px ở khổ 320px; dòng phụ một dòng
 * ~154px, khoảng 26 ký tự cỡ 12px).
 */
export const tetCopy = {
  /** Tên vùng của cả thẻ (aria-label của section). */
  heroLabel: 'Tết Xanh Tubu Tree',
  title: 'Tết Xanh',
  subtitle: 'Rung mai, hái lộc mỗi ngày',
  shake: 'Rung mai hái lộc',
  shaking: 'Mai đang rung…',
  open: 'Mở lì xì',
  opening: 'Đang mở lì xì…',
  opened: 'Đã hái lộc hôm nay',
  doneToday: 'Lộc hôm nay đã hái',
  nextGift: (clock: string) => `Lộc mới sau ${clock}`,
  /** Tiêu đề lì xì đã mở của khách chưa đăng nhập: lời chúc thay cho quà, kèm nút đăng nhập (không cụt đường). */
  guestWish: 'Chúc mừng năm mới!',
  guestLead: 'Nhận Điểm Xanh mỗi ngày',
  login: 'Đăng nhập nhận lộc',
  loadFailed: 'Chưa tải được, rung lại',
  /** Dòng phụ khi mở lì xì lỗi (web): câu đầy đủ của máy chủ chỉ đọc cho trình đọc màn hình, vì dòng phụ chỉ có một dòng. */
  openFailed: 'Chưa mở được, thử lại',
  /** Hàng dưới của thẻ: đếm ngày tới mùng 1, mùng 1–3 chúc Tết, ngoài đó (hay năm chưa có ngày Tết trong bảng) mời xem quà. Cả hàng dẫn tới Bộ quà tặng. */
  countdown: (days: number) => `Còn ${num(days)} ngày đến Tết`,
  newYear: (day: number) => `Mùng ${num(day)} Tết · An khang`,
  gifts: 'Quà Tết xanh',
  giftsCta: 'Xem quà Tết',
} as const satisfies SeasonHeroCopy & Record<string, unknown>;
