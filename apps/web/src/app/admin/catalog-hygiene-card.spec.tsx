// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import type { CatalogHygieneIssueDto, CatalogHygieneResponse } from '@tubutree/shared-types';
import { CatalogHygieneCard } from './catalog-hygiene-card';
import { byText, click, flush, mockFetch, render, selectValue, type Rendered } from '@/test-utils/dom';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const mount = () => {
  const r = render(<CatalogHygieneCard />);
  mounted.push(r);
  return r;
};

const issue = (id: string, over: Partial<CatalogHygieneIssueDto> = {}): CatalogHygieneIssueDto => ({
  id,
  productId: `p-${id}`,
  productName: `Sản phẩm ${id}`,
  productSlug: `san-pham-${id}`,
  zone: 'food',
  kind: 'broken_image',
  detail: '1 ảnh hỏng. ảnh 1/2: ảnh không còn (HTTP 404).',
  firstSeenAt: '2026-12-20T21:20:00.000Z',
  ...over,
});
const body = (over: Partial<CatalogHygieneResponse> = {}): CatalogHygieneResponse => ({
  lastScan: {
    id: 's1',
    status: 'ok',
    trigger: 'cron',
    startedAt: '2026-12-20T21:20:00.000Z',
    finishedAt: '2026-12-20T21:24:00.000Z',
    productsScanned: 1483,
    imagesChecked: 4200,
    imagesSkipped: 0,
    issuesFound: 3,
  },
  running: false,
  counts: { total: 3, byZone: { tubu: 1, food: 2, flower: 0, partner: 0 }, byKind: { zero_price: 1, no_variation: 0, broken_image: 2, short_description: 0 } },
  issues: [issue('a', { kind: 'zero_price', zone: 'tubu', detail: '1 phân loại giá từ 1.000đ trở xuống: SKU1 (0đ).' }), issue('b'), issue('c')],
  nextCursor: null,
  ...over,
});
const rows = (r: Rendered) => Array.from(r.container.querySelectorAll('ul[aria-label="Sản phẩm có lỗi dữ liệu"] > li'));
const hygieneCalls = (m: ReturnType<typeof mockFetch>) => m.calls.filter((c) => c.url.includes('/admin/catalog-quality/hygiene') && !c.url.includes('/scan'));

