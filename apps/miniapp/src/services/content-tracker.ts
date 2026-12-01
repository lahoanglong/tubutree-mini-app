import { createContentTracker, type ContentEventInput, type ContentTracker } from '@tubutree/app-core/content/content-events';
import { localTouchStorage, recordContentTouch } from '@tubutree/app-core/content/content-touch';
import { coreHttp } from './core-http';

let tracker: ContentTracker | null = null;

/**
 * Đo một lần chạm nội dung Cẩm nang (xem bài, xem video, bấm hay thêm giỏ sản phẩm trong video) và nhớ nó là lần chạm cuối,
 * để đơn đặt sau đó trong 7 ngày mang dấu nguồn bài/video. Không ném, không chờ: số đo không được làm hỏng màn khách đang xem.
 */
export function trackContent(event: ContentEventInput): void {
  try {
    tracker ??= createContentTracker(coreHttp, 'miniapp');
    tracker.track(event);
    recordContentTouch(localTouchStorage(), { type: event.contentType, id: event.contentId });
  } catch {
    /* bỏ qua */
  }
}

/** Chỉ dùng trong test: bắt đầu lại phiên đo. */
export function resetContentTrackerForTests(): void {
  tracker = null;
}
