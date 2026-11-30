import { describe, expect, it, vi } from 'vitest';
import type { HttpClient } from '../http';
import { createContentTracker, newSessionId } from './content-events';

const http = (post = vi.fn().mockResolvedValue(undefined)) => ({ client: { post } as unknown as HttpClient, post });

describe('createContentTracker', () => {
  it('gửi /content-events công khai với mã phiên và nền tảng', () => {
    const { client, post } = http();
    createContentTracker(client, 'miniapp', 'sess-12345678').track({ kind: 'VIDEO_VIEW_3S', contentType: 'VIDEO', contentId: 'v1' });
    expect(post).toHaveBeenCalledWith('/content-events', { kind: 'VIDEO_VIEW_3S', contentType: 'VIDEO', contentId: 'v1', sessionId: 'sess-12345678', platform: 'miniapp' }, { anonymous: true });
  });

  it('xem / xem hết chỉ gửi một lần mỗi nội dung, nội dung khác vẫn gửi', () => {
    const { client, post } = http();
    const t = createContentTracker(client, 'web');
    t.track({ kind: 'VIDEO_VIEW_3S', contentType: 'VIDEO', contentId: 'v1' });
    t.track({ kind: 'VIDEO_VIEW_3S', contentType: 'VIDEO', contentId: 'v1' });
    t.track({ kind: 'VIDEO_VIEW_3S', contentType: 'VIDEO', contentId: 'v2' });
    t.track({ kind: 'VIDEO_COMPLETE', contentType: 'VIDEO', contentId: 'v1' });
    t.track({ kind: 'ARTICLE_VIEW', contentType: 'ARTICLE', contentId: 'a1' });
    t.track({ kind: 'ARTICLE_VIEW', contentType: 'ARTICLE', contentId: 'a1' });
    expect(post).toHaveBeenCalledTimes(4);
  });

  it('bấm sản phẩm và thêm giỏ gửi mỗi lần bấm, kèm mã sản phẩm', () => {
    const { client, post } = http();
    const t = createContentTracker(client, 'web');
    t.track({ kind: 'PRODUCT_TAP', contentType: 'VIDEO', contentId: 'v1', productId: 'p1' });
    t.track({ kind: 'PRODUCT_TAP', contentType: 'VIDEO', contentId: 'v1', productId: 'p1' });
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[0]![1]).toMatchObject({ productId: 'p1' });
  });

  it('lỗi mạng hay lỗi đồng bộ không ném ra ngoài', async () => {
    const rejecting = http(vi.fn().mockRejectedValue(new Error('offline')));
    expect(() => createContentTracker(rejecting.client, 'web').track({ kind: 'ARTICLE_VIEW', contentType: 'ARTICLE', contentId: 'a1' })).not.toThrow();
    const throwing = http(vi.fn(() => { throw new Error('sync'); }));
    expect(() => createContentTracker(throwing.client, 'web').track({ kind: 'PRODUCT_TAP', contentType: 'VIDEO', contentId: 'v1' })).not.toThrow();
    await Promise.resolve();
  });

  it('bỏ qua sự kiện thiếu mã nội dung', () => {
    const { client, post } = http();
    createContentTracker(client, 'web').track({ kind: 'ARTICLE_VIEW', contentType: 'ARTICLE', contentId: '' });
    expect(post).not.toHaveBeenCalled();
  });
});

describe('newSessionId', () => {
  it('khớp khuôn máy chủ (8 đến 64 ký tự chữ, số, gạch) và không trùng giữa các lần', () => {
    const ids = new Set(Array.from({ length: 50 }, () => newSessionId()));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });
});
