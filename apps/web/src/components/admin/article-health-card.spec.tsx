// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';
import { newTestClient } from '@/test-utils/render-hook';
import { unnamedControls } from '@/test-utils/a11y';

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), edit: vi.fn() }));
vi.mock('./article-health-api', async (importOriginal) => ({ ...(await importOriginal<typeof import('./article-health-api')>()), fetchArticleHealth: mocks.fetch }));

import type { ArticleHealthRow } from './article-health-api';
import { ArticleHealthCard } from './article-health-card';

const row = (id: string, over: Partial<ArticleHealthRow> = {}): ArticleHealthRow => ({
  id,
  slug: id,
  title: `Bài ${id}`,
  ageDays: 120,
  unchangedDays: 120,
  milestone: 90,
  windowDays: 90,
  views: 1_200,
  productTaps: 30,
  addToCarts: 4,
  orders: 2,
  revenue: 350_000,
  google: { impressions: 5_000, clicks: 210 },
  verdict: 'KEEP',
  reasons: [{ code: 'HEALTHY', text: 'Đang ổn: 2 đơn.' }],
  ...over,
});
const LOW = row('sua', { verdict: 'REFRESH', reasons: [{ code: 'LOW_CTR', text: 'Google hiện 1.200 lần.' }, { code: 'NO_PRODUCT_TAP', text: 'Chưa ai bấm sản phẩm.' }] });

let mounted: Rendered | null = null;
const mount = async (items: ArticleHealthRow[], google = true) => {
  mocks.fetch.mockResolvedValue({ google, items });
  mounted = render(<ArticleHealthCard onEdit={mocks.edit} />, newTestClient());
  await flush();
  return mounted.container;
};
const titles = (c: HTMLElement) => [...c.querySelectorAll('[data-testid="article-health-list"] > li')].map((li) => li.querySelector('p')!.textContent);

