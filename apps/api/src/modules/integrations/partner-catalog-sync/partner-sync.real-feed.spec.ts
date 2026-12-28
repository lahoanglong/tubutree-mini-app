import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ChodeliMenuClient } from '../chodeli/chodeli-client';
import { planPartnerSync, type ExistingItem, type PlanOptions } from './partner-sync.plan';
import { isManagedSku } from './partner-sync.service';
import { fetchChodeliFeed } from './partner-sync.sources';

/**
 * Bản chép thật ngày 26/12/2026: danh mục B2C công khai của ERP (603 dòng) và 776 món Chợ Deli đang bán trên web Tubu. 460 món mang SKU cũ
 * `CDL-<8 ký tự cuối>` (140 có dòng STANDARD, 320 ERP không trả về); 316 món Mua hộ đã mang SKU chuẩn `CDL-MH-<mã ERP>`.
 */
interface WebRow {
  sku: string;
  name: string;
  price: number;
}
const load = <T>(name: string): T => JSON.parse(readFileSync(join(__dirname, '__fixtures__', name), 'utf8')) as T;
const catalog = load<{ branch: string; items: { sku: string; price: number; catalogType: string }[] }>('chodeli-b2c-catalog-26-12.json');
const web = load<WebRow[]>('tubu-cho-deli-26-12.json');

const rowsOf = (items: WebRow[]): ExistingItem[] => items.filter((w) => isManagedSku('chodeli', w.sku)).map((w, i) => ({
  productId: `p${i}`,
  variationId: `v${i}`,
  sku: w.sku,
  approvalStatus: 'APPROVED',
  productActive: true,
  variationActive: true,
  productUpdatedAt: '2026-12-16T03:00:00.000Z',
  productName: w.name,
  variationName: 'Mặc định',
  stateStamp: `s${i}`,
  hiddenStamp: `h${i}`,
  retailPrice: w.price,
  variationSalePrice: null,
  productSalePrice: null,
  stock: 0,
  images: [`https://mmpro.vn/media/${i}.webp`],
  mark: null,
  multiVariation: false,
}));
const existing = rowsOf(web);
const feedOf = () => fetchChodeliFeed({ fetchB2cCatalog: async () => catalog } as unknown as ChodeliMenuClient, 'HCM');
const opts = (over: Partial<PlanOptions> = {}): PlanOptions => ({ source: 'chodeli', stockLevel: 50, takenSkus: new Set(), ...over });

describe('đồng bộ Chợ Deli trên bản chép thật 26/12', () => {
  it('chế độ đầy đủ hôm nay: 320 món ERP không trả về bị coi là vắng, dừng vì quá ngưỡng', async () => {
    const p = planPartnerSync(await feedOf(), existing, opts());
    expect(existing).toHaveLength(460);
    expect(p.hideBlocked).toBe(320);
    expect(p.halted).toContain('TOO_MANY_HIDES');
  });

  it('món Mua hộ còn mang SKU cũ (trước khi đổi mã, hoặc sau lệnh hoàn tác): vẫn là có mặt, không bị tính là vắng', async () => {
    const muaHo = 'CDL-MH-';
    const old = web.map((w) => (w.sku.startsWith(muaHo) ? { ...w, sku: `CDL-${w.sku.slice(-8).toUpperCase()}` } : w));
    const rows = rowsOf(old);
    expect(rows).toHaveLength(776);
    expect(planPartnerSync(await feedOf(), rows, opts()).hideBlocked).toBe(320);
    expect(planPartnerSync(await feedOf(), rows, opts({ priceOnly: true })).counts.price).toBe(124);
  });

  it('chỉ khớp giá: chỉ đổi giá, theo đúng dòng STANDARD; không ẩn, không thêm, không đổi tồn hay SKU', async () => {
    const p = planPartnerSync(await feedOf(), existing, opts({ priceOnly: true }));
    expect(p.counts).toEqual({ create: 0, price: 124, stockUp: 0, stockOut: 0, hide: 0, unhide: 0, adopt: 0, reject: 1 });
    expect(p.halted).toEqual([]);
    expect(p.confirmable).toEqual({ hide: [], create: [], price: [], photo: [] });
    expect(p.missing).toBe(320);
    const erp = new Map(catalog.items.map((r) => [r.sku.slice(-8).toUpperCase(), r]));
    for (const op of p.ops) {
      const r = erp.get(op.sku.slice(4))!;
      expect([r.catalogType, op.price?.to]).toEqual(['STANDARD', r.price]);
    }
    // Web bán bó 500g, ERP tính theo kg: không được lấy giá 1 kg đè lên.
    expect(p.reject).toEqual([expect.objectContaining({ sku: 'CDL-R6BIHQ5C', reason: 'UNIT_CHANGED' })]);
  });

  it('nguồn chỉ còn 3 món sau một lượt đủ: 457 món không có giá, dừng, không ghi gì', async () => {
    const full = await feedOf();
    const before = planPartnerSync(full, existing, opts({ priceOnly: true }));
    expect(before.source).toEqual({ items: 237, priced: 140 });
    const kept = new Set(before.ops.slice(0, 3).map((o) => o.key));
    const p = planPartnerSync({ ...full, items: full.items.filter((i) => kept.has(i.key)) }, existing, opts({ priceOnly: true, baseline: before.source }));
    expect([p.missing, p.halted, p.ops, p.short]).toEqual([457, ['SOURCE_SHORT'], [], { now: 3, before: 140 }]);
  });

  it('chạy lại sau khi đã khớp giá: không còn gì để ghi', async () => {
    const feed = await feedOf();
    const first = planPartnerSync(feed, existing, opts({ priceOnly: true }));
    const to = new Map(first.ops.map((o) => [o.sku, o.price!.to]));
    const after = existing.map((e) => ({ ...e, retailPrice: to.get(e.sku) ?? e.retailPrice }));
    expect(planPartnerSync(feed, after, opts({ priceOnly: true })).ops).toEqual([]);
  });
});
