// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ExternalReviewImport } from './external-review-import';
import { answerConfirm, byText, click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';

// W189: admin nhập đánh giá sàn, thấy lý do bỏ qua, đối chiếu ảnh rồi nhập lại ĐÚNG dòng đó.

describe('ExternalReviewImport: gian chưa từng nhập', () => {
  it('hỏi trước khi ghi: không đồng ý thì thôi, đồng ý thì gửi lại kèm xác nhận', async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        bodies.push(body);
        const data = body.confirmNewShop ? { created: 1, updated: 0, skipped: [] } : { created: 0, updated: 0, skipped: [], newShops: [{ source: 'SHOPEE', shopName: 'Tubu' }] };
        return new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }),
    );
    const c = mount();
    await submit(c, [item('1')]);
    answerConfirm(false);
    await flush();
    expect(bodies).toHaveLength(1);
    expect(c.textContent).toContain('Chưa ghi dòng nào');
    click(byText(c, 'button', 'Nhập đánh giá'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(bodies.at(-1)).toMatchObject({ confirmNewShop: true });
    expect(c.textContent).toContain('Đã tạo 1');
  });
});

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const item = (id: string, over: Record<string, unknown> = {}) => ({
  productSlug: 'giat-bac-ha',
  source: 'SHOPEE',
  sourceShopName: 'Tubu',
  externalReviewId: id,
  externalAuthorName: 'a***b',
  rating: 5,
  comment: 'Thơm',
  images: ['https://down-vn.img.susercontent.com/a.jpg'],
  ...over,
});
const MULTI = 'Tin trên sàn gộp nhiều loại hàng (Lau sàn): ảnh có thể không phải của "Giặt". Đối chiếu ảnh rồi gửi lại.';

function server(reply: (items: Record<string, unknown>[]) => unknown) {
  const posts: Record<string, unknown>[][] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { items: Record<string, unknown>[] };
      posts.push(body.items);
      return new Response(JSON.stringify(reply(body.items)), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }),
  );
  return posts;
}
const mount = () => {
  const r = render(<ExternalReviewImport />);
  mounted.push(r);
  return r.container;
};
async function submit(c: HTMLElement, items: unknown) {
  typeInto(c.querySelector('textarea'), typeof items === 'string' ? items : JSON.stringify(items));
  click(byText(c, 'button', 'Nhập đánh giá'));
  await flush();
}

describe('ExternalReviewImport', () => {
  it('JSON hỏng: báo lỗi, không gọi máy chủ', async () => {
    const posts = server(() => ({}));
    const c = mount();
    await submit(c, '{oops');
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('JSON');
    expect(posts).toHaveLength(0);
  });

  it('hiện số tạo/cập nhật và dòng bị bỏ qua kèm lý do; chỉ dòng bị chặn vì ảnh mới có nút đối chiếu', async () => {
    server(() => ({
      created: 1,
      updated: 0,
      productsRecomputed: 1,
      skipped: [
        { index: 1, externalReviewId: 'b', reason: MULTI },
        { index: 2, externalReviewId: 'c', reason: 'Không có sản phẩm "x".' },
      ],
    }));
    const c = mount();
    await submit(c, [item('a'), item('b'), item('c', { productSlug: 'x' })]);
    expect(c.textContent).toContain('Đã tạo 1 đánh giá, cập nhật 0');
    const list = c.querySelector('[data-testid="import-skipped"]')!;
    expect(list.textContent).toContain('gộp nhiều loại hàng');
    expect(list.textContent).toContain('Không có sản phẩm "x"');
    expect(list.querySelectorAll('button[aria-label^="Đã đối chiếu ảnh"]')).toHaveLength(1);
    expect(list.querySelector('button[aria-label="Đã đối chiếu ảnh, nhập lại dòng 2"]')).not.toBeNull();
  });

  it('đối chiếu xong: gửi lại MỘT dòng với confirmProductMatch=true, dòng đó rời danh sách, tổng cộng dồn', async () => {
    const posts = server((items) =>
      items.length > 1 ? { created: 1, updated: 0, productsRecomputed: 1, skipped: [{ index: 1, externalReviewId: 'b', reason: MULTI }] } : { created: 1, updated: 0, productsRecomputed: 1, skipped: [] },
    );
    const c = mount();
    await submit(c, [item('a'), item('b')]);
    expect(posts[0]!.every((i) => i.confirmProductMatch === undefined)).toBe(true);
    click(c.querySelector('button[aria-label="Đã đối chiếu ảnh, nhập lại dòng 2"]'));
    answerConfirm(true);
    await flush();
    expect(posts).toHaveLength(2);
    expect(posts[1]).toHaveLength(1);
    expect(posts[1]![0]).toMatchObject({ externalReviewId: 'b', confirmProductMatch: true });
    expect(c.querySelector('[data-testid="import-skipped"]')).toBeNull();
    expect(c.textContent).toContain('Đã tạo 2 đánh giá');
  });

  it('bấm Chưa ở hộp xác nhận thì không gửi gì', async () => {
    const posts = server(() => ({ created: 0, updated: 0, productsRecomputed: 0, skipped: [{ index: 0, externalReviewId: 'a', reason: MULTI }] }));
    const c = mount();
    await submit(c, [item('a')]);
    click(c.querySelector('button[aria-label^="Đã đối chiếu ảnh"]'));
    answerConfirm(false);
    await flush();
    expect(posts).toHaveLength(1);
    expect(c.querySelector('[data-testid="import-skipped"]')).not.toBeNull();
  });

  it('gửi lại vẫn bị chặn vì lý do khác: giữ dòng, đổi lý do, bỏ nút', async () => {
    server((items) => ({
      created: 0,
      updated: 0,
      productsRecomputed: 0,
      skipped: [{ index: 0, externalReviewId: String(items[0]!.externalReviewId), reason: items[0]!.confirmProductMatch ? 'Trùng mã đánh giá với một dòng trước trong cùng lần nhập.' : MULTI }],
    }));
    const c = mount();
    await submit(c, [item('a')]);
    click(c.querySelector('button[aria-label^="Đã đối chiếu ảnh"]'));
    answerConfirm(true);
    await flush();
    const list = c.querySelector('[data-testid="import-skipped"]')!;
    expect(list.textContent).toContain('Trùng mã đánh giá');
    expect(list.querySelector('button[aria-label^="Đã đối chiếu ảnh"]')).toBeNull();
  });

  it('Tải CSV dòng bỏ qua tạo tệp', async () => {
    server(() => ({ created: 0, updated: 0, productsRecomputed: 0, skipped: [{ index: 0, externalReviewId: 'a', reason: MULTI }] }));
    const create = vi.fn(() => 'blob:x');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() }));
    const c = mount();
    await submit(c, [item('a')]);
    click(byText(c, 'button', 'Tải CSV'));
    expect(create).toHaveBeenCalledTimes(1);
  });
});
