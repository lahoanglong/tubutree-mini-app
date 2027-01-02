import type { Metadata } from 'next';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ paused: false }));
vi.mock('@/lib/server-ordering-paused', () => ({ serverOrderingPaused: async () => state.paused }));

const card = (i: number) => ({ id: `p${i}`, slug: `m-${i}`, brand: 'La Vie Est Belle', name: `Mẫu hoa ${i}`, thumbnail: null, basePrice: 1_700_000, salePrice: null, isFeatured: false, inStock: true });
vi.mock('@/lib/core-http-server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/core-http-server')>()),
  createServerHttp: () => ({
    get: async (path: string) => {
      if (path === '/config/public') return { flowerZoneEnabled: true, orderingPaused: state.paused };
      if (path === '/products') return { data: Array.from({ length: 10 }, (_, i) => card(i)), meta: { page: 1, limit: 20, total: 10 } };
      return {};
    },
  }),
}));

import { generateMetadata as channelsMeta } from '@/app/channels/page';
import { generateMetadata as flowerMeta } from '@/app/hoa-tuoi/page';
import { generateMetadata as occasionMeta } from '@/app/hoa-tuoi/[dip]/page';
import { generateMetadata as groupBuyMeta } from '@/app/mua-chung/page';
import { generateMetadata as refillMeta } from '@/app/tiet-kiem-refill/page';
import { FLOWER_OCCASIONS } from '@tubutree/app-core/flower-zone';
import { browseMetadata } from './home-seo';
import { holidayMetaDescription } from './holiday-landing-copy';
import { productMetaDescription } from './product-seo';

const PROMISE = /giao nhanh|đóng gói xanh|mua thẳng|mua online|mua sản phẩm|mua sắm|giao bởi|giao tận|giao tại|giao theo|giờ giao|hẹn (ngày|giờ|khung)|vào giỏ|mua \d giảm|mua nhiều/i;
const text = (m: Metadata) => `${String(m.title ?? '')} | ${m.description ?? ''}`;

const product = (metaDesc: string) => ({ name: 'Giấm Sokfarm 265ml', brand: 'Sokfarm', shortDesc: null, description: '', metaTitle: null, metaDesc, fulfilment: 'TUBU' as const });

beforeEach(() => {
  state.paused = false;
});

