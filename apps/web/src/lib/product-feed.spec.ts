// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { metaParams } from './meta-track-core';
import { feedEntries, productFeedXml, type FeedProduct } from './product-feed';

const G = 'http://base.google.com/ns/1.0';
const REQUIRED = ['id', 'title', 'description', 'link', 'image_link', 'availability', 'price', 'brand', 'condition'];

type FeedVariation = FeedProduct['variations'][number];
const variation = (over: Partial<FeedVariation> = {}): FeedVariation => ({
  sku: 'bf51ec2e-b312-43c1-a6ce-7810931d4942',
  name: '',
  retailPrice: 155_000,
  salePrice: 135_000,
  stock: 4,
  imageUrl: null,
  ...over,
});
const product = (over: Partial<FeedProduct> = {}): FeedProduct => ({
  id: 'p1',
  slug: 'gel-rua-chen',
  name: 'Gel rửa chén 500ml',
  brand: 'Fuwa3e',
  shortDesc: 'Gel cho máy rửa chén.',
  description: '<p><strong>Dùng để:</strong> rửa chén &amp; ly.</p>',
  thumbnail: 'https://cdn.example/a.png',
  images: ['https://cdn.example/a.png', 'https://cdn.example/b.png'],
  variations: [variation()],
  ...over,
});

function parse(xml: string): Record<string, string[]>[] {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
  expect(doc.documentElement.nodeName).toBe('rss');
  return [...doc.getElementsByTagName('item')].map((item) => {
    const out: Record<string, string[]> = {};
    for (const el of [...item.children]) {
      expect(el.namespaceURI).toBe(G);
      (out[el.localName] ??= []).push(el.textContent ?? '');
    }
    return out;
  });
}
const items = (...products: FeedProduct[]) => parse(productFeedXml(feedEntries(products)));

describe('feed sản phẩm (Google Merchant, Meta)', () => {
  it('mỗi món đủ trường bắt buộc, đúng khuôn giá, tồn và link', () => {
    const [i] = items(product());
    for (const f of REQUIRED) expect(i![f]?.[0], f).toBeTruthy();
    expect(i).toMatchObject({
      price: ['155000 VND'],
      sale_price: ['135000 VND'],
      availability: ['in_stock'],
      condition: ['new'],
      brand: ['Fuwa3e'],
      link: ['https://tubutree.com/san-pham/gel-rua-chen'],
      image_link: ['https://cdn.example/a.png'],
      additional_image_link: ['https://cdn.example/b.png'],
      description: ['Dùng để: rửa chén & ly.'],
    });
    expect(i!.item_group_id).toBeUndefined();
  });

  it('mã món trùng từng chữ với content_ids Pixel gửi, cho mọi phân loại', () => {
    const p = product({ variations: [variation({ sku: 'TB-01', name: 'Chai' }), variation({ sku: 'a&b<c>', name: 'Túi' })] });
    const pixel = p.variations.flatMap((v) => metaParams([{ sku: v.sku, unitPrice: 1, quantity: 1 }]).content_ids as string[]);
    expect(items(p).map((i) => i.id![0])).toEqual(pixel);
  });

  it('nhiều phân loại: chung item_group_id, tên kèm phân loại, ảnh riêng đứng đầu', () => {
    const out = items(product({ variations: [variation({ sku: 'a', name: 'Chai 500ml', imageUrl: 'https://cdn.example/b.png' }), variation({ sku: 'b' })] }));
    expect(out.map((i) => i.item_group_id)).toEqual([['p1'], ['p1']]);
    expect(out.map((i) => i.title![0])).toEqual(['Gel rửa chén 500ml - Chai 500ml', 'Gel rửa chén 500ml']);
    expect(out[0]).toMatchObject({ image_link: ['https://cdn.example/b.png'], additional_image_link: ['https://cdn.example/a.png'] });
  });

  it('không giảm giá thì không có sale_price; giá bán cao hơn giá niêm yết thì price là giá khách trả', () => {
    const at = (retailPrice: number, salePrice: number | null) => items(product({ variations: [variation({ retailPrice, salePrice })] }))[0]!;
    for (const i of [at(100_000, null), at(100_000, 100_000)]) {
      expect(i.price).toEqual(['100000 VND']);
      expect(i.sale_price).toBeUndefined();
    }
    expect(at(100_000, 120_000).price).toEqual(['120000 VND']);
    expect(at(100_000, 120_000).sale_price).toBeUndefined();
  });

  it('hết hàng: out_of_stock', () => {
    expect(items(product({ variations: [variation({ stock: 0 })] }))[0]!.availability).toEqual(['out_of_stock']);
  });

  it('bỏ món thiếu ảnh http(s), thiếu giá, thiếu mã hoặc mã quá 50 ký tự', () => {
    const v = (over: Partial<FeedVariation>) => product({ variations: [variation(over)] });
    expect(
      feedEntries([
        product({ thumbnail: null, images: [] }),
        product({ thumbnail: 'data:image/png;base64,xx', images: ['javascript:1'] }),
        v({ retailPrice: 0, salePrice: null }),
        v({ salePrice: 0 }),
        v({ sku: '' }),
        v({ sku: 'x'.repeat(51) }),
      ]),
    ).toEqual([]);
  });

  it('chữ bẩn vẫn ra XML hợp lệ; tên và mô tả trong trần của Google', () => {
    const [i] = items(product({ name: `A & <b> "c" \u0000\u000b\ud800 ${'dài '.repeat(60)}`, description: `]]> \u0008 ${'x '.repeat(4000)}` }));
    expect(i!.title![0]).toMatch(/^A & <b> "c"/);
    expect(i!.title![0]!.length).toBeLessThanOrEqual(150);
    expect(i!.description![0]!.length).toBeLessThanOrEqual(5000);
  });

  it('mô tả trống thì lấy mô tả ngắn, rồi tên; nhãn trống là Tubu Tree', () => {
    expect(items(product({ description: '' }))[0]!.description).toEqual(['Gel cho máy rửa chén.']);
    expect(items(product({ description: '', shortDesc: null, brand: '' }))[0]).toMatchObject({ description: ['Gel rửa chén 500ml'], brand: ['Tubu Tree'] });
  });
});
