// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mocks = vi.hoisted(() => ({ paused: false, down: false, giftView: vi.fn() }));

const card = (i: number) => ({ id: `p${i}`, slug: `p${i}`, brand: 'La Vie Est Belle', name: `Mẫu ${i}`, thumbnail: null, basePrice: 500_000, salePrice: null, isFeatured: false, inStock: true });
const configOf = () => ({
  ...(mocks.paused ? { orderingPaused: true } : {}),
  flowerZoneEnabled: true,
  freeshipThreshold: 199_000,
  b2bGifting: { tiers: [{ minQty: 20, discountPct: 5 }] },
});

vi.mock('@/lib/core-http-server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/core-http-server')>()),
  createServerHttp: () => ({
    get: async (path: string) => {
      if (path === '/config/public') {
        if (mocks.down) throw new Error('down');
        return configOf();
      }
      if (path === '/products') return { data: Array.from({ length: 8 }, (_, i) => card(i)), meta: { page: 1, limit: 20, total: 8 } };
      if (path === '/campaigns/tet-landing') return { enabled: true, countdownTo: null, coupon: null, giftSets: true };
      if (path === '/bundles/gift-landing') return { combos: [], freeshipThreshold: 199_000, giftTrialMinOrder: 299_000 };
      if (path === '/bundles/tet-gift-sets') return { enabled: true, sets: [] };
      throw new Error(`đường dẫn lạ ${path}`);
    },
  }),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getFoodZonePage: async () => ({ slug: 'an-ngon', badge: 'Giao bởi Chợ Deli', cutoff: null }),
  getBrand: async () => ({ name: 'Bồ Hòn', slug: 'bo-hon', tagline: 'Giặt sạch', story: '', origin: null, isVerified: true, coverUrl: null, logoUrl: null, products: [] }),
  getProduct: async () => ({
    id: 'p1',
    slug: 'nrc',
    name: 'Nước rửa chén',
    brand: 'Tubu Tree',
    shortDesc: 'Sạch và dịu.',
    description: '',
    images: [],
    thumbnail: null,
    basePrice: 50_000,
    salePrice: null,
    fulfiller: null,
    variations: [{ id: 'v1', retailPrice: 50_000, salePrice: null, stock: 3 }],
  }),
}));
vi.mock('@/components/catalog/wishlist-heart', () => ({ WishlistHeart: () => null }));
vi.mock('@/app/tet/tet-gift-sets-view', () => ({ TetGiftSetsView: () => null }));
vi.mock('@/app/bo-qua-tang/gift-combos-view', () => ({
  default: (props: unknown) => {
    mocks.giftView(props);
    return null;
  },
}));
vi.mock('@/app/mua-chung/group-buy-view', () => ({ GroupBuyView: () => null }));

import { ORDERING_PAUSED_NOTICE } from '@tubutree/app-core/commerce/ordering-pause';
import { generateMetadata as brandMeta } from '@/app/brand/[slug]/page';
import { generateMetadata as productMeta } from '@/app/san-pham/[slug]/page';
import { generateMetadata as foodMeta } from '@/app/thuc-pham/page';
import { generateMetadata as flowerMeta } from '@/app/hoa-tuoi/page';
import OccasionPage from '@/app/hoa-tuoi/[dip]/page';
import { FlowerZoneView } from '@/app/hoa-tuoi/flower-zone-view';
import { generateMetadata as zoneCheckMeta } from '@/app/kiem-tra-giao-hang/page';
import { generateMetadata as giftMeta } from '@/app/bo-qua-tang/page';
import GiftPage from '@/app/bo-qua-tang/page';
import TetPage, { generateMetadata as tetMeta } from '@/app/tet/page';
import { generateMetadata as groupMeta } from '@/app/mua-chung/page';
import { generateMetadata as scanMeta } from '@/app/quet-ma/page';
import { generateMetadata as corpMeta } from '@/app/qua-tang-doanh-nghiep/page';
import { ChannelsView } from '@/app/channels/channels-view';
import { ZoneCheckerView } from '@/components/zone/zone-checker';
import { DealerGuestLanding, dealerLandingNumbers } from '@/components/dealer/dealer-guest-landing';
import { fallbackFaq } from '@/lib/faq-fallback';
import { brandMetaDescription, productMetaDescription } from '@/lib/product-seo';

const html = (el: ReactElement) => {
  const box = document.createElement('div');
  box.innerHTML = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>{el}</QueryClientProvider>);
  return box;
};
const both = async <T,>(run: () => Promise<T> | T): Promise<{ open: T; paused: T }> => {
  mocks.paused = false;
  const open = await run();
  mocks.paused = true;
  const paused = await run();
  return { open, paused };
};
const slug = (s: string) => ({ params: Promise.resolve({ slug: s }) });

beforeEach(() => {
  mocks.paused = false;
  mocks.down = false;
  mocks.giftView.mockReset();
});

