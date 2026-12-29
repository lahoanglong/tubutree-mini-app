// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ReviewsTab } from './reviews-tab';
import { bulkReplyResultText } from './review-bulk-reply';
import { answerConfirm, byText, click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';

// W225: trả lời hàng loạt trên hàng chờ "Chưa trả lời" (cờ hàng loạt do máy chủ báo qua `bulkReplyEnabled`).

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const row = (id: string, name = 'Lan') => ({
  id, rating: 5, comment: `Nhận xét ${id}`, images: [], videoUrl: null, isVisible: true, isVerified: true, createdAt: '2026-12-01T03:00:00.000Z', source: 'APP',
  shopReplyText: null, shopReplyAt: null, user: { id: `u-${id}`, fullName: name, phone: null }, product: { id: 'p1', name: 'Nước giặt', slug: 'giat' }, removedImages: [],
});
type Call = { url: string; method: string; body?: unknown };
function server(opts: { bulkFlag?: boolean; write?: (c: Call) => { status?: number; body: unknown } } = {}) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const call: Call = { url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined };
      calls.push(call);
      const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (method !== 'GET') {
        const r = opts.write?.(call) ?? { body: { replied: ['r1', 'r2'], skipped: [] } };
        return json(r.status ?? 200, r.body);
      }
      const data = [row('r1'), row('r2', 'Minh'), row('r3', 'Hoa')];
      const unanswered = url.includes('reply=none');
      return json(200, { data, meta: { page: 1, limit: 20, total: data.length }, ...(unanswered ? { bulkReplyEnabled: opts.bulkFlag === true } : {}) });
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
const openQueue = async (c: HTMLElement) => {
  click(byText(c, 'button', 'Chưa trả lời'));
  await flush(6);
};
const boxes = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLInputElement>('input[type="checkbox"][aria-label]'));

describe('ReviewsTab: trả lời hàng loạt (W225)', () => {
  it('cờ hàng loạt tắt: lọc "Chưa trả lời" không có ô chọn, không có thanh hàng loạt', async () => {
    server({ bulkFlag: false });
    const c = await mount();
    await openQueue(c);
    expect(boxes(c)).toHaveLength(0);
    expect(c.querySelector('[data-testid="review-bulk-reply"]')).toBeNull();
    expect(byText(c, 'button', 'Trả lời đã chọn')).toBeNull();
  });

  it('cờ bật nhưng chưa lọc "Chưa trả lời": không có ô chọn (danh sách chung không đổi)', async () => {
    server({ bulkFlag: true });
    const c = await mount();
    expect(boxes(c)).toHaveLength(0);
  });

  it('cờ bật + "Chưa trả lời": chọn 2 dòng, viết câu, hỏi lại rồi POST đúng mã và chữ; báo kết quả và bỏ chọn', async () => {
    const calls = server({ bulkFlag: true, write: () => ({ body: { replied: ['r1', 'r2'], skipped: [{ id: 'r3', reason: 'already' }] } }) });
    const c = await mount();
    await openQueue(c);
    expect(byText(c, 'button', 'Trả lời đã chọn')!.hasAttribute('disabled')).toBe(true); // chưa chọn dòng nào
    click(c.querySelector('input[aria-label="Chọn đánh giá của Lan để trả lời hàng loạt"]'));
    click(c.querySelector('input[aria-label="Chọn đánh giá của Minh để trả lời hàng loạt"]'));
    expect(c.textContent).toContain('Đã chọn 2');
    click(byText(c, 'button', 'Trả lời đã chọn'));
    expect(byText(c, 'button', 'Đăng')!.hasAttribute('disabled')).toBe(true); // chữ trống
    typeInto(c.querySelector<HTMLTextAreaElement>('#bulk-reply-text'), 'Cảm ơn bạn đã tin dùng Tubu ạ');
    click(byText(c, 'button', 'Đăng'));
    await answerConfirm(false);
    await flush(2);
    expect(calls.some((x) => x.method === 'POST')).toBe(false); // "Xem lại": chưa gửi gì
    click(byText(c, 'button', 'Đăng'));
    await answerConfirm(true);
    await flush(5);
    const post = calls.find((x) => x.method === 'POST')!;
    expect(post.url).toContain('/reviews/shop-reply/bulk');
    expect(post.body).toEqual({ ids: ['r1', 'r2'], text: 'Cảm ơn bạn đã tin dùng Tubu ạ' });
    expect(c.textContent).toContain('Đã trả lời 2 đánh giá. Khách có tài khoản nhận thông báo trong app (mỗi đánh giá một tin, đánh giá từng được báo thì không báo lại). Bỏ qua: 1 đã có câu trả lời.');
    expect(c.textContent).toContain('Đã chọn 0');
  });

  it('"Chọn cả trang" chọn mọi dòng rồi bỏ chọn lại', async () => {
    server({ bulkFlag: true });
    const c = await mount();
    await openQueue(c);
    click(byText(c, 'label', 'Chọn cả trang (3)')!.querySelector('input'));
    expect(c.textContent).toContain('Đã chọn 3');
    click(byText(c, 'label', 'Chọn cả trang (3)')!.querySelector('input'));
    expect(c.textContent).toContain('Đã chọn 0');
  });

  it('đổi bộ lọc thì bỏ chọn', async () => {
    server({ bulkFlag: true });
    const c = await mount();
    await openQueue(c);
    click(c.querySelector('input[aria-label="Chọn đánh giá của Lan để trả lời hàng loạt"]'));
    expect(c.textContent).toContain('Đã chọn 1');
    click(byText(c, 'button', 'Chưa trả lời')); // tắt lọc
    await flush(4);
    click(byText(c, 'button', 'Chưa trả lời')); // bật lại
    await flush(6);
    expect(c.textContent).toContain('Đã chọn 0');
  });

  it('máy chủ trả 404 (cờ vừa tắt): báo cách bật, không báo thành công', async () => {
    server({ bulkFlag: true, write: () => ({ status: 404, body: { message: 'Not Found' } }) });
    const c = await mount();
    await openQueue(c);
    click(c.querySelector('input[aria-label="Chọn đánh giá của Lan để trả lời hàng loạt"]'));
    click(byText(c, 'button', 'Trả lời đã chọn'));
    typeInto(c.querySelector<HTMLTextAreaElement>('#bulk-reply-text'), 'Cảm ơn bạn');
    click(byText(c, 'button', 'Đăng'));
    await answerConfirm(true);
    await flush(5);
    expect(c.textContent).toContain('Trả lời hàng loạt đang tắt. Bật ở Cấu hình → Bật/tắt');
    expect(c.textContent).not.toContain('Đã trả lời');
  });
});

