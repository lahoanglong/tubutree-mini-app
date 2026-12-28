import { vnDayKeyOf, vnDayStartMs } from './advent';
import { seasonHeroView, type HeroInput, type HeroView } from './season-hero';
import { tetCopy as c } from './tet-copy';

/**
 * Thẻ "Cây Mai Tubu Tree Hái Lộc" (`TetHomeHero`, Mini App và web; tubu-w75-03): chạm cây mai hay nút → mai rung, cánh mai rơi → bao lì xì rơi →
 * "Mở lì xì" = điểm danh ngày. Cùng luật thẻ với Noel (season-hero.ts), chỉ khác chữ, hình và hàng dưới.
 */
export function tetHeroView(i: HeroInput): HeroView {
  return seasonHeroView(i, c);
}

/**
 * Mùng 1 Tết Nguyên Đán theo lịch âm Việt Nam (giờ VN). Bảng tay: thêm năm mới khi đã đối chiếu lịch vạn niên; năm không có trong bảng thì hàng dưới
 * không đếm ngày (chỉ mời xem quà), không đoán.
 */
export const TET_DAYS: Readonly<Record<number, string>> = {
  2027: '2027-02-06',
  2028: '2028-01-26',
};

/** Số ngày mùng 1–3 còn hiện lời chúc. */
const NEW_YEAR_DAYS = 3;
/** Chỉ đếm khi Tết còn trong khoảng này: admin để quên giao diện Tết tới tháng 3–10 thì không đếm hàng trăm ngày. */
const COUNTDOWN_MAX_DAYS = 75;

export type TetSeasonRow = { kind: 'countdown' | 'newYear' | 'gifts'; line: string; cta: string };

/**
 * Hàng dưới của thẻ cây mai theo ngày giờ VN: trước mùng 1 (Tết gần nhất trong bảng, tính cả Tết tháng 1–2 của năm sau khi đang ở tháng 11–12), nếu còn
 * không quá 75 ngày, là "Còn N ngày đến Tết", mùng 1–3 là lời chúc, còn lại "Quà Tết xanh". Cả hàng là một liên kết (đích do màn hình chọn); hàng nào cũng cao bằng nhau.
 */
export function tetSeasonRow(nowMs: number): TetSeasonRow {
  const key = vnDayKeyOf(nowMs);
  const today = vnDayStartMs(key);
  const year = Number(key.slice(0, 4));
  for (const y of [year, year + 1]) {
    const tet = TET_DAYS[y];
    if (!tet) continue;
    const days = Math.round((vnDayStartMs(tet) - today) / 86_400_000);
    if (days > COUNTDOWN_MAX_DAYS) break;
    if (days > 0) {
      // Cùng số ngày với đồng hồ ở /tet (số ngày trọn tới hết giao thừa); đêm giao thừa giữ "1 ngày" thay vì "0 ngày".
      const full = Math.max(1, Math.floor((vnDayStartMs(tet) - 1000 - nowMs) / 86_400_000));
      return { kind: 'countdown', line: c.countdown(full), cta: c.giftsCta };
    }
    if (days > -NEW_YEAR_DAYS) return { kind: 'newYear', line: c.newYear(1 - days), cta: c.giftsCta };
  }
  return { kind: 'gifts', line: c.gifts, cta: c.giftsCta };
}
