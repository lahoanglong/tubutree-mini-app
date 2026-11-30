import { ApiUnavailableError } from '@/lib/api';
import { ApiNotFoundError } from '@/lib/core-http-server';

/**
 * Tải dữ liệu Cẩm nang cho trang ISR. API trả 404 là bản cũ chưa có endpoint, và lúc `next build` API thường chưa chạy: trang dựng với `empty`, ISR thay sau `revalidate`.
 * Lúc chạy, lỗi tạm thì ném để Next giữ bản đã dựng trước thay vì lưu trang rỗng trong 5 phút.
 */
export async function loadOrEmpty<T>(load: () => Promise<T>, empty: T): Promise<T> {
  try {
    return await load();
  } catch (err) {
    if (err instanceof ApiNotFoundError) return empty;
    if (err instanceof ApiUnavailableError && process.env.NEXT_PHASE === 'phase-production-build') return empty;
    throw err;
  }
}
