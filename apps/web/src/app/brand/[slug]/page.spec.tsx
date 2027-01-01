// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, type ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { click, flush, render, type Rendered } from '@/test-utils/dom';
import BrandPage, { generateMetadata, revalidate } from './page';

const mocks = vi.hoisted(() => ({ brand: null as unknown, landing: null as unknown }));
vi.mock('@/lib/core-http-server', () => ({
  createServerHttp: () => ({
    get: async (path: string) => {
      if (path !== '/catalog/refill-pairs/landing') throw new Error(`đường dẫn lạ ${path}`);
      if (mocks.landing instanceof Error) throw mocks.landing;
      return mocks.landing;
    },
  }),
}));

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'guest' }));
vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => null, useAuth: () => ({ retrySession: vi.fn() }) }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
vi.mock('@/lib/shop-client', () => ({ getActiveFlashSales: async () => [], getCart: async () => ({ itemCount: 0 }) }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a data-next-link="" href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getBrand: async () => mocks.brand,
}));

const BRAND = {
  name: 'Bồ Hòn Xanh',
  slug: 'bo-hon',
  followerCount: 12,
  tagline: 'Giặt sạch, nhẹ với đất',
  story: 'Câu chuyện\nnhiều dòng',
  storyImages: [] as string[],
  origin: null as string | null,
  isVerified: true,
  coverUrl: null,
  logoUrl: null,
  certifications: [{ code: 'ORG', label: 'Hữu cơ' }],
  promotions: [
    { id: 'pr1', title: 'Giảm 10%', subtitle: 'Tuần lễ xanh', themeColor: '#123456', endAt: '2099-01-01T00:00:00Z' },
    { id: 'pr2', title: 'Quà tặng', subtitle: null, themeColor: null, couponCode: null, endAt: '2099-01-01T00:00:00Z' },
    { id: 'pr3', title: 'Mã xanh', subtitle: null, themeColor: null, couponCode: 'XANH10', endAt: '2099-01-01T00:00:00Z' },
  ],
  products: [
    { id: 'p1', name: 'Nước rửa chén', slug: 'nuoc-rua-chen', thumbnail: null, basePrice: 90000, salePrice: 80000, sold: 12 },
  ],
  dealerRewards: [{ id: 'd1', title: 'Thưởng quý', description: 'Đạt chỉ tiêu', threshold: 5_000_000, period: 'QUARTER' }],
};

const html = async () => {
  const el = (await BrandPage({ params: Promise.resolve({ slug: 'bo-hon' }) })) as ReactElement;
  const box = document.createElement('div');
  box.innerHTML = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>{el}</QueryClientProvider>);
  return box;
};

let mounted: Rendered | undefined;
const live = async () => {
  mounted = render((await BrandPage({ params: Promise.resolve({ slug: 'bo-hon' }) })) as ReactElement);
  await flush();
  return mounted.container;
};
const tabBtn = (c: HTMLElement, name: string) => Array.from(c.querySelectorAll<HTMLElement>('[role="tab"]')).find((t) => t.textContent === name)!;

const refillPair = (bottleSlug: string, refillSlug: string) => ({
  bottle: { productId: `b-${bottleSlug}`, slug: bottleSlug, name: `Chai ${bottleSlug} 500ml`, thumbnail: null, price: 68_000, compareAt: null, sizeLabel: '500ml', inStock: true },
  refill: { productId: `r-${refillSlug}`, slug: refillSlug, name: `Túi ${refillSlug} 2L`, thumbnail: null, variationId: `v-${refillSlug}`, price: 200_000, compareAt: null, sizeLabel: '2L', inStock: true, tubu: true },
  savingPct: 26,
});

beforeEach(() => {
  // Tab đang chọn nằm ở query (useShallowTab): jsdom giữ URL giữa các ca, ca sau phải bắt đầu từ URL trần.
  window.history.replaceState(null, '', '/');
  mocks.brand = BRAND;
  mocks.landing = { enabled: false, pairs: [] };
});
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

