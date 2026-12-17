// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ get: vi.fn(), notFound: vi.fn(() => { throw new Error('NEXT_NOT_FOUND'); }) }));
vi.mock('@/lib/core-http-server', () => ({ createServerHttp: () => ({ get: mocks.get }) }));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));

import FlowerZonePage, { generateMetadata } from './page';
import { FlowerZoneView } from './flower-zone-view';
import { FLOWER_OCCASIONS } from '@tubutree/app-core/flower-zone';

const propsOf = (el: unknown) => (el as { props: { children: { props: { products: unknown[] } }[] } }).props.children[1]!.props;
const PRODUCT = { id: 'p1', slug: 'lveb-rose', brand: 'La Vie Est Belle', name: 'Ceryneian Stem', thumbnail: 'https://cdn.lavieestbelle.vn/media/images/products/102026/a.jpg', basePrice: 6000000, salePrice: null, isFeatured: false, inStock: true };

beforeEach(() => {
  mocks.get.mockReset();
  mocks.notFound.mockClear();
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

  it('cờ bật: tải sản phẩm của gian hàng La Vie Est Belle', async () => {
    mocks.get.mockImplementation(async (path: string) => (path === '/config/public' ? { flowerZoneEnabled: true } : { data: [PRODUCT] }));
    const el = await FlowerZonePage({});
    expect(mocks.get).toHaveBeenCalledWith('/products', { query: { storefront: 'la-vie-est-belle', limit: 24 } });
    expect(propsOf(el).products).toHaveLength(1);
  });

  it('cờ bật nhưng danh sách lỗi: vẫn hiện trang với bộ sưu tập rỗng, không 404', async () => {
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/config/public') return { flowerZoneEnabled: true };
      throw new Error('down');
    });
    const el = await FlowerZonePage({});
    expect(propsOf(el).products).toEqual([]);
  });
});

describe('/hoa-tuoi: chip dịp chỉ hiện khi có món đang bán gắn thẻ', () => {
  const chips = (container: HTMLElement) => [...container.querySelectorAll('[aria-label="Dịp tặng"] a')].map((a) => a.textContent);
  const withTags = (tagged: Record<string, unknown[]>) =>
    mocks.get.mockImplementation(async (path: string, o?: { query?: { q?: string; inStock?: string } }) => {
      if (path === '/config/public') return { flowerZoneEnabled: true };
      const q = o?.query?.q;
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
    for (const o of FLOWER_OCCASIONS) expect(mocks.get).toHaveBeenCalledWith('/products', { query: { storefront: 'la-vie-est-belle', limit: 1, inStock: 'true', q: o.tag } });
  });
  it('dịp đang chọn trên địa chỉ vẫn hiện (để bấm bỏ) dù rỗng', async () => {
    withTags({});
    expect(chips(await view({ dip: 'noel' }))).toEqual(['Noel']);
  });
  it('lỗi khi đếm một dịp: ẩn chip đó, không làm sập trang', async () => {
    mocks.get.mockImplementation(async (path: string, o?: { query?: { q?: string } }) => {
      if (path === '/config/public') return { flowerZoneEnabled: true };
      if (o?.query?.q === 'dip-tet') throw new Error('down');
      return { data: o?.query?.q === 'dip-sinh-nhat' ? [PRODUCT] : [] };
    });
    expect(chips(await view())).toEqual(['Sinh nhật']);
  });
});

describe('/hoa-tuoi: bộ lọc + SEO', () => {
  const cfg = () => mocks.get.mockImplementation(async (path: string) => (path === '/config/public' ? { flowerZoneEnabled: true } : { data: [PRODUCT] }));
  it('không lọc: gọi API y như cũ và có CollectionPage JSON-LD', async () => {
    cfg();
    const el = (await FlowerZonePage({ searchParams: Promise.resolve({}) })) as { props: { children: [{ props: { dangerouslySetInnerHTML: { __html: string } } }] } };
    expect(mocks.get).toHaveBeenCalledWith('/products', { query: { storefront: 'la-vie-est-belle', limit: 24 } });
    expect(el.props.children[0].props.dangerouslySetInnerHTML.__html).toContain('CollectionPage');
  });
  it('lọc dịp + giá: q là thẻ dip-*, có minPrice/maxPrice; không JSON-LD CollectionPage ở trang lọc', async () => {
    cfg();
    const el = (await FlowerZonePage({ searchParams: Promise.resolve({ dip: 'sinh-nhat', gia: 'duoi-500k' }) })) as { props: { children: unknown[] } };
    expect(mocks.get).toHaveBeenCalledWith('/products', { query: { storefront: 'la-vie-est-belle', limit: 24, q: 'dip-sinh-nhat', maxPrice: 499999 } });
    expect(el.props.children[0]).toBeFalsy();
  });
  it('giá trị lọc lạ bị bỏ, không đi vào truy vấn', async () => {
    cfg();
    await FlowerZonePage({ searchParams: Promise.resolve({ dip: "x' OR 1=1", gia: '-1' }) });
    expect(mocks.get).toHaveBeenCalledWith('/products', { query: { storefront: 'la-vie-est-belle', limit: 24 } });
  });
  it('metadata: gốc có canonical + index; trang lọc noindex, canonical về gốc', async () => {
    const base = await generateMetadata({ searchParams: Promise.resolve({}) });
    expect(base.alternates?.canonical).toBe('/hoa-tuoi');
    expect(base.robots).toBeUndefined();
    const f = await generateMetadata({ searchParams: Promise.resolve({ dip: 'tet' }) });
    expect(f.alternates?.canonical).toBe('/hoa-tuoi');
    expect(f.robots).toEqual({ index: false, follow: true });
    expect(String(f.title)).toContain('Tết');
  });
  it('thanh lọc: 5 dịp + 3 giá là liên kết; chip đang chọn có aria-current, bấm lại để bỏ', () => {
    const { container } = render(<FlowerZoneView products={[]} filter={{ occasion: 'tet', band: null }} />);
    const links = [...container.querySelectorAll('[data-testid="flower-filters"] a')];
    expect(links.map((a) => a.textContent)).toEqual(['Sinh nhật', 'Khai trương', 'Tết', 'Chia buồn', 'Noel', 'Dưới 500k', '500k – 1tr', 'Trên 1tr', 'Bỏ lọc']);
    const tet = links.find((a) => a.textContent === 'Tết')!;
    expect(tet.getAttribute('aria-current')).toBe('true');
    expect(tet.getAttribute('href')).toBe('/hoa-tuoi');
    expect(links.find((a) => a.textContent === 'Sinh nhật')!.getAttribute('href')).toBe('/hoa-tuoi?dip=sinh-nhat');
    expect(links.find((a) => a.textContent === 'Trên 1tr')!.getAttribute('href')).toBe('/hoa-tuoi?dip=tet&gia=tren-1tr');
    expect(container.textContent).toContain('Chưa có mẫu hợp với lựa chọn này');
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
    expect(container.querySelectorAll('[data-testid="flower-partner-badge"]').length).toBeGreaterThanOrEqual(2);
    expect(container.querySelector('a[href="/san-pham/lveb-rose"]')).not.toBeNull();
    expect(container.querySelector('img')?.getAttribute('alt')).toBe('Ceryneian Stem');
    expect(container.textContent).toContain('6.000.000');
  });

  it('chưa có sản phẩm: câu thông báo, không lưới rỗng', () => {
    const { container } = render(<FlowerZoneView products={[]} />);
    expect(container.querySelector('.fz-grid')).toBeNull();
    expect(container.textContent).toContain('đang được cập nhật');
  });
});