describe('tạm ngưng đặt hàng: mô tả meta bỏ vế hứa mua, hứa giao', () => {
  it('sản phẩm', async () => {
    const r = await both(async () => (await productMeta(slug('nrc'))).description);
    expect(r.open).toBe('Sạch và dịu. Hàng chính hãng tại Tubu Tree, giao nhanh toàn quốc.');
    expect(r.paused).toBe('Sạch và dịu. Hàng chính hãng tại Tubu Tree.');
  });

  it('sản phẩm: câu "Mua tại Tubu Tree" có sẵn cũng bỏ; cờ ẩn "chính hãng" thì không nối câu nào', () => {
    const p = { name: 'X', brand: 'Tubu Tree', shortDesc: 'Sạch và dịu. Mua tại Tubu Tree, giao nhanh toàn quốc.', description: '' };
    expect(productMetaDescription(p, { orderingPaused: true })).toBe('Sạch và dịu.');
    expect(productMetaDescription(p, { orderingPaused: true, hideGenuineClaim: true })).toBe('Sạch và dịu.');
    expect(productMetaDescription(p)).toContain('Mua tại Tubu Tree, giao nhanh toàn quốc.');
  });

  it('trang thương hiệu', async () => {
    const r = await both(async () => (await brandMeta(slug('bo-hon'))).description);
    expect(r.open).toBe('Giặt sạch. Mua sản phẩm Bồ Hòn chính hãng tại Tubu Tree, giao nhanh toàn quốc.');
    expect(r.paused).toBe('Giặt sạch');
    expect(brandMetaDescription({ name: 'B', tagline: 'Giặt sạch' }, { orderingPaused: true })).toBe('Giặt sạch');
  });

  it('thực phẩm', async () => {
    const r = await both(async () => (await foodMeta({})).description);
    expect(r.open).toBe('Rau củ, thịt cá cho bữa cơm nhà. Đặt và thanh toán trên Tubu Tree, Chợ Deli giao hàng.');
    expect(r.paused).toBe('Rau củ, thịt cá cho bữa cơm nhà.');
  });

  it('hoa tươi', async () => {
    const r = await both(async () => (await flowerMeta({})).description);
    expect(r.open).toContain('hẹn giờ giao trên Tubu Tree');
    expect(r.paused).toBe('Khu Hoa & Quà tặng của Tubu Tree cùng La Vie Est Belle: xem mẫu hoa sinh nhật, khai trương, ngày Tết, chia buồn và Noel, kèm giá.');
  });

  it('kiểm tra giao hàng', async () => {
    const r = await both(async () => (await zoneCheckMeta()).description);
    expect(r.open).toBe('Gõ phường của bạn để biết Thực phẩm giao ngày mai, Hoa giao hoả tốc và điểm Refill gần nhất.');
    expect(r.paused).toBe('Gõ phường của bạn để biết điểm Refill gần nhất.');
  });

  it('bộ quà tặng: meta và mô tả truyền xuống trang', async () => {
    const r = await both(async () => {
      mocks.giftView.mockReset();
      const meta = await giftMeta();
      html(await GiftPage());
      return { meta: meta.description, props: mocks.giftView.mock.calls[0]![0] as { orderingPaused?: boolean } };
    });
    expect(r.open.meta).toContain('thêm vào giỏ một chạm');
    expect(r.open.props.orderingPaused).toBeUndefined();
    expect(r.paused.meta).toBe('Bộ quà tặng và combo khởi đầu sống xanh của Tubu Tree: giá cả bộ đã giảm.');
    expect(r.paused.props.orderingPaused).toBe(true);
  });

  it('Tết: câu dẫn và meta', async () => {
    const r = await both(async () => ({ meta: (await tetMeta()).description, text: html(await TetPage()).textContent! }));
    expect(r.open.text).toContain('bấm một lần là cả bộ vào giỏ');
    expect(r.open.meta).toContain('thêm cả bộ một lần');
    expect(r.paused.text).toContain('Chọn người nhận và mức tiền.');
    expect(r.paused.text).not.toContain('vào giỏ');
    expect(r.paused.meta).toMatch(/Chọn theo mức tiền và người nhận\.$/);
  });

  it('mua chung, quét mã, quà doanh nghiệp', async () => {
    const r = await both(async () => [(await groupMeta()).description, (await scanMeta()).description, (await corpMeta()).description]);
    expect(r.open[0]).toContain('khi mua chung trên Tubu Tree');
    expect(r.open[1]).toContain('khi mua trên Mini App và web');
    expect(r.open[2]).toContain('Đặt càng nhiều, giảm càng sâu.');
    expect(r.paused).toEqual([
      'Rủ thêm bạn cho đủ nhóm — đủ người, ai cũng nhận mã giảm giá.',
      'Quét mã vận đơn Shopee, TikTok, Lazada ngay trên web hoặc trong Tubu Tree trên Zalo để tích Điểm Xanh.',
      'Quà sống xanh, quà Tết, hoa sự kiện cho doanh nghiệp. Nhập số phần quà để xem mức chiết khấu và nhận báo giá.',
    ]);
  });

  it('không đọc được cấu hình: giữ chữ như khi mở bán', async () => {
    mocks.paused = true;
    mocks.down = true;
    expect((await groupMeta()).description).toContain('khi mua chung trên Tubu Tree');
    expect((await productMeta(slug('nrc'))).description).toContain('giao nhanh toàn quốc');
  });
});

