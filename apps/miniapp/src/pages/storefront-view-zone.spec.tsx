import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getPublicStorefront: vi.fn(), navigate: vi.fn(), getPublicConfig: vi.fn(), fetchFlash: vi.fn(), fetchProducts: vi.fn() }));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div data-testid="page">{children}</div>,
  useNavigate: () => mocks.navigate,
}));
vi.mock('../services/shop-api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchActiveFlashSales: mocks.fetchFlash,
  getPublicConfig: mocks.getPublicConfig,
  fetchProducts: mocks.fetchProducts,
}));
vi.mock('../services/storefront-api', () => ({ getPublicStorefront: mocks.getPublicStorefront }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));

import StorefrontViewPage from './storefront-view';
import { OrderingPausedContext } from '../components/consult/ordering-paused';
import { viStorefront } from '../i18n/vi-storefront';

/** Thẻ món trong lưới khu, không tính ô dải cam kết chen sau hàng đầu. */
const CARDS = '[data-zone-market] > li:not([data-zone-insert])';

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

/** Món của gian hàng theo API `/products?storefront=`: mặc định đúng các món trong bộ sưu tập của gian (fixture), cắt trang theo `page`/`limit`. */
async function productsOfStorefront(params: Record<string, string | number>) {
  const sf = await mocks.getPublicStorefront(String(params.storefront));
  const all = sf.collections.flatMap((c: { items: { product: unknown }[] }) => c.items.map((i) => i.product));
  const limit = Number(params.limit);
  const page = Number(params.page);
  return { data: all.slice((page - 1) * limit, page * limit), meta: { total: all.length, page, limit, totalPages: Math.ceil(all.length / limit) } };
}

function renderPage(slug: string, search = '', paused = false) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <OrderingPausedContext.Provider value={paused}>
        <MemoryRouter initialEntries={[`/s/${slug}${search}`]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <Routes><Route path="/s/:slug" element={<StorefrontViewPage />} /></Routes>
        </MemoryRouter>
      </OrderingPausedContext.Provider>
    </QueryClientProvider>,
  );
}

