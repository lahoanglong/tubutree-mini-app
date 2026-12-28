// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { FLOWER_OCCASIONS } from '@tubutree/app-core/flower-zone';
import { render as renderInto, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ get: vi.fn(), notFound: vi.fn(() => { throw new Error('NEXT_NOT_FOUND'); }) }));
vi.mock('@/lib/core-http-server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/core-http-server')>()),
  createServerHttp: () => ({ get: mocks.get }),
}));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));
vi.mock('@/components/catalog/wishlist-heart', () => ({ WishlistHeart: () => null }));

import { ApiUnavailableError } from '@/lib/api';
import OccasionPage, { generateMetadata, generateStaticParams } from './page';

type Q = { query?: { page?: number; limit?: number; tags?: string; inStock?: string } };
const card = (i: number) => ({ id: `p${i}`, slug: `lveb-mau-${i}`, brand: 'La Vie Est Belle', name: `Mẫu hoa ${i}`, thumbnail: null, basePrice: 1_700_000 + i * 10_000, salePrice: null, isFeatured: false, inStock: true });
/** API giả: mỗi dịp có `n` mẫu còn bán, trả đúng trang như API thật. */
const serve = (n: number, config: unknown = { flowerZoneEnabled: true }) =>
  mocks.get.mockImplementation(async (path: string, o?: Q) => {
    if (path === '/config/public') return config;
    const { page = 1, limit = 20 } = o?.query ?? {};
    const from = (page - 1) * limit;
    return { data: Array.from({ length: Math.max(0, Math.min(limit, n - from)) }, (_, i) => card(from + i)), meta: { page, limit, total: n } };
  });
const props = (dip: string) => ({ params: Promise.resolve({ dip }) });
const listCalls = () => mocks.get.mock.calls.filter((c) => c[0] === '/products').map((c) => (c[1] as Q).query!).filter((q) => q.limit !== 1);

let client: QueryClient;
const mounted: Rendered[] = [];
const view = async (dip: string) => {
  const r = renderInto((await OccasionPage(props(dip))) as never, client);
  mounted.push(r);
  return r.container;
};
const ld = (c: HTMLElement) => [...c.querySelectorAll('script[type="application/ld+json"]')].map((s) => JSON.parse(s.textContent!) as Record<string, unknown>);

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mocks.get.mockReset();
  mocks.notFound.mockClear();
});
afterEach(async () => {
  for (const r of mounted.splice(0)) r.unmount();
  await client.cancelQueries();
  client.clear();
});

describe('/hoa-tuoi/<dịp>: trang có và trang không', () => {
  it('đủ mẫu: 24 thẻ đầu, khoảng giá tính trên cả danh mục chứ không chỉ 24 thẻ, chỉ đọc món còn bán', async () => {
    serve(117);
    const c = await view('sinh-nhat');
    expect(c.querySelectorAll('.fz-grid > li')).toHaveLength(24);
    expect(c.querySelector('[data-testid="occasion-price"]')!.textContent).toBe('Giá từ 1.700.000đ đến 2.860.000đ');
    expect(listCalls().map((q) => q.page)).toEqual([1, 2]);
    for (const q of listCalls()) expect(q).toMatchObject({ storefront: 'la-vie-est-belle', inStock: 'true', tags: 'dip-sinh-nhat,bo-hoa,hoa-hong-ecuador,set-hoa-qua' });
    expect(c.querySelector('a[href="/hoa-tuoi?dip=sinh-nhat&trang=2"]')).not.toBeNull();
  });
  it('8 mẫu là đủ, không có lối "Xem thêm"; 7 mẫu thì 404', async () => {
    serve(8);
    const c = await view('khai-truong');
    expect(c.querySelectorAll('.fz-grid > li')).toHaveLength(8);
    expect(c.querySelector('a[href*="trang=2"]')).toBeNull();
    serve(7);
    await expect(OccasionPage(props('khai-truong'))).rejects.toThrow('NEXT_NOT_FOUND');
  });
  it('dịp lạ: 404 mà không gọi API', async () => {
    serve(100);
    for (const dip of ['valentine', 'SINH-NHAT', '__proto__', 'dip-tet']) await expect(OccasionPage(props(dip))).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mocks.get).not.toHaveBeenCalled();
  });
  it('khu hoa tắt: mọi dịp 404 dù đủ mẫu', async () => {
    for (const cfg of [{}, { flowerZoneEnabled: false }]) {
      serve(100, cfg);
      for (const o of FLOWER_OCCASIONS) await expect(OccasionPage(props(o.key))).rejects.toThrow('NEXT_NOT_FOUND');
    }
  });
  it('API lỗi tạm: ném lỗi để Next giữ bản cũ, không thành 404 hay trang thiếu mẫu', async () => {
    serve(117);
    const ok = mocks.get.getMockImplementation()!;
    mocks.get.mockImplementation(async (path: string, o?: Q) => {
      if (path === '/products' && o?.query?.page === 2) throw new ApiUnavailableError('/products', 503);
      return ok(path, o);
    });
    await expect(OccasionPage(props('sinh-nhat'))).rejects.toBeInstanceOf(ApiUnavailableError);
    expect(mocks.notFound).not.toHaveBeenCalled();
  });
  it('không dựng trang nào lúc build (API thường chưa lên)', () => {
    expect(generateStaticParams()).toEqual([]);
  });
});