describe('bulkReplyResultText', () => {
  it('nêu số đã trả lời và từng nhóm bị bỏ qua, chỉ nhóm có', () => {
    expect(bulkReplyResultText({ replied: ['a'], skipped: [] })).toBe('Đã trả lời 1 đánh giá. Khách có tài khoản nhận thông báo trong app (mỗi đánh giá một tin, đánh giá từng được báo thì không báo lại).');
    expect(bulkReplyResultText({ replied: ['a'], skipped: [{ id: 'b', reason: 'unavailable' }, { id: 'c', reason: 'error' }, { id: 'd', reason: 'error' }] })).toBe(
      'Đã trả lời 1 đánh giá. Khách có tài khoản nhận thông báo trong app (mỗi đánh giá một tin, đánh giá từng được báo thì không báo lại). Bỏ qua: 1 không còn trả lời được (đã ẩn hoặc không còn); 2 lỗi, bấm trả lời lại sau.',
    );
    expect(bulkReplyResultText({ replied: [], skipped: [{ id: 'b', reason: 'already' }] })).toBe('Chưa trả lời đánh giá nào. Bỏ qua: 1 đã có câu trả lời.');
  });
});

describe('ReviewsTab: trần 20 của "Chọn cả trang" (W225)', () => {
  it('trang có 25 dòng: chọn cả trang chỉ chọn 20 (bằng trần của API), không đẩy lên 400', async () => {
    const big = Array.from({ length: 25 }, (_, i) => row(`x${i}`, `Khách ${i}`));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => new Response(JSON.stringify({ data: big, meta: { page: 1, limit: 25, total: 25 }, ...(url.includes('reply=none') ? { bulkReplyEnabled: true } : {}) }), { status: 200, headers: { 'Content-Type': 'application/json' } })),
    );
    const c = await mount();
    await openQueue(c);
    click(byText(c, 'label', 'Chọn cả trang (20)')!.querySelector('input'));
    expect(c.textContent).toContain('Đã chọn 20');
  });
});