describe('StorefrontViewPage — gian hàng khu kiểu chợ (TB-84)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.fetchFlash.mockResolvedValue([]);
    mocks.getPublicStorefront.mockImplementation(async (slug: string) => storefront(slug));
    mocks.fetchProducts.mockImplementation(productsOfStorefront);
  });

  it('đầu khu Thực phẩm: mở bán thì có giờ chốt; tạm ngưng đặt hàng thì chỉ còn nhãn đối tác và phạm vi giao', async () => {
    mocks.getPublicConfig.mockResolvedValue({ foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' }, zoneCards: [{ key: 'food', slug: 'an-ngon' }], zoneCutoff: '21:00' });
    const hero = async (paused: boolean) => {
      const { container, unmount } = renderPage('an-ngon', '', paused);
      await waitFor(() => expect(container.querySelector('[data-fresh-market-hero]')).not.toBeNull());
      const el = container.querySelector('[data-fresh-market-hero]')!;
      const out = { text: el.textContent, cutoff: el.querySelector('[data-zone-cutoff]') };
      unmount();
      return out;
    };
    expect((await hero(false)).cutoff).not.toBeNull();
    expect(await hero(true)).toEqual({ text: 'Giao bởi Chợ Deli · Chỉ giao TP.HCM', cutoff: null });
  });

  it('gian khu đọc MỌI món của gian (API theo gian, còn hàng) như web /thuc-pham, không chỉ bộ sưu tập; món Mua hộ có nhãn; "Xem thêm" tải trang sau; số món là tổng', async () => {
    mocks.getPublicConfig.mockResolvedValue({ zoneCards: [{ key: 'food', slug: 'an-ngon' }] });
    mocks.getPublicStorefront.mockImplementation(async (slug: string) => ({ ...storefront(slug), collections: [] }));
    const synced = Array.from({ length: 25 }, (_, i) => ({ ...P(`m${i}`, `Món ${i}`, 10000 + i), ...(i === 0 ? { preorder: true, illustrative: true } : {}) }));
    mocks.fetchProducts.mockImplementation(async (params: Record<string, string | number>) => {
      const limit = Number(params.limit);
      const page = Number(params.page);
      return { data: synced.slice((page - 1) * limit, page * limit), meta: { total: synced.length, page, limit, totalPages: Math.ceil(synced.length / limit) } };
    });
    const { container } = renderPage('an-ngon');
    await waitFor(() => expect(container.querySelectorAll(CARDS).length).toBe(20));
    expect(mocks.fetchProducts).toHaveBeenCalledWith(expect.objectContaining({ storefront: 'an-ngon', inStock: 'true', page: 1, limit: 20 }));
    const first = container.querySelector(CARDS)!;
    expect(first.textContent).toContain('Mua hộ đặt trước');
    expect(first.textContent).toContain('Hình minh hoạ');
    expect(screen.getByTestId('shop-stat').textContent).toBe('25 sản phẩm');
    fireEvent.click(screen.getByRole('button', { name: 'Xem thêm' }));
    await waitFor(() => expect(container.querySelectorAll(CARDS).length).toBe(25));
    expect(screen.queryByRole('button', { name: 'Xem thêm' })).toBeNull();
  });

  it('gian khu: chưa có tổng thì không hiện số món (không "0"); trang sau lặp món của trang trước (danh mục đổi giữa chừng) thì không vẽ trùng', async () => {
    mocks.getPublicConfig.mockResolvedValue({ zoneCards: [{ key: 'food', slug: 'an-ngon' }] });
    mocks.getPublicStorefront.mockImplementation(async (slug: string) => ({ ...storefront(slug), collections: [] }));
    const synced = Array.from({ length: 21 }, (_, i) => P(`m${i}`, `Món ${i}`, 10000 + i));
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    mocks.fetchProducts.mockImplementation(async (params: Record<string, string | number>) => {
      const page = Number(params.page);
      if (page === 1) await gate;
      const data = page === 1 ? synced.slice(0, 20) : [synced[19]!, synced[20]!];
      return { data, meta: { total: 21, page, limit: 20, totalPages: 2 } };
    });
    const { container } = renderPage('an-ngon');
    await waitFor(() => expect(container.querySelector('[data-zone-body]')).not.toBeNull());
    expect(screen.queryByTestId('shop-stat')).toBeNull();
    release();
    await waitFor(() => expect(container.querySelectorAll(CARDS).length).toBe(20));
    fireEvent.click(screen.getByRole('button', { name: 'Xem thêm' }));
    await waitFor(() => expect(container.querySelectorAll(CARDS).length).toBe(21));
  });

  describe('mở từ "Xem tất cả" ở trang tìm (?q=)', () => {
    const searchCalls = () => mocks.fetchProducts.mock.calls.map(([p]) => p as Record<string, unknown>);
    beforeEach(() => mocks.getPublicConfig.mockResolvedValue({ zoneCards: [{ key: 'food', slug: 'an-ngon' }] }));

    it('ô tìm điền sẵn, lưới tìm trong gian theo từ khoá, không loại món hết hàng (như ô tìm khu ở web)', async () => {
      const { container } = renderPage('an-ngon', '?q=th%E1%BB%8Bt%20b%C3%B2');
      await waitFor(() => expect(container.querySelector('[data-zone-market]')).not.toBeNull());
      expect((screen.getByRole('searchbox', { name: 'Tìm trong khu' }) as HTMLInputElement).value).toBe('thịt bò');
      expect(searchCalls()).toEqual([{ storefront: 'an-ngon', q: 'thịt bò', page: 1, limit: 20 }]);
      expect(container.querySelector('[data-zone-switcher]')).toBeNull();
    });

    it('gửi từ khoá khác hay xoá ô: ghi vào URL bằng replace, giữ ô tìm', async () => {
      renderPage('an-ngon', '?q=th%E1%BB%8Bt');
      const box = await screen.findByRole('searchbox', { name: 'Tìm trong khu' });
      fireEvent.change(box, { target: { value: ' cá hồi ' } });
      fireEvent.submit(box.closest('form')!);
      expect(mocks.navigate).toHaveBeenLastCalledWith('/s/an-ngon?q=c%C3%A1%20h%E1%BB%93i', expect.objectContaining({ replace: true }));
      fireEvent.click(screen.getByRole('button', { name: 'Xoá ô tìm' }));
      expect(mocks.navigate).toHaveBeenLastCalledWith('/s/an-ngon?q=', expect.objectContaining({ replace: true }));
    });

    it('?q= trống: cả gian hàng, ô tìm trống vẫn còn', async () => {
      const { container } = renderPage('an-ngon', '?q=');
      await waitFor(() => expect(container.querySelector('[data-zone-market]')).not.toBeNull());
      expect((screen.getByRole('searchbox', { name: 'Tìm trong khu' }) as HTMLInputElement).value).toBe('');
      expect(searchCalls()[0]).toMatchObject({ inStock: 'true' });
    });

    it('không có món khớp: nói rõ từ khoá, không bảo gian hàng trống', async () => {
      mocks.fetchProducts.mockResolvedValue({ data: [], meta: { total: 0, page: 1, limit: 20, totalPages: 0 } });
      renderPage('an-ngon', '?q=zzz');
      expect(await screen.findByText('Không thấy món nào khớp “zzz” trong khu này.')).toBeTruthy();
      expect(screen.queryByText(viStorefront.emptyHeading)).toBeNull();
    });

    it('gian đối tác không có trong zoneCards (khu Hoa, hay khu Thực phẩm khi thẻ khu tắt) vẫn tìm được; gian CTV thì không', async () => {
      mocks.getPublicConfig.mockResolvedValue({ flowerZoneEnabled: true });
      const { container, unmount } = renderPage('la-vie-est-belle', '?q=hoa%20h%E1%BB%93ng');
      expect(((await screen.findByRole('searchbox', { name: 'Tìm trong khu' })) as HTMLInputElement).value).toBe('hoa hồng');
      await waitFor(() => expect(container.querySelector('[data-zone-market]')).not.toBeNull());
      expect(searchCalls()).toEqual([{ storefront: 'la-vie-est-belle', q: 'hoa hồng', page: 1, limit: 20 }]);
      unmount();
      mocks.fetchProducts.mockClear();
      mocks.getPublicStorefront.mockImplementation(async (slug: string) => ({ ...storefront(slug), type: 'CTV', isPartner: false }));
      renderPage('ctv-lan', '?q=hoa');
      await screen.findByRole('tablist');
      expect(screen.queryByRole('searchbox')).toBeNull();
      expect(searchCalls().some((p) => p.storefront === 'ctv-lan')).toBe(false);
    });

    it('món hết hàng trong kết quả có nhãn "Tạm hết hàng", đọc được bằng trình đọc màn hình', async () => {
      mocks.fetchProducts.mockResolvedValue({ data: [{ ...P('h1', 'Thịt bò xay', 90000), inStock: false }], meta: { total: 1, page: 1, limit: 20, totalPages: 1 } });
      renderPage('an-ngon', '?q=th%E1%BB%8Bt');
      const item = await screen.findByRole('button', { name: /Thịt bò xay.*Tạm hết hàng/ });
      expect(item.textContent).toContain('Tạm hết hàng');
    });

    it('vào thẳng gian khu (không có ?q=): không có ô tìm, như cũ', async () => {
      const { container } = renderPage('an-ngon');
      await waitFor(() => expect(container.querySelector('[data-zone-market]')).not.toBeNull());
      expect(screen.queryByRole('searchbox')).toBeNull();
    });
  });

  it('gian khu chưa có món nào: trạng thái rỗng, không lưới trống', async () => {
    mocks.getPublicConfig.mockResolvedValue({ zoneCards: [{ key: 'food', slug: 'an-ngon' }] });
    mocks.getPublicStorefront.mockImplementation(async (slug: string) => ({ ...storefront(slug), collections: [] }));
    const { container } = renderPage('an-ngon');
    await waitFor(() => expect(container.querySelector('[data-zone-body]')).not.toBeNull());
    await screen.findByText(viStorefront.emptyHeading);
    expect(container.querySelector('[data-zone-market]')).toBeNull();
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

  it('thanh chuyển khu: Homecare + Thực phẩm, khu đang xem có aria-current, không dòng gợi ý; không có Hoa (Mini App chưa đặt hoa được)', async () => {
    mocks.getPublicConfig.mockResolvedValue({ zoneCards: [{ key: 'food', slug: 'an-ngon' }], flowerZoneEnabled: true });
    const { container } = renderPage('an-ngon');
    await waitFor(() => expect(container.querySelector('[data-zone-switcher]')).not.toBeNull());
    const tabs = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-zone-switcher] nav button'));
    expect(tabs.map((b) => b.textContent)).toEqual(['Homecare', 'Thực phẩm']);
    expect(tabs[1]!.getAttribute('aria-current')).toBe('page');
    expect(container.querySelector('[data-zone-cross-sell]')).toBeNull();
    fireEvent.click(tabs[0]!);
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
    mocks.fetchProducts.mockImplementation(productsOfStorefront);
  });

  it('cờ bật: giao diện chợ tươi, đầu trang có nhãn đối tác và MỌI thẻ món mang nhãn "Giao bởi Chợ Deli"', async () => {
    mocks.getPublicConfig.mockResolvedValue(FOOD);
    const { container } = renderPage('an-ngon');
    await waitFor(() => expect(container.querySelector('[data-fresh-market-hero]')).not.toBeNull());
    expect(container.querySelector('[data-zone-theme="fresh-market"]')).not.toBeNull();
    await waitFor(() => expect(container.querySelectorAll(CARDS).length).toBe(2));
    const cards = container.querySelectorAll(CARDS);
    for (const li of Array.from(cards)) expect(li.querySelector('.tubu-fm-card-badge')?.textContent).toBe('Giao bởi Chợ Deli');
    expect(container.querySelector('[data-zone-cutoff]')).not.toBeNull();
  });

  it('món lên trước: một dòng giao hàng, hai món đầu, cam kết, món còn lại, rồi mới tới lời mời sang khu khác', async () => {
    mocks.getPublicConfig.mockResolvedValue(FOOD);
    mocks.getPublicStorefront.mockImplementation(async (slug: string) => {
      const sf = storefront(slug);
      sf.collections[0]!.items.push({ product: P('p3', 'Mật ong', 90000) });
      return sf;
    });
    const { container } = renderPage('an-ngon');
    await waitFor(() => expect(container.querySelectorAll(CARDS).length).toBe(3));
    const line = container.querySelector('[data-fresh-market-hero]')!;
    expect(line.textContent).toMatch(/^Giao bởi Chợ Deli · Chỉ giao TP\.HCM · .*10:00/);
    expect(line.querySelector('[data-zone-cutoff]')).not.toBeNull();
    const order = Array.from(container.querySelectorAll(`[data-fresh-market-hero], ${CARDS}, [data-testid="storefront-trust"], [data-zone-switcher]`)).map((e) =>
      e.matches(CARDS) ? 'món' : e.matches('[data-testid="storefront-trust"]') ? 'cam kết' : e.matches('[data-zone-switcher]') ? 'khu khác' : 'giao hàng',
    );
    expect(order).toEqual(['giao hàng', 'món', 'món', 'cam kết', 'món', 'khu khác']);
  });

  it('gian khu rỗng hoặc đang tìm: dải cam kết vẫn còn, một lần', async () => {
    mocks.getPublicConfig.mockResolvedValue(FOOD);
    mocks.getPublicStorefront.mockImplementation(async (slug: string) => ({ ...storefront(slug), collections: [] }));
    const { unmount } = renderPage('an-ngon');
    await screen.findByText(viStorefront.emptyHeading);
    expect(screen.getAllByTestId('storefront-trust')).toHaveLength(1);
    unmount();
    renderPage('an-ngon', '?q=zzz');
    await screen.findByText('Không thấy món nào khớp “zzz” trong khu này.');
    expect(screen.getAllByTestId('storefront-trust')).toHaveLength(1);
  });

  it('nhãn chỉ trên món của Chợ Deli: món thương hiệu khác trong cùng khu không mang nhãn', async () => {
    mocks.getPublicConfig.mockResolvedValue(FOOD);
    mocks.getPublicStorefront.mockImplementation(async (slug: string) => {
      const sf = storefront(slug);
      sf.collections[0]!.items.push({ product: { ...P('p3', 'Mật ong Linh', 90000), brand: 'Mật ong Linh' } });
      return sf;
    });
    const { container } = renderPage('an-ngon');
    await waitFor(() => expect(container.querySelectorAll(CARDS).length).toBe(3));
    const badges = Array.from(container.querySelectorAll(CARDS)).map((li) => li.querySelector('.tubu-fm-card-badge') !== null);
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