describe('tạm ngưng đặt hàng: chữ trên trang', () => {
  it('Kênh chính thức: ẩn khối mua trên web và bảng so sánh, giữ gian hàng sàn', () => {
    const config = { newCustomer: { welcomeVoucher: { amount: 30_000, minOrder: 199_000 } } };
    const open = html(<ChannelsView config={config as never} />);
    const paused = html(<ChannelsView config={{ ...config, orderingPaused: true } as never} />);
    expect(open.textContent).toContain('Mua ngay');
    expect(open.querySelector('#channels-compare')).not.toBeNull();
    expect(paused.querySelector('#channels-hero')).toBeNull();
    expect(paused.querySelector('#channels-compare')).toBeNull();
    expect(paused.textContent).not.toMatch(/Mua ngay|Đặt hàng|quyền lợi riêng|Khách mới/);
    expect(paused.textContent).toContain('Mua ở kênh nào cũng là hàng chính hãng.');
    expect(paused.querySelectorAll('a[data-channel]')).toHaveLength(open.querySelectorAll('a[data-channel]').length);
  });

  it('trang hoa theo dịp: bỏ FAQPage và câu mời đặt, thêm câu đã duyệt', async () => {
    const r = await both(async () => html((await OccasionPage({ params: Promise.resolve({ dip: 'sinh-nhat' }) })) as ReactElement));
    expect(r.open.innerHTML).toContain('"FAQPage"');
    expect(r.open.textContent).toContain('đặt trước giờ');
    expect(r.open.textContent).toContain('Tiệm hoa giao tận tay');
    expect(r.open.textContent).not.toContain(ORDERING_PAUSED_NOTICE);
    expect(r.paused.innerHTML).not.toContain('"FAQPage"');
    expect(r.paused.textContent).not.toMatch(/đặt trước giờ|khi đặt hàng|Tiệm hoa giao tận tay/);
    expect(r.paused.textContent).toContain('Hoa giao tới đâu?');
    expect(r.paused.textContent).toContain(ORDERING_PAUSED_NOTICE);
  });

  it('khu hoa', () => {
    const view = (orderingPaused: boolean) => html(<FlowerZoneView config={(orderingPaused ? { orderingPaused: true } : {}) as never} products={[]} />);
    expect(view(false).textContent).toContain('Viết ngay khi đặt');
    expect(view(false).textContent).not.toContain(ORDERING_PAUSED_NOTICE);
    const paused = view(true).textContent;
    expect(paused).not.toMatch(/Viết ngay khi đặt|Chọn bó hoa, viết lời chúc|Hẹn khung giờ giao/);
    expect(paused).toContain(ORDERING_PAUSED_NOTICE);
  });

  it('kiểm tra phường: chỉ báo giao được hay không', () => {
    const wards = [{ code: '84_VN129001', name: 'Phường Bến Thành' }, { code: '84_VN129102', name: 'Phường Vũng Tàu' }];
    const view = (i: number, paused: boolean) =>
      html(<ZoneCheckerView wards={wards} warehouses={[]} query="" picked={wards[i]!} now={new Date('2026-12-18T10:00:00+07:00')} paused={paused} onQuery={() => {}} onPick={() => {}} />).textContent!;
    expect(view(0, false)).toContain('giao ngày mai (19/12)');
    const ok = view(0, true);
    expect(ok).not.toMatch(/ngày|giờ|hoả tốc|đặt|\d\d:\d\d/i);
    expect(ok).toContain('Thực phẩm');
    expect(ok).toContain('Hoa tươi');
    expect(view(1, false)).toContain('Gia dụng vẫn giao toàn quốc');
    expect(view(1, true)).toContain('Chưa giao tới đây');
    expect(view(1, true)).not.toContain('toàn quốc');
  });

  it('FAQ dự phòng: câu có nói thanh toán mở bằng câu đã duyệt', () => {
    const answers = (paused: boolean) => fallbackFaq({ orderingPaused: paused }).map((f) => f.a);
    expect(answers(false).filter((a) => a.includes(ORDERING_PAUSED_NOTICE))).toHaveLength(0);
    const paused = answers(true);
    expect(paused.filter((a) => a.startsWith(`${ORDERING_PAUSED_NOTICE} `))).toHaveLength(2);
    expect(paused.find((a) => a.includes('COD'))).toBe(`${ORDERING_PAUSED_NOTICE} ${answers(false).find((a) => a.includes('COD'))}`);
  });

  it('đại lý: bỏ vế đặt hàng nhanh', () => {
    const view = (config: unknown) => html(<DealerGuestLanding {...dealerLandingNumbers(config)} />).textContent!;
    expect(view({})).toContain('đặt hàng nhanh số lượng lớn');
    expect(view({})).toContain('Lưu mẫu đơn & đặt sỉ siêu tốc');
    const paused = view({ orderingPaused: true });
    expect(paused).toContain('Giá sỉ ưu đãi · công nợ.');
    expect(paused).toContain('Lưu mẫu đơn');
    expect(paused).not.toMatch(/đặt hàng nhanh|đặt sỉ siêu tốc/);
  });
});
