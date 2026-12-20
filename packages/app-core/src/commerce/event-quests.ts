import type { EventQuest, SortBin } from '../api/event-quests';

/** Chữ khối "Thêm lượt quay" dùng chung cho web và Mini App. */
export const questsCopy = {
  title: 'Thêm lượt quay',
  capReached: 'Hôm nay bạn đã nhận đủ lượt thêm. Mai quay lại nhận tiếp nhé.',
  open: 'Mở',
  done: 'Đã nhận',
  share: 'Chia sẻ',
  quizTitle: 'Đố vui môi trường',
  quizSub: (perDay: number, pass: number, tickets: number) => `${perDay} câu mỗi ngày, đúng từ ${pass} câu được +${tickets} lượt quay`,
  quizDoneSub: (score: number, perDay: number) => `Hôm nay bạn đúng ${score}/${perDay} câu. Mai có bộ câu mới.`,
  quizGo: 'Chơi',
  quizSubmit: 'Nộp bài',
  quizPass: (score: number, total: number, tickets: number) =>
    tickets > 0 ? `Đúng ${score}/${total} câu! Bạn được +${tickets} lượt quay.` : `Đúng ${score}/${total} câu! Hôm nay bạn đã nhận đủ lượt thêm.`,
  quizFail: (score: number, total: number, pass: number) => `Đúng ${score}/${total} câu. Cần đúng từ ${pass} câu để nhận lượt. Mai thử lại nhé.`,
  quizAnswerAll: 'Chọn đáp án cho mọi câu rồi nộp bài.',
  gameTitle: 'Phân loại rác',
  gameSub: (seconds: number, pass: number, tickets: number) => `${seconds} giây, đạt ${pass} điểm được +${tickets} lượt quay mỗi ngày`,
  gameWonSub: 'Hôm nay bạn đã nhận lượt của trò này. Vẫn chơi được cho vui.',
  gameGo: 'Chơi',
  gameHow: 'Chạm thùng đúng cho từng món rác. Đúng +1 điểm, sai −1 điểm.',
  gameStart: 'Bắt đầu',
  gameAgain: 'Chơi lại',
  gamePass: (score: number, tickets: number) =>
    tickets > 0 ? `${score} điểm! Bạn được +${tickets} lượt quay.` : `${score} điểm! Hôm nay bạn đã nhận lượt của trò này.`,
  gameFail: (score: number, pass: number) => `${score} điểm. Cần ${pass} điểm để nhận lượt, thử lại nhé.`,
  gameWrongTitle: 'Món phân loại nhầm',
  backToWheel: 'Về vòng quay',
  needLogin: 'Đăng nhập để chơi và nhận lượt quay.',
  closed: 'Sự kiện chưa mở hoặc đã kết thúc.',
};

export const SORT_BIN_LABELS: Record<SortBin, string> = {
  food: 'Thực phẩm thừa',
  recycle: 'Tái chế',
  hazard: 'Nguy hại',
  other: 'Rác còn lại',
};

/** Thứ tự thùng trên màn chơi. */
export const SORT_BIN_ORDER: readonly SortBin[] = ['food', 'recycle', 'hazard', 'other'];

export type QuestActionKind = 'open' | 'wait' | 'claim' | 'share' | 'done';

/**
 * Nút của một nhiệm vụ. `sinceLoadMs` = thời gian đã trôi từ lúc nhận trạng thái máy chủ; đếm chờ dựa trên `waitMs` của máy chủ
 * để đồng hồ máy khách lệch không làm sai nút.
 */
export function questAction(q: EventQuest, sinceLoadMs: number): { kind: QuestActionKind; label: string } {
  if (q.done >= q.max) return { kind: 'done', label: questsCopy.done };
  const claim = { kind: 'claim' as const, label: `Nhận +${q.reward} lượt` };
  if (q.kind === 'SHARE_WIN') return { kind: 'share', label: questsCopy.share };
  if (q.kind === 'INVITE') return claim;
  if (q.waitMs === null) return { kind: 'open', label: questsCopy.open };
  const left = Math.ceil((q.waitMs - sinceLoadMs) / 1000);
  return left > 0 ? { kind: 'wait', label: `Chờ ${left} giây` } : claim;
}

export function questSub(q: EventQuest): string {
  if (q.kind === 'INVITE') return `+${q.reward} lượt mỗi bạn mới đã quay · ${q.done}/${q.max} bạn`;
  return `+${q.reward} lượt quay${q.period === 'DAILY' ? ' mỗi ngày' : ''}`;
}

export function todayLine(me: { usedToday: number; roomToday: number }, cap: number): string {
  return me.roomToday > 0 ? `Hôm nay còn nhận thêm được ${me.roomToday}/${cap} lượt.` : questsCopy.capReached;
}

/** Khớp MIN_MS_PER_ITEM ở apps/api sort-game.ts: máy chủ huỷ ván có quá 1 món mỗi 400 ms tính từ lúc bắt đầu. */
export const SORT_MIN_MS_PER_ITEM = 400;

/** Chạm thứ `done + 1` có lọt nhịp máy chủ chấp nhận không; chạm quá nhanh thì bỏ qua thay vì làm hỏng cả ván. */
export function canTapSort(done: number, startedAtMs: number, nowMs: number): boolean {
  return (done + 1) * SORT_MIN_MS_PER_ITEM <= nowMs - startedAtMs;
}

export function gameSecondsLeft(seconds: number, startedAtMs: number, nowMs: number): number {
  return Math.max(0, Math.ceil(seconds - (nowMs - startedAtMs) / 1000));
}
