// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '@/lib/query-client';
import { OPS_INBOX_QUERY_KEY } from '@/lib/admin-client';
import { click, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import AdminPage from './page';

/** CSKH không vào được Kế hoạch nhập hàng nên khối "Hàng đã về, gọi báo khách" nằm ở Hôm nay. Trang thật, chỉ giả mạng và phiên đăng nhập. */
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'nv-1', role: 'STAFF' }, status: 'authenticated', initialized: true }),
  useViewerRole: () => 'STAFF',
}));

let mounted: Rendered[] = [];
beforeEach(() => window.history.replaceState(null, '', '/admin'));
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const READY = { rows: [{ variationId: 'var-VE', productName: 'Nước giặt sinh học', variationName: '1L', sku: 'VE', count: 1 }] };
const WAITERS = { variationId: 'var-VE', total: 1, items: [{ id: 'w1', phoneMasked: '091****111', createdAt: '2026-12-20T03:00:00.000Z' }], nextCursor: null };

async function mount(staffPermissions: string[], inboxFails = false) {
  const api = mockFetch({
    '/admin/ops/access': { body: { role: 'STAFF', staffPermissions } },
    '/admin/ops/inbox': () => (inboxFails ? { status: 400, body: { message: 'lỗi' } } : { body: { generatedAt: '2026-12-25T03:00:00.000Z', items: [] } }),
    '/guest-waiters/w1/contacted': { body: { contactedBy: 'me' } },
    'guest-waiters?variationId=var-VE': { body: WAITERS },
    '/admin/restock-planner/guest-ready': { body: READY },
  });
  // Giữ lượt tải hộp việc treo tới khi mở cổng: trả lời ngay thì trạng thái đang chờ không kịp vẽ.
  let gate: Promise<void> | null = null;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (gate && url.includes('/admin/ops/inbox')) await gate;
      return api.fn(url, init);
    }),
  );
  const client = createQueryClient();
  const r = render(<AdminPage />, client);
  mounted.push(r);
  await flush(12);
  const plannerCalls = () => api.calls.map((x) => x.url).filter((u) => u.includes('/admin/restock-planner'));
  const pollInbox = async (fails: boolean) => {
    inboxFails = fails;
    let open = () => {};
    gate = new Promise((r) => (open = r));
    void client.refetchQueries({ queryKey: OPS_INBOX_QUERY_KEY });
    await flush(4);
    open();
    await flush(12);
  };
  return { c: r.container, plannerCalls, pollInbox };
}

describe('Hôm nay: khối "Hàng đã về, gọi báo khách" của CSKH', () => {
  it('CSKH thấy khối ngay dưới tiêu đề, không gọi bảng kế hoạch nhập hàng', async () => {
    const { c, plannerCalls } = await mount(['CSKH']);
    const box = c.querySelector('[data-guest-ready]');
    expect(box?.textContent).toContain('Hàng đã về, gọi báo khách');
    expect(box?.textContent).toContain('Nước giặt sinh học');
    expect(plannerCalls()).toHaveLength(1);
    expect(plannerCalls()[0]).toMatch(/\/guest-ready$/);
    const heads = [...c.querySelectorAll('h2, h3')].map((h) => h.textContent);
    expect(heads.slice(0, 3)).toEqual(['Hôm nay', 'Hàng đã về, gọi báo khách', 'Việc đang chờ']);
  });

  it.each([['KHO'], ['MARKETING'], ['KE_TOAN']])('%s: không có khối và không gọi API', async (perm) => {
    const { c, plannerCalls } = await mount([perm]);
    expect(c.textContent).toContain('Việc đang chờ');
    expect(c.querySelector('[data-guest-ready]')).toBeNull();
    expect(plannerCalls()).toEqual([]);
  });

  it.each([
    ['lượt đầu tải được', false],
    ['lượt đầu đã lỗi', true],
  ])('hộp việc tự làm mới mỗi phút, lỗi rồi lại được, %s: dòng vừa báo còn nút Hoàn tác', async (_name, failsAtFirst) => {
    const { c, pollInbox } = await mount(['CSKH'], failsAtFirst);
    const btn = (label: string) => [...c.querySelectorAll<HTMLButtonElement>('[data-guest-ready] button')].find((b) => b.textContent === label);
    click(btn('1 khách để lại số') ?? null);
    await flush(8);
    click(btn('Đã báo khách') ?? null);
    await flush(8);
    expect(btn('Hoàn tác')).toBeDefined();
    await pollInbox(true);
    expect(c.textContent).toContain('Không tải được danh sách việc cần xử lý.');
    expect(btn('Hoàn tác')).toBeDefined();
    await pollInbox(false);
    expect(c.textContent).toContain('Việc đang chờ');
    expect(btn('Hoàn tác')).toBeDefined();
  });
});