beforeEach(() => {
  mocks.fetch.mockReset();
  mocks.edit.mockReset();
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('ArticleHealthCard (admin Sức khoẻ bài viết)', () => {
  it('mỗi bài có đề xuất, đủ các lý do, tuổi, kỳ đo và số liệu trong kỳ', async () => {
    const c = await mount([LOW]);
    const text = c.querySelector('[data-testid="article-health-list"]')!.textContent!;
    for (const want of ['Bài sua', 'Làm mới', 'Google hiện 1.200 lần.', 'Chưa ai bấm sản phẩm.', 'Đăng 120 ngày', 'mốc 90 ngày', 'Google hiện 5.000', 'bấm 210', 'Xem 1.200', 'Bấm sản phẩm 30', 'Thêm giỏ 4', 'Đơn 2', '350.000đ'])
      expect(text).toContain(want);
    expect(text).not.toContain('sửa');
  });

  it('nút Gợi ý tiêu đề chỉ có khi cờ bật và bài cần đổi tiêu đề', async () => {
    const quiet = row('it-xem', { verdict: 'REFRESH', reasons: [{ code: 'LOW_VIEWS', text: 'Nên đổi tiêu đề.' }] });
    expect((await mount([LOW, quiet])).querySelector('[aria-label^="Gợi ý tiêu đề"]')).toBeNull();
    mounted!.unmount();
    mocks.fetch.mockResolvedValue({ google: true, titleHelp: true, items: [row('giu'), LOW, quiet] });
    mounted = render(<ArticleHealthCard onEdit={mocks.edit} />, newTestClient());
    await flush();
    expect([...mounted.container.querySelectorAll('[aria-label^="Gợi ý tiêu đề"]')].map((b) => b.getAttribute('aria-label'))).toEqual(['Gợi ý tiêu đề cho Bài sua', 'Gợi ý tiêu đề cho Bài it-xem']);
  });

  it('bài đã sửa sau khi đăng thì nói lần sửa gần nhất', async () => {
    const c = await mount([row('x', { unchangedDays: 30, milestone: 28, windowDays: 28 })]);
    expect(c.textContent).toContain('Đăng 120 ngày · sửa 30 ngày trước · mốc 28 ngày');
  });

  it('việc cần làm đứng trước: gộp, làm mới, ẩn, giữ, chưa đủ dữ liệu', async () => {
    const c = await mount([row('giu'), row('moi', { verdict: 'NOT_ENOUGH_DATA' }), row('an', { verdict: 'HIDE' }), LOW, row('gop', { verdict: 'MERGE' })]);
    expect(titles(c)).toEqual(['Bài gop', 'Bài sua', 'Bài an', 'Bài giu', 'Bài moi']);
  });

  it('lọc theo đề xuất, nút lọc kèm số bài; loại không có bài nào thì không hiện nút', async () => {
    const c = await mount([row('giu'), LOW]);
    expect(byText(c, 'button', 'Gộp')).toBeNull();
    click(byText(c, 'button', 'Làm mới (1)'));
    await flush();
    expect(titles(c)).toEqual(['Bài sua']);
    click(byText(c, 'button', 'Tất cả (2)'));
    await flush();
    expect(titles(c)).toHaveLength(2);
  });

  it('đang lọc mà loại đó hết bài sau khi tải lại thì về Tất cả, không để danh sách trống', async () => {
    mocks.fetch.mockResolvedValueOnce({ google: true, items: [row('giu'), LOW] });
    const client = newTestClient();
    mounted = render(<ArticleHealthCard onEdit={mocks.edit} />, client);
    await flush();
    const c = mounted.container;
    click(byText(c, 'button', 'Làm mới (1)'));
    mocks.fetch.mockResolvedValue({ google: true, items: [row('giu'), row('sua')] });
    await client.invalidateQueries();
    await flush();
    expect(titles(c)).toHaveLength(2);
    expect(byText(c, 'button', 'Tất cả (2)')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('chưa tới mốc 28 ngày thì nói số liệu 28 ngày qua, không nêu mốc', async () => {
    const c = await mount([row('moi', { ageDays: 5, unchangedDays: 5, milestone: null, windowDays: 28, verdict: 'NOT_ENOUGH_DATA' })]);
    expect(c.textContent).toContain('Đăng 5 ngày · số liệu 28 ngày qua');
    expect(c.textContent).not.toContain('mốc');
  });

  it('thiếu dữ liệu Google thì nói rõ ở đầu bảng và ở từng bài; có thì không', async () => {
    let c = await mount([row('a', { google: null })], false);
    expect(c.querySelector('[role="status"]')!.textContent).toContain('Chưa có dữ liệu Google');
    expect(c.querySelector('[data-testid="article-health-list"]')!.textContent).toContain('Google: chưa có dữ liệu');
    mounted!.unmount();
    c = await mount([row('a')]);
    expect(c.textContent).not.toContain('Chưa có dữ liệu Google');
  });

  it('nút Sửa bài trả đúng mã bài', async () => {
    const c = await mount([LOW]);
    click(byText(c, 'button', 'Sửa bài'));
    expect(mocks.edit).toHaveBeenCalledWith('sua');
    expect(unnamedControls(c)).toEqual([]);
  });

  it('nhiều bài thì hiện 50 bài một lần', async () => {
    const c = await mount(Array.from({ length: 60 }, (_, i) => row(`b${i}`)));
    expect(titles(c)).toHaveLength(50);
    click(byText(c, 'button', 'Xem thêm 10 bài'));
    await flush();
    expect(titles(c)).toHaveLength(60);
  });

  it('chưa có bài đang đăng; lỗi tải thì có nút thử lại', async () => {
    let c = await mount([]);
    expect(c.textContent).toContain('Chưa có bài nào đang đăng.');
    mounted!.unmount();
    mocks.fetch.mockRejectedValue(new Error('boom'));
    mounted = render(<ArticleHealthCard onEdit={mocks.edit} />, newTestClient());
    await flush();
    c = mounted.container;
    expect(byText(c, 'button', 'Thử lại')).not.toBeNull();
  });
});
