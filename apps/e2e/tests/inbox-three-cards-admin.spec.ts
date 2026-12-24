import { test, expect } from './support/mock-api';

/** Hôm nay: ba thẻ đơn đối tác đẩy lỗi, bài và bình luận Cẩm nang chờ duyệt mở đúng danh sách đã lọc. Mọi lệnh gọi /api được giả; ảnh chỉ chụp khi đặt SHOT_DIR. */
const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};
const article = (id: string, title: string, status: string) => ({
  id, slug: id, title, status, topicId: null, scheduledAt: null, publishedAt: null, noindex: false,
  contentUpdatedAt: '2026-12-20T01:00:00.000Z', updatedAt: '2026-12-20T01:00:00.000Z', coverImage: null,
});
const COMMENT = {
  id: 'c1', body: 'Bình này dùng cho bé 6 tháng được không?', status: 'PENDING', heldReason: 'premoderate', reportCount: 0, isPinned: false, parentId: null,
  author: 'Khách A', articleSlug: 'rua-binh', articleTitle: 'Cách rửa bình', createdAt: '2026-12-21T01:00:00.000Z',
};
/** Đủ trường như API thật: bản mặc định của mock-api thiếu `pancake` và `gomdon`, màn Sức khoẻ hệ thống sập khi đọc. */
const HEALTH = {
  generatedAt: '2026-12-23T03:00:00.000Z',
  thresholds: { unsyncedMinutes: 30, stuckOrders: 1, webhookFailed: 1, queueFailed1h: 5, repeatHours: 6, gomdonBacklogMinutes: 15 },
  pancake: {
    configured: true, lastPushOkAt: '2026-12-23T02:55:00.000Z', lastWebhookAt: '2026-12-23T02:58:00.000Z', lastWebhookProcessedAt: '2026-12-23T02:58:00.000Z',
    webhookFailed24h: 0, webhookFailedOpen: 0, webhookStuck: 0, failedEvents: [], unsynced: 0, stuck: 0, stuckOrders: [], attention: 0, attentionOrders: [],
    catalog: { lastOkAt: '2026-12-23T02:45:00.000Z', lastErrorAt: null, lastError: null, detail: { count: 120, failed: 0 } },
  },
  gomdon: {
    configured: true, connection: { lastOkAt: '2026-12-23T02:00:00.000Z', lastErrorAt: null, lastError: null, credentialsRejected: false }, credentialsRejected: false,
    lastWebhookAt: null, webhookFailed24h: 0, webhookFailedOpen: 0, failedEvents: [], openAlerts: 0, alerts: [], attention: 0, backlog: 0, backlogOrders: [],
  },
  queues: { ok: true, items: [] },
  problems: [],
};

for (const size of [{ width: 375, height: 800 }, { width: 1280, height: 900 }]) {
  test(`ba thẻ Hôm nay mở đúng danh sách (${size.width} px)`, async ({ page, api }) => {
    await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
    await page.setViewportSize(size);
    api.post('/auth/refresh', ADMIN_LOGIN);
    api.get('/admin/ops/inbox', {
      generatedAt: '2026-12-23T03:00:00.000Z',
      items: [
        { key: 'partnerPushFailed', count: 1, oldestAt: '2026-12-23T01:00:00.000Z' },
        { key: 'articlesInReview', count: 1, oldestAt: '2026-12-20T01:00:00.000Z' },
        { key: 'articleCommentsPending', count: 1, oldestAt: '2026-12-21T01:00:00.000Z' },
        { key: 'returnsPending', count: 0 },
      ],
    });
    api.get('/admin/ops/health', HEALTH);
    api.get('/admin/partner-b2c/failed-orders', { orders: [{ externalRef: 'TB1234567', kind: 'tao', reason: 'timeout', attempts: 8, failedAt: '2026-12-23T01:00:00.000Z' }] });
    api.get('/admin/articles', [article('nhap', 'Bài còn nháp', 'DRAFT'), article('cho', 'Bài đang chờ', 'IN_REVIEW')]);
    api.get('/admin/article-comments', { page: 1, items: [COMMENT] });
    api.allowUnmocked('GET /admin/:a', 'GET /admin/:a/:b', 'GET /admin/:a/:b/:c', 'GET /me/:a', 'GET /config/public', 'GET /me/:a/:b', 'GET /:a', 'GET /:a/:b');
    const noOverflow = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    const shot = async (name: string) => {
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}-${size.width}.png`, fullPage: true });
    };

    await page.goto('/admin');
    await expect(page.locator('[data-inbox]')).toHaveCount(3);
    await noOverflow();
    await shot('hom-nay');

    await page.locator('[data-inbox="articlesInReview"]').click();
    const list = page.getByRole('region', { name: 'Danh sách bài' });
    await expect(list.getByText('Bài đang chờ')).toBeVisible();
    await expect(list.getByText('Bài còn nháp')).toHaveCount(0);
    await noOverflow();
    await shot('bai-cho-duyet');
    await list.getByRole('button', { name: 'Chờ duyệt (1)' }).click();
    await expect(list.getByText('Bài còn nháp')).toBeVisible();

    await page.goBack();
    await page.locator('[data-inbox="articleCommentsPending"]').click();
    await expect(page.getByTestId('admin-comment')).toContainText(COMMENT.body);
    await shot('binh-luan');

    await page.goBack();
    await page.locator('[data-inbox="partnerPushFailed"]').click();
    const card = page.getByRole('region', { name: 'Đơn ERP bị từ chối' });
    await expect(card).toHaveCount(1);
    await expect(card.getByText('TB1234567')).toBeInViewport();
    await noOverflow();
    await shot('don-doi-tac');
  });
}