describe('/hoa-tuoi/<dịp>: SEO', () => {
  it('mỗi dịp có canonical, tiêu đề, mô tả và đoạn giới thiệu riêng; trang được lập chỉ mục', async () => {
    serve(30);
    const metas = await Promise.all(FLOWER_OCCASIONS.map((o) => generateMetadata(props(o.key))));
    expect(metas.map((m) => m.alternates?.canonical)).toEqual(FLOWER_OCCASIONS.map((o) => `/hoa-tuoi/${o.key}`));
    for (const field of ['title', 'description'] as const) expect(new Set(metas.map((m) => m[field])).size).toBe(FLOWER_OCCASIONS.length);
    for (const m of metas) {
      expect(m.robots).toBeUndefined();
      expect(String(m.title).length).toBeLessThanOrEqual(60);
      expect(String(m.description).length).toBeLessThanOrEqual(160);
    }
    const intros = new Set<string>();
    for (const o of FLOWER_OCCASIONS) {
      const c = await view(o.key);
      expect(c.querySelectorAll('h1')).toHaveLength(1);
      intros.add(c.querySelector('.fz-lede')!.textContent!);
    }
    expect(intros.size).toBe(FLOWER_OCCASIONS.length);
  });
  it('JSON-LD: CollectionPage đúng địa chỉ và 24 món; FAQPage khớp từng câu đang hiện', async () => {
    serve(30);
    const c = await view('sinh-nhat');
    const [collection, faq] = ld(c) as [{ '@graph': { '@type': string; url?: string; numberOfItems?: number }[] }, { mainEntity: { name: string; acceptedAnswer: { text: string } }[] }];
    expect(collection['@graph'][0]).toMatchObject({ '@type': 'CollectionPage' });
    expect(collection['@graph'][0]!.url).toMatch(/\/hoa-tuoi\/sinh-nhat$/);
    expect(collection['@graph'][1]!.numberOfItems).toBe(24);
    const shown = [...c.querySelectorAll('[data-testid="occasion-faq"] details')].map((d) => [d.querySelector('summary')!.textContent, d.querySelector('p')!.textContent]);
    expect(shown.length).toBeGreaterThanOrEqual(3);
    expect(faq.mainEntity.map((q) => [q.name, q.acceptedAnswer.text])).toEqual(shown);
  });
  it('hỏi đáp lấy số từ cấu hình giao: khung giờ, giờ đặt muộn nhất, phạm vi TP.HCM, độ dài thiệp', async () => {
    serve(30);
    const text = (await view('sinh-nhat')).querySelector('[data-testid="occasion-faq"]')!.textContent!;
    for (const s of ['08:00', '20:00', '16:00', '200 ký tự', 'chỉ giao TP.HCM (địa giới cũ, gồm TP. Thủ Đức)']) expect(text).toContain(s);
  });
});