describe('trang thương hiệu /brand/[slug] — lối vào Tiết kiệm với Refill', () => {
  const link = (c: HTMLElement) => c.querySelector<HTMLAnchorElement>('a[data-testid="brand-refill-landing"]');

  it('nhãn có chai (hoặc gói) trên trang Refill: link thật trong HTML máy chủ ở tab Shop, chỉ hiện từ md (điện thoại giữ đúng Mini App)', async () => {
    mocks.landing = { enabled: true, pairs: [refillPair('nuoc-rua-chen', 'refill-nuoc-rua-chen-2l')] };
    const a = link(await html());
    expect(a?.getAttribute('href')).toBe('/tiet-kiem-refill');
    expect(a?.textContent).toBe('Tiết kiệm với Refill · Túi, can Refill rẻ hơn mua chai mới');
    expect(a!.className.split(/\s+/)).toEqual(expect.arrayContaining(['hidden', 'md:inline-flex', 'min-h-11']));
    mocks.landing = { enabled: true, pairs: [refillPair('chai-khac', 'nuoc-rua-chen')] };
    expect(link(await html())).not.toBeNull();
  });

  it('API trả refillProductSlugs (xét mọi sản phẩm của nhãn): có link dù cặp của nhãn nằm ngoài 30 món trang nhận; hasRefillProducts=false thì không', async () => {
    mocks.landing = { enabled: true, pairs: [refillPair('chai-mon-45', 'tui-mon-45')] };
    mocks.brand = { ...BRAND, hasRefillProducts: true, refillProductSlugs: ['chai-mon-45'] };
    expect(link(await html())?.getAttribute('href')).toBe('/tiet-kiem-refill');
    mocks.brand = { ...BRAND, hasRefillProducts: false, refillProductSlugs: [] };
    mocks.landing = { enabled: true, pairs: [refillPair('nuoc-rua-chen', 'refill-nuoc-rua-chen-2l')] };
    expect(link(await html())).toBeNull();
  });

  it('nhãn có cặp trong bảng nhưng trang Refill không hiện cặp đó (gói không rẻ hơn, ngoài 60 cặp đầu): không có link', async () => {
    mocks.brand = { ...BRAND, hasRefillProducts: true, refillProductSlugs: ['chai-mon-45', 'tui-mon-45'] };
    mocks.landing = { enabled: true, pairs: [refillPair('chai-nhan-khac', 'tui-nhan-khac')] };
    expect(link(await html())).toBeNull();
    const pricier = refillPair('chai-mon-45', 'tui-mon-45');
    mocks.landing = { enabled: true, pairs: [{ ...pricier, refill: { ...pricier.refill, price: 400_000 }, savingPct: null }] };
    expect(link(await html())).toBeNull();
  });

  it('hasRefillProducts=true nhưng trang Refill rỗng (cờ tắt) hay lỗi: không có link', async () => {
    mocks.brand = { ...BRAND, hasRefillProducts: true, refillProductSlugs: ['chai-mon-45'] };
    mocks.landing = { enabled: false, pairs: [] };
    expect(link(await html())).toBeNull();
    mocks.landing = new Error('down');
    expect(link(await html())).toBeNull();
  });

  it('nhãn không có hàng trên trang Refill, cờ tắt (rỗng) hay API Refill lỗi: không có link, trang vẫn dựng', async () => {
    mocks.landing = { enabled: true, pairs: [refillPair('chai-nhan-khac', 'tui-nhan-khac')] };
    expect(link(await html())).toBeNull();
    mocks.landing = { enabled: false, pairs: [] };
    expect(link(await html())).toBeNull();
    mocks.landing = new Error('down');
    const c = await html();
    expect(link(c)).toBeNull();
    expect(c.querySelector('h1')?.textContent).toContain('Bồ Hòn Xanh');
  });
});

