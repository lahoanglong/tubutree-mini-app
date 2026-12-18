import type { CheckInStatusResponse } from '../api/loyalty';
import { fillTemplate } from '../copy-template';
import { miniGameTitle, type PlayableMiniGame } from '../game-mini/format';
import type { HubArt, HubTone } from './cards';

/**
 * "Vườn Xanh" ở Trang chủ (Mini App và web, cùng một khối): chuỗi điểm danh 7 ngày có chấm tiến độ và quà Ngày 7, Chẩn đoán tổ ấm, rồi 5 game có
 * hình. Phần thuần ở đây: chữ, chấm của chuỗi, dòng quà Ngày 7, danh sách game. Không đọc mạng, không tính điểm: số do máy chủ trả
 * (`GET /me/daily-check-in`), quà Ngày 7 lấy từ `CHECKIN_DAY7_GIFT` (cùng nguồn với API) do nơi gọi truyền vào.
 */
export const PLAY_HUB_COPY = {
  title: 'Vườn Xanh',
  sub: 'Chơi mỗi ngày, nhận Điểm Xanh',
  streakTitle: 'Chuỗi điểm danh',
  streakCount: '{n}/7 ngày',
  streakGuest: '7 ngày liền có quà',
  day7: 'Ngày 7: +{points} Điểm Xanh + {spins} lượt quay',
  day7NoSpin: 'Ngày 7: +{points} Điểm Xanh',
  checkIn: 'Điểm danh',
  checkedIn: 'Đã điểm danh',
  checkInSpoken: 'Điểm danh hôm nay',
  dotDone: 'Ngày {day}: đã điểm danh',
  dotToday: 'Ngày {day}: hôm nay',
  dotNext: 'Ngày {day}: chưa tới',
  dotGift: 'Ngày {day}: quà lớn',
  gamesLabel: 'Trò chơi nhận Điểm Xanh',
  seeAllSpoken: 'Mở Vườn Xanh',
} as const;

export type PlayHubCopyKey = keyof typeof PLAY_HUB_COPY;

/** Ngân sách độ dài sau khi điền mẫu bằng số 4 chữ số: dòng chuỗi và dòng quà nằm một dòng ở 360px. */
export const PLAY_HUB_COPY_MAX: Record<PlayHubCopyKey, number> = {
  title: 12,
  sub: 34,
  streakTitle: 18,
  streakCount: 12,
  streakGuest: 22,
  day7: 46,
  day7NoSpin: 30,
  checkIn: 12,
  checkedIn: 14,
  checkInSpoken: 24,
  dotDone: 30,
  dotToday: 24,
  dotNext: 24,
  dotGift: 24,
  gamesLabel: 26,
  seeAllSpoken: 16,
};

export function playHubCopy(key: PlayHubCopyKey, vars: Record<string, string | number> = {}): string {
  return fillTemplate(PLAY_HUB_COPY[key], vars, key);
}

export type StreakDotState = 'done' | 'today' | 'next';

export interface StreakDot {
  day: number;
  state: StreakDotState;
  /** Ô Ngày 7 (quà lớn). */
  gift: boolean;
  spoken: string;
}

export interface StreakView {
  dots: StreakDot[];
  /** Số ngày đã điểm danh trong vòng 7 ngày hiện tại (0..7); null khi chưa biết (khách, đang tải, lỗi): không hiện con số giả. */
  done: number | null;
  checkedInToday: boolean;
}

const DAYS = 7;
const clampDay = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? Math.min(DAYS, Math.max(1, Math.floor(n))) : 1);

/**
 * Bảy chấm của chuỗi: ngày đã qua của vòng là "done", ô hôm nay là "today" (đã điểm danh thì cũng "done"), còn lại "next". Ô hôm nay lấy
 * `streakDay` (API mới) hoặc `currentCycleDay`. Chưa có trạng thái thì bảy chấm "next" và `done` null.
 */
export function playHubStreak(status: Pick<CheckInStatusResponse, 'checkedInToday' | 'currentCycleDay' | 'streakDay'> | null | undefined): StreakView {
  const today = status ? clampDay(status.streakDay ?? status.currentCycleDay) : 0;
  const checked = status?.checkedInToday === true;
  const dots: StreakDot[] = Array.from({ length: DAYS }, (_, i) => {
    const day = i + 1;
    const state: StreakDotState = !status ? 'next' : day < today || (day === today && checked) ? 'done' : day === today ? 'today' : 'next';
    const gift = day === DAYS;
    const key: PlayHubCopyKey = state === 'done' ? 'dotDone' : state === 'today' ? 'dotToday' : gift ? 'dotGift' : 'dotNext';
    return { day, state, gift, spoken: playHubCopy(key, { day }) };
  });
  return { dots, done: status ? dots.filter((d) => d.state === 'done').length : null, checkedInToday: checked };
}

/**
 * Dòng quà Ngày 7, chỉ theo số máy chủ trả: điểm là ô Ngày 7 của `rewards` (đã gồm quà Ngày 7), lượt quay là `day7WheelSpins` (máy chủ chỉ
 * cộng khi khách có SĐT, không bị khoá, Vòng quay bật và có sự kiện mở). Chưa có trạng thái (khách chưa đăng nhập, đang tải), khách vãng lai
 * (không nhận điểm) hay ô Ngày 7 bằng 0 thì không có dòng: không hứa số giả.
 */
export function playHubDay7Line(status: Pick<CheckInStatusResponse, 'rewards' | 'pointsBlocked' | 'day7WheelSpins'> | null | undefined): string | null {
  if (!status || status.pointsBlocked) return null;
  const points = status.rewards?.find((r) => r.day === 7)?.points ?? 0;
  if (points <= 0) return null;
  const spins = status.day7WheelSpins ?? 0;
  const shown = points.toLocaleString('vi-VN');
  return spins > 0 ? playHubCopy('day7', { points: shown, spins }) : playHubCopy('day7NoSpin', { points: shown });
}

/**
 * Năm game của khối, theo thứ tự hiện; hình trùng thẻ Sảnh Game của Vườn Xanh (`buildHubCards`), tông chọn để 5 ô liền nhau khác màu (Đúng
 * Thùng dùng `earth` thay `leaf` vì Ghép Mầm đã là `leaf`). `short`: tên dưới ô ở lưới 5 cột
 * (ô ~60px ở 375px, tên đủ bị cắt thành "Đố Xanh Mỗi…"); tên đủ (`playHubGameTitle`) là tên đọc của nút.
 */
export const PLAY_HUB_GAMES: readonly { game: PlayableMiniGame; art: HubArt; tone: HubTone; short: string }[] = [
  { game: 'daily_quiz', art: 'quiz', tone: 'mint', short: 'Đố Xanh' },
  { game: 'eco_merge', art: 'merge', tone: 'leaf', short: 'Ghép Mầm' },
  { game: 'green_conveyor', art: 'conveyor', tone: 'sky', short: 'Băng Chuyền' },
  { game: 'sort', art: 'sort', tone: 'earth', short: 'Đúng Thùng' },
  { game: 'basket', art: 'basket', tone: 'sun', short: 'Giỏ Đúng' },
];

/** Tên ngắn dưới ô game tối đa chừng này ký tự: hai từ, mỗi từ một dòng ở ô ~56px. */
export const PLAY_HUB_GAME_SHORT_MAX = 11;

export const playHubGameTitle = (game: PlayableMiniGame): string => miniGameTitle(game);
