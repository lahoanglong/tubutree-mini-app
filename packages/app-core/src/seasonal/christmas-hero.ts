import { ADVENT_LAST_DAY, vnDayKeyOf, vnDayStartMs } from './advent';
import { christmasCopy as c } from './christmas-copy';
import { seasonHeroView, type HeroInput, type HeroView } from './season-hero';

/**
 * Thẻ "Cây Thông Tubu Tree Rung Quà" (`ChristmasHomeHero`, Mini App và web): chạm cây hay nút → cây rung → hộp quà rơi → "Mở quà".
 * Luật thẻ (pha, khi nào gọi điểm danh, lượt mở xong đi đâu) dùng chung với thẻ Tết ở season-hero.ts; tệp này chỉ thêm chữ và lịch Noel.
 */
export {
  claimedTodayOf,
  giftPreview,
  settleOpening,
  SHAKE_MS,
  shouldClaim,
  type GiftPhase,
  type HeroCta,
  type HeroInput,
  type HeroStatus,
  type HeroView,
} from './season-hero';

export function christmasHeroView(i: HeroInput): HeroView {
  return seasonHeroView(i, c);
}

/** Dòng phụ của thẻ khi lịch quà chưa tới ô đầu. */
export function adventLeadLine(o: { phase: 'before' | 'during' | 'after'; daysUntilStart: number; firstLabel: string }): string | null {
  // Một dòng ~26 ký tự ở 320px: không thêm "còn N ngày" (lịch chỉ hiện từ 13/12, xem `heroSeasonRow`).
  return o.phase === 'before' ? c.adventFrom(o.firstLabel) : null;
}

/**
 * Hàng dưới của thẻ cây thông theo ngày giờ VN (tubu-w68-03): tới hết 12/12 là dòng "Mùa sắm 12/12" dẫn tới mã giảm giá (12 ô lịch quà còn khoá chỉ là
 * nhiễu), 13/12 → 25/12 là lịch quà 12 ngày, từ 26/12 (và tháng 1, 2) là dòng "Quà Tết xanh" dẫn tới Bộ quà tặng. Hàng nào cũng cao bằng nhau
 * (`CHRISTMAS_HERO_HEIGHT` không đổi theo ngày).
 */
export type HeroSeasonRow = { kind: 'advent' } | { kind: 'sale' | 'tet'; line: string; cta: string };

export function heroSeasonRow(nowMs: number): HeroSeasonRow {
  const key = vnDayKeyOf(nowMs);
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  // Tháng 3–10 chủ đề Noel không nên bật; admin để quên thì dòng Bộ quà tặng vẫn đúng, không hiện 12 ô khoá đếm hàng trăm ngày.
  if (m <= 10 || (m === 12 && d > ADVENT_LAST_DAY)) return { kind: 'tet', line: c.tet, cta: c.tetCta };
  if (m === 11 || (m === 12 && d <= 12)) {
    const days = Math.round((vnDayStartMs(`${y}-12-12`) - vnDayStartMs(key)) / 86_400_000);
    return { kind: 'sale', line: c.sale(days), cta: c.saleCta };
  }
  return { kind: 'advent' };
}

/** Nút ❄️ trên thẻ cây thông và công tắc ở Cài đặt nhớ cùng một khoá (`snow-pref.ts`). */
export { SNOW_OFF_KEY, readSnowOff, writeSnowOff } from './snow-pref';
