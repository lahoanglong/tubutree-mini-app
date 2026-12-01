import type { HttpClient } from '../http';
import type { ContentKind } from './content-touch';

export type ContentEventKind = 'ARTICLE_VIEW' | 'VIDEO_VIEW_3S' | 'VIDEO_COMPLETE' | 'PRODUCT_TAP' | 'ADD_TO_CART';

export interface ContentEventInput {
  kind: ContentEventKind;
  contentType: ContentKind;
  contentId: string;
  /** Mã sản phẩm cho PRODUCT_TAP và ADD_TO_CART. */
  productId?: string;
}

export interface ContentTracker {
  /** Gửi một sự kiện, không chờ và không ném: số đo không được làm hỏng màn khách đang xem. */
  track(event: ContentEventInput): void;
}

/** Ba loại "xem" chỉ đếm một lần mỗi nội dung trong một phiên: cuộn qua lại hay phát lại không làm số đo phồng lên. */
const ONCE_PER_CONTENT: ReadonlySet<ContentEventKind> = new Set(['ARTICLE_VIEW', 'VIDEO_VIEW_3S', 'VIDEO_COMPLETE']);

/** Mã phiên ngẫu nhiên (8 đến 64 ký tự chữ-số-gạch): không phải định danh người dùng, mất khi tải lại trang. */
export function newSessionId(random: () => number = Math.random): string {
  const part = () => Math.floor(random() * 0x100000000).toString(36).padStart(7, '0');
  return `s${part()}${part()}${part()}`;
}

/**
 * Bộ ghi sự kiện của một phiên (một lần mở Mini App hay một lần tải trang web). Công khai, không gửi Authorization: số đo theo phiên, không theo người.
 */
export function createContentTracker(http: HttpClient, platform: 'web' | 'miniapp', sessionId: string = newSessionId()): ContentTracker {
  const seen = new Set<string>();
  return {
    track(event) {
      if (!event.contentId) return;
      if (ONCE_PER_CONTENT.has(event.kind)) {
        const key = `${event.kind}:${event.contentType}:${event.contentId}`;
        if (seen.has(key)) return;
        seen.add(key);
      }
      try {
        http.post('/content-events', { ...event, sessionId, platform }, { anonymous: true }).catch(() => undefined);
      } catch {
        /* bỏ qua */
      }
    },
  };
}
