import type { FlowerOrderInput } from '@tubutree/app-core/flower-zone';

/** Nháp lưu trên máy khách (sessionStorage) để bước thanh toán đọc lại; đóng tab là mất. */
export const FLOWER_DRAFT_KEY = 'tubu.flower.draft';

/** Nháp đã lưu ở trang khu hoa (hoặc lần nhập trước), để thanh toán điền sẵn. Hỏng hoặc không có thì rỗng. */
export function readFlowerDraft(): FlowerOrderInput {
  try {
    const raw = window.sessionStorage.getItem(FLOWER_DRAFT_KEY);
    const v = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    if (!v || typeof v !== 'object') return {};
    const str = (x: unknown) => (typeof x === 'string' ? x : '');
    return { cardMessage: str(v.cardMessage), recipientName: str(v.recipientName), recipientPhone: str(v.recipientPhone), deliverySlot: str(v.deliverySlot), deliveryDate: str(v.deliveryDate), photoBeforeDelivery: v.photoBeforeDelivery === true, hideSender: v.hideSender === true };
  } catch {
    return {};
  }
}

/** Nháp mang tên, SĐT người nhận hoa: đăng xuất thì xoá khỏi máy. */
export function clearFlowerDraft(): void {
  try {
    window.sessionStorage.removeItem(FLOWER_DRAFT_KEY);
  } catch {
    /* trình duyệt chặn: không có gì để xoá */
  }
}

/** Trợ lý viết thiệp gửi lời chúc qua sự kiện này; ô lời chúc của form đặt hoa lắng nghe và điền vào. */
export const FLOWER_CARD_EVENT = 'tubu:flower-card';
