// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ get: vi.fn(), notFound: vi.fn(() => { throw new Error('NEXT_NOT_FOUND'); }) }));
vi.mock('@/lib/core-http-server', () => ({ createServerHttp: () => ({ get: mocks.get }) }));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));

import FlowerZonePage, { generateMetadata } from './page';
import { FlowerZoneView } from './flower-zone-view';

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
  it('lọc loại hoa: đọc hết các trang 50 món rồi lọc theo tên; chỉ món đúng loại', async () => {
    const mk = (id: string, name: string) => ({ ...PRODUCT, id, slug: id, name });
    mocks.get.mockImplementation(async (path: string, opts?: { query?: { page?: number } }) => {
      if (path === '/config/public') return { flowerZoneEnabled: true };
      const page = opts?.query?.page ?? 1;
      return { data: page === 1 ? [mk('a', 'Giỏ hoa hồng'), mk('b', 'Bó hoa tulip')] : [mk('c', 'Giỏ hoa hướng dương')], meta: { page, limit: 50, total: 120 } };
    });
    const el = await FlowerZonePage({ searchParams: Promise.resolve({ loai: 'gio-hoa' }) });
    const pages = mocks.get.mock.calls.filter((c) => c[0] === '/products').map((c) => (c[1] as { query: { page: number; limit: number } }).query);
    expect(pages.map((q) => q.page).sort()).toEqual([1, 2, 3]);
    expect(pages.every((q) => q.limit === 50)).toBe(true);
    expect((propsOf(el).products as { id: string }[]).map((p) => p.id)).toEqual(['a', 'c', 'c']);
  });
  it('lọc loại hoa mà trang đầu lỗi: trang rỗng, không sập', async () => {
    mocks.get.mockImplementation(async (path: string) => { if (path === '/config/public') return { flowerZoneEnabled: true }; throw new Error('down'); });
    expect(propsOf(await FlowerZonePage({ searchParams: Promise.resolve({ loai: 'bo-hoa' }) })).products).toEqual([]);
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
  it('thanh lọc: 5 loại hoa + 4 dịp + 3 giá là liên kết; chip đang chọn có aria-current, bấm lại để bỏ', () => {
    const { container } = render(<FlowerZoneView products={[]} filter={{ occasion: 'tet', band: null, kind: null }} />);
    const links = [...container.querySelectorAll('[data-testid="flower-filters"] a')];
    expect(links.map((a) => a.textContent)).toEqual(['Lan hồ điệp', 'Thông Noel', 'Kệ chúc mừng', 'Giỏ hoa', 'Bó hoa', 'Sinh nhật', 'Khai trương', 'Tết', 'Chia buồn', 'Dưới 500k', '500k – 1tr', 'Trên 1tr', 'Bỏ lọc']);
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