describe('trang thương hiệu /brand/[slug] — khung shop giống Mini App', () => {
  it('thương hiệu không có trong dữ liệu thì trả 404', async () => {
    mocks.brand = null;
    await expect(BrandPage({ params: Promise.resolve({ slug: 'khong-co' }) })).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('h1 là tên; huy hiệu Chính hãng có icon SVG (không dấu ✓); không chính hãng thì không có huy hiệu', async () => {
    const box = await html();
    expect(box.querySelector('h1')!.textContent).toBe('Bồ Hòn Xanh');
    const badge = Array.from(box.querySelectorAll('span')).find((x) => x.textContent === 'Chính hãng')!;
    expect(badge.querySelector('svg')).not.toBeNull();
    expect(badge.textContent).not.toContain('✓');
    mocks.brand = { ...BRAND, isVerified: false };
    expect((await html()).textContent).not.toContain('Chính hãng');
  });

  it('tiêu đề trang gắn chữ "chính hãng" (không phải ký hiệu ✓) cho nhãn chính hãng; nhãn thường không có', async () => {
    const meta = await generateMetadata({ params: Promise.resolve({ slug: 'bo-hon' }) });
    expect(meta.title).toBe('Bồ Hòn Xanh chính hãng');
    expect((meta.openGraph as { title: string }).title).toBe('Bồ Hòn Xanh chính hãng — Tubu Tree');
    mocks.brand = { ...BRAND, isVerified: false };
    expect((await generateMetadata({ params: Promise.resolve({ slug: 'bo-hon' }) })).title).toBe('Bồ Hòn Xanh');
  });

  it('metadata: tiêu đề là tên nhãn (template gốc thêm hậu tố), canonical không mang ?ref=, og đủ siteName/locale/url/ảnh', async () => {
    const meta = await generateMetadata({ params: Promise.resolve({ slug: 'bo-hon' }) });
    expect(meta.title).toBe('Bồ Hòn Xanh chính hãng');
    expect(meta.description).toBe('Giặt sạch, nhẹ với đất. Mua sản phẩm Bồ Hòn Xanh chính hãng tại Tubu Tree, giao nhanh toàn quốc.');
    expect(meta.alternates).toEqual({ canonical: '/brand/bo-hon' });
    expect(meta.openGraph).toMatchObject({ type: 'website', siteName: 'Tubu Tree', locale: 'vi_VN', url: '/brand/bo-hon', title: 'Bồ Hòn Xanh chính hãng — Tubu Tree' });
    expect((meta.openGraph as { images: { url: string }[] }).images[0]!.url).toBeTruthy();
  });

  it('nhãn không có ảnh nào thì og dùng ảnh mặc định; mô tả không còn câu chung chung khi thiếu khẩu hiệu', async () => {
    mocks.brand = { ...BRAND, tagline: null, coverUrl: null, logoUrl: null, products: [] };
    const meta = await generateMetadata({ params: Promise.resolve({ slug: 'bo-hon' }) });
    expect((meta.openGraph as { images: { url: string }[] }).images).toEqual([expect.objectContaining({ url: '/opengraph-image.png', width: 1200 })]);
    expect(meta.description).toContain('Bồ Hòn Xanh');
    expect((meta.description as string).length).toBeLessThanOrEqual(160);
  });

  it('điện thoại có nút Giỏ 44×44 nổi góc phải trên, đối xứng nút lùi bên trái (một chạm vào /gio-hang); từ md ẩn vì thanh đầu của web đã có giỏ', async () => {
    const box = await html();
    const cart = box.querySelector<HTMLAnchorElement>('a[aria-label="Giỏ hàng"]')!;
    expect(cart.getAttribute('href')).toBe('/gio-hang');
    expect(cart.className).toContain('h-11');
    expect(cart.className).toContain('w-11');
    expect(cart.className).toContain('md:hidden');
    const wrap = cart.parentElement!;
    expect(wrap.className).toContain('md:hidden');
    expect(wrap.getAttribute('style')).toContain('position:fixed');
    expect(wrap.getAttribute('style')).toContain('z-index:40');
    expect(wrap.getAttribute('style')).toContain('right:var(--space-inline-md)');
  });

  it('JSON-LD là một @graph CollectionPage (tên nhãn không dấu ✓, ItemList các thẻ nổi bật trong HTML) + BreadcrumbList Trang chủ › nhãn', async () => {
    const box = await html();
    const ld = Array.from(box.querySelectorAll('script[type="application/ld+json"]')).map((s) => JSON.parse(s.textContent!));
    expect(ld).toHaveLength(1);
    const [page, crumbs] = ld[0]['@graph'];
    expect(page).toMatchObject({ '@type': 'CollectionPage', url: 'https://tubutree.com/brand/bo-hon', name: 'Bồ Hòn Xanh', inLanguage: 'vi' });
    expect(page.mainEntity.itemListElement).toEqual([
      { '@type': 'ListItem', position: 1, url: 'https://tubutree.com/san-pham/nuoc-rua-chen', name: 'Nước rửa chén' },
    ]);
    expect(crumbs['@type']).toBe('BreadcrumbList');
    expect(crumbs.itemListElement.map((i: { name: string }) => i.name)).toEqual(['Trang chủ', 'Bồ Hòn Xanh']);
    expect(crumbs.itemListElement[1].item).toBe('https://tubutree.com/brand/bo-hon');
  });

  it('ItemList chỉ gồm 10 thẻ nổi bật của tab Shop (đúng các thẻ trong HTML máy chủ), không đủ 30 món của API', async () => {
    mocks.brand = { ...BRAND, products: Array.from({ length: 30 }, (_, i) => ({ ...BRAND.products[0]!, id: `p${i}`, slug: `sp-${i}`, name: `SP ${i}` })) };
    const box = await html();
    const ld = JSON.parse(box.querySelector('script[type="application/ld+json"]')!.textContent!);
    expect(ld['@graph'][0].mainEntity.numberOfItems).toBe(10);
  });

  it('metadata có thẻ twitter cùng tiêu đề với og; ảnh bìa nhãn đi vào cả og lẫn twitter', async () => {
    mocks.brand = { ...BRAND, coverUrl: 'https://cdn.test/bia.jpg' };
    const meta = await generateMetadata({ params: Promise.resolve({ slug: 'bo-hon' }) });
    expect(meta.twitter).toMatchObject({ card: 'summary_large_image', title: 'Bồ Hòn Xanh chính hãng — Tubu Tree', images: ['https://cdn.test/bia.jpg'] });
    expect((meta.openGraph as { images: unknown[] }).images).toEqual(['https://cdn.test/bia.jpg']);
  });

  it('ảnh bìa chỉ hiện khi có ảnh thật; avatar là biểu tượng lá không chữ cái, không gradient', async () => {
    mocks.brand = { ...BRAND, coverUrl: 'https://cdn.test/bia.jpg' };
    expect((await html()).querySelector('[data-testid="shop-cover"] img')).not.toBeNull();
    mocks.brand = BRAND;
    const box = await html();
    expect(box.querySelector('[data-testid="shop-cover"]')).toBeNull();
    expect(box.innerHTML).not.toContain('linear-gradient');
    const avatar = box.querySelector('[data-testid="shop-avatar"]')!;
    expect(avatar.querySelector('svg')).not.toBeNull();
    expect(avatar.textContent).toBe('');
  });

  it('đầu shop gọn, không khung thẻ hai ô ở máy tính', async () => {
    const box = await html();
    expect(box.querySelector('[data-testid="shop-header-compact"]')).not.toBeNull();
    expect(box.querySelector('[data-testid="store-head"]')!.className).toBe('contents md:block');
  });

  it('món đứng trước mã giảm giá, chứng nhận và câu chuyện', async () => {
    const box = await html();
    const h2 = Array.from(box.querySelectorAll('h2')).map((h) => h.textContent);
    expect(h2.slice(0, 4)).toEqual(['Sản phẩm nổi bật', 'Mã giảm giá của shop', 'Chứng nhận', 'Câu chuyện thương hiệu']);
  });

  it('số liệu là một dòng dưới tên: số 0 ẩn, số sản phẩm nằm ở tab; tab Shop, Sản phẩm (1), Câu chuyện', async () => {
    const stat = (box: HTMLElement) => Array.from(box.querySelectorAll('[data-testid="shop-stat"]')).map((x) => x.textContent ?? '');
    mocks.brand = { ...BRAND, followerCount: 0 };
    expect(stat(await html()).join()).not.toContain('theo dõi');
    mocks.brand = BRAND;
    const box = await html();
    expect(stat(box)).toContain('12 người theo dõi');
    expect(stat(box).join()).not.toContain('sản phẩm');
    expect(Array.from(box.querySelectorAll('[role="tab"]')).map((t) => t.textContent)).toEqual(['Shop', 'Sản phẩm (1)', 'Câu chuyện']);
  });

  it('có tổng sản phẩm lớn hơn danh sách 30 món: tab dùng tổng thật, lối "Tất cả" không lặp số', async () => {
    mocks.brand = { ...BRAND, productCount: 45 };
    const box = await html();
    expect(tabBtn(box, 'Sản phẩm (45)')).toBeDefined();
    expect(box.querySelector('[data-testid="brand-featured"]')!.textContent).toContain('Tất cả');
    expect(box.querySelector('[data-testid="brand-featured"]')!.textContent).not.toContain('(45)');
  });

  it('nhãn có đoạn kể vùng: không in dòng "Nguyên liệu" lặp ý; đoạn kể riêng của nhãn thì giữ dòng đó', async () => {
    mocks.brand = { ...BRAND, slug: 'fuwa3e', name: 'Fuwa3e', story: null, origin: null, storyImages: [] };
    const plain = (await html()).querySelector('[data-testid="brand-origin"]')!.textContent;
    expect(plain).toContain('vỏ dứa hữu cơ Thanh Hóa');
    expect(plain).not.toContain('Nguyên liệu:');
    mocks.brand = { ...BRAND, slug: 'fuwa3e', name: 'Fuwa3e', story: 'Câu chuyện nhà làm.', origin: null };
    const c = await live();
    click(tabBtn(c, 'Câu chuyện'));
    await flush();
    expect(c.querySelector('[data-testid="brand-origin"]')!.textContent).toContain('Nguyên liệu: Enzyme vỏ dứa & bồ hòn');
  });

  it('khung trang rộng như các trang khác (D7-28); ở điện thoại không đệm vì ảnh bìa tràn mép', async () => {
    const main = (await html()).querySelector('main')!;
    expect(main.className).toContain('max-w-frame');
    expect(main.className).not.toContain('max-w-3xl');
    expect(main.className).toContain('max-md:p-0');
  });

  it('chứng nhận là huy hiệu trong hàng cuộn ngang', async () => {
    const box = await html();
    expect(Array.from(box.querySelectorAll('h2')).map((h) => h.textContent)).toContain('Chứng nhận');
    expect(box.querySelector('[role="region"][aria-label="Chứng nhận"]')!.textContent).toBe('Hữu cơ');
  });

  it('khuyến mãi là phiếu chip: có mã thì có nút Sao chép và mã hiện ở hàng riêng, không mã chỉ là thông tin', async () => {
    const box = await html();
    const vouchers = box.querySelector('[data-testid="brand-vouchers"]')!;
    expect(vouchers.textContent).toContain('Giảm 10%');
    expect(vouchers.textContent).toContain('Quà tặng');
    expect(Array.from(vouchers.querySelectorAll('button')).map((b) => b.textContent)).toEqual(['Sao chép']);
    expect(Array.from(vouchers.querySelectorAll('[data-testid="voucher-code"]')).map((c) => c.textContent)).toEqual(['XANH10']);
  });

  it('chip khuyến mãi: phụ đề dài hơn 2 dòng bị cắt nhưng mã vẫn ở hàng riêng, nguyên vẹn; khuyến mãi không mã không có hàng mã', async () => {
    const long = 'Tri ân khách hàng thân thiết của thương hiệu nhân dịp khai trương gian hàng mới, áp dụng cho mọi sản phẩm trong kho và mọi đơn từ 250.000đ trở lên với mã NHANLOCXANH2026';
    mocks.brand = {
      ...BRAND,
      promotions: [
        { id: 'long', title: 'Khai trương', subtitle: long, themeColor: null, couponCode: 'NHANLOCXANH2026', endAt: '2099-01-01T00:00:00Z' },
        { id: 'plain', title: 'Quà tặng', subtitle: long, themeColor: null, couponCode: null, endAt: '2099-01-01T00:00:00Z' },
      ],
    };
    const box = await html();
    const chips = Array.from(box.querySelectorAll<HTMLElement>('[data-testid="brand-vouchers"] [role="group"]'));
    const [withCode, plain] = chips;
    const meta = withCode!.querySelector<HTMLElement>('[data-testid="voucher-meta"]')!;
    expect(meta.textContent).toBe(long);
    expect(meta.style.overflow).toBe('hidden');
    expect(meta.style.getPropertyValue('-webkit-line-clamp') || (meta.style as unknown as Record<string, string>).WebkitLineClamp).toBe('2');
    const code = withCode!.querySelector<HTMLElement>('[data-testid="voucher-code"]')!;
    expect(code.textContent).toBe('NHANLOCXANH2026');
    expect(meta.contains(code)).toBe(false);
    expect(plain!.querySelector('[data-testid="voucher-code"]')).toBeNull();
  });

  // D15-01: themeColor do chủ thương hiệu nhập; phiếu chip dùng token nên chuỗi độc không có đường nào vào style.
  it.each(['red;background:url(https://evil.example/x)', '#123456;background:url(x)', '}body{display:none', 'url(javascript:alert(1))'])(
    'khuyến mãi có themeColor độc %j không xuất hiện trong HTML',
    async (bad) => {
      mocks.brand = { ...BRAND, promotions: [{ id: 'pr1', title: 'Giảm 10%', subtitle: null, themeColor: bad, endAt: '2099-01-01T00:00:00Z' }] };
      const box = await html();
      expect(box.innerHTML).not.toContain('evil.example');
      expect(box.innerHTML).not.toContain('display:none');
    },
  );

  it('thẻ sản phẩm nổi bật là thẻ chung của web: đúng liên kết next/link, giá khuyến mãi, có tim, không in lại tên thương hiệu', async () => {
    const box = await html();
    const link = box.querySelector<HTMLAnchorElement>('a[href="/san-pham/nuoc-rua-chen"]')!;
    expect(link.hasAttribute('data-next-link')).toBe(true);
    const card = link.closest('[data-ds="product-tile"]') as HTMLElement;
    expect(card.textContent).toContain('80.000');
    expect(card.textContent).toContain('Đã bán 12');
    expect(card.querySelector('button[aria-label^="Yêu thích"]')).not.toBeNull();
    expect(card.querySelector('[data-ds-part="brand"]')).toBeNull();
    expect(card.textContent).not.toContain('Bồ Hòn Xanh');
  });

  it('chương trình đại lý và nút "Đăng ký đại lý" cho khách lẻ như Mini App', async () => {
    const box = await html();
    expect(Array.from(box.querySelectorAll('h2')).map((h) => h.textContent)).toEqual(expect.arrayContaining(['Chứng nhận', 'Sản phẩm nổi bật', 'Chương trình đại lý']));
    // Q1: mọi tiêu đề khối của trang là Inter 16/700 (SectionHeader), không có h2 nào lẫn Fraunces (font-display).
    for (const h of Array.from(box.querySelectorAll('h2'))) {
      expect(h.style.fontFamily).toBe('var(--font-ui)');
      expect(h.className).not.toContain('font-display');
    }
    expect(box.textContent).toContain('Đạt doanh số 5.000.000');
    expect(box.querySelector('a[href="/dai-ly"]')?.textContent).toBe('Đăng ký đại lý');
  });
});

describe('trang thương hiệu — theo dõi và chia sẻ ở đầu shop', () => {
  it('server dựng sẵn nút Theo dõi và Chia sẻ cho khách, trước hàng tab; chưa có dải kiếm tiền', async () => {
    const box = await html();
    const follow = Array.from(box.querySelectorAll('button')).find((b) => b.textContent === 'Theo dõi')!;
    expect(follow).toBeDefined();
    expect(box.querySelector('button[aria-label="Chia sẻ"]')).not.toBeNull();
    expect(box.textContent).not.toContain('hoa hồng');
    expect(follow.compareDocumentPosition(box.querySelector('[role="tablist"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(box.querySelector('[data-sticky-bar]')).toBeNull();
  });
});

describe('trang thương hiệu — ảnh sản phẩm (D6-05)', () => {
  it('ảnh thẻ sản phẩm có width/height và tải lười không chặn render', async () => {
    mocks.brand = { ...BRAND, products: [{ ...BRAND.products[0], thumbnail: 'https://cdn.example/p.jpg' }] };
    const img = (await html()).querySelector('a[href="/san-pham/nuoc-rua-chen"]')!.closest('[data-ds="product-tile"]')!.querySelector('img')!;
    expect(img.getAttribute('width')).toBe('400');
    expect(img.getAttribute('height')).toBe('400');
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(img.getAttribute('decoding')).toBe('async');
  });
});

describe('trang thương hiệu — trạng thái rỗng (D5-05)', () => {
  it('chưa có sản phẩm đang bán: thông báo rỗng và nút sang Tubu Tree thay vì để trang trắng', async () => {
    mocks.brand = { ...BRAND, products: [], productCount: 0 };
    const box = await html();
    expect(box.textContent).toContain('Shop chưa có sản phẩm nào để hiện');
    const cta = Array.from(box.querySelectorAll('button')).find((b) => b.textContent === 'Xem sản phẩm khác');
    expect(cta, 'nút nói đúng đích: danh sách sản phẩm, không phải Trang chủ').toBeDefined();
    expect(Array.from(box.querySelectorAll('button')).some((b) => b.textContent === 'Xem sản phẩm trên Tubu Tree')).toBe(false);
    expect(Array.from(box.querySelectorAll('h2')).map((h) => h.textContent)).not.toContain('Sản phẩm nổi bật');
  });

  it('có sản phẩm: không hiện thông báo rỗng', async () => {
    expect((await html()).textContent).not.toContain('chưa có sản phẩm nào để hiện');
  });
});

describe('/brand/[slug] — hạn trang dựng sẵn', () => {
  it('trang làm mới tối đa 60 giây để thương hiệu gỡ đăng không còn hiện lâu; vẫn dựng phía server cho SEO', () => {
    expect(revalidate).toBeLessThanOrEqual(60);
    expect(BrandPage.constructor.name).toBe('AsyncFunction');
  });
});

describe('trang thương hiệu — tab Câu chuyện', () => {
  const WITH_STORY = { slug: 'fuwa3e', name: 'Fuwa3e', origin: 'Lâm Đồng, Việt Nam', storyImages: ['https://img.test/a.jpg', 'https://img.test/b.jpg'] };

  it('chỉ có xuất xứ (không bài, không ảnh): không có tab Câu chuyện, dòng xuất xứ nằm ở tab Shop', async () => {
    mocks.brand = { ...BRAND, story: null, storyImages: [], origin: 'Khánh Hòa' };
    const c = await live();
    expect(Array.from(c.querySelectorAll('[role="tab"]')).map((t) => t.textContent)).not.toContain('Câu chuyện');
    expect(c.textContent).toContain('Xuất xứ: Khánh Hòa');
  });

  it('link cũ ?tab=story của thương hiệu không còn tab đó: rơi về tab Shop, không trang trắng', async () => {
    window.history.replaceState(null, '', '/?tab=story');
    mocks.brand = { ...BRAND, story: null, storyImages: [], origin: 'Khánh Hòa' };
    const c = await live();
    expect(tabBtn(c, 'Shop').getAttribute('aria-selected')).toBe('true');
    expect(c.textContent).toContain('Xuất xứ: Khánh Hòa');
  });

  it('tab Shop chỉ có đoạn mở đầu và nút "Đọc câu chuyện"; bấm sang tab Câu chuyện thấy xuất xứ, bản đồ và ảnh', async () => {
    mocks.brand = { ...BRAND, ...WITH_STORY };
    const c = await live();
    expect(c.querySelector('[data-testid="brand-story-teaser"]')).not.toBeNull();
    expect(c.textContent).not.toContain('Xuất xứ');
    click(Array.from(c.querySelectorAll('button')).find((b) => b.textContent?.includes('Đọc câu chuyện'))!);
    expect(tabBtn(c, 'Câu chuyện').getAttribute('aria-selected')).toBe('true');
    expect(c.textContent).toContain('Xuất xứ: Lâm Đồng, Việt Nam');
    expect(c.querySelector('a[href="/cau-chuyen?brand=fuwa3e"]')?.textContent).toBe('Xem trên bản đồ');
    const imgs = c.querySelectorAll('[role="region"][aria-label="Ảnh câu chuyện thương hiệu"] img');
    expect(imgs).toHaveLength(2);
    expect(imgs[0]!.getAttribute('alt')).toBe('Fuwa3e, ảnh 1');
  });

  it('ảnh câu chuyện qua bộ đổi cỡ; bộ đổi cỡ lỗi thì lùi về ảnh gốc một lần', async () => {
    const orig = 'https://content.pancake.vn/2-26/story.jpg';
    mocks.brand = { ...BRAND, ...WITH_STORY, storyImages: [orig] };
    const c = await live();
    click(Array.from(c.querySelectorAll('button')).find((b) => b.textContent?.includes('Đọc câu chuyện'))!);
    const img = c.querySelector('[role="region"][aria-label="Ảnh câu chuyện thương hiệu"] img')!;
    expect(img.getAttribute('src')).toContain('/img?w=');
    act(() => { img.dispatchEvent(new Event('error')); });
    expect(img.getAttribute('src')).toBe(orig);
  });

  it('nút "Đọc câu chuyện" nới vùng chạm bằng tubu-hit-44 chứ không dùng min-h-11 chiếm chỗ thật (G6 #24)', async () => {
    mocks.brand = { ...BRAND, ...WITH_STORY };
    const c = await live();
    const btn = Array.from(c.querySelectorAll('button')).find((b) => b.textContent?.includes('Đọc câu chuyện'))!;
    expect(btn.className).toContain('tubu-hit-44');
    expect(btn.className).not.toContain('min-h-11');
  });

  it('chưa có ghim trên bản đồ thì không hiện liên kết "Xem trên bản đồ"', async () => {
    mocks.brand = { ...BRAND, origin: 'Lâm Đồng, Việt Nam' };
    const c = await live();
    click(tabBtn(c, 'Câu chuyện'));
    expect(c.textContent).toContain('Xuất xứ: Lâm Đồng, Việt Nam');
    expect(c.textContent).not.toContain('Xem trên bản đồ');
  });

  it('bản ghi Brand chưa nhập xuất xứ: lấy từ bản đồ, Pineboo ra "Thanh Hóa (nhà máy Fuwa3e)" và nút bản đồ dẫn Fuwa3e; không có chữ và ảnh thì dòng này nằm ở tab Shop', async () => {
    mocks.brand = { ...BRAND, slug: 'pineboo', name: 'Pineboo', story: null, origin: null };
    const c = await live();
    expect(c.textContent).toContain('Xuất xứ: Thanh Hóa (nhà máy Fuwa3e)');
    const link = c.querySelector('a[href="/cau-chuyen?brand=fuwa3e"]')!;
    expect(link.textContent).toBe('Xem trên bản đồ');
    expect(link.className).toContain('min-h-11');
  });

  it('nhãn có ghim riêng và chưa nhập xuất xứ: chỉ tên tỉnh, không kèm nhà máy', async () => {
    mocks.brand = { ...BRAND, slug: 'fuwa3e', name: 'Fuwa3e', story: null, origin: null };
    const c = await live();
    expect(c.textContent).toContain('Xuất xứ: Thanh Hóa');
    expect(c.textContent).not.toContain('nhà máy');
    expect(c.querySelector('a[href="/cau-chuyen?brand=fuwa3e"]')).not.toBeNull();
  });

  it('xuất xứ Admin đã nhập luôn thắng bản đồ (Pineboo vẫn có nút bản đồ)', async () => {
    mocks.brand = { ...BRAND, slug: 'pineboo', name: 'Pineboo', origin: 'Hà Nội, Việt Nam' };
    const c = await live();
    click(tabBtn(c, 'Câu chuyện'));
    expect(c.textContent).toContain('Xuất xứ: Hà Nội, Việt Nam');
    expect(c.textContent).not.toContain('nhà máy Fuwa3e');
    expect(c.querySelector('a[href="/cau-chuyen?brand=fuwa3e"]')).not.toBeNull();
  });

  it('không có câu chuyện, xuất xứ lẫn ảnh thì không có tab Câu chuyện', async () => {
    mocks.brand = { ...BRAND, story: null };
    const box = await html();
    expect(Array.from(box.querySelectorAll('[role="tab"]')).map((t) => t.textContent)).not.toContain('Câu chuyện');
    expect(box.textContent).not.toContain('Câu chuyện thương hiệu');
  });
});
