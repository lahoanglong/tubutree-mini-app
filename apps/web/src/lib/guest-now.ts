import type { AuthPhase } from './auth-phase';
import { hasSessionMarker } from './client-api';

/**
 * Đọc lúc bấm: người này chắc chắn chưa đăng nhập, nên nút thêm giỏ đi lối khách. Pha chưa rõ ('loading', 'unavailable') mà máy không có cờ phiên thì
 * không có phiên nào để khôi phục (auth-context bỏ qua khôi phục), gọi giỏ máy chủ chỉ ra 401. Còn cờ phiên thì đi giỏ máy chủ như người đã đăng nhập:
 * apiFetch gặp 401 sẽ làm mới phiên rồi thử lại, lỗi thật (mất mạng) thì nút báo lỗi để chạm lại thay vì đưa sang trang đăng nhập.
 * Nằm riêng khỏi auth-phase.ts vì nhiều spec giả cả mô-đun đó.
 */
export function isGuestNow(phase: AuthPhase): boolean {
  return phase === 'guest' || (phase !== 'authenticated' && !hasSessionMarker());
}
