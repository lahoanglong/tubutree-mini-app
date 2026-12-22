import 'reflect-metadata';
import type { PrismaService } from '../../prisma/prisma.service';
import type { EcoFactsReader } from '../eco-impact/eco-facts.reader';
import type { SystemConfigService } from '../system-config/system-config.service';
import { CatalogController } from './catalog.controller';
import { CatalogService, PDP_ECO_SWAP_KEY } from './catalog.service';

const cfg = (values: Record<string, unknown>) => ({ get: jest.fn(async (k: string, fb?: unknown) => (k in values ? values[k] : fb)) }) as unknown as SystemConfigService;

const SRC = 'https://www.pannature.org/bao-cao';
const fact = (over: Record<string, unknown> = {}) => ({
  kind: 'PLASTIC_AVOIDED',
  variationId: null,
  valueGrams: 120,
  baselineText: 'so với 2 chai 500ml',
  label: null,
  co2Grams: null,
  sourceUrl: SRC,
  ...over,
});
const FACTS = [fact(), fact({ variationId: 'v10', valueGrams: 1180, baselineText: 'so với 20 chai 500ml cùng loại' })];
const INGREDIENTS = [
  { name: 'Nước' },
  { name: 'Chiết xuất bồ hòn', benefit: 'Tạo bọt mịn' },
  { name: 'Glycerin thực vật', benefit: 'Giữ ẩm cho da tay' },
];

const product = {
  id: 'p1',
  slug: 'mon',
  name: 'Món',
  isActive: true,
  approvalStatus: 'APPROVED',
  soldExternal: 0,
  soldApp: 0,
  quantityTiers: [],
  ingredients: INGREDIENTS,
  variations: [
    { id: 'v05', name: '500ml', price: 90_000, stock: 5 },
    { id: 'v10', name: 'Can 10L', price: 900_000, stock: 5 },
  ],
  fulfilment: 'TUBU',
  storefront: null,
};

const prisma = () =>
  ({
    product: { findUnique: jest.fn().mockResolvedValue(product), findMany: jest.fn().mockResolvedValue([]) },
    review: { aggregate: jest.fn().mockResolvedValue({ _avg: { rating: null }, _count: { _all: 0 } }) },
    storefront: { findFirst: jest.fn().mockResolvedValue(null) },
    mssCatalogDoc: { findFirst: jest.fn().mockResolvedValue(null) },
  }) as unknown as PrismaService;

const eco = (facts: unknown[] | null) => ({ productFacts: jest.fn().mockResolvedValue(facts) }) as unknown as EcoFactsReader;

const detail = (flags: Record<string, unknown>, facts: unknown[] | null = FACTS) =>
  new CatalogService(prisma(), cfg(flags), undefined, eco(facts)).getBySlug('mon') as Promise<Record<string, unknown>>;

describe('GET /products/:slug — ecoSwap: máy chủ tính sẵn thẻ "Đổi xanh"', () => {
  it('cờ catalog.pdp_eco_swap_enabled bật: thẻ cả sản phẩm (khoá "") và thẻ riêng của can 10L, số và chữ đã điền, thành phần đã xếp', async () => {
    const p = await detail({ [PDP_ECO_SWAP_KEY]: true });
    expect(p.ecoSwap).toEqual({
      '': {
        label: 'Đổi xanh',
        saved: 'Bớt ~120 g nhựa mỗi món',
        bottles: 'Thay ~2 chai 500ml',
        baseline: 'So với 2 chai 500ml',
        lead: 'So với 2 chai 500ml · Ước tính',
        sourceUrl: SRC,
        sourceHost: 'pannature.org',
        sourceLabel: 'Nguồn: pannature.org',
        ingredientsLabel: 'Thành phần chính +1',
        ingredients: [
          { name: 'Glycerin thực vật', note: 'Giữ ẩm cho da tay' },
          { name: 'Chiết xuất bồ hòn', note: 'Tạo bọt mịn' },
        ],
        moreIngredients: 1,
        lines: [
          { text: 'So với 2 chai 500ml · Ước tính · Nguồn: pannature.org', muted: true },
          { text: 'Thành phần chính +1', muted: true },
          { name: 'Glycerin thực vật', text: ' · Giữ ẩm cho da tay' },
          { name: 'Chiết xuất bồ hòn', text: ' · Tạo bọt mịn' },
        ],
      },
      v10: expect.objectContaining({ saved: 'Bớt ~1,2 kg nhựa mỗi món', bottles: 'Thay ~20 chai 500ml', baseline: 'So với 20 chai 500ml cùng loại' }),
    });
  });

  it('cờ tắt, thiếu hay không phải boolean true: không có khoá ecoSwap, ecoFacts vẫn như cũ', async () => {
    for (const flags of [{}, { [PDP_ECO_SWAP_KEY]: false }, { [PDP_ECO_SWAP_KEY]: 'true' }]) {
      const p = await detail(flags);
      expect(p).not.toHaveProperty('ecoSwap');
      expect(p.ecoFacts).toEqual(FACTS);
    }
  });

  it('có ecoSwap: ecoFacts bỏ sự thật Giảm nhựa (thẻ đã nói con số, Điểm nổi bật và dải câu chuyện không nhắc lại), giữ các loại khác', async () => {
    const refill = fact({ kind: 'REFILL_PACK', valueGrams: null, baselineText: null });
    const p = await detail({ [PDP_ECO_SWAP_KEY]: true }, [...FACTS, refill]);
    expect(p).toHaveProperty('ecoSwap');
    expect(p.ecoFacts).toEqual([refill]);
  });

  it('cờ nhãn xanh tắt (không có sự thật) hoặc không có dòng Giảm nhựa dùng được: không có khoá', async () => {
    expect(await detail({ [PDP_ECO_SWAP_KEY]: true }, null)).not.toHaveProperty('ecoSwap');
    expect(await detail({ [PDP_ECO_SWAP_KEY]: true }, [fact({ kind: 'REFILL_PACK' }), fact({ sourceUrl: 'http://pannature.org' })])).not.toHaveProperty('ecoSwap');
  });

  it('ecoSwap nằm trong whitelist trang chi tiết công khai', async () => {
    const entries = { '': { saved: 'x', bottles: null, baseline: null, sourceUrl: SRC, sourceHost: 'pannature.org', ingredients: [], moreIngredients: 0, lines: [] } };
    const out = (await new CatalogController({ getBySlug: jest.fn().mockResolvedValue({ id: 'p1', slug: 'mon', variations: [], reviews: [], ecoSwap: entries }) } as unknown as CatalogService).detail('mon')) as Record<string, unknown>;
    expect(out.ecoSwap).toEqual(entries);
  });
});
