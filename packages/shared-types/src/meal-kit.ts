/** Thực đơn bữa cơm gia đình 1 chạm ở khu Thực phẩm (`GET /meal-kits`): máy chủ dựng, app chỉ vẽ và thêm cả bộ vào giỏ. */

/** Số người ăn khách được chọn. */
export const MEAL_KIT_PEOPLE = [2, 3, 4] as const;
export type MealKitPeople = (typeof MEAL_KIT_PEOPLE)[number];

/** Khoảng tiền một thực đơn được phép hiện (đồng): rẻ hơn thì không đủ bữa, đắt hơn thì không còn là bữa cơm thường. */
export const MEAL_KIT_MIN_TOTAL = 150_000;
export const MEAL_KIT_MAX_TOTAL = 250_000;

/** Mốc Miễn phí giao hàng mặc định (đồng); máy chủ ưu tiên số đang cấu hình, đây là số rơi về khi chưa đọc được cấu hình. */
export const MEAL_KIT_FREESHIP_FALLBACK = 199_000;

/** Tối đa số thực đơn trả về mỗi lần. */
export const MEAL_KIT_LIMIT = 4;

export interface MealKitLine {
  slug: string;
  name: string;
  thumbnail: string | null;
  variationId: string;
  quantity: number;
  /** Giá một đơn vị khách trả (đồng). */
  unitPrice: number;
  /** Tên nguyên liệu trong công thức ("Thịt ba chỉ"): giữ để thẻ nói món này dùng làm gì. */
  role: string;
}

export interface MealKit {
  id: string;
  title: string;
  subtitle: string;
  people: MealKitPeople;
  lines: MealKitLine[];
  /** Tổng tiền hàng (đồng). */
  total: number;
  /** Đã đạt Miễn phí giao hàng chỉ với bộ này. */
  freeship: boolean;
  /** Còn thiếu bao nhiêu tới Miễn phí giao hàng (0 khi đã đạt). */
  gap: number;
}
