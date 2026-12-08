import type { ComboView } from './bundle-combo';

/**
 * "Bộ khởi đầu nhà xanh" (cờ `catalog.green_starter_quiz_enabled`, mặc định TẮT): ba câu hỏi chọn combo thật trong danh sách Bộ quà tặng.
 * Không tạo giá hay combo mới: chỉ xếp lại combo đang bán, số "Tiết kiệm" vẫn là số của thẻ (máy chủ tính bằng đúng hàm giỏ), giỏ tính lại khi thêm.
 * Khu vực khớp theo từ khoá ở TÊN món (combo chưa gắn nhóm hàng): bảng từ khoá dưới đây CHỜ PO duyệt trước khi bật cờ.
 */
export type StarterArea = 'kitchen' | 'laundry' | 'cleaning';
export type StarterHousehold = 'small' | 'medium' | 'large';

export const STARTER_AREAS: readonly StarterArea[] = ['kitchen', 'laundry', 'cleaning'];
export const STARTER_HOUSEHOLDS: readonly StarterHousehold[] = ['small', 'medium', 'large'];

export const STARTER_QUIZ_COPY = {
  title: 'Bộ khởi đầu nhà xanh',
  areaQuestion: 'Nhà bạn cần gì trước?',
  householdQuestion: 'Nhà có mấy người?',
  areas: { kitchen: 'Bếp', laundry: 'Giặt giũ', cleaning: 'Vệ sinh nhà' } satisfies Record<StarterArea, string>,
  households: { small: '1–2 người', medium: '3–4 người', large: '5 người trở lên' } satisfies Record<StarterHousehold, string>,
  empty: 'Chưa có combo hợp với lựa chọn này. Xem tất cả combo bên dưới.',
  reset: 'Xem tất cả',
  resultTitle: 'Gợi ý cho nhà bạn',
} as const;

const AREA_HINT: Record<StarterArea, RegExp> = {
  kitchen: /rửa chén|rua chen|bát đĩa|bat dia|nhà bếp|nha bep|bếp|bep|tẩy dầu|tay dau/i,
  laundry: /giặt|giat|xả vải|xa vai|nước giặt|nuoc giat|quần áo|quan ao/i,
  cleaning: /lau sàn|lau san|nhà vệ sinh|nha ve sinh|toilet|bồn cầu|bon cau|lau kính|lau kinh|vệ sinh|ve sinh|đa năng|da nang/i,
};

/** Các khu vực mà ít nhất một món của combo khớp từ khoá, chỉ xét những khu vực khách chọn. */
export function starterAreasCovered(combo: Pick<ComboView, 'items'>, areas: readonly StarterArea[]): StarterArea[] {
  return areas.filter((a) => combo.items.some((it) => AREA_HINT[a].test(it.name)));
}

export interface StarterAnswers {
  areas: readonly StarterArea[];
  household: StarterHousehold | null;
}

/**
 * Xếp combo theo số khu vực khách chọn mà combo phủ được (nhiều hơn trước), rồi theo số tiền tiết kiệm. Số người chỉ quyết thứ tự khi hai combo phủ
 * bằng nhau và tiết kiệm bằng nhau không đổi gì cả: nhà 1–2 người ưu tiên combo nhỏ (ít món), nhà từ 5 người ưu tiên combo lớn (nhiều món).
 * Chỉ lấy combo phủ được ít nhất một khu vực; không chọn khu vực nào thì trả rỗng (trang hiện toàn bộ).
 */
export function pickStarterCombos(combos: readonly ComboView[], answers: StarterAnswers, limit = 2): ComboView[] {
  if (answers.areas.length === 0) return [];
  const scored = combos
    .map((c) => ({ c, covered: starterAreasCovered(c, answers.areas).length, saving: c.total - c.comboTotal }))
    .filter((s) => s.covered > 0);
  const size = (c: ComboView) => c.items.length;
  const bySize = answers.household === 'small' ? 1 : answers.household === 'large' ? -1 : 0;
  scored.sort((a, b) => b.covered - a.covered || b.saving - a.saving || bySize * (size(a.c) - size(b.c)));
  return scored.slice(0, Math.max(1, limit)).map((s) => s.c);
}

/** Cờ chỉ bật khi ĐÚNG boolean true. */
export function starterQuizShown(flag: unknown): boolean {
  return flag === true;
}
