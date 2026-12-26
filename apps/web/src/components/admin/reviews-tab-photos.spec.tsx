// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ReviewsTab } from './reviews-tab';
import { answerAsk, answerConfirm, click, confirmDialog, flush, pickRowMenu, render, selectValue, type Rendered } from '@/test-utils/dom';

// W111: gỡ/khôi phục từng ảnh của một đánh giá, lọc ảnh nghi sai, ảnh đã gỡ có nút khôi phục.

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const A = 'https://down-vn.img.susercontent.com/a.jpg';
const B = 'https://down-vn.img.susercontent.com/b.jpg';
const row = (over: Record<string, unknown> = {}) => ({
  id: 'r1',
  rating: 5,
  comment: 'Thơm mùi sả',
  images: [A, B],
  imageKeys: [A, B],
  videoUrl: null,
  isVisible: true,
  isVerified: false,
  createdAt: '2026-10-01T03:00:00.000Z',
  user: { id: '', fullName: 'a***b (Tubu)', phone: null },
  product: { id: 'p1', name: 'Nước giặt Bạc hà 100ml', slug: 'giat' },
  match: { level: 'multi', foreignOptions: ['Nước lau sàn Sả chanh', 'Vệ sinh bồn cầu'] },
  removedImages: [],
  ...over,
});

