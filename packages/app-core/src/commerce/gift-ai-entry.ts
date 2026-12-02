/**
 * Chữ dòng lối vào "AI lắp combo quà Tết" trên trang Bộ quà tặng (Mini App và web). Tách khỏi `gift-ai-combo` vì trang nhập mô-đun nào thì mô-đun đó vào
 * chunk trang: tấm chọn nạp lười sẽ lấy hàm từ chunk trang, chunk trang thôi là chunk chỉ có `default` và router trong gói đầu Mini App phải thêm
 * `.then(…)` (gói đầu dài thêm).
 */
export const GIFT_AI_ENTRY_COPY = {
  title: 'AI lắp combo quà Tết',
  sub: 'Chọn người nhận và ngân sách, AI lắp từ hàng còn trong kho',
} as const;

export const GIFT_AI_ENTRY_COPY_MAX: Record<keyof typeof GIFT_AI_ENTRY_COPY, number> = { title: 28, sub: 64 };
