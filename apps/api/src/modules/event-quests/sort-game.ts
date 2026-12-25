import { seededRandom, shuffled } from './event-quests.rules';

/** Bốn thùng theo cách phân loại tại nguồn (Luật BVMT 2020: thực phẩm, tái chế, rác khác) cộng chất thải nguy hại gom riêng. */
export const SORT_BINS = ['food', 'recycle', 'hazard', 'other'] as const;
export type SortBin = (typeof SORT_BINS)[number];

export interface SortItem {
  id: string;
  name: string;
  emoji: string;
  bin: SortBin;
}

/** Chỉ món phân loại rõ ràng; món còn tranh cãi theo địa phương (túi nilon sạch, thuốc hết hạn) không đưa vào. */
export const SORT_ITEMS: readonly SortItem[] = [
  { id: 'banana', name: 'Vỏ chuối', emoji: '🍌', bin: 'food' },
  { id: 'fishbone', name: 'Xương cá', emoji: '🐟', bin: 'food' },
  { id: 'coffee', name: 'Bã cà phê', emoji: '☕', bin: 'food' },
  { id: 'eggshell', name: 'Vỏ trứng', emoji: '🥚', bin: 'food' },
  { id: 'rice', name: 'Cơm thừa', emoji: '🍚', bin: 'food' },
  { id: 'veg', name: 'Lá rau héo', emoji: '🥬', bin: 'food' },
  { id: 'orange', name: 'Vỏ cam', emoji: '🍊', bin: 'food' },
  { id: 'tea', name: 'Bã trà', emoji: '🍵', bin: 'food' },
  { id: 'pet', name: 'Chai nhựa đã tráng', emoji: '🧴', bin: 'recycle' },
  { id: 'can', name: 'Lon nhôm', emoji: '🥫', bin: 'recycle' },
  { id: 'carton', name: 'Thùng carton', emoji: '📦', bin: 'recycle' },
  { id: 'news', name: 'Báo cũ', emoji: '📰', bin: 'recycle' },
  { id: 'glass', name: 'Chai thuỷ tinh', emoji: '🍾', bin: 'recycle' },
  { id: 'milkbox', name: 'Hộp sữa giấy đã ép dẹp', emoji: '🧃', bin: 'recycle' },
  { id: 'paper', name: 'Giấy vở cũ', emoji: '📄', bin: 'recycle' },
  { id: 'pan', name: 'Chảo gang hỏng', emoji: '🍳', bin: 'recycle' },
  { id: 'battery', name: 'Pin cũ', emoji: '🔋', bin: 'hazard' },
  { id: 'tube', name: 'Bóng đèn huỳnh quang', emoji: '💡', bin: 'hazard' },
  { id: 'thermo', name: 'Nhiệt kế thuỷ ngân vỡ', emoji: '🌡️', bin: 'hazard' },
  { id: 'phone', name: 'Điện thoại hỏng', emoji: '📱', bin: 'hazard' },
  { id: 'spray', name: 'Bình xịt côn trùng', emoji: '🪲', bin: 'hazard' },
  { id: 'paint', name: 'Lon sơn còn dư', emoji: '🎨', bin: 'hazard' },
  { id: 'mask', name: 'Khẩu trang đã dùng', emoji: '😷', bin: 'other' },
  { id: 'tissue', name: 'Giấy ăn đã dùng', emoji: '🧻', bin: 'other' },
  { id: 'ceramic', name: 'Bát sứ vỡ', emoji: '🏺', bin: 'other' },
  { id: 'snack', name: 'Vỏ gói snack nhiều lớp', emoji: '🍟', bin: 'other' },
  { id: 'cigarette', name: 'Đầu lọc thuốc lá', emoji: '🚬', bin: 'other' },
  { id: 'foam', name: 'Hộp xốp dính thức ăn', emoji: '🍱', bin: 'other' },
  { id: 'diaper', name: 'Tã giấy đã dùng', emoji: '👶', bin: 'other' },
  { id: 'mirror', name: 'Gương vỡ', emoji: '🪞', bin: 'other' },
];

const itemById = new Map(SORT_ITEMS.map((i) => [i.id, i]));

/** Số món tối đa của một ván: đủ để người chơi nhanh không hết món trước khi hết giờ. */
export const RUN_ITEMS = 90;
/** Đọc tên món rồi chạm thùng nhanh hơn mức này mỗi món, kéo dài cả ván, là không phải người chơi. */
export const MIN_MS_PER_ITEM = 400;
/** Nộp sớm hơn hết giờ quá mức này là bất thường (ván chỉ kết thúc khi hết giờ). */
export const EARLY_FINISH_TOLERANCE_MS = 3_000;
/** Mạng chậm: nộp trễ tối đa chừng này sau khi hết giờ vẫn nhận. */
export const LATE_FINISH_GRACE_MS = 20_000;

/** Dãy món của một ván, sinh lại được từ seed: máy chủ không cần lưu dãy và khách không đổi được dãy. */
export function runItems(seed: string, count = RUN_ITEMS): SortItem[] {
  const random = seededRandom(`sort:${seed}`);
  const out: SortItem[] = [];
  while (out.length < count) out.push(...shuffled(SORT_ITEMS, random));
  return out.slice(0, count);
}

export type RunVerdict =
  | { ok: true; score: number; correct: number; wrong: number; review: { id: string; name: string; emoji: string; bin: SortBin; picked: SortBin }[] }
  | { ok: false; reason: 'too_early' | 'too_late' | 'too_fast' | 'too_many' | 'bad_bin' };

/**
 * Chấm ván ở máy chủ: `answers[i]` là thùng khách chọn cho món thứ i của dãy. Điểm = đúng − sai (không âm), để chạm bừa không qua ngưỡng.
 * `elapsedMs` đo bằng đồng hồ máy chủ từ lúc phát ván.
 */
export function judgeRun(
  seed: string,
  answers: readonly string[],
  elapsedMs: number,
  gameSeconds: number,
): RunVerdict {
  const limit = gameSeconds * 1000;
  if (answers.length > RUN_ITEMS) return { ok: false, reason: 'too_many' };
  if (elapsedMs < limit - EARLY_FINISH_TOLERANCE_MS) return { ok: false, reason: 'too_early' };
  if (elapsedMs > limit + LATE_FINISH_GRACE_MS) return { ok: false, reason: 'too_late' };
  if (answers.length * MIN_MS_PER_ITEM > Math.min(elapsedMs, limit + EARLY_FINISH_TOLERANCE_MS))
    return { ok: false, reason: 'too_fast' };
  if (answers.some((a) => !(SORT_BINS as readonly string[]).includes(a))) return { ok: false, reason: 'bad_bin' };
  const items = runItems(seed);
  let correct = 0;
  const review: { id: string; name: string; emoji: string; bin: SortBin; picked: SortBin }[] = [];
  answers.forEach((a, i) => {
    const item = items[i]!;
    if (a === item.bin) correct++;
    else review.push({ id: item.id, name: item.name, emoji: item.emoji, bin: item.bin, picked: a as SortBin });
  });
  const wrong = answers.length - correct;
  return { ok: true, score: Math.max(0, correct - wrong), correct, wrong, review };
}

/** Món gửi lúc bắt đầu ván. Không kèm `bin`: thùng đúng chỉ rời máy chủ sau khi ván đã chấm. */
export function publicItem(i: SortItem): Omit<SortItem, 'bin'> {
  return { id: i.id, name: i.name, emoji: i.emoji };
}

export function itemOf(id: string): SortItem | undefined {
  return itemById.get(id);
}
