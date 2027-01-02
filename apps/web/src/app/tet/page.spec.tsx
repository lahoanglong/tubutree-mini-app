// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn(), view: vi.fn() }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));
vi.mock('@/lib/core-http-server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/core-http-server')>()),
  createServerHttp: () => ({ get: mocks.get }),
}));
vi.mock('../bo-qua-tang/gift-combos-view', () => ({
  default: (props: unknown) => {
    mocks.view(props);
    return <div data-testid="gift-combos-view" />;
  },
}));
vi.mock('./tet-gift-sets-view', () => ({ TetGiftSetsView: () => <div data-testid="tet-gift-sets-view" /> }));

vi.mock('@/lib/tet-landing-copy', async (orig) => ({ ...(await orig<typeof import('@/lib/tet-landing-copy')>()), TET_OFFERS_ON: true }));

import { ApiUnavailableError } from '@/lib/api';
import { ApiNotFoundError } from '@/lib/core-http-server';
import { TET_COPY, TET_GIFT_COPY } from '@/lib/tet-landing-copy';
import TetPage, { generateMetadata, revalidate } from './page';

const ON = {
  enabled: true,
  countdownTo: '2099-12-12T16:59:59.000Z',
  coupon: { code: 'TUBU1212', type: 'AMOUNT', value: 50_000, minOrder: 499_000, maxDiscount: null, endAt: '2099-12-12T16:59:59.000Z' },
};
const LANDING = { combos: [], freeshipThreshold: 199000, giftTrialMinOrder: 299000 };

function api(tet: unknown | Error) {
  mocks.get.mockImplementation(async (path: string) => {
    if (path === '/campaigns/tet-landing') {
      if (tet instanceof Error) throw tet;
      return tet;
    }
    if (path === '/bundles/gift-landing') return LANDING;
    throw new Error(`đường dẫn lạ ${path}`);
  });
}

beforeEach(() => {
  mocks.view.mockReset();
  mocks.get.mockReset();
});

describe('/tet khi tạm ngưng đặt hàng', () => {
  it.each([false, true])('khoá %s: dòng "Đặt đến hết ngày" chỉ có khi còn nhận đơn', async (paused) => {
    api({ ...ON, orderBy: '2099-12-12T16:59:59.000Z' });
    const base = mocks.get.getMockImplementation()!;
    mocks.get.mockImplementation(async (path: string) => (path === '/config/public' ? { orderingPaused: paused } : base(path)));
    expect(renderToStaticMarkup(await TetPage()).includes('Đặt đến hết ngày')).toBe(!paused);
  });
});

describe('/tet khi cờ tắt', () => {
  it.each([
    ['cờ tắt', { enabled: false, countdownTo: null, coupon: null }],
    ['API bản cũ chưa có endpoint', new ApiNotFoundError('/campaigns/tet-landing')],
  ])('%s: trang 404 và metadata noindex', async (_n, tet) => {
    api(tet);
    await expect(TetPage()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(await generateMetadata()).toEqual({ robots: { index: false, follow: false } });
    expect(mocks.get).not.toHaveBeenCalledWith('/bundles/gift-landing');
  });

  it('lúc next build API chưa lên: dựng như đang tắt, không làm hỏng build', async () => {
    vi.stubEnv('NEXT_PHASE', 'phase-production-build');
    api(new ApiUnavailableError('/campaigns/tet-landing', null));
    await expect(TetPage()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(await generateMetadata()).toEqual({ robots: { index: false, follow: false } });
    vi.unstubAllEnvs();
  });

  it('lỗi tạm của API được ném lên để Next giữ bản cũ, không lưu 404', async () => {
    api(new ApiUnavailableError('/campaigns/tet-landing', 503));
    await expect(TetPage()).rejects.toThrow(ApiUnavailableError);
  });
});

describe('/tet khi cờ bật', () => {
  it('metadata lập chỉ mục với canonical /tet, chữ lấy từ file chữ nháp; ISR 5 phút', async () => {
    api(ON);
    const m = await generateMetadata();
    expect(m.title).toBe(TET_COPY.metaTitle);
    expect(m.alternates?.canonical).toBe('/tet');
    expect(m.robots).toBeUndefined();
    expect(revalidate).toBe(300);
  });

  it('một h1, đếm ngược, banner mã và khối combo (không tiêu đề thứ hai của khối combo)', async () => {
    api(ON);
    const html = renderToStaticMarkup(await TetPage());
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain(TET_COPY.h1);
    expect(html).toContain('data-testid="tet-countdown"');
    expect(html).toContain('TUBU1212');
    expect(html).toContain('data-testid="gift-combos-view"');
    expect(mocks.view.mock.calls[0]![0]).toMatchObject({ bare: true });
  });

  it('không có mã hay mốc thì không vẽ banner và đếm ngược, combo vẫn có', async () => {
    api({ enabled: true, countdownTo: null, coupon: null });
    const html = renderToStaticMarkup(await TetPage());
    expect(html).not.toContain('data-testid="tet-coupon"');
    expect(html).not.toContain('data-testid="tet-countdown"');
    expect(html).toContain('data-testid="gift-combos-view"');
  });

  it('cờ bộ quà bật: chữ riêng, bộ quà thay khối combo, JSON-LD liệt kê món thật', async () => {
    const product = (id: string) => ({ id, slug: `sp-${id}`, name: `Món ${id}`, thumbnail: null, basePrice: 100_000, salePrice: null, inStock: true });
    const items = ['a', 'b'].map((id) => ({ productId: id, variationId: `v-${id}`, quantity: 1, product: product(id) }));
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/campaigns/tet-landing') return { enabled: true, countdownTo: null, coupon: null, giftSets: true };
      if (path === '/bundles/tet-gift-sets') return { enabled: true, sets: [{ id: 's', recipient: 'family', budget: 'under500k', items, total: 200_000 }] };
      throw new Error(`đường dẫn lạ ${path}`);
    });
    const html = renderToStaticMarkup(await TetPage());
    expect(html).toContain(TET_GIFT_COPY.h1);
    expect(html).toContain('data-testid="tet-gift-sets-view"');
    expect(html).not.toContain('data-testid="gift-combos-view"');
    expect(html).toContain('/san-pham/sp-a"');
    expect((await generateMetadata()).title).toBe(TET_GIFT_COPY.metaTitle);
  });

  it('cờ bộ quà bật nhưng máy chủ ẩn kệ (dưới 4 món): không kệ, không chữ của kệ, trang vẫn mở', async () => {
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/campaigns/tet-landing') return { enabled: true, countdownTo: null, coupon: null, giftSets: true };
      if (path === '/bundles/tet-gift-sets') return { enabled: false, sets: [] };
      if (path === '/bundles/gift-landing') return LANDING;
      throw new Error(`đường dẫn lạ ${path}`);
    });
    const html = renderToStaticMarkup(await TetPage());
    expect(html).not.toContain('data-testid="tet-gift-sets-view"');
    expect(html).not.toContain(TET_GIFT_COPY.sub);
    expect(html).not.toContain(TET_GIFT_COPY.priceNote);
    expect(html).toContain(TET_COPY.h1);
    expect((await generateMetadata()).title).toBe(TET_COPY.metaTitle);
  });

  it('khai CollectionPage JSON-LD với breadcrumb Trang chủ › Quà Tết', async () => {
    api(ON);
    const html = renderToStaticMarkup(await TetPage());
    const m = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/);
    expect(m).not.toBeNull();
    expect(m![1]).toContain(TET_COPY.breadcrumb);
  });
});
