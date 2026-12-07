// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ get: vi.fn(), notFound: vi.fn(() => { throw new Error('NEXT_NOT_FOUND'); }) }));
vi.mock('@/lib/core-http-server', () => ({ createServerHttp: () => ({ get: mocks.get }) }));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));

import FlowerZonePage from './page';
import { FlowerZoneView } from './flower-zone-view';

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
      await expect(FlowerZonePage()).rejects.toThrow('NEXT_NOT_FOUND');
    }
    expect(mocks.notFound).toHaveBeenCalledTimes(3);
  });

  it('cờ bật: tải sản phẩm của gian hàng La Vie Est Belle', async () => {
    mocks.get.mockImplementation(async (path: string) => (path === '/config/public' ? { flowerZoneEnabled: true } : { data: [PRODUCT] }));
    const el = await FlowerZonePage();
    expect(mocks.get).toHaveBeenCalledWith('/products', { query: { storefront: 'la-vie-est-belle', limit: 24 } });
    expect((el as { props: { products: unknown[] } }).props.products).toHaveLength(1);
  });

  it('cờ bật nhưng danh sách lỗi: vẫn hiện trang với bộ sưu tập rỗng, không 404', async () => {
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/config/public') return { flowerZoneEnabled: true };
      throw new Error('down');
    });
    const el = await FlowerZonePage();
    expect((el as { props: { products: unknown[] } }).props.products).toEqual([]);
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
