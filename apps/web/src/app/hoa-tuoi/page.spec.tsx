// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { flowerFilterQuery } from '@tubutree/app-core/zone-filters';
import { render as renderInto, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ get: vi.fn(), notFound: vi.fn(() => { throw new Error('NEXT_NOT_FOUND'); }) }));
vi.mock('@/lib/core-http-server', () => ({ createServerHttp: () => ({ get: mocks.get }) }));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));
vi.mock('@/components/catalog/wishlist-heart', () => ({ WishlistHeart: () => null }));
vi.mock('@/components/zone/zone-search-results', () => ({ ZoneSearchResults: (p: { q: string; storefront: string; base: string; zone: string }) => <i data-search-results="" data-q={p.q} data-storefront={p.storefront} data-base={p.base} data-zone={p.zone} /> }));

import FlowerZonePage, { generateMetadata } from './page';
import { FlowerZoneView } from './flower-zone-view';
import { FLOWER_OCCASIONS } from '@tubutree/app-core/flower-zone';

const propsOf = (el: unknown) => (el as { props: { children: { props: { products: unknown[] } }[] } }).props.children[1]!.props;
const PRODUCT = { id: 'p1', slug: 'lveb-rose', brand: 'La Vie Est Belle', name: 'Ceryneian Stem', thumbnail: 'https://cdn.lavieestbelle.vn/media/images/products/102026/a.jpg', basePrice: 6000000, salePrice: null, isFeatured: false, inStock: true };

/** Máy chủ giả: danh mục `n` món (tên lấy từ `nameOf`), trả đúng `page`/`limit` như API thật; ghi lại mọi truy vấn. */
const serve = (n: number, nameOf: (i: number) => string = (i) => `Bó hoa số ${i}`) => mocks.get.mockImplementation(async (path: string, o?: { query?: { page?: number; limit?: number } }) => {
  if (path === '/config/public') return { flowerZoneEnabled: true };
  const page = o?.query?.page ?? 1; const limit = o?.query?.limit ?? 20; const from = (page - 1) * limit;
  return { data: Array.from({ length: Math.max(0, Math.min(limit, n - from)) }, (_, i) => ({ ...PRODUCT, id: `p${from + i}`, slug: `p${from + i}`, name: nameOf(from + i) })), meta: { page, limit, total: n } };
});
const productCalls = () => mocks.get.mock.calls.filter((c) => c[0] === '/products').map((c) => (c[1] as { query: Record<string, unknown> }).query);

// Thẻ ghi chú giao hàng đọc cấu hình công khai bằng useQuery: nếu không gỡ cây và xoá bộ nhớ đệm, lượt nạp (và hẹn giờ thông báo của query) chạy tiếp
// sau khi môi trường jsdom đã bị gỡ và báo "window is not defined" ở lượt chạy khác.
const mounted: Rendered[] = [];
let client: QueryClient;
const render = (ui: Parameters<typeof renderInto>[0]) => {
  const r = renderInto(ui, client);
  mounted.push(r);
  return r;
};

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  mocks.get.mockReset();
  mocks.notFound.mockClear();
});

afterEach(async () => {
  for (const r of mounted.splice(0)) r.unmount();
  await client.cancelQueries();
  client.clear();
});

