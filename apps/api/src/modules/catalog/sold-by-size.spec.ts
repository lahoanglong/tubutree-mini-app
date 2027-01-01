import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { CatalogService } from './catalog.service';
import { SOLD_BY_SIZE_KEY, cardsWithoutSold, hideCardSold, isMixedSize } from './sold-by-size';

const config = (on: unknown) =>
  ({ get: jest.fn(async (key: string, fallback: unknown) => (key === SOLD_BY_SIZE_KEY ? on : fallback)) }) as unknown as SystemConfigService;

describe('isMixedSize: chỉ món trộn dung tích', () => {
  const names = (...n: string[]) => n.map((name) => ({ name }));

  it('một phân loại, hoặc nhiều mùi cùng cỡ, không phải món trộn', () => {
    expect(isMixedSize(names('500ml'))).toBe(false);
    expect(isMixedSize(names('Sả chanh 500ml', 'Bưởi 500ml'))).toBe(false);
    expect(isMixedSize(names('Mặc định'))).toBe(false);
  });

  it('500ml và 1 lít, hay 150g và 300g, là món trộn; "1L" và "1000ml" là một cỡ', () => {
    expect(isMixedSize(names('Chai 500ml', 'Can 1 lít'))).toBe(true);
    expect(isMixedSize(names('150g', '300g'))).toBe(true);
    expect(isMixedSize(names('1L', '1000ml'))).toBe(false);
  });
});

describe('thẻ trong danh sách', () => {
  const rows = [
    { productId: 'tron', name: '500ml' },
    { productId: 'tron', name: '5L' },
    { productId: 'don', name: '500ml' },
  ];
  const prisma = () => ({ variation: { findMany: jest.fn().mockResolvedValue(rows) } }) as unknown as PrismaService;

  it('cờ tắt (hay chuỗi "true") thì không đọc phân loại, thẻ giữ nguyên số', async () => {
    for (const value of [false, 'true']) {
      const db = prisma();
      const hidden = await cardsWithoutSold(db, config(value), ['tron', 'don']);
      expect(hidden.size).toBe(0);
      expect((db as any).variation.findMany).not.toHaveBeenCalled();
    }
  });

  it('cờ bật: chỉ thẻ của món trộn về 0', async () => {
    const hidden = await cardsWithoutSold(prisma(), config(true), ['tron', 'don']);
    expect(hideCardSold([{ id: 'tron', sold: 300 }, { id: 'don', sold: 40 }], hidden)).toEqual([{ id: 'tron', sold: 0, soldRank: 300 }, { id: 'don', sold: 40 }]);
  });
});

describe('getBySlug: số theo phân loại', () => {
  const variation = (id: string, name: string, stock = 5) => ({ id, sku: id, name, attributes: {}, retailPrice: 100000, salePrice: null, stock, weight: null, imageUrl: null });
  const load = async (on: boolean, variations: ReturnType<typeof variation>[], hidden: ReturnType<typeof variation>[] = []) => {
    const product = {
      id: 'p1', slug: 'x', name: 'Nước rửa', brand: 'Tubu', isActive: true, approvalStatus: 'APPROVED', fulfilment: 'TUBU',
      categoryIds: [], images: [], thumbnail: null, basePrice: 100000, salePrice: null, soldExternal: 900, soldApp: 14, variations, storefront: null, brandRef: null,
    };
    const prisma = {
      product: { findUnique: jest.fn().mockResolvedValue(product), findFirst: jest.fn().mockResolvedValue(product) },
      variation: {
        // Bảng phân loại của món: đúng những phân loại đang có, cộng cỡ đã tắt khỏi kệ khi `hidden`.
        findMany: jest.fn().mockResolvedValue(
          [...variations, ...hidden].map((v) => ({ id: v.id, name: v.name, soldApp: v.id === 'nho' ? 12 : v.id === 'to' ? 2 : 0, soldExternal: v.id === 'nho' ? 200 : 0 })),
        ),
      },
      review: { aggregate: jest.fn().mockResolvedValue({ _avg: { rating: null }, _count: { _all: 0 } }) },
      brand: { findFirst: jest.fn().mockResolvedValue(null) },
    } as unknown as PrismaService;
    return new CatalogService(prisma, config(on)).getBySlug('x');
  };
  const soldOf = (r: { variations: { id: string }[] }) => Object.fromEntries(r.variations.map((v) => [v.id, (v as { sold?: number }).sold]));

  it('món trộn, cờ bật: mỗi cỡ nói số của nó (kể cả hết hàng), cỡ mới chưa bán là 0, số cấp món về 0', async () => {
    const r = await load(true, [variation('nho', '500ml', 0), variation('to', '5L'), variation('moi', '10L')]);
    expect(soldOf(r)).toEqual({ nho: 212, to: 2, moi: 0 });
    expect(r.sold).toBe(0);
  });

  it('cờ tắt: như cũ, không có số theo phân loại', async () => {
    const r = await load(false, [variation('nho', '500ml'), variation('to', '5L')]);
    expect(r.sold).toBe(914);
    expect(soldOf(r)).toEqual({ nho: undefined, to: undefined });
  });

  it('gỡ một cỡ khỏi kệ: cỡ còn lại vẫn chỉ nói số của nó, không nhận số gộp', async () => {
    const r = await load(true, [variation('nho', '500ml')], [variation('to', '5L')]);
    expect(soldOf(r)).toEqual({ nho: 212 });
    expect(r.sold).toBe(0);
  });

  it('món một dung tích, cờ bật: vẫn là tổng cả món', async () => {
    const r = await load(true, [variation('nho', '500ml')]);
    expect(r.sold).toBe(914);
    expect(soldOf(r)).toEqual({ nho: undefined });
  });
});
