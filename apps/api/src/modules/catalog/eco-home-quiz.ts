import { foldVietnamese } from './search-text';

/**
 * Bài hỏi "Chọn đồ sạch cho nhà bạn" (cờ `catalog.eco_home_quiz_enabled`): ba câu có/không chọn ra bộ 3 món.
 * Món lấy theo nhóm khách `forSegment` (đồng bộ Pancake tự gắn từ tên, admin sửa được) và loại món đọc ở tên đã bỏ dấu. Không tạo giá hay khuyến mãi:
 * thẻ trả về là thẻ công khai như `/products`, giỏ tính lại khi thêm.
 */
export const ECO_HOME_QUIZ_KEY = 'catalog.eco_home_quiz_enabled';
export const ECO_QUIZ_SIZE = 3;
/** Số món đọc lên để chọn (chỉ id, tên, nhóm khách): đủ cho 6 chỗ × 4 ứng viên kể cả khi món bán chạy dồn vào một nhóm. */
export const ECO_QUIZ_POOL = 200;
/** Số ứng viên giữ cho mỗi chỗ: đủ để bù khi món đầu hết hàng giữa lúc đọc danh sách và lúc dựng thẻ. */
const PER_SLOT = 4;

export interface EcoQuizAnswers {
  kids: boolean;
  skin: boolean;
  cook: boolean;
}

export type EcoQuizSlot = 'baby' | 'skin' | 'kitchen' | 'laundry' | 'floor' | 'home';

interface SlotRule {
  segment: string;
  /** Tên (đã bỏ dấu) phải khớp; `prefer` thì món khớp đứng trước, món không khớp vẫn được lấy sau. */
  hint?: RegExp;
  /** Tên khớp thì không thuộc chỗ này dù khớp `hint`: chữ chung như "giặt", "đa năng", "vệ sinh" cũng có trong tên món của chỗ khác. */
  not?: RegExp;
  prefer?: boolean;
}

const SLOT_RULES: Record<EcoQuizSlot, SlotRule> = {
  baby: { segment: 'mom_baby' },
  skin: { segment: 'skincare', hint: /diu nhe|nhay cam|cho be|tre em|huu co|organic|sensitive/, prefer: true },
  kitchen: { segment: 'home_clean', hint: /rua chen|rua bat|bat dia|tay dau|rua rau/, not: /binh sua/ },
  laundry: { segment: 'home_clean', hint: /giat|xa vai/, not: /long may|tay long|ve sinh may/ },
  floor: { segment: 'home_clean', hint: /lau san|lau kinh|lau nha|da nang|tay rua|ve sinh/, not: /rua chen|rua bat|bat dia|binh sua|giat|long may|rua rau/ },
  home: { segment: 'home_clean' },
};

/** Chỗ dự phòng theo thứ tự, dùng khi chỗ chính không có món nào bán được. */
const FALLBACK: readonly EcoQuizSlot[] = ['laundry', 'floor', 'kitchen', 'home'];

/** Ba chỗ chính: câu trả lời "có" theo thứ tự câu hỏi, còn thiếu thì bù bằng đồ vệ sinh nhà. */
export function ecoQuizSlots(a: EcoQuizAnswers): EcoQuizSlot[] {
  const slots: EcoQuizSlot[] = [];
  if (a.kids) slots.push('baby');
  if (a.skin) slots.push('skin');
  if (a.cook) slots.push('kitchen');
  for (const s of FALLBACK) if (slots.length < ECO_QUIZ_SIZE && !slots.includes(s)) slots.push(s);
  return slots;
}

function slotOrder(a: EcoQuizAnswers): EcoQuizSlot[] {
  const main = ecoQuizSlots(a);
  return [...main, ...FALLBACK.filter((s) => !main.includes(s))];
}

/** Nhóm khách cần đọc cho câu trả lời này (để truy vấn chỉ lấy đúng các nhóm, dùng chỉ mục GIN của `forSegment`). */
export function ecoQuizSegments(a: EcoQuizAnswers): string[] {
  return [...new Set(slotOrder(a).map((s) => SLOT_RULES[s].segment))];
}

export interface EcoQuizRow {
  id: string;
  name: string;
  forSegment: readonly string[];
}

/**
 * Ứng viên cho từng chỗ (chỗ chính rồi chỗ dự phòng), mỗi chỗ tối đa `PER_SLOT` id, giữ thứ tự của `pool` (máy chủ đã xếp bán chạy trước).
 * Một id có thể nằm ở nhiều chỗ; `ecoQuizSettle` bảo đảm mỗi món chỉ lấy một lần.
 */
export function ecoQuizCandidates(pool: readonly EcoQuizRow[], a: EcoQuizAnswers): string[][] {
  const folded = pool.map((r) => ({ id: r.id, name: foldVietnamese(r.name), segs: r.forSegment }));
  return slotOrder(a).map((slot) => {
    const { segment, hint, not, prefer } = SLOT_RULES[slot];
    const inSeg = folded.filter((r) => r.segs.includes(segment) && !not?.test(r.name));
    if (!hint) return inSeg.slice(0, PER_SLOT).map((r) => r.id);
    const hit = inSeg.filter((r) => hint.test(r.name));
    const rest = prefer ? inSeg.filter((r) => !hint.test(r.name)) : [];
    return [...hit, ...rest].slice(0, PER_SLOT).map((r) => r.id);
  });
}

/** Chọn món đầu tiên còn bán được (`ok`) và chưa lấy của từng chỗ theo thứ tự, dừng ở `ECO_QUIZ_SIZE` món. */
export function ecoQuizSettle(candidates: readonly (readonly string[])[], ok: (id: string) => boolean): string[] {
  const picked: string[] = [];
  for (const group of candidates) {
    if (picked.length >= ECO_QUIZ_SIZE) break;
    const id = group.find((x) => !picked.includes(x) && ok(x));
    if (id) picked.push(id);
  }
  return picked;
}

/** Query `?kids=&skin=&cook=`: mỗi câu đúng một chuỗi "0" hoặc "1", thiếu hay sai thì null. */
export function parseEcoQuizAnswers(q: Record<string, unknown>): EcoQuizAnswers | null {
  const bit = (v: unknown) => (v === '1' ? true : v === '0' ? false : null);
  const kids = bit(q.kids);
  const skin = bit(q.skin);
  const cook = bit(q.cook);
  return kids === null || skin === null || cook === null ? null : { kids, skin, cook };
}