type Call = { url: string; init?: RequestInit };
function server(rows: () => unknown[], onPost?: (url: string, body: unknown) => { status?: number; body: unknown }) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (init?.method === 'POST') {
        const r = onPost?.(url, JSON.parse(String(init.body))) ?? { body: { ok: true } };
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
const lastList = (calls: Call[]) => new URL([...calls].reverse().find((c) => !c.init?.method || c.init.method === 'GET')!.url, 'http://x').searchParams;

const menuLabels = (article: Element) => {
  const trigger = article.querySelector('button[aria-haspopup="menu"]');
  if (!trigger) return [];
  click(trigger);
  const labels = Array.from(document.body.querySelectorAll('[role="menuitem"]'), (b) => b.textContent ?? '');
  click(trigger);
  return labels;
};
const removeLabels = (article: Element) => menuLabels(article).filter((l) => l.startsWith('Gỡ ảnh'));

describe('ReviewsTab: gỡ từng ảnh (W111)', () => {
  it('mỗi ảnh có mục Gỡ ảnh riêng trong menu; đánh giá nghi ngờ có dòng cảnh báo kèm các lựa chọn không liên quan', async () => {
    server(() => [row()]);
    const c = await mount();
    expect(removeLabels(c.querySelector('article')!)).toEqual(['Gỡ ảnh 1', 'Gỡ ảnh 2']);
    const note = c.querySelector('[data-testid="review-match-note"]')!;
    expect(note.textContent).toContain('tin gộp nhiều loại hàng');
    expect(note.textContent).toContain('Vệ sinh bồn cầu');
  });

  it('đánh giá "ok" không có dòng cảnh báo; API cũ không trả imageKeys thì ẩn nút gỡ', async () => {
    server(() => [row({ match: { level: 'ok', foreignOptions: [] } }), row({ id: 'r2', imageKeys: undefined, match: undefined })]);
    const c = await mount();
    expect(c.querySelector('[data-testid="review-match-note"]')).toBeNull();
    const [first, second] = c.querySelectorAll('article');
    expect(removeLabels(first!)).toHaveLength(2);
    expect(removeLabels(second!)).toHaveLength(0);
  });

  it('bấm Gỡ ảnh → hộp xác nhận có ô lý do; xác nhận gửi đúng vị trí + dấu + lý do tới /admin/reviews/:id/images/remove', async () => {
    const calls = server(() => [row()]);
    const c = await mount();
    pickRowMenu(c, 'Gỡ ảnh 2');
    await flush();
    expect(confirmDialog()!.textContent).toContain('Chữ, số sao và các ảnh khác giữ nguyên');
    answerAsk('ảnh của sản phẩm khác');
    await flush(6);
    const post = calls.find((x) => x.init?.method === 'POST')!;
    expect(post.url).toContain('/admin/reviews/r1/images/remove');
    expect(JSON.parse(String(post.init!.body))).toEqual({ index: 1, key: B, reason: 'ảnh của sản phẩm khác' });
    expect(c.textContent).toContain('Đã gỡ ảnh khỏi đánh giá');
  });

  it('huỷ hộp xác nhận thì không gửi gì; lý do để trống thì không gửi trường reason', async () => {
    const calls = server(() => [row()]);
    const c = await mount();
    pickRowMenu(c, 'Gỡ ảnh 1');
    await flush();
    answerConfirm(false);
    await flush();
    expect(calls.some((x) => x.init?.method === 'POST')).toBe(false);
    pickRowMenu(c, 'Gỡ ảnh 1');
    await flush();
    answerAsk('');
    await flush(6);
    const post = calls.find((x) => x.init?.method === 'POST')!;
    expect(JSON.parse(String(post.init!.body))).toEqual({ index: 0, key: A });
  });

  it('máy chủ trả 409 (ảnh vừa đổi): báo lỗi, không báo thành công', async () => {
    const calls = server(() => [row()], () => ({ status: 409, body: { message: 'Ảnh vừa được đổi. Hãy tải lại danh sách rồi thử lại.' } }));
    const c = await mount();
    pickRowMenu(c, 'Gỡ ảnh 1');
    await flush();
    answerAsk('');
    await flush(6);
    expect(c.querySelector('[role="alert"]')!.textContent).toContain('Ảnh vừa được đổi');
    expect(c.textContent).not.toContain('Đã gỡ ảnh khỏi đánh giá');
    // sau lỗi danh sách được tải lại (lấy dấu ảnh mới)
    expect(calls.filter((x) => x.init?.method !== 'POST').length).toBeGreaterThanOrEqual(2);
  });
});

describe('ReviewsTab: ảnh đã gỡ và khôi phục (W111)', () => {
  const removed = [
    { auditId: 'au1', at: '2026-12-03T10:00:00.000Z', reason: 'sai sản phẩm', preview: A },
    { auditId: 'au2', at: '2026-12-03T10:05:00.000Z', reason: null, preview: null },
  ];

  it('liệt kê ảnh đã gỡ (thumbnail chỉ khi có link https) và khôi phục bằng một nút, gửi đúng auditId', async () => {
    const calls = server(() => [row({ images: [], imageKeys: [], removedImages: removed })]);
    const c = await mount();
    const box = c.querySelector('[data-testid="review-removed"]')!;
    expect(box.textContent).toContain('Ảnh đã gỡ (2)');
    expect(box.textContent).toContain('sai sản phẩm');
    expect(box.textContent).toContain('Ảnh tải lên');
    expect(box.querySelectorAll('img')).toHaveLength(1);
    const buttons = box.querySelectorAll<HTMLButtonElement>('button');
    expect(buttons).toHaveLength(2);
    click(buttons[0]!);
    await flush(6);
    const post = calls.find((x) => x.init?.method === 'POST')!;
    expect(post.url).toContain('/admin/reviews/r1/images/restore');
    expect(JSON.parse(String(post.init!.body))).toEqual({ auditId: 'au1' });
    expect(c.textContent).toContain('Đã khôi phục ảnh.');
  });

  it('không có ảnh đã gỡ thì không có khối này; đánh giá hết ảnh không còn dòng cảnh báo', async () => {
    server(() => [row({ images: [], imageKeys: [] })]);
    const c = await mount();
    expect(c.querySelector('[data-testid="review-removed"]')).toBeNull();
    expect(c.querySelector('[data-testid="review-match-note"]')).toBeNull();
  });
});

describe('ReviewsTab: lọc theo ảnh (W111)', () => {
  it('ô lọc ảnh: "Ảnh nghi sai" gửi match=suspect, "Tin gộp nhiều loại" gửi match=multi, "Có ảnh đã gỡ" gửi removed=1, "Mọi ảnh" bỏ lọc', async () => {
    const calls = server(() => [row()]);
    const c = await mount();
    const select = c.querySelector<HTMLSelectElement>('select[aria-label="Lọc đánh giá theo ảnh"]')!;
    expect(Array.from(select.options, (o) => o.textContent)).toEqual(['Mọi ảnh', 'Ảnh nghi sai', 'Tin gộp nhiều loại', 'Có ảnh đã gỡ']);
    expect(lastList(calls).has('match')).toBe(false);
    selectValue(select, 'suspect');
    await flush(6);
    expect(lastList(calls).get('match')).toBe('suspect');
    selectValue(select, 'multi');
    await flush(6);
    expect(lastList(calls).get('match')).toBe('multi');
    selectValue(select, 'removed');
    await flush(6);
    expect(lastList(calls).get('removed')).toBe('1');
    expect(lastList(calls).has('match')).toBe(false);
    selectValue(select, '');
    await flush(6);
    expect(lastList(calls).has('match')).toBe(false);
    expect(lastList(calls).has('removed')).toBe(false);
  });
});