describe('/hoa-tuoi', () => {
  it('cờ tắt, thiếu hoặc không đọc được cấu hình: 404', async () => {
    for (const cfg of [{}, { flowerZoneEnabled: false }, new Error('down')]) {
      mocks.get.mockImplementation(async (path: string) => {
        if (path === '/config/public') {
          if (cfg instanceof Error) throw cfg;
          return cfg;
        }
        return { data: [PRODUCT] };
      });
      await expect(FlowerZonePage({})).rejects.toThrow('NEXT_NOT_FOUND');
    }
    expect(mocks.notFound).toHaveBeenCalledTimes(3);
  });

  it('cờ tắt, thiếu hoặc không đọc được cấu hình: thẻ meta (kể cả lúc tạm ngưng đặt hàng) không nêu tên tiệm hoa, không lập chỉ mục', async () => {
    const queries: (Record<string, string> | undefined)[] = [undefined, { dip: 'tet' }, { q: 'hoa hồng' }];
    for (const cfg of [{}, { flowerZoneEnabled: false }, { flowerZoneEnabled: false, orderingPaused: true }, new Error('down')]) {
      mocks.get.mockImplementation(async (path: string) => {
        if (path === '/config/public') {
          if (cfg instanceof Error) throw cfg;
          return cfg;
        }
        return { data: [PRODUCT] };
      });
      for (const q of queries) {
        const meta = await generateMetadata({ searchParams: Promise.resolve(q ?? {}) });
        expect(JSON.stringify(meta)).not.toMatch(/La Vie|Giao bởi|LAVIEESTBELLE/i);
        expect(meta.robots).toEqual({ index: false, follow: false });
      }
    }
  });

  it('cờ bật và tạm ngưng đặt hàng: mô tả trang vẫn nêu tiệm giao như cũ', async () => {
    mocks.get.mockImplementation(async (path: string) => (path === '/config/public' ? { flowerZoneEnabled: true, orderingPaused: true } : { data: [PRODUCT] }));
    const meta = await generateMetadata({ searchParams: Promise.resolve({}) });
    expect(String(meta.description)).toContain('La Vie Est Belle');
  });

  it('cờ bật: đọc cả danh mục La Vie Est Belle theo trang 100 món, chỉ dựng 24 thẻ', async () => {
    serve(522);
    const el = await FlowerZonePage({});
    expect(productCalls()[0]).toEqual({ storefront: 'la-vie-est-belle', limit: 100, page: 1 });
    expect(productCalls().filter((c) => (c as { limit?: number }).limit === 100)).toHaveLength(6);
    expect(propsOf(el).products).toHaveLength(24);
  });

  it('?q= từ "Xem tất cả": kết quả tìm trong khu, máy chủ không đọc danh mục hoa, không lập chỉ mục', async () => {
    serve(522);
    const { container } = render(await FlowerZonePage({ searchParams: Promise.resolve({ q: 'hoa hồng' }) }));
    const box = container.querySelector<HTMLElement>('[data-search-results]')!;
    expect({ ...box.dataset }).toMatchObject({ q: 'hoa hồng', storefront: 'la-vie-est-belle', base: '/hoa-tuoi', zone: 'flower' });
    expect(container.querySelectorAll('h1')).toHaveLength(1);
    expect(container.querySelector('.fz-compose')).toBeNull();
    expect(productCalls()).toEqual([]);
    const meta = await generateMetadata({ searchParams: Promise.resolve({ q: 'hoa hồng' }) });
    expect(meta.robots).toEqual({ index: false, follow: true });
    expect(meta.alternates).toEqual({ canonical: '/hoa-tuoi' });
  });

  it('cờ bật nhưng danh sách lỗi: vẫn hiện trang với bộ sưu tập rỗng, không 404', async () => {
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/config/public') return { flowerZoneEnabled: true };
      throw new Error('down');
    });
    const el = await FlowerZonePage({});
    expect(propsOf(el).products).toEqual([]);
  });

  it('522 món: trang 2 cắt đúng 24 món kế tiếp, truyền tổng/số trang; trang quá số kẹp về trang cuối; trang 2 không có JSON-LD', async () => {
    serve(522);
    const el = await FlowerZonePage({ searchParams: Promise.resolve({ trang: '2' }) });
    expect(propsOf(el)).toMatchObject({ total: 522, page: 2, pages: 22 });
    expect((propsOf(el).products as { id: string }[])[0]!.id).toBe('p24');
    expect((el as { props: { children: unknown[] } }).props.children[0]).toBeNull();
    const last = await FlowerZonePage({ searchParams: Promise.resolve({ trang: '999' }) });
    expect(propsOf(last)).toMatchObject({ page: 22, pages: 22 });
    expect(propsOf(last).products).toHaveLength(522 - 21 * 24);
  });
});

