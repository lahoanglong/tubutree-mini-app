// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeUrlState } from '@/app/admin/admin-url-state';
import { OpsHealthTab } from './ops-health-tab';
import { byText, click, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import { launchWatchSample, launchWatchWithFraud, webhookReject } from '@/test-utils/fixtures/launch-watch';

vi.mock('@/app/admin/gio-g/cockpit-board', () => ({ CockpitBoard: () => <div>bảng kiểm mở bán</div> }));
vi.mock('@/app/admin/gio-g/pilot-orders-panel', () => ({ PilotOrdersPanel: () => <div>dọn đơn thử</div> }));

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/admin');
});

const HEALTH = {
  generatedAt: '2026-12-26T03:00:00.000Z',
  thresholds: { unsyncedMinutes: 30, stuckOrders: 1, webhookFailed: 1, queueFailed1h: 5, repeatHours: 6, gomdonBacklogMinutes: 15 },
  pancake: { configured: true, lastPushOkAt: null, lastWebhookAt: null, lastWebhookProcessedAt: null, webhookFailedOpen: 0, webhookStuck: 0, failedEvents: [], unsynced: 0, stuck: 0, stuckOrders: [], attention: 0, attentionOrders: [], catalog: { lastOkAt: null, lastErrorAt: null, lastError: null } },
  gomdon: { configured: true, connection: null, credentialsRejected: false, lastWebhookAt: null, webhookFailedOpen: 0, failedEvents: [], openAlerts: 0, alerts: [], attention: 0, backlog: 0, backlogOrders: [] },
  queues: { ok: true, items: [] },
  cronJobs: [{ job: 'ops.alerts', lastOutcome: 'OK', lastError: null, lastErrorAt: null, lastFinishedAt: '2026-12-26T02:55:00.000Z', lastStartedAt: '2026-12-26T02:55:00.000Z', lastSuccessAt: '2026-12-26T02:55:00.000Z', consecutiveFailures: 0, lastErrorCount: 0 }],
  problems: [],
};

const EVENTS = { enabled: false, open: false, rolloutPct: 0, circuit: { state: 'closed' }, waiting: 0, awaitingResult: 0, sent24h: 0, failed24h: 0, fallbackZns24h: 0, recent: [] };
const CATALOG = { enabled: false, effective: false, published: 0, unpublished: 0, removed: 0, pending: 0, lastRunAt: null, lastStatus: null, lastTrigger: null, lastStats: null, lastFullAt: null, lastError: null, push: null };

const mount = async (over: Record<string, unknown> = {}, props: { isAdmin?: boolean; partnerFailedFirst?: boolean } = {}) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      mockFetch({
        '/admin/ops/health': { body: HEALTH },
        '/admin/partner-b2c/failed-orders': { body: { orders: [] } },
        '/admin/mss/order-events': { body: EVENTS },
        '/admin/mss/catalog': { body: CATALOG },
        '/admin/analytics/launch-watch': { body: launchWatchSample() },
        ...over,
      }).fn,
    ),
  );
  const r = render(<OpsHealthTab {...props} />);
  mounted.push(r);
  await flush();
  await flush();
  return r.container;
};

const tabNames = (c: HTMLElement) => [...c.querySelectorAll('[data-health-tabs] [role="tab"]')].map((b) => b.textContent);