describe('CatalogHygieneCard', () => {
  it('đọc kết quả đã lưu khi mở: dòng tóm tắt, chip khu/loại có số, mỗi lỗi một dòng có link mở trang sản phẩm', async () => {
    const m = mockFetch({ '/admin/catalog-quality/hygiene': { body: body() } });
    vi.stubGlobal('fetch', m.fn);
    const r = mount();
    await flush(10);
    expect(r.container.querySelector('[role="status"]')!.textContent).toMatch(/1\.483 sản phẩm, 3 lỗi\.$/);
    expect(byText(r.container, 'option', /Thực phẩm/)!.textContent).toContain('(2)');
    expect(byText(r.container, 'option', /Giá 0đ/)!.textContent).toContain('(1)');
    // "Đối tác khác" ẩn khi khu đó không có lỗi: bớt một lựa chọn thừa.
    expect(byText(r.container, 'option', /Đối tác khác/)).toBeNull();
    const list = rows(r);
    expect(list).toHaveLength(3);
    // Lượt quét bình thường: dòng "Quét lúc…" đứng sau danh sách.
    expect(list[0]!.compareDocumentPosition(r.container.querySelector('[role="status"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const link = list[0]!.querySelector('a')!;
    expect(link.getAttribute('href')).toBe('/san-pham/san-pham-a');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(list[0]!.textContent).toContain('Tubu Tree · 1 phân loại giá');
    expect(hygieneCalls(m)).toHaveLength(1);
  });

  it('bấm chip khu gửi bộ lọc lên máy chủ và bỏ tên khu khỏi từng dòng', async () => {
    const m = mockFetch({ '/admin/catalog-quality/hygiene': { body: body() } });
    vi.stubGlobal('fetch', m.fn);
    const r = mount();
    await flush(10);
    selectValue(r.container.querySelector('select[aria-label="Lọc theo khu"]'), 'food');
    await flush(10);
    expect(hygieneCalls(m).at(-1)!.url).toContain('zone=food');
    expect(r.container.querySelector<HTMLSelectElement>('select[aria-label="Lọc theo khu"]')!.value).toBe('food');
    expect(rows(r)[1]!.textContent).not.toContain('Thực phẩm ·');
    selectValue(r.container.querySelector('select[aria-label="Lọc theo loại lỗi"]'), 'broken_image');
    await flush(10);
    expect(hygieneCalls(m).at(-1)!.url).toMatch(/zone=food&kind=broken_image/);
  });

  it('Tải thêm gửi con trỏ trang kế tiếp', async () => {
    const m = mockFetch({ '/admin/catalog-quality/hygiene': () => ({ body: body({ issues: [issue('a')], nextCursor: 'CUR1' }) }) });
    vi.stubGlobal('fetch', m.fn);
    const r = mount();
    await flush(10);
    m.calls.length = 0;
    click(byText(r.container, 'button', 'Tải thêm'));
    await flush(10);
    expect(hygieneCalls(m)[0]!.url).toContain('cursor=CUR1');
  });

  it('Quét ngay: POST một lần, nút khoá khi đang quét', async () => {
    let running = false;
    const m = mockFetch({
      '/admin/catalog-quality/hygiene/scan': () => {
        running = true;
        return { status: 202, body: { started: true } };
      },
      '/admin/catalog-quality/hygiene': () => ({ body: body({ running }) }),
    });
    vi.stubGlobal('fetch', m.fn);
    const r = mount();
    await flush(10);
    click(byText(r.container, 'button', 'Quét ngay'));
    await flush(10);
    const posts = m.calls.filter((c) => c.url.includes('/hygiene/scan'));
    expect(posts).toHaveLength(1);
    expect(posts[0]!.init?.method).toBe('POST');
    const btn = byText(r.container, 'button', 'Đang quét')!;
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    expect(r.container.textContent).toContain('Đang quét toàn bộ sản phẩm');
    click(btn);
    await flush(5);
    expect(m.calls.filter((c) => c.url.includes('/hygiene/scan'))).toHaveLength(1);
  });

  it('Quét ngay khi lượt khác đang chạy: báo nhẹ, không báo lỗi', async () => {
    const m = mockFetch({
      '/admin/catalog-quality/hygiene/scan': { status: 202, body: { started: false } },
      '/admin/catalog-quality/hygiene': { body: body() },
    });
    vi.stubGlobal('fetch', m.fn);
    const r = mount();
    await flush(10);
    click(byText(r.container, 'button', 'Quét ngay'));
    await flush(10);
    expect(r.container.textContent).toContain('Đang có lượt quét khác chạy');
    expect(r.container.querySelector('[role="alert"]')).toBeNull();
  });

  it('chưa quét lần nào: mời bấm Quét ngay, không hiện chip; lượt hỏng: nói rõ danh sách là của lượt trước', async () => {
    const zero = { total: 0, byZone: { tubu: 0, food: 0, flower: 0, partner: 0 }, byKind: { zero_price: 0, no_variation: 0, broken_image: 0, short_description: 0 } };
    vi.stubGlobal('fetch', mockFetch({ '/admin/catalog-quality/hygiene': { body: body({ lastScan: null, issues: [], counts: zero }) } }).fn);
    const r = mount();
    await flush(10);
    expect(r.container.textContent).toContain('Chưa quét lần nào');
    expect(r.container.querySelector('select')).toBeNull();

    const failed = body();
    failed.lastScan = { ...failed.lastScan!, status: 'failed' };
    vi.stubGlobal('fetch', mockFetch({ '/admin/catalog-quality/hygiene': { body: failed } }).fn);
    const r2 = mount();
    await flush(10);
    expect(r2.container.textContent).toContain('bị lỗi giữa chừng. Danh sách dưới đây là của lượt trước.');
    expect(rows(r2)[0]!.compareDocumentPosition(r2.container.querySelector('[role="status"]')!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  });

  it('lỗi tải: báo lỗi kèm Thử lại', async () => {
    vi.stubGlobal('fetch', mockFetch({ '/admin/catalog-quality/hygiene': { status: 500, body: { message: 'x' } } }).fn);
    const r = mount();
    await flush(10);
    expect(r.container.textContent).toContain('Không tải được kết quả quét');
    expect(byText(r.container, 'button', /Thử lại/)).not.toBeNull();
  });
});