describe('/hoa-tuoi: chip dịp chỉ hiện khi có món đang bán gắn thẻ', () => {
  const chips = (container: HTMLElement) => [...container.querySelectorAll('[aria-label="Dịp tặng"] a')].map((a) => a.textContent);
  const withTags = (tagged: Record<string, unknown[]>) =>
    mocks.get.mockImplementation(async (path: string, o?: { query?: { tags?: string; inStock?: string } }) => {
      if (path === '/config/public') return { flowerZoneEnabled: true };
      const q = o?.query?.tags?.split(',')[0];
      const rows = q ? (tagged[q] ?? []) : [PRODUCT];
      // Máy chủ lọc còn hàng khi trang gửi inStock=true.
      return { data: o?.query?.inStock === 'true' ? rows.filter((p) => (p as { inStock: boolean }).inStock) : rows };
    });
  const mounted: { unmount: () => void }[] = [];
  afterEach(() => mounted.splice(0).forEach((r) => r.unmount()));
  const view = async (sp: Record<string, string> = {}) => {
    const r = render((await FlowerZonePage({ searchParams: Promise.resolve(sp) })) as never);
    mounted.push(r);
    return r.container;
  };

  it('chỉ dịp có ít nhất 1 món còn bán mới có chip; Noel ẩn khi chưa gắn thẻ', async () => {
    withTags({ 'dip-sinh-nhat': [PRODUCT], 'dip-tet': [PRODUCT] });
    expect(chips(await view())).toEqual(['Sinh nhật', 'Tết']);
  });
  it('món hết hàng không đếm; gắn thẻ dip-noel cho món còn bán thì chip Noel tự hiện', async () => {
    withTags({ 'dip-noel': [{ ...PRODUCT, inStock: false }], 'dip-tet': [PRODUCT] });
    expect(chips(await view())).toEqual(['Tết']);
    withTags({ 'dip-noel': [PRODUCT], 'dip-tet': [PRODUCT] });
    expect(chips(await view())).toEqual(['Tết', 'Noel']);
  });
  it('không dịp nào có hàng: ẩn cả nhóm Dịp tặng, nhóm Tầm giá còn', async () => {
    withTags({});
    const c = await view();
    expect(c.querySelector('[aria-label="Dịp tặng"]')).toBeNull();
    expect(c.querySelector('[aria-label="Tầm giá"]')).not.toBeNull();
  });
  it('mọi dịp trong FLOWER_OCCASIONS đều được đếm theo thẻ của nó', async () => {
    withTags({});
    await view();
    for (const o of FLOWER_OCCASIONS) expect(mocks.get).toHaveBeenCalledWith('/products', { query: { storefront: 'la-vie-est-belle', limit: 1, inStock: 'true', ...flowerFilterQuery({ occasion: o.key, band: null, kind: null }) } });
  });
  it('dịp đang chọn trên địa chỉ vẫn hiện (để bấm bỏ) dù rỗng', async () => {
    withTags({});
    expect(chips(await view({ dip: 'noel' }))).toEqual(['Noel']);
  });
  it('lỗi khi đếm một dịp: ẩn chip đó, không làm sập trang', async () => {
    mocks.get.mockImplementation(async (path: string, o?: { query?: { tags?: string } }) => {
      if (path === '/config/public') return { flowerZoneEnabled: true };
      const q = o?.query?.tags?.split(',')[0];
      if (q === 'dip-tet') throw new Error('down');
      return { data: q === 'dip-sinh-nhat' ? [PRODUCT] : [] };
    });
    expect(chips(await view())).toEqual(['Sinh nhật']);
  });
  it('hộp Trợ lý chọn hoa chỉ mời đúng các dịp còn mẫu; không dịp nào thì không có hộp', async () => {
    const withConcierge = (tagged: Record<string, unknown[]>) => {
      withTags(tagged);
      const products = mocks.get.getMockImplementation()!;
      mocks.get.mockImplementation(async (path: string, o?: unknown) => (path === '/config/public' ? { flowerZoneEnabled: true, aiConciergeEnabled: true } : products(path, o)));
    };
    withConcierge({ 'dip-khai-truong': [PRODUCT], 'dip-noel': [PRODUCT], 'dip-tet': [{ ...PRODUCT, inStock: false }] });
    const box = (await view()).querySelector('[data-testid="flower-concierge"]')!;
    expect([...box.querySelector('[role="group"]')!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Khai trương', 'Noel']);
    withConcierge({});
    expect((await view()).querySelector('[data-testid="flower-concierge"]')).toBeNull();
  });
});

describe('/hoa-tuoi: bộ lọc + SEO', () => {
  it('chip dịp và nút về trang 1 dẫn thẳng tới trang dịp khi dịp có từ 8 mẫu; thiếu mẫu hay kèm bộ lọc khác thì giữ địa chỉ lọc', async () => {
    const total: Record<string, number> = { 'dip-sinh-nhat': 30, 'dip-chia-buon': 4 };
    mocks.get.mockImplementation(async (path: string, o?: { query?: { tags?: string } }) => {
      if (path === '/config/public') return { flowerZoneEnabled: true };
      const n = total[o?.query?.tags?.split(',')[0] ?? ''] ?? (o?.query?.tags ? 0 : 30);
      return { data: Array.from({ length: n }, (_, i) => ({ ...PRODUCT, id: `p${i}` })), meta: { page: 1, limit: 100, total: n } };
    });
    const hrefs = async (sp: Record<string, string>) => {
      const { container } = render((await FlowerZonePage({ searchParams: Promise.resolve(sp) })) as never);
      return { chips: [...container.querySelectorAll('[aria-label="Dịp tặng"] a')].map((a) => a.getAttribute('href')), prev: container.querySelector('a[rel=prev]')?.getAttribute('href') };
    };
    expect((await hrefs({})).chips).toEqual(['/hoa-tuoi/sinh-nhat', '/hoa-tuoi?dip=chia-buon']);
    expect((await hrefs({ gia: 'tren-1tr' })).chips[0]).toBe('/hoa-tuoi?dip=sinh-nhat&gia=tren-1tr');
    expect((await hrefs({ dip: 'sinh-nhat', trang: '2' })).prev).toBe('/hoa-tuoi/sinh-nhat');
  });
  it('không lọc: có CollectionPage JSON-LD', async () => {
    serve(30);
    const el = (await FlowerZonePage({ searchParams: Promise.resolve({}) })) as { props: { children: [{ props: { dangerouslySetInnerHTML: { __html: string } } }] } };
    expect(productCalls()[0]).toEqual({ storefront: 'la-vie-est-belle', limit: 100, page: 1 });
    expect(el.props.children[0].props.dangerouslySetInnerHTML.__html).toContain('CollectionPage');
  });
  it('lọc dịp + giá: tags gồm thẻ dip-* và bộ sưu tập nguồn, có maxPrice; không JSON-LD CollectionPage ở trang lọc', async () => {
    serve(30);
    const el = (await FlowerZonePage({ searchParams: Promise.resolve({ dip: 'sinh-nhat', gia: 'duoi-500k' }) })) as { props: { children: unknown[] } };
    expect(productCalls()[0]).toEqual({ storefront: 'la-vie-est-belle', limit: 100, page: 1, tags: 'dip-sinh-nhat,bo-hoa,hoa-hong-ecuador,set-hoa-qua', maxPrice: 499999 });
    expect(el.props.children[0]).toBeFalsy();
  });
  it('giá trị lọc lạ bị bỏ, không đi vào truy vấn', async () => {
    serve(30);
    await FlowerZonePage({ searchParams: Promise.resolve({ dip: "x' OR 1=1", gia: '-1', loai: 'khong-co' }) });
    expect(productCalls()[0]).toEqual({ storefront: 'la-vie-est-belle', limit: 100, page: 1 });
  });
  it('lọc loại hoa trên TOÀN danh mục: 300 món, 90 giỏ hoa rải khắp các trang; trang 1 và 4 của nhóm đều đúng; số món mỗi loại khớp', async () => {
    const nameOf = (i: number) => (i % 10 < 3 ? `Giỏ hoa mẫu ${i}` : i % 10 < 5 ? `Lan hồ điệp ${i}` : `Bó hoa mẫu ${i}`);
    serve(300, nameOf);
    const p1 = await FlowerZonePage({ searchParams: Promise.resolve({ loai: 'gio-hoa' }) });
    expect(propsOf(p1)).toMatchObject({ total: 90, page: 1, pages: 4 });
    expect((propsOf(p1).products as { name: string }[]).every((p) => p.name.startsWith('Giỏ hoa'))).toBe(true);
    expect(propsOf(p1).products).toHaveLength(24);
    expect((propsOf(p1) as unknown as { counts: Record<string, number> }).counts).toMatchObject({ 'gio-hoa': 90, 'lan-ho-diep': 60, 'bo-hoa': 150 });
    const p4 = await FlowerZonePage({ searchParams: Promise.resolve({ loai: 'gio-hoa', trang: '4' }) });
    expect(propsOf(p4).products).toHaveLength(90 - 3 * 24);
    expect((propsOf(p4).products as { name: string }[]).every((p) => p.name.startsWith('Giỏ hoa'))).toBe(true);
  });
  it('lọc loại hoa mà danh sách lỗi: trang rỗng, không sập', async () => {
    mocks.get.mockImplementation(async (path: string) => { if (path === '/config/public') return { flowerZoneEnabled: true }; throw new Error('down'); });
    expect(propsOf(await FlowerZonePage({ searchParams: Promise.resolve({ loai: 'bo-hoa' }) })).products).toEqual([]);
  });
  it('metadata: gốc có canonical + index; trang lọc noindex, canonical về gốc', async () => {
    serve(0);
    const base = await generateMetadata({ searchParams: Promise.resolve({}) });
    expect(base.alternates?.canonical).toBe('/hoa-tuoi');
    expect(base.robots).toBeUndefined();
    const f = await generateMetadata({ searchParams: Promise.resolve({ dip: 'tet' }) });
    expect(f.alternates?.canonical).toBe('/hoa-tuoi');
    expect(f.robots).toEqual({ index: false, follow: true });
    expect(String(f.title)).toContain('Tết');
  });
  it('thanh lọc: 5 loại hoa + 5 dịp + 3 giá là liên kết; chip đang chọn có aria-current, bấm lại để bỏ', () => {
    const { container } = render(<FlowerZoneView products={[]} filter={{ occasion: 'tet', band: null, kind: null }} />);
    const links = [...container.querySelectorAll('[data-testid="flower-filters"] a')];
    expect(links.map((a) => a.textContent)).toEqual(['Lan hồ điệp', 'Thông Noel', 'Kệ chúc mừng', 'Giỏ hoa', 'Bó hoa', 'Sinh nhật', 'Khai trương', 'Tết', 'Chia buồn', 'Noel', 'Dưới 500k', '500k – 1tr', 'Trên 1tr', 'Bỏ lọc']);
    const tet = links.find((a) => a.textContent === 'Tết')!;
    expect(tet.getAttribute('aria-current')).toBe('true');
    expect(tet.getAttribute('href')).toBe('/hoa-tuoi');
    expect(links.find((a) => a.textContent === 'Sinh nhật')!.getAttribute('href')).toBe('/hoa-tuoi?dip=sinh-nhat');
    expect(links.find((a) => a.textContent === 'Trên 1tr')!.getAttribute('href')).toBe('/hoa-tuoi?dip=tet&gia=tren-1tr');
    expect(container.textContent).toContain('Chưa có mẫu hợp với lựa chọn này');
  });
});

describe('/hoa-tuoi: chip loại hoa không có món thì ẩn', () => {
  const kinds = (c: HTMLElement) => [...c.querySelectorAll('[aria-label="Loại hoa"] a')].map((a) => a.textContent);
  const view = async (sp: Record<string, string> = {}) => render((await FlowerZonePage({ searchParams: Promise.resolve(sp) })) as never).container;

  it('chỉ hiện loại có món, không còn nút (0)', async () => {
    serve(4, (i) => ['Hồ Điệp Phú Quý', 'Rustic Noel', 'Warm Xmas', 'Ophelia Lane'][i]!);
    const c = await view();
    expect(kinds(c)).toEqual(['Lan hồ điệp (1)', 'Thông Noel (2)']);
    expect(c.querySelector('[data-testid="flower-filters"]')!.textContent).not.toContain('(0)');
  });
  it('tên bó hoa không nói hình thức: loại hoa lấy từ `zoneGroup`; loại mới (Bình hoa) chỉ hiện khi khu đã phân loại đủ', async () => {
    const serveGrouped = (grouped: number) =>
      mocks.get.mockImplementation(async (path: string) =>
        path === '/config/public'
          ? { flowerZoneEnabled: true }
          : { data: Array.from({ length: 10 }, (_, i) => ({ ...PRODUCT, id: `g${i}`, slug: `lveb-g${i}`, name: `Ophelia ${i}`, ...(i < grouped ? { zoneGroup: i < 2 ? 'bo-hoa' : 'binh-hoa' } : {}) })), meta: { page: 1, limit: 100, total: 10 } },
      );
    serveGrouped(5);
    expect(kinds(await view())).toEqual(['Bó hoa (2)']);
    serveGrouped(8);
    expect(kinds(await view())).toEqual(['Bó hoa (2)', 'Bình hoa (6)']);
  });
  it('lọc tầm giá còn ít món đã phân loại: loại mới vẫn hiện vì cả khu đã đủ; không lọc thì không tải danh mục hai lần', async () => {
    const all = Array.from({ length: 10 }, (_, i) => ({ ...PRODUCT, id: `g${i}`, slug: `lveb-g${i}`, name: `Ophelia ${i}`, ...(i < 8 ? { zoneGroup: 'binh-hoa' } : {}) }));
    mocks.get.mockImplementation(async (path: string, o?: { query?: { maxPrice?: number } }) => {
      if (path === '/config/public') return { flowerZoneEnabled: true };
      const data = o?.query?.maxPrice ? all.slice(7) : all;
      return { data, meta: { page: 1, limit: 100, total: data.length } };
    });
    expect(kinds(await view({ gia: 'duoi-500k' }))).toEqual(['Bình hoa (1)']);
    mocks.get.mockClear();
    await view();
    expect(productCalls().filter((c) => c.limit === 100)).toHaveLength(1);
  });
  it('loại đang chọn vẫn hiện dù 0 món, bấm vào thì bỏ lọc', async () => {
    serve(1, () => 'Hồ Điệp Phú Quý');
    const c = await view({ loai: 'gio-hoa' });
    expect(kinds(c)).toEqual(['Lan hồ điệp (1)', 'Giỏ hoa']);
    const on = c.querySelector('[aria-label="Loại hoa"] a[aria-current="true"]')!;
    expect(on.textContent).toBe('Giỏ hoa');
    expect(on.getAttribute('href')).toBe('/hoa-tuoi');
  });
  it('không loại nào có món: ẩn cả nhóm Loại hoa, nhóm Tầm giá còn', async () => {
    serve(1, () => 'Ophelia Lane');
    const c = await view();
    expect(c.querySelector('[aria-label="Loại hoa"]')).toBeNull();
    expect(c.querySelector('[aria-label="Tầm giá"]')).not.toBeNull();
  });
});

describe('FlowerZoneView: thanh chuyển khu', () => {
  it('không truyền tab (cờ khu tắt hoặc chỉ khu hoa): không có thanh chuyển khu', () => {
    const { container } = render(<FlowerZoneView products={[]} />);
    expect(container.querySelector('[data-testid="zone-switcher"]')).toBeNull();
  });
  it('có tab: thanh nằm trong .fz-root (dùng màu của khu hoa), Hoa là trang hiện tại', () => {
    const tabs = [{ key: 'main' as const, label: 'Homecare' }, { key: 'flower' as const, label: 'Hoa' }];
    const { container } = render(<FlowerZoneView products={[]} zoneTabs={tabs} />);
    const sw = container.querySelector('[data-testid="zone-switcher"]');
    expect(container.querySelector('[data-testid="flower-zone"]')?.contains(sw)).toBe(true);
    expect(sw?.getAttribute('data-zone-current')).toBe('flower');
    expect(sw?.classList.contains('zs-floral')).toBe(true);
  });
});

describe('FlowerZoneView', () => {
  it('có nhãn đối tác đúng chữ, một h1, thẻ sản phẩm dẫn tới trang sản phẩm', () => {
    const { container } = render(<FlowerZoneView products={[PRODUCT]} />);
    expect(container.textContent).toContain('Giao bởi La Vie Est Belle - Flower & Gift');
    expect(container.querySelectorAll('h1')).toHaveLength(1);
    expect(container.querySelector('.fz-grid [data-testid="flower-partner-badge"]')).toBeNull();
    expect(container.querySelector('.fz-grid')!.textContent).not.toContain('Giao bởi');
    expect(container.querySelector('a[href="/san-pham/lveb-rose"]')).not.toBeNull();
    // Ảnh thẻ là trang trí (alt rỗng): tên món là chữ của liên kết.
    expect(container.querySelector('.fz-grid a')!.textContent).toBe('Ceryneian Stem');
    expect(container.textContent).toContain('6.000.000');
  });

  it('chưa có sản phẩm: câu thông báo, không lưới rỗng', () => {
    const { container } = render(<FlowerZoneView products={[]} />);
    expect(container.querySelector('.fz-grid')).toBeNull();
    expect(container.textContent).toContain('đang được cập nhật');
  });

  it('hoa lên đầu: tiêu đề, phạm vi giao, ô tìm, bộ lọc rồi tới lưới; lời hứa, trợ lý, soạn thiệp và chuyển khu nằm sau lưới', () => {
    const tabs = [{ key: 'main' as const, label: 'Homecare' }, { key: 'flower' as const, label: 'Hoa' }];
    const { container } = render(<FlowerZoneView config={{ flowerZoneEnabled: true } as never} products={[PRODUCT]} zoneTabs={tabs} availableOccasions={['sinh-nhat']} concierge />);
    const order = ['h1', '[data-testid="zone-delivery-notes"]', '[data-testid="zone-search"]', '[data-testid="flower-filters"]', '.fz-grid', '.fz-promises', '[data-testid="flower-concierge"]', '[aria-label="Soạn thiệp và hẹn giờ giao"]', '[data-testid="zone-switcher"]', '.fz-foot'];
    const all = [...container.querySelectorAll('*')];
    const at = order.map((s) => all.indexOf(container.querySelector(s)!));
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it('loại hoa gập trong một nút; đang lọc loại nào thì nút ghi loại đó', () => {
    const box = (kind: 'bo-hoa' | null) => render(<FlowerZoneView products={[PRODUCT]} filter={{ occasion: null, band: null, kind }} />).container.querySelector<HTMLDetailsElement>('[data-testid="flower-kinds"]')!;
    expect(box(null).open).toBe(false);
    expect(box(null).querySelector('summary')!.textContent).toBe('Loại hoa');
    expect(box('bo-hoa').querySelector('summary')!.textContent).toBe('Bó hoa');
  });
});

describe('FlowerZoneView phân trang', () => {
  it('nhiều trang: có liên kết trước/sau giữ bộ lọc; một trang: không có thanh phân trang', () => {
    const { container } = render(<FlowerZoneView products={[PRODUCT as never]} filter={{ occasion: 'sinh-nhat', band: null, kind: null }} total={522} page={2} pages={22} />);
    expect(container.textContent).toContain('522 thiết kế');
    expect(container.querySelector('a[rel=prev]')?.getAttribute('href')).toBe('/hoa-tuoi?dip=sinh-nhat');
    expect(container.querySelector('a[rel=next]')?.getAttribute('href')).toBe('/hoa-tuoi?dip=sinh-nhat&trang=3');
    // Trang đã lọc là noindex: không dẫn máy tìm kiếm tới từng trang của nó.
    expect(container.querySelector('[data-zone-pager] ol')).toBeNull();
    const one = render(<FlowerZoneView products={[PRODUCT as never]} />);
    expect(one.container.querySelector('[data-zone-pager]')).toBeNull();
  });

  it('có liên kết thẳng tới đủ 22 trang, trang đang xem được đánh dấu', () => {
    const { container } = render(<FlowerZoneView products={[PRODUCT as never]} total={521} page={2} pages={22} />);
    const numbers = [...container.querySelectorAll('[data-zone-pager] ol a')];
    expect(numbers.map((a) => a.getAttribute('href'))).toEqual(['/hoa-tuoi', ...Array.from({ length: 21 }, (_, i) => `/hoa-tuoi?trang=${i + 2}`)]);
    expect(numbers.filter((a) => a.getAttribute('aria-current')).map((a) => a.textContent)).toEqual(['2']);
  });
});