describe('Sức khoẻ hệ thống: chỉ hiện chỗ lệch', () => {
  it('mọi thứ bình thường: một câu và giờ kiểm, không hiện bảng hay thẻ nào', async () => {
    const c = await mount();
    expect(c.textContent).toMatch(/Mọi thứ bình thường · kiểm lúc 10:00 26\/12\/2026/);
    expect(c.querySelector('table')).toBeNull();
    expect(c.querySelector('section')).toBeNull();
    expect(tabNames(c)).toEqual(['Cần xem', 'Kết nối', 'Việc tự chạy', 'Đơn cần xử lý', 'Gian lận', 'Tốc độ', 'Mở bán']);
  });

  it('ô đỏ chống gian lận trong 72 giờ thành dòng ở Cần xem, bấm sang tab Gian lận; ô vàng và ô đỏ của kỳ dài hơn thì không', async () => {
    const c = await mount({ '/admin/analytics/launch-watch': { body: launchWatchWithFraud() } });
    const rows = [...c.querySelectorAll('[data-health-line]')];
    expect(rows.map((r) => r.getAttribute('data-health-line'))).toEqual(['fraud.giftOrdersOverOne', 'fraud.giftOrdersBelowMin']);
    expect(rows[0]!.textContent).toContain('1 đơn mang hơn 1 quà 0đ');
    expect(rows[0]!.textContent).toContain('72 giờ qua');
    await click(rows[0]!.querySelector('button')!);
    expect(window.location.hash).toBe('#gian-lan');
    expect(c.querySelectorAll('[data-level="red"]')).toHaveLength(2);
    window.history.replaceState(null, '', '/admin');
    const old = await mount({ '/admin/analytics/launch-watch': { body: launchWatchWithFraud('d30') } });
    expect(old.textContent).toContain('Mọi thứ bình thường');
  });

  it('không đọc được số chống gian lận thì là dòng lỗi, không báo bình thường', async () => {
    const c = await mount({ '/admin/analytics/launch-watch': { status: 500, body: { message: 'lỗi' } } });
    expect(c.textContent).not.toContain('bình thường');
    expect(c.querySelector('[data-health-line="fraud.read"]')!.textContent).toContain('Không đọc được số chống gian lận và webhook bị từ chối');
  });

  it('webhook bị từ chối: một dòng ở Cần xem dù API báo ở một hay cả hai nơi; chi tiết đứng đầu tab Kết nối', async () => {
    const rejects = { '/admin/analytics/launch-watch': { body: launchWatchSample({ webhookRejects: { thresholdPerHour: 10, sources: [webhookReject('pancake', 52, 1234, true)] } }) } };
    const both = await mount({ ...rejects, '/admin/ops/health': { body: { ...HEALTH, problems: [{ key: 'webhook_rejected.pancake', message: 'Webhook Pancake bị từ chối 52 lần' }] } } });
    expect(both.querySelectorAll('[data-health-line="webhook_rejected.pancake"]')).toHaveLength(1);
    const c = await mount(rejects);
    const line = c.querySelector('[data-health-line="webhook_rejected.pancake"]')!;
    await click(line.querySelector('button')!);
    expect(window.location.hash).toBe('#ket-noi');
    const block = c.querySelector('section[aria-label="Cảnh báo webhook"]')!;
    expect(block.textContent).toContain('52 lần trong 1 giờ qua (24 giờ: 1.234)');
    const next = [...c.querySelectorAll('section')].find((s) => s !== block)!;
    expect(block.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('Làm mới đọc lại cả số chống gian lận; không phải quản trị viên thì không gọi API đó', async () => {
    const calls = () => vi.mocked(fetch).mock.calls.filter(([u]) => String(u).includes('launch-watch')).length;
    const c = await mount();
    expect(calls()).toBe(1);
    await click(byText(c, 'button', 'Làm mới')!);
    await flush();
    expect(calls()).toBe(2);
    await mount({}, { isAdmin: false });
    expect(calls()).toBe(0);
  });

  it('có sự cố và việc tự chạy lỗi: mỗi thứ một dòng, bấm nút trên dòng sang đúng tab', async () => {
    const c = await mount({
      '/admin/ops/health': {
        body: {
          ...HEALTH,
          problems: [{ key: 'pancake.stuck', message: '1 đơn quá 30 phút chưa lên Pancake' }],
          cronJobs: [{ job: 'ops.daily-digest', lastOutcome: 'THREW', lastError: 'SMTP timeout', lastErrorAt: HEALTH.generatedAt, lastFinishedAt: HEALTH.generatedAt, lastStartedAt: HEALTH.generatedAt, lastSuccessAt: null, consecutiveFailures: 3, lastErrorCount: 0 }],
        },
      },
    });
    const rows = [...c.querySelectorAll('[data-health-line]')];
    expect(rows.map((r) => r.getAttribute('data-health-line'))).toEqual(['pancake.stuck', 'cron.ops.daily-digest']);
    expect(c.textContent).not.toContain('bình thường');
    expect(rows[1]!.textContent).toContain('SMTP timeout');
    await click(rows[1]!.querySelector('button')!);
    expect(window.location.hash).toBe('#viec-tu-chay');
    expect(c.querySelector('[data-testid="cron-cards"]')).not.toBeNull();
  });

  it('dòng sự cố bỏ nhãn [Cảnh báo] và câu chỉ về chính màn này, giữ chỗ xử lý ở màn khác', async () => {
    const c = await mount({
      '/admin/ops/health': {
        body: {
          ...HEALTH,
          problems: [
            { key: 'pancake.catalog', message: '[Cảnh báo] Đồng bộ danh mục Pancake lỗi · 502 · Admin › Sức khoẻ hệ thống' },
            { key: 'pancake.attention', message: '[Cảnh báo] 2 đơn cần xử lý · Admin › Đơn hàng › Cần xử lý Pancake' },
          ],
        },
      },
    });
    const texts = [...c.querySelectorAll('[data-health-line] span span:first-child')].map((e) => e.textContent);
    expect(texts).toEqual(['Đồng bộ danh mục Pancake lỗi · 502', '2 đơn cần xử lý · Admin › Đơn hàng › Cần xử lý Pancake']);
  });

  it('khối không đọc được dữ liệu hiện là dòng lỗi, không báo bình thường', async () => {
    const c = await mount({
      '/admin/partner-b2c/failed-orders': { status: 500, body: { message: 'lỗi' } },
      '/admin/mss/order-events': { status: 500, body: { message: 'lỗi' } },
      '/admin/mss/catalog': { status: 500, body: { message: 'lỗi' } },
      '/admin/ops/health': { body: { ...HEALTH, mss: null } },
    });
    expect(c.textContent).not.toContain('bình thường');
    for (const text of ['Không đọc được đơn ERP bị từ chối', 'Không đọc được tin đơn qua MSS', 'Không đọc được nội dung từ MSS', 'Không đọc được kết nối MSS']) {
      expect(c.textContent).toContain(text);
    }
  });

  it('đơn ERP bị từ chối thành một dòng việc', async () => {
    const c = await mount({ '/admin/partner-b2c/failed-orders': { body: { orders: [{ externalRef: 'TB-1', kind: 'tao', reason: 'timeout', attempts: 1, failedAt: null }] } } });
    expect(c.textContent).toContain('1 đơn ERP bị từ chối');
    await click(byText(c, 'button', 'Xem đơn')!);
    expect(window.location.hash).toBe('#don-dang-ket');
    expect(c.textContent).toContain('TB-1');
  });

  it('MSS hỏng mà chưa tới ngưỡng vẫn thành dòng: biến sai dạng, cờ chưa hiệu lực, mất Redis, kéo dở dang, đẩy lỗi', async () => {
    const c = await mount({
      '/admin/ops/health': {
        body: {
          ...HEALTH,
          mss: {
            configured: false,
            env: { MSS_BASE_URL: 'invalid', MSS_KEY_ID: 'ok', MSS_OUTBOUND_SECRET: 'ok', MSS_INBOUND_SECRET: 'ok', MSS_INBOUND_SECRET_PREV: 'missing' },
            flags: [{ flag: 'orderEvents', key: 'mss.order_events', enabled: true, capability: 'order_events', capabilityPublished: false, effective: false }],
            health: null,
            circuit: { state: 'closed', sharedStore: 'unavailable' },
          },
        },
      },
      '/admin/mss/catalog': { body: { ...CATALOG, enabled: true, effective: true, lastStatus: 'partial', lastError: 'trang 3 trả 502', push: { at: HEALTH.generatedAt, status: 'failed', error: 'tồn sai dạng', stats: null } } },
    });
    const ids = [...c.querySelectorAll('[data-health-line]')].map((r) => r.getAttribute('data-health-line'));
    expect(ids).toEqual(['mss.env', 'mss.flags', 'mss.redis', 'mss.catalog', 'mss.push']);
  });

  it('sổ việc tự chạy trống (API nuốt lỗi đọc) không được coi là bình thường', async () => {
    const c = await mount({ '/admin/ops/health': { body: { ...HEALTH, cronJobs: [] } } });
    expect(c.textContent).not.toContain('bình thường');
    expect(c.querySelector('[data-health-line="cron.read"]')).not.toBeNull();
  });

  it('đơn cần sửa mà chưa kẹt: tab đơn không nói "không có đơn", có lối sang danh sách đơn', async () => {
    const c = await mount({ '/admin/ops/health': { body: { ...HEALTH, pancake: { ...HEALTH.pancake, pushErrors: { transient: 0, data: 1, rejected: 0, config: 0 } } } } });
    await click(byText(c, 'button', 'Xem đơn')!);
    expect(c.textContent).not.toContain('Không có đơn hay tin báo nào đang kẹt');
    expect(c.querySelector('a[href="/admin?tab=orders&pancake=unsynced"]')).not.toBeNull();
  });

  it('có đơn ERP bị từ chối thì tab đơn không nói "không có đơn"', async () => {
    const c = await mount({ '/admin/partner-b2c/failed-orders': { body: { orders: [{ externalRef: 'TB-1', kind: 'tao', reason: 'timeout', attempts: 1, failedAt: null }] } } }, { partnerFailedFirst: true });
    expect(c.textContent).not.toContain('Không có đơn hay tin báo nào đang kẹt');
  });

  it('bấm lại mục Sức khoẻ hệ thống trên menu không làm mất tab sau dấu #; sang mục khác thì bỏ', () => {
    window.history.replaceState(null, '', '/admin?tab=opsHealth#mo-ban');
    writeUrlState('opsHealth', '');
    expect(window.location.hash).toBe('#mo-ban');
    writeUrlState('users', '');
    expect(window.location.hash).toBe('');
  });

  it('chưa đọc được đơn ERP thì tab đơn không nói "không có đơn"', async () => {
    const c = await mount({ '/admin/partner-b2c/failed-orders': { status: 500, body: { message: 'lỗi' } } }, { partnerFailedFirst: true });
    expect(c.textContent).not.toContain('Không có đơn hay tin báo nào đang kẹt');
  });

  it('mở từ thẻ ở Hôm nay thì vào thẳng tab đơn', async () => {
    const c = await mount({}, { partnerFailedFirst: true });
    expect(c.querySelector('[aria-label="Đơn ERP bị từ chối"]')).not.toBeNull();
  });

  it('link #mo-ban mở bảng kiểm và dọn đơn thử; không phải quản trị viên thì không có tab đó', async () => {
    window.history.replaceState(null, '', '/admin?tab=opsHealth#mo-ban');
    const c = await mount();
    await flush();
    expect(c.textContent).toContain('bảng kiểm mở bán');
    expect(c.textContent).toContain('dọn đơn thử');
    const staff = await mount({}, { isAdmin: false });
    expect(tabNames(staff)).toEqual(['Cần xem', 'Kết nối', 'Việc tự chạy', 'Đơn cần xử lý']);
    expect(staff.textContent).not.toContain('bảng kiểm mở bán');
  });
});
