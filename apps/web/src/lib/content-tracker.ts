'use client';

import { createContentTracker, type ContentEventInput, type ContentTracker } from '@tubutree/app-core/content/content-events';
import { localTouchStorage, recordContentTouch } from '@tubutree/app-core/content/content-touch';
import { trackingDisabled } from './analytics';
import { coreHttp } from './core-http';

let tracker: ContentTracker | null = null;

/**
 * Đo một lần chạm nội dung Cẩm nang (xem bài, xem video, bấm sản phẩm) và nhớ nó là lần chạm cuối, để đơn đặt sau đó trong 7 ngày mang dấu
 * nguồn bài/video. Không ném, không chờ: số đo không được làm hỏng trang khách đang đọc.
 * Lượt không được đo (`trackingDisabled`) vẫn nhớ lần chạm: dấu nguồn thuộc về đơn hàng, chỉ gửi khi khách đặt đơn.
 */
export function trackContent(event: ContentEventInput): void {
  try {
    if (!trackingDisabled()) {
      tracker ??= createContentTracker(coreHttp, 'web');
      tracker.track(event);
    }
    recordContentTouch(localTouchStorage(), { type: event.contentType, id: event.contentId });
  } catch {
    /* bỏ qua */
  }
}

/** Chỉ dùng trong test: bắt đầu lại phiên đo. */
export function resetContentTrackerForTests(): void {
  tracker = null;
}