describe('mô tả đã duyệt của trang món', () => {
  const HEAD = 'Mua Giấm Sokfarm 265ml Sokfarm tại Tubu Tree.';
  it.each([
    'Giao nhanh, đóng gói xanh…',
    'Giao…',
    'Giao...',
    'Giao nhanh,...',
    'Giao nhanh toàn quốc, mua nhiều giảm thêm đến 8%, hoàn tiền tích điểm.',
  ])('tạm ngưng: bỏ "Mua" và câu "%s"', (tail) => {
    const p = product(`${HEAD} Đặc sản Trà Vinh. ${tail}`);
    expect(productMetaDescription(p, { orderingPaused: true })).toBe('Giấm Sokfarm 265ml Sokfarm tại Tubu Tree. Đặc sản Trà Vinh.');
    const open = productMetaDescription(p);
    expect(open).toMatch(/^Mua Giấm/);
    expect(open).toContain(tail);
  });
  it('tạm ngưng: giữ vế "Nguồn gốc minh bạch", bỏ ưu đãi mua và giao', () => {
    const p = product(`${HEAD} Nguồn gốc minh bạch, mua 2 giảm 3%, mua 3 giảm 5%, giao nhanh…`);
    expect(productMetaDescription(p, { orderingPaused: true })).toBe('Giấm Sokfarm 265ml Sokfarm tại Tubu Tree. Nguồn gốc minh bạch.');
  });
  it.each([
    ['Mua Nước giặt Pineboo 2,1L tại Tubu Tree, giao nhanh toàn quốc.', 'Nước giặt Pineboo 2,1L tại Tubu Tree.'],
    ['Mua Nước giặt 2.1L Pineboo tại Tubu Tree.', 'Nước giặt 2.1L Pineboo tại Tubu Tree.'],
    ['Mua Giấm tại Tubu Tree, hàng chính hãng.', 'Giấm tại Tubu Tree, hàng chính hãng.'],
    ['Đặc sản Trà Vinh. Nguồn gốc minh bạch, mua…', 'Đặc sản Trà Vinh. Nguồn gốc minh bạch.'],
    ['Đặc sản Trà Vinh. Giao tận nơi.', 'Đặc sản Trà Vinh.'],
    ['Đặc sản Trà Vinh. Giao toàn quốc.', 'Đặc sản Trà Vinh.'],
    ['Đặc sản Trà Vinh. Miễn phí giao hàng từ 300k.', 'Đặc sản Trà Vinh.'],
    ['Đặc sản Trà Vinh. Dịu nhẹ và giao nhanh toàn quốc.', 'Đặc sản Trà Vinh.'],
    ['Giao nhanh toàn quốc, mua nhiều giảm thêm.', 'Giấm Sokfarm 265ml — Sokfarm.'],
  ])('tạm ngưng: "%s"', (input, out) => {
    expect(productMetaDescription({ ...product(input), fulfilment: 'MERCHANT' }, { orderingPaused: true })).toBe(out);
  });
  it('tạm ngưng: chữ tả món có "Giao" nghĩa khác thì giữ', () => {
    expect(productMetaDescription(product('Giao thoa hương quế và sả.'), { orderingPaused: true })).toMatch(/^Giao thoa hương quế và sả\./);
  });
});

describe('danh mục và thương hiệu', () => {
  it.each([{ category: { id: 'c1', slug: 'cho-be', name: 'Cho bé' } }, { brand: 'Sokfarm' }])('%o', (filter) => {
    expect(text(browseMetadata(filter, true, { orderingPaused: true }))).not.toMatch(PROMISE);
    expect(text(browseMetadata(filter, true))).toContain('giao nhanh toàn quốc');
  });
});

describe('trang tĩnh theo khoá', () => {
  it.each<[string, () => Promise<Metadata>]>([
    ['/channels', () => channelsMeta()],
    ['/tiet-kiem-refill', () => refillMeta()],
    ...FLOWER_OCCASIONS.map((o): [string, () => Promise<Metadata>] => [`/hoa-tuoi/${o.key}`, () => occasionMeta({ params: Promise.resolve({ dip: o.key }) })]),
  ])('%s: tạm ngưng thì hết lời hứa, mở bán thì như cũ', async (_path, meta) => {
    const open = text(await meta());
    expect(open).toMatch(PROMISE);
    state.paused = true;
    expect(text(await meta())).not.toMatch(PROMISE);
  });
  it('/hoa-tuoi: mô tả tạm ngưng dài 120–155 ký tự, không "Giao bởi"', async () => {
    expect((await flowerMeta({})).description).toContain('hẹn giờ giao');
    state.paused = true;
    const d = (await flowerMeta({})).description!;
    expect(d).not.toMatch(PROMISE);
    expect(d.length).toBeGreaterThanOrEqual(120);
    expect(d.length).toBeLessThanOrEqual(155);
  });
  it('/mua-chung: tiêu đề tạm ngưng không mời mua', async () => {
    expect((await groupBuyMeta()).title).toBe('Mua chung giá tốt');
    state.paused = true;
    expect((await groupBuyMeta()).title).toBe('Mua chung');
  });
  it('/mua-le', () => {
    for (const on of [{ wheel: true, party: true }, { wheel: false, party: true }, { wheel: false, party: false }]) {
      expect(holidayMetaDescription(on)).toContain('giao tại TP.HCM');
      expect(holidayMetaDescription({ ...on, paused: true })).not.toMatch(PROMISE);
    }
  });
});
