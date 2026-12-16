import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getPublicStorefront: vi.fn(), navigate: vi.fn(), getPublicConfig: vi.fn(), fetchFlash: vi.fn() }));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div data-testid="page">{children}</div>,
  useNavigate: () => mocks.navigate,
}));
vi.mock('../services/shop-api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchActiveFlashSales: mocks.fetchFlash,
  getPublicConfig: mocks.getPublicConfig,
}));
vi.mock('../services/storefront-api', () => ({ getPublicStorefront: mocks.getPublicStorefront }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));

import StorefrontViewPage from './storefront-view';

/** Ảnh fixture tự sinh (SVG nội tuyến, không tải ảnh ngoài, không ảnh của đối thủ). */
const fixtureImage = (label: string, color: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="${color}"/><text x="100" y="105" text-anchor="middle" font-size="24">${label}</text></svg>`)}`;

const P = (id: string, name: string, basePrice: number, salePrice: number | null = null) => ({
  id, slug: id, brand: 'Chodeli', name, thumbnail: fixtureImage(id, '#cfe8cf'), basePrice, salePrice, isFeatured: false, inStock: true,
});
const storefront = (slug: string) => ({
  id: 'sf1', slug, type: 'MERCHANT', isPartner: true, title: 'Gian hàng Khu', headerNote: null, ownerTier: null,
  avatarUrl: null, coverUrl: null, theme: 'default', referralCode: null,
  collections: [{ id: 'c1', title: 'Rau củ', kind: 'NORMAL', layout: 'GRID', comboDiscountPct: null, items: [{ product: P('p1', 'Rau muống 500g', 25000) }, { product: P('p2', 'Cà chua', 40000, 30000) }] }],
});

function renderPage(slug: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/s/${slug}`]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes><Route path="/s/:slug" element={<StorefrontViewPage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('StorefrontViewPage — gian hàng khu kiểu chợ (TB-84)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.fetchFlash.mockResolvedValue([]);
    mocks.getPublicStorefront.mockImplementation(async (slug: string) => storefront(slug));
  });

  it('gian hàng khu: lưới 2 cột, ảnh khung 1:1 hiện trọn (contain), giá kèm đơn vị khi tên có, giá khuyến mãi thắng giá gốc', async () => {
    mocks.getPublicConfig.mockResolvedValue({ zoneCards: [{ key: 'food', slug: 'an-ngon' }] });
    const { container } = renderPage('an-ngon');
    await waitFor(() => expect(container.querySelector('[data-zone-market]')).not.toBeNull());
    const grid = container.querySelector('[data-zone-market]') as HTMLElement;
    expect(grid.style.gridTemplateColumns).toBe('repeat(2, minmax(0, 1fr))');
    const frames = Array.from(container.querySelectorAll<HTMLElement>('[data-market-image]'));
    expect(frames).toHaveLength(2);
    for (const f of frames) expect(f.style.aspectRatio).toBe('1 / 1');
    const imgs = Array.from(container.querySelectorAll<HTMLImageElement>('[data-market-image] img'));
    expect(imgs).toHaveLength(2);
    for (const img of imgs) expect(img.style.objectFit).toBe('contain');
    const prices = Array.from(container.querySelectorAll('[data-market-price]')).map((n) => n.textContent);
    expect(prices[0]).toBe('25.000đ/ 500g');
    expect(prices[1]).toBe('30.000đ');
    expect(container.querySelector('[role="tablist"]')).toBeNull();
  });

  it('thanh chuyển khu: Homecare + Thực phẩm, khu đang xem có aria-current, một dòng gợi ý; không có Hoa (Mini App chưa đặt hoa được)', async () => {
    mocks.getPublicConfig.mockResolvedValue({ zoneCards: [{ key: 'food', slug: 'an-ngon' }], flowerZoneEnabled: true });
    const { container } = renderPage('an-ngon');
    await waitFor(() => expect(container.querySelector('[data-zone-switcher]')).not.toBeNull());
    const tabs = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-zone-switcher] nav button'));
    expect(tabs.map((b) => b.textContent)).toEqual(['Homecare', 'Thực phẩm']);
    expect(tabs[1]!.getAttribute('aria-current')).toBe('page');
    expect(container.querySelectorAll('[data-zone-cross-sell]')).toHaveLength(1);
    fireEvent.click(tabs[0]!);
    expect(mocks.navigate).toHaveBeenLastCalledWith('/browse');
    fireEvent.click(container.querySelector('[data-zone-cross-sell]')!);
    expect(mocks.navigate).toHaveBeenLastCalledWith('/browse');
  });

  it('bấm thẻ mở trang sản phẩm', async () => {
    mocks.getPublicConfig.mockResolvedValue({ zoneCards: [{ key: 'food', slug: 'an-ngon' }] });
    renderPage('an-ngon');
    fireEvent.click(await screen.findByLabelText('Rau muống 500g, 25.000đ mỗi 500g'));
    expect(mocks.navigate).toHaveBeenLastCalledWith('/product/p1');
  });

  it('dải giờ chốt chỉ có khi cấu hình trả giờ hợp lệ', async () => {
    // Dải giờ chốt là lời giao D+1 của khu Thực phẩm: chỉ vẽ khi khu food có giao diện chợ tươi (`foodZone`), không vẽ ở khu khác (quà tặng).
    mocks.getPublicConfig.mockResolvedValue({ zoneCards: [{ key: 'food', slug: 'an-ngon' }], zoneCutoff: '10:00', foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' } });
    const { container, unmount } = renderPage('an-ngon');
    await waitFor(() => expect(container.querySelector('[data-zone-cutoff]')).not.toBeNull());
    unmount();
    mocks.getPublicConfig.mockResolvedValue({ zoneCards: [{ key: 'food', slug: 'an-ngon' }] });
    const again = renderPage('an-ngon');
    await waitFor(() => expect(again.container.querySelector('[data-zone-market]')).not.toBeNull());
    expect(again.container.querySelector('[data-zone-cutoff]')).toBeNull();
  });

  it('khu quà tặng (không phải food) có giờ chốt trong cấu hình: không vẽ dải giờ chốt Thực phẩm', async () => {
    mocks.getPublicConfig.mockResolvedValue({ zoneCards: [{ key: 'gifts', slug: 'qua-tang' }], zoneCutoff: '10:00' });
    const { container } = renderPage('qua-tang');
    await waitFor(() => expect(container.querySelector('[data-zone-market]')).not.toBeNull());
    expect(container.querySelector('[data-zone-cutoff]')).toBeNull();
  });

  it('R10-LOWS-POST: khung chờ có minHeight dự phòng (WebView cũ không hỗ trợ aspect-ratio thì khung không xẹp về 0 rồi bật cao làm trang nhảy)', async () => {
    mocks.getPublicConfig.mockReturnValue(new Promise(() => undefined));
    const { container } = renderPage('an-ngon');
    await screen.findByRole('heading', { level: 1, name: 'Gian hàng Khu' });
    const sk = container.querySelector('[data-zone-pending]')!.firstElementChild as HTMLElement;
    const minHeight = sk.style.minHeight;
    const minPx = minHeight.endsWith('rem') ? parseFloat(minHeight) * 16 : parseInt(minHeight, 10);
    expect(minPx).toBeGreaterThanOrEqual(180);
    expect(sk.style.aspectRatio).toBe('3 / 2');
  });

  it('cấu hình công khai chưa về: chỉ khung chờ, không vẽ giao diện thường rồi mới đổi sang lưới chợ (W445)', async () => {
    let resolve!: (v: unknown) => void;
    mocks.getPublicConfig.mockReturnValue(new Promise((r) => { resolve = r; }));
    const { container } = renderPage('an-ngon');
    await screen.findByRole('heading', { level: 1, name: 'Gian hàng Khu' });
    expect(container.querySelector('[data-zone-pending]')).not.toBeNull();
    expect(container.querySelector('[role="tablist"]')).toBeNull();
    expect(container.querySelector('[data-zone-market]')).toBeNull();
    resolve({ zoneCards: [{ key: 'food', slug: 'an-ngon' }], zoneCutoff: '10:00' });
    await waitFor(() => expect(container.querySelector('[data-zone-market]')).not.toBeNull());
    expect(container.querySelector('[data-zone-pending]')).toBeNull();
  });

  it('cấu hình công khai treo quá lâu: sau trần chờ vẫn hiện gian hàng thường, không kẹt ở khung chờ (W445)', async () => {
    mocks.getPublicConfig.mockReturnValue(new Promise(() => undefined));
    const { container } = renderPage('an-ngon');
    await screen.findByRole('heading', { level: 1, name: 'Gian hàng Khu' });
    expect(container.querySelector('[data-zone-pending]')).not.toBeNull();
    await waitFor(() => expect(container.querySelector('[role="tabpanel"]')).not.toBeNull(), { timeout: 5000 });
    expect(container.querySelector('[data-zone-pending]')).toBeNull();
  }, 15000);

  it('cấu hình công khai lỗi: bỏ khung chờ, hiện gian hàng thường (W445)', async () => {
    mocks.getPublicConfig.mockRejectedValue(new Error('offline'));
    const { container } = renderPage('an-ngon');
    await waitFor(() => expect(container.querySelector('[role="tabpanel"]')).not.toBeNull());
    expect(container.querySelector('[data-zone-pending]')).toBeNull();
  });

  it('khối khu cách hàng nhãn cam kết một khoảng (W445)', async () => {
    mocks.getPublicConfig.mockResolvedValue({ zoneCards: [{ key: 'food', slug: 'an-ngon' }], zoneCutoff: '10:00' });
    const { container } = renderPage('an-ngon');
    await waitFor(() => expect(container.querySelector('[data-zone-body]')).not.toBeNull());
    expect((container.querySelector('[data-zone-body]') as HTMLElement).style.paddingTop).toBe('var(--space-inset-card)');
  });

  it('gian hàng thường (cờ tắt hoặc slug không thuộc khu): giao diện cũ, có tab, không lưới chợ, không dải giờ chốt', async () => {
    for (const cfg of [{}, { zoneCards: [{ key: 'food', slug: 'khac' }], zoneCutoff: '10:00' }]) {
      mocks.getPublicConfig.mockResolvedValue(cfg);
      const { container, unmount } = renderPage('an-ngon');
      await screen.findByRole('heading', { level: 1, name: 'Gian hàng Khu' });
      await waitFor(() => expect(container.querySelector('[role="tabpanel"]')).not.toBeNull());
      expect(container.querySelector('[data-zone-market]')).toBeNull();
      expect(container.querySelector('[data-zone-cutoff]')).toBeNull();
      unmount();
    }
  });
});

describe('StorefrontViewPage — khu thực phẩm "Giao bởi Chợ Deli" (cờ zones.food_enabled)', () => {
  const FOOD = { zoneCards: [{ key: 'food', slug: 'an-ngon' }], foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' }, zoneCutoff: '10:00' };
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.fetchFlash.mockResolvedValue([]);
    mocks.getPublicStorefront.mockImplementation(async (slug: string) => storefront(slug));
  });

  it('cờ bật: giao diện chợ tươi, đầu trang có nhãn đối tác và MỌI thẻ món mang nhãn "Giao bởi Chợ Deli"', async () => {
    mocks.getPublicConfig.mockResolvedValue(FOOD);
    const { container } = renderPage('an-ngon');
    await waitFor(() => expect(container.querySelector('[data-fresh-market-hero]')).not.toBeNull());
    expect(container.querySelector('[data-zone-theme="fresh-market"]')).not.toBeNull();
    expect(screen.getByText('Thực phẩm Chợ Deli')).toBeTruthy();
    const cards = container.querySelectorAll('[data-zone-market] li');
    expect(cards.length).toBe(2);
    for (const li of Array.from(cards)) expect(li.querySelector('.tubu-fm-card-badge')?.textContent).toBe('Giao bởi Chợ Deli');
    expect(container.querySelector('[data-zone-cutoff]')).not.toBeNull();
  });

  it('nhãn chỉ trên món của Chợ Deli: món thương hiệu khác trong cùng khu không mang nhãn', async () => {
    mocks.getPublicConfig.mockResolvedValue(FOOD);
    mocks.getPublicStorefront.mockImplementation(async (slug: string) => {
      const sf = storefront(slug);
      sf.collections[0]!.items.push({ product: { ...P('p3', 'Mật ong Linh', 90000), brand: 'Mật ong Linh' } });
      return sf;
    });
    const { container } = renderPage('an-ngon');
    await waitFor(() => expect(container.querySelectorAll('[data-zone-market] li').length).toBe(3));
    const badges = Array.from(container.querySelectorAll('[data-zone-market] li')).map((li) => li.querySelector('.tubu-fm-card-badge') !== null);
    expect(badges).toEqual([true, true, false]);
  });

  it('cờ tắt (API không trả foodZone): khu giữ lưới chợ thường, không giao diện chợ tươi, không nhãn', async () => {
    mocks.getPublicConfig.mockResolvedValue({ zoneCards: FOOD.zoneCards, zoneCutoff: '10:00' });
    const { container } = renderPage('an-ngon');
    await waitFor(() => expect(container.querySelector('[data-zone-market]')).not.toBeNull());
    expect(container.querySelector('[data-zone-theme]')).toBeNull();
    expect(container.querySelector('[data-fresh-market-hero]')).toBeNull();
    expect(container.querySelector('.tubu-fm-card-badge')).toBeNull();
  });

  it('khu quà tặng (không phải food) dù có foodZone: không đổi giao diện', async () => {
    mocks.getPublicConfig.mockResolvedValue({ ...FOOD, zoneCards: [{ key: 'gifts', slug: 'an-ngon' }] });
    const { container } = renderPage('an-ngon');
    await waitFor(() => expect(container.querySelector('[data-zone-market]')).not.toBeNull());
    expect(container.querySelector('[data-zone-theme]')).toBeNull();
  });
});
