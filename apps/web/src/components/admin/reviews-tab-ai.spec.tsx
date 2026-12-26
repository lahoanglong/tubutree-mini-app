// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ReviewsTab } from './reviews-tab';
import { click, flush, pickRowMenu, render, selectValue, type Rendered } from '@/test-utils/dom';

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

describe('ReviewsTab: nhãn AI trên hàng chờ nghi ngờ (TB-79)', () => {
  const ai = (over: Record<string, unknown> = {}) => ({ index: 1, aiVerdict: 'UNSUITABLE', aiReason: 'không phải sản phẩm', decision: null, ...over });

  const menuLabels = (c: Element) => {
    const trigger = c.querySelector('button[aria-haspopup="menu"]');
    click(trigger);
    const labels = Array.from(document.body.querySelectorAll('[role="menuitem"]'), (b) => b.textContent ?? '');
    click(trigger);
    return labels;
  };
  const labelsOf = (c: Element, prefix: string) => menuLabels(c).filter((l) => l.startsWith(prefix));

  it('cờ tắt (không có khoá aiImages): không mục lọc AI, không mục Giữ ảnh, không dòng nhãn', async () => {
    server(() => [row()]);
    const c = await mount();
    expect(c.textContent).not.toContain('Nghi sai (chữ + AI)');
    expect(labelsOf(c, 'Giữ ảnh')).toEqual([]);
    expect(c.querySelector('[data-testid="review-ai-note"]')).toBeNull();
  });

  it('cờ bật: hiện chip AI, dòng nhãn kèm lý do, nút Giữ ảnh chỉ ở ảnh có nhãn chưa quyết', async () => {
    server(() => [row({ aiImages: [ai()] })]);
    const c = await mount();
    expect(c.textContent).toContain('Nghi sai (chữ + AI)');
    const note = c.querySelector('[data-testid="review-ai-note"]')!;
    expect(note.textContent).toContain('Ảnh 2: AI thấy không phù hợp — không phải sản phẩm');
    expect(labelsOf(c, 'Giữ ảnh')).toEqual(['Giữ ảnh 2']);
    expect(labelsOf(c, 'Gỡ ảnh')).toHaveLength(2);
  });

  it('ảnh đã được người giữ: ghi "Đã giữ ảnh", không còn nút Giữ ảnh', async () => {
    server(() => [row({ aiImages: [ai({ decision: 'APPROVED' })] })]);
    const c = await mount();
    expect(c.querySelector('[data-testid="review-ai-note"]')!.textContent).toContain('Ảnh 2: Đã giữ ảnh');
    expect(labelsOf(c, 'Giữ ảnh')).toEqual([]);
  });

  it('AI thấy phù hợp: không đưa nút Giữ ảnh', async () => {
    server(() => [row({ aiImages: [ai({ aiVerdict: 'SUITABLE' })] })]);
    const c = await mount();
    expect(labelsOf(c, 'Giữ ảnh')).toEqual([]);
    expect(labelsOf(c, 'Gỡ ảnh')).toHaveLength(2);
  });

  it('bấm Giữ ảnh gửi đúng vị trí và dấu ảnh tới /admin/reviews/:id/images/keep, báo thành công', async () => {
    const calls = server(() => [row({ aiImages: [ai()] })]);
    const c = await mount();
    pickRowMenu(c, 'Giữ ảnh 2');
    await flush(6);
    const post = calls.find((x) => x.init?.method === 'POST')!;
    expect(post.url).toContain('/admin/reviews/r1/images/keep');
    expect(JSON.parse(String(post.init!.body))).toEqual({ index: 1, key: B });
    expect(c.textContent).toContain('Đã giữ ảnh');
  });

  it('mục lọc "Nghi sai (chữ + AI)" gửi match=suspect&ai=any; mục "AI: không phù hợp" gửi ai=unsuitable', async () => {
    const calls = server(() => [row({ aiImages: [ai()] })]);
    const c = await mount();
    const select = c.querySelector<HTMLSelectElement>('select[aria-label="Lọc đánh giá theo ảnh"]')!;
    expect(Array.from(select.options, (o) => o.textContent)).toContain('Nghi sai (chữ + AI)');
    selectValue(select, 'ai_any');
    await flush(6);
    expect(lastList(calls).get('match')).toBe('suspect');
    expect(lastList(calls).get('ai')).toBe('any');
    selectValue(select, 'ai_bad');
    await flush(6);
    expect(lastList(calls).get('ai')).toBe('unsuitable');
    expect(lastList(calls).get('match')).toBeNull();
  });
});
