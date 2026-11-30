import type { CheckInStatusResponse } from '../api/loyalty';
import { checkInTodayLine } from '../daily-check-in-today-line';

/**
 * Khuôn chung của thẻ mùa lễ trên Trang chủ (Noel: cây thông rung quà; Tết: cây mai hái lộc), Mini App và web: chạm cây hay nút → cây rung →
 * quà rơi → "Mở". Quà là lượt điểm danh ngày có sẵn (`POST /me/daily-check-in`: Điểm Xanh theo bảng 7 ngày + giọt nước Vườn Xanh), nên trần
 * thưởng, chống trùng ngày (unique DB) và trần ngày giữ nguyên của điểm danh. Thẻ chỉ gọi khi máy chủ chưa báo đã nhận hôm nay, mỗi lần rơi quà
 * tối đa một lần; khách chưa đăng nhập mở quà thấy lời chúc và một nút đăng nhập, không gọi API. Mỗi mùa chỉ khác chữ (`SeasonHeroCopy`) và hình.
 */
export type GiftPhase = 'idle' | 'shaking' | 'dropped' | 'opening' | 'opened';

/** Thời gian cây rung trước khi quà rơi; CSS `.is-shaking` của từng mùa (seasonal-christmas.css, seasonal-tet.css) dùng cùng số. */
export const SHAKE_MS = 700;

export type HeroStatus = Pick<CheckInStatusResponse, 'checkedInToday' | 'todayPoints' | 'todayWater' | 'tankFull' | 'pointsDone' | 'waterDone' | 'pointsBlocked'>;

export interface HeroInput {
  authed: boolean;
  status: HeroStatus | null | undefined;
  statusFailed: boolean;
  phase: GiftPhase;
  /** Dòng phần thưởng chụp lúc bấm "Mở" (`giftPreview`): sau khi nhận, máy chủ trả 0 cho phần đã xong nên không đọc lại được. */
  gift: string | null;
  /** Dòng phụ riêng của mùa thay cho `subtitle` khi thẻ đứng yên (Noel: "Lịch quà mở từ 14/12"); null thì dùng `subtitle`. */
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

/** Chữ của một mùa mà khuôn thẻ cần (mỗi mùa một tệp chữ riêng: christmas-copy.ts, tet-copy.ts). */
export interface SeasonHeroCopy {
  title: string;
  subtitle: string;
  shake: string;
  shaking: string;
  open: string;
  opening: string;
  opened: string;
  doneToday: string;
  guestWish: string;
  guestLead: string;
  login: string;
  loadFailed: string;
}

export function claimedTodayOf(authed: boolean, status: Pick<CheckInStatusResponse, 'checkedInToday'> | null | undefined): boolean {
  return authed && status?.checkedInToday === true;
}

/** Bấm "Mở" có gọi điểm danh không: chỉ khách đã đăng nhập mà máy chủ chưa báo đã nhận hôm nay (trạng thái lỗi tải: cứ gọi, máy chủ tự chặn trùng ngày). */
export function shouldClaim(i: Pick<HeroInput, 'authed' | 'status' | 'phase'>): boolean {
  return i.authed && i.phase === 'dropped' && !claimedTodayOf(i.authed, i.status);
}

/** Phần thưởng sẽ nhận, đọc từ trạng thái điểm danh lúc mở quà ("Nhận +1.000 Điểm Xanh · +10 giọt nước"). */
export function giftPreview(status: HeroStatus | null | undefined): string | null {
  return status ? checkInTodayLine(status, { short: true }) : null;
}

/**
 * Lượt mở đang chạy đã xong chưa và đi đâu: máy chủ báo đã nhận hôm nay → `opened`; lời gọi xong mà chưa nhận (lỗi, thiếu một phần) → quay về quà
 * đóng để khách bấm lại (máy chủ chỉ bù phần thiếu). Còn chạy → null.
 */
export function settleOpening(o: { pending: boolean; claimedToday: boolean; failed?: boolean }): GiftPhase | null {
  if (o.claimedToday && !o.failed) return 'opened';
  if (o.pending) return null;
  return 'dropped';
}

export function seasonHeroView(i: HeroInput, c: SeasonHeroCopy): HeroView {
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
