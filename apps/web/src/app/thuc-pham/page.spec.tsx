// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ http: vi.fn(), getFoodZonePage: vi.fn(), paused: vi.fn(async () => false), notFound: vi.fn(() => { throw new Error('NEXT_NOT_FOUND'); }) }));
vi.mock('@/lib/api', () => ({ getFoodZonePage: mocks.getFoodZonePage }));
// Cờ tạm ngưng đọc cấu hình chứ không đọc danh mục: giả riêng để `mocks.http` chỉ đếm lượt đọc hàng và bài viết.
vi.mock('@/lib/server-ordering-paused', () => ({ serverOrderingPaused: mocks.paused }));
vi.mock('@/lib/core-http-server', () => ({ createServerHttp: () => ({ get: mocks.http }) }));
vi.mock('next/link', () => ({ default: ({ href, rel, className, children, 'aria-current': current }: { href: string; rel?: string; className?: string; children: unknown; 'aria-current'?: 'true' }) => <a href={href} rel={rel} className={className} aria-current={current}>{children as never}</a> }));
vi.mock('@/components/food-zone/meal-kit-section', () => ({ MealKitSection: () => null }));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));
vi.mock('@/components/home/home-quick-add', () => ({ HomeQuickAddProvider: ({ children }: { children: unknown }) => <>{children as never}</> }));
vi.mock('@/components/mini/product-card', () => ({ PRIORITY_CARDS: 4, ProductCard: ({ note, product }: { note?: string; product: { slug: string } }) => <b data-partner-badge="" data-slug={product.slug}>{note}</b> }));
vi.mock('@/components/zone/zone-search-results', () => ({ ZoneSearchResults: (p: { q: string; storefront: string; base: string; zone: string }) => <i data-search-results="" data-q={p.q} data-storefront={p.storefront} data-base={p.base} data-zone={p.zone} /> }));

import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';
import { classifyFoodSub } from '@tubutree/app-core/zone-subcategories';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import type { ArticleSummary } from '@/lib/articles';
import { withBrand } from '@/lib/og';
import { SITE_URL } from '@/lib/site';
import FoodZonePage, { generateMetadata } from './page';
import { FOOD_PAGE_SIZE, parsePage } from '@/lib/zone-paging';

const ZONE = { slug: 'an-ngon', badge: 'Giao bởi Chợ Deli', cutoff: null };
const NAMES = ['Cá hồi 300g', 'Tôm sú 500g', 'Trứng gà 10 quả', 'Thịt ba chỉ 500g', 'Táo Envy 1kg', 'Cà chua 500g', 'Muối biển 1kg'];
const prod = (i: number) => ({ id: `p${i}`, slug: `p${i}`, name: `${NAMES[i % NAMES.length]} #${i}`, basePrice: 10000, inStock: true });
const guide = (slug: string, topic: string | null, day = 9): ArticleSummary => ({ slug, title: `Bài ${slug}`, description: 'd', coverImage: null, coverAlt: null, publishedAt: `2026-12-${String(day).padStart(2, '0')}T00:00:00Z`, updatedAt: '2026-12-09T00:00:00Z', topic: topic ? { slug: topic, name: topic } : null });
let guides: Record<string, ArticleSummary[] | Error> = {};
/** Máy chủ giả: danh mục `total` món, trả đúng `page`/`limit` như API thật; `/articles` trả bài theo chủ đề trong `guides`. */
const serve = (total: number, make: (i: number) => ReturnType<typeof prod> = prod) => mocks.http.mockImplementation(async (path: string, o: { query: { page: number; limit: number; topic?: string } }) => {
  if (path === '/articles') {
    const rows = guides[o.query.topic!] ?? [];
    if (rows instanceof Error) throw rows;
    return { data: rows.slice(0, Number(o.query.limit)), meta: { page: 1, limit: Number(o.query.limit), total: rows.length } };
  }
  const { page, limit } = o.query;
  const from = (page - 1) * limit;
  return { data: Array.from({ length: Math.max(0, Math.min(limit, total - from)) }, (_, i) => make(from + i)), meta: { page, limit, total } };
});
const all = (total: number) => Array.from({ length: total }, (_, i) => prod(i));
const render = async (sp?: Record<string, string>) => new DOMParser().parseFromString(renderToStaticMarkup(await FoodZonePage({ searchParams: Promise.resolve(sp ?? {}) })), 'text/html');
const chips = (doc: Document) => [...doc.querySelectorAll('[data-testid=food-filters] a')];

