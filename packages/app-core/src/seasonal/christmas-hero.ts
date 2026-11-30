import type { CheckInStatusResponse } from '../api/loyalty';
import { checkInTodayLine } from '../daily-check-in-today-line';
import { ADVENT_LAST_DAY, vnDayKeyOf, vnDayStartMs } from './advent';
import { christmasCopy as c } from './christmas-copy';

/**
 * Thẻ "Cây Thông Tubu Tree Rung Quà" (`ChristmasHomeHero`, Mini App và web): chạm cây hay nút → cây rung → hộp quà rơi → "Mở quà".
 * Quà là lượt điểm danh ngày có sẵn (`POST /me/daily-check-in`: Điểm Xanh theo bảng 7 ngày + giọt nước Vườn Xanh), nên trần thưởng, chống trùng
 * ngày (unique DB) và trần ngày giữ nguyên của điểm danh. Thẻ chỉ gọi khi máy chủ chưa báo đã nhận hôm nay, mỗi lần rơi hộp tối đa một lần;
 * khách chưa đăng nhập mở hộp thấy lời chúc và một nút đăng nhập, không gọi API.
 */
export type GiftPhase = 'idle' | 'shaking' | 'dropped' | 'opening' | 'opened';

/** Thời gian cây rung trước khi hộp rơi; CSS `.tubu-xmas-tree.is-shaking` dùng cùng số (seasonal-christmas.css). */
export const SHAKE_MS = 700;

export type HeroStatus = Pick<CheckInStatusResponse, 'checkedInToday' | 'todayPoints' | 'todayWater' | 'tankFull' | 'pointsDone' | 'waterDone' | 'pointsBlocked'>;

export interface HeroInput {
  authed: boolean;
  status: HeroStatus | null | undefined;
  statusFailed: boolean;
  phase: GiftPhase;
  /** Dòng phần thưởng chụp lúc bấm "Mở quà" (`giftPreview`): sau khi nhận, máy chủ trả 0 cho phần đã xong nên không đọc lại được. */
  gift: string | null;
  /** Dòng phụ của lịch quà khi chưa tới ô đầu ("Lịch quà 12 ngày mở từ 14/12 · còn 16 ngày"). */
  advent: string | null;
}

export interface HeroCta {
  label: string;
  action: 'shake' | 'open' | 'login';
  busy: boolean;
}

export interface HeroView {
  claimedToday: boolean;
  cta: HeroCta | null;
  title: string;
  line: string;
  gift: 'none' | 'closed' | 'open';
  /** Dòng "Quà mới sau 05:12:09" dưới chữ. */
  nextClock: boolean;
}

export function claimedTodayOf(authed: boolean, status: Pick<CheckInStatusResponse, 'checkedInToday'> | null | undefined): boolean {
  return authed && status?.checkedInToday === true;
}

/** Bấm "Mở quà" có gọi điểm danh không: chỉ khách đã đăng nhập mà máy chủ chưa báo đã nhận hôm nay (trạng thái lỗi tải: cứ gọi, máy chủ tự chặn trùng ngày). */
export function shouldClaim(i: Pick<HeroInput, 'authed' | 'status' | 'phase'>): boolean {
  return i.authed && i.phase === 'dropped' && !claimedTodayOf(i.authed, i.status);
}

/** Phần thưởng sẽ nhận, đọc từ trạng thái điểm danh lúc mở hộp ("Nhận +1.000 Điểm Xanh · +10 giọt nước"). */
export function giftPreview(status: HeroStatus | null | undefined): string | null {
  return status ? checkInTodayLine(status, { short: true }) : null;
}

/**
 * Lượt mở đang chạy đã xong chưa và đi đâu: máy chủ báo đã nhận hôm nay → `opened`; lời gọi xong mà chưa nhận (lỗi, thiếu một phần) → quay về hộp
 * đóng để khách bấm lại (máy chủ chỉ bù phần thiếu). Còn chạy → null.
 */
export function settleOpening(o: { pending: boolean; claimedToday: boolean; failed?: boolean }): GiftPhase | null {
  if (o.claimedToday && !o.failed) return 'opened';
  if (o.pending) return null;
  return 'dropped';
}

export function christmasHeroView(i: HeroInput): HeroView {
  const claimedToday = claimedTodayOf(i.authed, i.status);
  switch (i.phase) {
    case 'shaking':
      return { claimedToday, cta: { label: c.shaking, action: 'shake', busy: true }, title: c.title, line: c.subtitle, gift: 'none', nextClock: false };
    case 'dropped':
      return { claimedToday, cta: { label: c.open, action: 'open', busy: false }, title: c.title, line: (i.authed && (i.gift ?? giftPreview(i.status))) || c.subtitle, gift: 'closed', nextClock: false };
    case 'opening':
      return { claimedToday, cta: { label: c.opening, action: 'open', busy: true }, title: c.title, line: (i.authed && i.gift) || c.subtitle, gift: 'closed', nextClock: false };
    case 'opened':
      return i.authed
        ? { claimedToday, cta: null, title: c.opened, line: i.gift ?? c.doneToday, gift: 'open', nextClock: true }
        : { claimedToday, cta: { label: c.login, action: 'login', busy: false }, title: c.guestWish, line: c.guestLead, gift: 'open', nextClock: false };
    default:
      if (claimedToday) return { claimedToday, cta: null, title: c.title, line: c.doneToday, gift: 'open', nextClock: true };
      return {
        claimedToday,
        cta: { label: c.shake, action: 'shake', busy: false },
        title: c.title,
        line: i.authed && i.statusFailed ? c.loadFailed : (i.advent ?? c.subtitle),
        gift: 'none',
        nextClock: false,
      };
  }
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
