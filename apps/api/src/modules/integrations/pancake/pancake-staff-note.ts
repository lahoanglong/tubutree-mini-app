import { maskVnPhonesInText } from '../../../common/mask-pii';
import { sanitizeCustomerText } from './pancake-order-body';

/**
 * Cờ đưa ghi chú nội bộ cho kho (order_staff_notes, CSKH/Admin ghi ở chi tiết đơn) vào ô ghi chú của đơn Pancake. Mặc định tắt: ô ghi chú
 * Pancake có thể được chép sang phiếu vận chuyển, nên chủ kiểm trên Pancake trước khi bật. Chỉ đúng boolean `true` là bật.
 */
export const PANCAKE_STAFF_NOTE_ENABLED_KEY = 'pancake.staff_note_enabled';

/** Bằng ORDER_STAFF_NOTE_MAX: ghi chú dài nhất CSKH lưu được vẫn lên Pancake trọn vẹn. */
const PANCAKE_STAFF_NOTE_MAX = 500;

export async function pancakeStaffNoteEnabled(config: { get<T>(key: string, fallback?: T): Promise<T> } | undefined): Promise<boolean> {
  if (!config) return false;
  try {
    return (await config.get<unknown>(PANCAKE_STAFF_NOTE_ENABLED_KEY, false)) === true;
  } catch {
    return false;
  }
}

/**
 * Đoạn "Ghi chú kho: …" của ghi chú Pancake: SĐT trong chữ đã che như phiếu soạn hàng, rồi qua cùng bộ lọc với lời khách (một dòng, không
 * mạo được "Order code:" hay dấu hệ thống trong ngoặc vuông, không có chỉ dẫn thu tiền). Rỗng → null.
 */
export function pancakeStaffNoteSegment(note: string | null | undefined): string | null {
  const clean = sanitizeCustomerText(note ? maskVnPhonesInText(note) : null, PANCAKE_STAFF_NOTE_MAX);
  return clean ? `Ghi chú kho: ${clean}` : null;
}