describe('/hoa-tuoi/<dịp>: lối đi và trang chia buồn', () => {
  it('chip giá chỉ có dải còn mẫu; dịp khác chỉ dẫn tới trang có thật và không mời "Chia buồn" ở trang vui', async () => {
    serve(30);
    const c = await view('sinh-nhat');
    expect([...c.querySelectorAll('[aria-label="Tầm giá"] a')].map((a) => a.getAttribute('href'))).toEqual(['/hoa-tuoi?dip=sinh-nhat&gia=tren-1tr']);
    expect([...c.querySelectorAll('[aria-label="Dịp khác"] a')].map((a) => a.getAttribute('href'))).toEqual(['/hoa-tuoi/khai-truong', '/hoa-tuoi/tet', '/hoa-tuoi/noel']);
  });
  it('lỗi khi đếm dịp khác không làm hỏng trang đang mở', async () => {
    serve(30);
    const ok = mocks.get.getMockImplementation()!;
    mocks.get.mockImplementation(async (path: string, o?: Q) => {
      if (o?.query?.limit === 1) throw new ApiUnavailableError('/products', 503);
      return ok(path, o);
    });
    const c = await view('sinh-nhat');
    expect(c.querySelector('[aria-label="Dịp khác"]')).toBeNull();
    expect(c.querySelectorAll('.fz-grid > li')).toHaveLength(24);
  });
  it('chia buồn: giọng trang nghiêm, không lời chúc, khuyến mãi, vòng quay, đếm ngược hay dịp vui', async () => {
    serve(30);
    const c = await view('chia-buon');
    const meta = await generateMetadata(props('chia-buon'));
    const text = `${c.textContent} ${String(meta.title)} ${meta.description}`;
    expect(text).not.toMatch(/chúc|mừng|tặng|ưu đãi|khuyến mãi|giảm|vòng quay|hoả tốc|sinh nhật|khai trương|noel|tết|yêu|vui|!/i);
    expect(c.querySelector('.fz-solemn')).not.toBeNull();
    expect(c.querySelector('[aria-label="Dịp khác"]')).toBeNull();
    expect(c.textContent).toContain('Chỉ giao TP.HCM');
  });
  it('chia buồn: không mời mua thêm khu khác, không chip dẫn về trang lọc giọng vui; dịp khác vẫn có cả hai', async () => {
    serve(9);
    const solemn = await view('chia-buon');
    expect(solemn.querySelector('[data-testid="zone-switcher"]')).not.toBeNull();
    expect(solemn.querySelector('[data-testid="zone-cross-sell"]')).toBeNull();
    expect(solemn.querySelector('[aria-label="Tầm giá"]')).toBeNull();
    const usual = await view('sinh-nhat');
    expect(usual.querySelector('[data-testid="zone-cross-sell"]')).not.toBeNull();
    expect(usual.querySelector('[aria-label="Tầm giá"]')).not.toBeNull();
  });
  it('hoa lên đầu: tiêu đề, phạm vi giao, ô tìm, bộ lọc rồi tới lưới; giới thiệu, nhãn tiệm, hỏi đáp và chuyển khu nằm sau lưới', async () => {
    serve(30, { flowerZoneEnabled: true, zoneCards: [{ key: 'food', slug: 'chodeli' }] });
    const c = await view('sinh-nhat');
    const order = ['h1', '[data-testid="zone-delivery-notes"]', '[data-testid="zone-search"]', '.fz-filters', '.fz-grid', '.fz-lede', '.fz-lede ~ [data-testid="flower-partner-badge"]', '[data-testid="occasion-faq"]', '[data-testid="zone-switcher"]', '.fz-foot'];
    const all = [...c.querySelectorAll('*')];
    const at = order.map((s) => all.indexOf(c.querySelector(s)!));
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    // Ô tìm gợi ý "hoa sinh nhật": trang chia buồn không có.
    expect((await view('chia-buon')).querySelector('[data-testid="zone-search"]')).toBeNull();
  });
  it('lưới dùng chung tự nạp flower-zone.css: vào thẳng trang dịp không qua /hoa-tuoi vẫn có kiểu dáng', () => {
    expect(readFileSync(path.resolve(__dirname, '../flower-grid.tsx'), 'utf8')).toContain("import '@/components/flower/flower-zone.css';");
  });
});