describe('/thuc-pham', () => {
  beforeEach(() => { vi.clearAllMocks(); guides = {}; mocks.getFoodZonePage.mockResolvedValue(ZONE); });

  it('cờ tắt (không có foodZone): 404, không gọi danh sách món', async () => {
    mocks.getFoodZonePage.mockResolvedValue(null);
    await expect(FoodZonePage({})).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mocks.http).not.toHaveBeenCalled();
    expect(await generateMetadata({})).toEqual({ robots: { index: false, follow: false } });
  });

  it('"Trang trước" và "Trang sau" cao đủ 44px như /hoa-tuoi', async () => {
    serve(FOOD_PAGE_SIZE * 3);
    const doc = await render({ trang: '2' });
    for (const rel of ['prev', 'next']) {
      expect(doc.querySelector(`[data-zone-pager] > a[rel=${rel}]`)!.className.split(' '), rel).toEqual(expect.arrayContaining(['inline-flex', 'min-h-11', 'items-center']));
    }
  });

  it('793 món: đọc cả danh mục theo trang 100 (8 lần gọi), HTML chỉ dựng 48 thẻ, canonical trang gốc, metadata đúng chữ', async () => {
    serve(793);
    const doc = await render();
    expect(mocks.http.mock.calls.filter(([p]) => p === '/products')).toHaveLength(8);
    expect(mocks.http).toHaveBeenCalledWith('/products', { query: { storefront: 'an-ngon', inStock: 'true', limit: 100, page: 1 } });
    expect(doc.querySelectorAll('[data-zone-market] > li:not([data-zone-insert])')).toHaveLength(FOOD_PAGE_SIZE);
    expect(doc.querySelector('[data-zone-pager]')!.textContent).toContain('Trang 1/17');
    const meta = await generateMetadata({});
    expect(meta.alternates).toEqual({ canonical: '/thuc-pham' });
    expect(meta.title).toBe(fillWebCopy('foodZone.metaTitle'));
    expect(meta.description).toBe(fillWebCopy('foodZone.metaDescription'));
    expect(`${String(meta.title)} ${String(meta.description)}`).not.toMatch(/tươi|chọn lọc|đóng gói/iu);
  });

  it('trang N: liên kết trước/sau là đường dẫn thật; trang cuối lẻ; quá số trang kẹp về trang cuối; ?trang lạ về trang 1; canonical tự trỏ', async () => {
    serve(793);
    const mid = await render({ trang: '2' });
    expect(mid.querySelector('a[rel="prev"]')!.getAttribute('href')).toBe('/thuc-pham');
    expect(mid.querySelector('a[rel="next"]')!.getAttribute('href')).toBe('/thuc-pham?trang=3');
    expect((await render({ trang: '17' })).querySelectorAll('[data-zone-market] > li:not([data-zone-insert])')).toHaveLength(793 - 16 * FOOD_PAGE_SIZE);
    expect((await render({ trang: '999' })).querySelector('[data-zone-pager]')!.textContent).toContain('Trang 17/17');
    expect((await render({ trang: 'abc' })).querySelector('[data-zone-pager]')!.textContent).toContain('Trang 1/17');
    expect((await generateMetadata({ searchParams: Promise.resolve({ trang: '3' }) })).alternates).toEqual({ canonical: '/thuc-pham?trang=3' });
  });

  it('17 trang liên tiếp phủ đủ 793 món, mỗi món đúng một lần (Google đi theo liên kết "Trang sau" tới hết)', async () => {
    serve(793);
    const seen = new Set<string>();
    let href: string | null | undefined = '/thuc-pham';
    let guard = 0;
    while (href && guard++ < 30) {
      const n = Number(new URL(href, 'http://x').searchParams.get('trang') ?? 1);
      const doc = await render(n > 1 ? { trang: String(n) } : {});
      doc.querySelectorAll('[data-zone-market] > li:not([data-zone-insert])').forEach((_, i) => seen.add(`${n}-${i}`));
      href = doc.querySelector('a[rel="next"]')?.getAttribute('href');
    }
    expect(guard).toBe(17);
    expect(seen.size).toBe(793);
  });

  it('trang nào cũng dẫn thẳng tới đủ 17 trang: máy tìm kiếm tới mọi món sau 2 lượt đi từ trang gốc, không phải lần theo 16 lượt "Trang sau"', async () => {
    serve(793);
    const want = ['/thuc-pham', ...Array.from({ length: 16 }, (_, i) => `/thuc-pham?trang=${i + 2}`)];
    for (const sp of [{}, { trang: '9' }, { trang: '17' }] as Record<string, string>[]) {
      const numbers = [...(await render(sp)).querySelectorAll('[data-zone-pager] ol a')];
      expect(numbers.map((a) => a.getAttribute('href'))).toEqual(want);
      expect(numbers.filter((a) => a.getAttribute('aria-current')).map((a) => a.textContent)).toEqual([sp.trang ?? '1']);
    }
    const filtered = await render({ nhom: 'hai-san' });
    expect(filtered.querySelector('[data-zone-pager] a[rel="next"]')).not.toBeNull();
    expect(filtered.querySelector('[data-zone-pager] ol')).toBeNull();
  });

  it('ít món: không phân trang; parsePage chịu đầu vào lạ; API lỗi: vẫn dựng trang rỗng, không 500', async () => {
    expect([parsePage(undefined), parsePage('0'), parsePage('-3'), parsePage('2.5'), parsePage(['4', '5']), parsePage('7')]).toEqual([1, 1, 1, 1, 4, 7]);
    serve(5);
    expect((await render()).querySelector('[data-zone-pager]')).toBeNull();
    mocks.http.mockRejectedValue(new Error('down'));
    const doc = await render();
    expect(doc.querySelectorAll('[data-zone-market] > li:not([data-zone-insert])')).toHaveLength(0);
    expect(doc.body.textContent).toContain(fillWebCopy('foodZone.empty'));
  });

  it('chip nhóm con: số món mỗi nhóm đếm trên TOÀN danh mục (không phải trang đang mở) và khớp lọc', async () => {
    serve(793);
    const truth = all(793).reduce<Record<string, number>>((m, p) => { const k = classifyFoodSub(p.name); if (k) m[k] = (m[k] ?? 0) + 1; return m; }, {});
    const doc = await render();
    const labelOf = (key: string) => chips(doc).find((a) => a.getAttribute('href') === `/thuc-pham?nhom=${key}`)!.textContent!;
    for (const key of Object.keys(truth)) expect(Number(/\((\d+)\)/.exec(labelOf(key))![1])).toBe(truth[key]);
    expect(Object.values(truth).reduce((a, b) => a + b, 0)).toBeGreaterThan(48);
  });

  it('lọc nhóm trên toàn danh mục: trang 1 và trang 2 của nhóm đều chỉ có món nhóm đó; số trang theo số món khớp; phân trang giữ nhóm', async () => {
    serve(793);
    const matching = all(793).filter((p) => classifyFoodSub(p.name) === 'hai-san').length;
    expect(matching).toBeGreaterThan(FOOD_PAGE_SIZE);
    const pages = Math.ceil(matching / FOOD_PAGE_SIZE);
    const p1 = await render({ nhom: 'hai-san' });
    expect(p1.querySelectorAll('[data-zone-market] > li:not([data-zone-insert])')).toHaveLength(FOOD_PAGE_SIZE);
    expect(p1.querySelector('[data-zone-pager]')!.textContent).toContain(`Trang 1/${pages}`);
    expect(p1.querySelector('a[rel=next]')!.getAttribute('href')).toBe('/thuc-pham?nhom=hai-san&trang=2');
    const last = await render({ nhom: 'hai-san', trang: String(pages) });
    expect(last.querySelectorAll('[data-zone-market] > li:not([data-zone-insert])')).toHaveLength(matching - (pages - 1) * FOOD_PAGE_SIZE);
    expect(last.querySelector('a[rel=prev]')!.getAttribute('href')).toBe(pages === 2 ? '/thuc-pham?nhom=hai-san' : `/thuc-pham?nhom=hai-san&trang=${pages - 1}`);
    expect(chips(p1).find((a) => a.getAttribute('aria-current') === 'true')!.textContent).toContain('Hải sản');
    const meta = await generateMetadata({ searchParams: Promise.resolve({ nhom: 'hai-san' }) });
    expect(meta.robots).toEqual({ index: false, follow: true });
    expect(meta.alternates).toEqual({ canonical: '/thuc-pham' });
    expect(String(meta.title)).toContain('Hải sản');
  });

  it('nhóm lạ trong URL bị bỏ: như không lọc', async () => {
    serve(793);
    const doc = await render({ nhom: "x' OR 1=1" });
    expect(doc.querySelector('[data-zone-pager]')!.textContent).toContain('Trang 1/17');
    expect((await generateMetadata({ searchParams: Promise.resolve({ nhom: 'khong-co' }) })).robots).toBeUndefined();
  });

  it('ba nhóm đóng gói nhận theo tên: đứng sau nhóm tươi, có số món, lọc ra đúng món; nhóm 0 món thì ẩn', async () => {
    const names = ['Rau muống (kg)', 'Tôm sú (kg)', 'Nước Mắm Nam Ngư 500ml', 'Dầu Hào Maggi 350g', 'Phở Bò Vifon 65g', 'Găng Tay Cao Su (Thùng)'];
    const labels = async (sp?: Record<string, string>) => chips(await render(sp)).map((a) => a.textContent);
    serve(names.length, (i) => ({ ...prod(i), name: names[i]! }));
    expect(await labels()).toEqual(['Tất cả', 'Hải sản (1)', 'Rau củ (1)', 'Gia vị (2)', 'Mì, bún, đồ khô (1)']);
    const cards = [...(await render({ nhom: 'gia-vi' })).querySelectorAll('[data-zone-market] [data-slug]')].map((e) => e.getAttribute('data-slug'));
    expect(cards).toEqual(['p2', 'p3']);
    // Địa chỉ khách đã lưu của nhóm nay hết hàng: nút đang chọn vẫn hiện để bấm bỏ được.
    expect(await labels({ nhom: 'do-uong' })).toContain('Đồ uống (0)');
    expect(String((await generateMetadata({ searchParams: Promise.resolve({ nhom: 'do-kho' }) })).title)).toContain('Mì, bún, đồ khô');
  });

  it('nhóm trống: câu riêng cho trang lọc, bộ lọc vẫn hiện để đổi nhóm', async () => {
    serve(3, (i) => ({ ...prod(i), name: 'Rau muống (kg)' }));
    const doc = await render({ nhom: 'trai-cay' });
    expect(doc.body.textContent).toContain(fillWebCopy('foodZone.emptyFiltered'));
    expect(chips(doc).map((a) => a.textContent)).toEqual(['Tất cả', 'Trái cây (0)', 'Rau củ (3)']);
  });

  const ldOf = (doc: Document) => [...doc.querySelectorAll('script[type="application/ld+json"]')].map((s) => JSON.parse(s.textContent!) as { '@context': string; '@graph': Record<string, unknown>[] });
  type Item = { '@type': string; position: number; url: string; name: string };
  const itemsOf = (doc: Document) => ldOf(doc)[0]!['@graph'].find((n) => n['@type'] === 'ItemList') as { itemListElement: Item[]; numberOfItems: number } | undefined;
  const cardSlugs = (doc: Document) => [...doc.querySelectorAll('[data-zone-market] [data-slug]')].map((e) => e.getAttribute('data-slug'));

  it('trang gốc: một khối JSON-LD đúng cấu trúc CollectionPage + ItemList + BreadcrumbList; ItemList bằng số thẻ, cùng thứ tự', async () => {
    serve(793);
    const doc = await render();
    const lds = ldOf(doc);
    expect(lds).toHaveLength(1);
    expect(lds[0]!['@context']).toBe('https://schema.org');
    const g = lds[0]!['@graph'];
    expect(g.map((n) => n['@type'])).toEqual(['CollectionPage', 'ItemList', 'BreadcrumbList']);
    const ids = new Set(g.map((n) => n['@id']));
    expect(ids.size).toBe(3);
    expect(ids).toContain((g[0]!.mainEntity as { '@id': string })['@id']);
    expect(ids).toContain((g[0]!.breadcrumb as { '@id': string })['@id']);
    expect(g[0]).toMatchObject({ url: `${SITE_URL}/thuc-pham`, name: fillWebCopy('foodZone.metaTitle'), description: fillWebCopy('foodZone.metaDescription') });
    const list = itemsOf(doc)!;
    expect(list.numberOfItems).toBe(FOOD_PAGE_SIZE);
    expect(list.itemListElement.map((i) => i.url)).toEqual(cardSlugs(doc).map((s) => `${SITE_URL}/san-pham/${s}`));
    expect(list.itemListElement.map((i) => i.position)).toEqual(Array.from({ length: FOOD_PAGE_SIZE }, (_, i) => i + 1));
    expect(list.itemListElement.every((i) => i['@type'] === 'ListItem' && i.name.length > 0)).toBe(true);
    expect((g[2]!.itemListElement as { name: string; item: string }[]).map((c) => [c.name, c.item])).toEqual([['Trang chủ', `${SITE_URL}/`], [fillWebCopy('foodZone.metaTitle'), `${SITE_URL}/thuc-pham`]]);
    expect(JSON.stringify(g)).not.toMatch(/price|offers|availability|aggregateRating/i);
  });

  it('tẩy rửa, găng tay, bia rượu có thẻ trong HTML nhưng không vào ItemList; vị trí đánh lại liền mạch', async () => {
    const odd: Record<number, string> = { 0: 'Nước Rửa Chén POWER 9 Kg', 2: 'Găng Tay Cao Su (Thùng)', 3: 'Bia Tiger 330ml', 5: 'Rượu nếp 500ml' };
    serve(10, (i) => ({ ...prod(i), ...(odd[i] && { name: odd[i] }) }));
    const doc = await render();
    expect(cardSlugs(doc)).toHaveLength(10);
    const list = itemsOf(doc)!;
    expect(list.itemListElement.map((i) => i.url.split('/').pop())).toEqual(['p1', 'p4', 'p6', 'p7', 'p8', 'p9']);
    expect(list.itemListElement.map((i) => i.position)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(list.numberOfItems).toBe(6);
  });

  it('trang lọc và trang sau: không JSON-LD, không khối Cẩm nang, không gọi /articles; danh mục rỗng: không ItemList', async () => {
    guides = { 'an-sach-rau-cu': [guide('a', 'an-sach-rau-cu')] };
    serve(793);
    for (const sp of [{ nhom: 'hai-san' }, { trang: '2' }, { nhom: 'hai-san', trang: '2' }]) {
      const doc = await render(sp as Record<string, string>);
      expect(ldOf(doc)).toHaveLength(0);
      expect(doc.querySelector('[data-testid=food-guides]')).toBeNull();
    }
    expect(mocks.http.mock.calls.some(([p]) => p === '/articles')).toBe(false);
    serve(0);
    expect(ldOf(await render())[0]!['@graph'].map((n) => n['@type'])).toEqual(['CollectionPage', 'BreadcrumbList']);
  });

  it('khối Cẩm nang: tối đa 3 bài thuộc chủ đề đồ ăn, mới trước; bỏ bài có chủ đề đã tắt', async () => {
    guides = {
      'an-sach-rau-cu': [guide('tat', null, 20), guide('rau', 'an-sach-rau-cu', 9)],
      'an-uong-lanh-manh': [guide('ca-phe', 'an-uong-lanh-manh', 12), guide('duong', 'an-uong-lanh-manh', 10), guide('cu', 'an-uong-lanh-manh', 1)],
    };
    serve(60);
    const box = (await render()).querySelector('[data-testid=food-guides]')!;
    expect([...box.querySelectorAll('li a')].map((a) => a.getAttribute('href'))).toEqual(['/cam-nang/ca-phe', '/cam-nang/duong', '/cam-nang/rau']);
    expect(box.querySelector('h2')!.textContent).toContain(fillCopy('guide.relatedGuides'));
  });

  it('không có bài hoặc API bài lỗi: ẩn cả khối, trang và JSON-LD vẫn đủ; một chủ đề lỗi thì chủ đề kia vẫn hiện', async () => {
    serve(60);
    expect((await render()).querySelector('[data-testid=food-guides]')).toBeNull();
    guides = { 'an-sach-rau-cu': new Error('down'), 'an-uong-lanh-manh': new Error('down') };
    const down = await render();
    expect(down.querySelector('[data-testid=food-guides]')).toBeNull();
    expect(itemsOf(down)!.numberOfItems).toBe(FOOD_PAGE_SIZE);
    guides = { 'an-sach-rau-cu': new Error('down'), 'an-uong-lanh-manh': [guide('duong', 'an-uong-lanh-manh')] };
    expect((await render()).querySelectorAll('[data-testid=food-guides] li')).toHaveLength(1);
  });

  it.each([
    [{}, '/thuc-pham', undefined],
    [{ trang: '1' }, '/thuc-pham', undefined],
    [{ trang: '2' }, '/thuc-pham?trang=2', undefined],
    [{ trang: 'abc' }, '/thuc-pham', undefined],
    [{ nhom: 'hai-san' }, '/thuc-pham', { index: false, follow: true }],
    [{ nhom: 'hai-san', trang: '2' }, '/thuc-pham', { index: false, follow: true }],
    [{ nhom: 'khong-co' }, '/thuc-pham', undefined],
    [{ sap_xep: 'gia-tang' }, '/thuc-pham', undefined],
    [{ sap_xep: 'gia-tang', trang: '2' }, '/thuc-pham?trang=2', undefined],
    [{ utm_source: 'zalo' }, '/thuc-pham', undefined],
  ])('canonical và robots %j', async (sp, canonical, robots) => {
    const meta = await generateMetadata({ searchParams: Promise.resolve(sp as Record<string, string>) });
    expect(meta.alternates).toEqual({ canonical });
    expect(meta.robots).toEqual(robots);
  });

  it('thẻ chia sẻ: og:url là /thuc-pham (như khu Hoa), og:title có tên thương hiệu', async () => {
    const meta = await generateMetadata({});
    expect(meta.openGraph).toMatchObject({ url: '/thuc-pham', title: withBrand(fillWebCopy('foodZone.metaTitle')), description: fillWebCopy('foodZone.metaDescription') });
  });

  it('?q= từ "Xem tất cả": kết quả tìm trong khu thay lưới, máy chủ không đọc danh mục, không lập chỉ mục', async () => {
    serve(793);
    const doc = await render({ q: ' thịt bò ' });
    const box = doc.querySelector<HTMLElement>('[data-search-results]')!;
    expect({ ...box.dataset }).toMatchObject({ q: 'thịt bò', storefront: 'an-ngon', base: '/thuc-pham', zone: 'food' });
    expect(doc.querySelector('[data-zone-market]')).toBeNull();
    expect(doc.querySelector('[data-testid=food-filters]')).toBeNull();
    expect(doc.querySelectorAll('h1')).toHaveLength(1);
    expect(mocks.http).not.toHaveBeenCalled();
    const meta = await generateMetadata({ searchParams: Promise.resolve({ q: 'thịt bò' }) });
    expect(meta.robots).toEqual({ index: false, follow: true });
    expect(meta.alternates).toEqual({ canonical: '/thuc-pham' });
  });

  it('?q= khi tạm ngưng đặt hàng: dải giao hàng không còn giờ chốt, vẫn không đọc danh mục', async () => {
    serve(5);
    mocks.paused.mockResolvedValueOnce(true);
    const doc = await render({ q: 'thịt bò' });
    expect(doc.querySelector('[data-testid=zone-delivery-notes]')).not.toBeNull();
    expect(doc.querySelector('[data-zone-cutoff]')).toBeNull();
    expect(mocks.http).not.toHaveBeenCalled();
  });

  it('?q= vào ngày khu nghỉ giao: dải giờ chốt nói cùng ngày giao với trang khu', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-31T10:00:00+07:00') });
    try {
      serve(5);
      const strip = async (sp?: Record<string, string>) => (await render(sp)).querySelector('[data-zone-cutoff]')!.textContent!;
      const usual = await strip({ q: 'thịt bò' });
      mocks.getFoodZonePage.mockResolvedValue({ ...ZONE, daysOff: { weekdays: [], dates: ['2027-01-01'] } });
      expect(await strip({ q: 'thịt bò' })).toBe(await strip());
      expect(await strip({ q: 'thịt bò' })).not.toBe(usual);
    } finally {
      vi.useRealTimers();
    }
  });

  it('?q= quá ngắn bị bỏ: trang khu như thường', async () => {
    serve(5);
    const doc = await render({ q: 'a' });
    expect(doc.querySelector('[data-search-results]')).toBeNull();
    expect(doc.querySelectorAll('[data-zone-market] > li:not([data-zone-insert])')).toHaveLength(5);
  });
});
