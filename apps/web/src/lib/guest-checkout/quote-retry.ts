import { ApiError } from '../client-api';

/** Báo giá cũ hơn chừng này thì không đặt đơn theo nó nữa khi chưa hỏi lại được. Máy chủ vẫn so tổng lúc đặt, nên số cũ sai thì đơn bị từ chối chứ không thu nhầm. */
export const QUOTE_VALID_MS = 5 * 60_000;
/** 429 không kèm Retry-After (vd proxy phía trước trả): chờ trọn cửa sổ đếm của máy chủ. */
const DEFAULT_WAIT_MS = 60_000;

/** Bị trần lượt báo giá của mạng đang dùng chặn: lỗi tạm, hết giờ chặn là hỏi lại được. */
export const isQuoteThrottled = (e: unknown): e is ApiError => e instanceof ApiError && e.status === 429;

/**
 * Chỉ 429 được tự hỏi lại, đúng sau thời gian máy chủ báo; lượt bị chặn không ăn vào trần nên không làm khách khác chờ thêm. React Query
 * dừng việc hỏi lại khi khách rời trang hay đổi nội dung, và tạm ngưng khi tab ẩn.
 */
export const quoteRetry = {
  retry: (_failures: number, e: Error) => isQuoteThrottled(e),
  retryDelay: (_failures: number, e: Error) => (isQuoteThrottled(e) ? (e.retryAfterMs ?? DEFAULT_WAIT_MS) : 0),
} as const;
