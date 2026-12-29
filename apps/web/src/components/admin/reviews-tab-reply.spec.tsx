// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ReviewsTab } from './reviews-tab';
import { answerConfirm, byText, click, flush, pickRowMenu, render, typeInto, type Rendered } from '@/test-utils/dom';

// W208: quản trị trả lời đánh giá khách viết trong app (hàng chờ "Chưa trả lời", hộp nhập, gỡ trả lời).

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const row = (over: Record<string, unknown> = {}) => ({
  id: 'r1', rating: 5, comment: 'Thơm mùi sả', images: [], videoUrl: null, isVisible: true, isVerified: true, createdAt: '2026-12-01T03:00:00.000Z', source: 'APP',
  shopReplyText: null, shopReplyAt: null, user: { id: 'u1', fullName: 'Lan', phone: null }, product: { id: 'p1', name: 'Nước giặt', slug: 'giat' }, removedImages: [], ...over,
});
type Call = { url: string; method: string; body?: unknown };
function server(rows: () => unknown[], write?: (call: Call) => { status?: number; body: unknown }) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      // Thẻ phễu đánh giá của release #6 (W206) cũng gọi API: trả { enabled: false } (thẻ tự ẩn) và KHÔNG ghi vào `calls`, như các spec khác của tab này.
      if (url.includes('/admin/reports/review-funnel')) return new Response(JSON.stringify({ enabled: false }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      const method = init?.method ?? 'GET';
      const call: Call = { url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined };
      calls.push(call);
      if (method !== 'GET') {
        const r = write?.(call) ?? { body: { removed: true, text: 'x', at: '2026-12-04T00:00:00Z', author: 'Tubu Tree' } };
        return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'Content-Type': 'application/json' } });
      }
      const data = rows();
      return new Response(JSON.stringify({ data, meta: { page: 1, limit: 20, total: data.length } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }),
  );
  return calls;
}
const mount = async () => {
  const r = render(<ReviewsTab />);
  mounted.push(r);
  await flush(6);
  return r.container;
};

describe('ReviewsTab: trả lời của shop (W208)', () => {
  it('đánh giá trong app đang hiện: có nút "Trả lời"; bấm mở hộp nhập, "Đăng" gửi PUT /reviews/:id/shop-reply với chữ đã nhập', async () => {
    const calls = server(() => [row()]);
    const c = await mount();
    click(byText(c, 'button', 'Trả lời'));
    const box = c.querySelector<HTMLTextAreaElement>('textarea[id^="reply-"]')!;
    expect(byText(c, 'button', 'Đăng')!.hasAttribute('disabled')).toBe(true); // chữ trống
    typeInto(box, 'Cảm ơn bạn đã tin dùng ạ');
    click(byText(c, 'button', 'Đăng'));
    await flush(4);
    const put = calls.find((x) => x.method === 'PUT')!;
    expect(put.url).toContain('/reviews/r1/shop-reply');
    expect(put.body).toEqual({ text: 'Cảm ơn bạn đã tin dùng ạ' });
    expect(c.textContent).toContain('Đã đăng câu trả lời. Khách nhận một thông báo trong app.');
  });

  it('đã có câu trả lời: hiện câu trả lời dưới tên Tubu Tree, nút "Sửa trả lời", "Gỡ trả lời" nằm trong menu; sửa điền sẵn chữ cũ', async () => {
    server(() => [row({ shopReplyText: 'Chữ cũ', shopReplyAt: '2026-12-02T03:00:00.000Z' })]);
    const c = await mount();
    expect(c.querySelector('[data-testid="review-reply"]')!.textContent).toContain('Tubu Tree · 10:00 02/12/2026: Chữ cũ');
    expect(byText(c, 'button', 'Trả lời')).toBeNull();
    click(c.querySelector('button[aria-haspopup="menu"]'));
    expect(byText(document.body, '[role="menuitem"]', 'Gỡ trả lời')).not.toBeNull();
    click(c.querySelector('button[aria-haspopup="menu"]'));
    click(byText(c, 'button', 'Sửa trả lời'));
    expect(c.querySelector<HTMLTextAreaElement>('textarea[id^="reply-"]')!.value).toBe('Chữ cũ');
    expect(c.textContent).toContain('5 / 1.000'.replace('5', '6'));
  });

  it('"Gỡ trả lời" có hộp xác nhận rồi gửi DELETE; không xác nhận thì không gửi', async () => {
    const calls = server(() => [row({ shopReplyText: 'Chữ cũ', shopReplyAt: '2026-12-02T03:00:00.000Z' })]);
    const c = await mount();
    pickRowMenu(c, 'Gỡ trả lời');
    await answerConfirm(false);
    await flush(2);
    expect(calls.some((x) => x.method === 'DELETE')).toBe(false);
    pickRowMenu(c, 'Gỡ trả lời');
    await answerConfirm(true);
    await flush(4);
    expect(calls.find((x) => x.method === 'DELETE')!.url).toContain('/reviews/r1/shop-reply');
    expect(c.textContent).toContain('Đã gỡ câu trả lời.');
  });

  it('đánh giá sàn, đang ẩn hay đang chờ duyệt: không có nút Trả lời', async () => {
    server(() => [row({ id: 'm', source: 'SHOPEE' }), row({ id: 'h', isVisible: false }), row({ id: 'p', isVisible: false, awaitingApproval: true })]);
    const c = await mount();
    expect(c.querySelectorAll('article')).toHaveLength(3);
    expect(Array.from(c.querySelectorAll('button')).filter((b) => b.textContent === 'Trả lời')).toHaveLength(0);
    expect(c.querySelector('textarea')).toBeNull();
    expect(byText(c.querySelectorAll('article')[1]!, 'button', 'Hiện lại')).not.toBeNull();
  });

  it('chip "Chưa trả lời" gửi reply=none và về trang 1', async () => {
    const calls = server(() => [row()]);
    const c = await mount();
    click(byText(c, 'button', 'Chưa trả lời'));
    await flush(4);
    const lists = calls.filter((x) => x.method === 'GET');
    expect(new URL(lists[lists.length - 1]!.url, 'http://x').searchParams.get('reply')).toBe('none');
    expect(byText(c, 'button', 'Chưa trả lời')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('cờ tắt (API trả 404): báo cách bật cờ, hộp nhập vẫn mở để không mất chữ', async () => {
    server(() => [row()], () => ({ status: 404, body: { message: 'Not Found' } }));
    const c = await mount();
    click(byText(c, 'button', 'Trả lời'));
    typeInto(c.querySelector('textarea[id^="reply-"]'), 'Chữ dài đã soạn');
    click(byText(c, 'button', 'Đăng'));
    await flush(4);
    expect(c.querySelector('[role="alert"]')!.textContent).toContain('Trả lời đánh giá đang tắt. Bật ở Cấu hình → Bật/tắt');
    expect(c.querySelector<HTMLTextAreaElement>('textarea[id^="reply-"]')!.value).toBe('Chữ dài đã soạn');
  });

  it('lỗi 400 của máy chủ (vd có đường dẫn) hiện đúng lời máy chủ', async () => {
    server(() => [row()], () => ({ status: 400, body: { message: 'Chưa hỗ trợ đường dẫn trong phản hồi.' } }));
    const c = await mount();
    click(byText(c, 'button', 'Trả lời'));
    typeInto(c.querySelector('textarea[id^="reply-"]'), 'xem abc.com');
    click(byText(c, 'button', 'Đăng'));
    await flush(4);
    expect(c.querySelector('[role="alert"]')!.textContent).toContain('Chưa hỗ trợ đường dẫn trong phản hồi.');
  });
});
