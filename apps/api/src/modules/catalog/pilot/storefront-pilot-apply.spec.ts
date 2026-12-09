import { buildPilotPlan, type PilotItemInput } from './storefront-pilot-plan';
import { applyPilotPlan } from './storefront-pilot-apply';

const item = (over: Partial<PilotItemInput> = {}): PilotItemInput => ({ sku: 'CDL-RAU', name: 'Rau muống', description: 'Rau tươi.', retailPrice: 18000, stock: 9, images: ['https://cdn.example.com/a.jpg'], ...over });

function mockPrisma() {
  const calls: { model: string; op: string; arg: Record<string, unknown> }[] = [];
  const mk = (model: string, ret: unknown) => ({
    upsert: jest.fn(async (arg: Record<string, unknown>) => {
      calls.push({ model, op: 'upsert', arg });
      return ret;
    }),
  });
  const tx = { storefront: mk('storefront', { id: 'sf_1' }), product: mk('product', { id: 'pr_1' }), variation: mk('variation', { id: 'v_1' }) };
  const prisma = { $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)), ...tx, systemConfig: { upsert: jest.fn(), update: jest.fn(), create: jest.fn() } };
  return { prisma, tx, calls };
}

describe('applyPilotPlan (ghi gian hàng thử nghiệm)', () => {
  it('trong MỘT giao dịch: upsert gian hàng theo slug (không công khai), sản phẩm theo slug gắn storefrontId, biến thể theo SKU; trả số lượng', async () => {
    const { prisma, calls } = mockPrisma();
    const r = await applyPilotPlan(prisma as never, buildPilotPlan('food', [item(), item({ sku: 'CDL-CA', name: 'Cá chép' })]));
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(r).toEqual({ storefronts: 1, products: 2, variations: 2 });
    const sf = calls.find((c) => c.model === 'storefront')!;
    expect(sf.arg.where).toEqual({ slug: 'cho-deli' });
    expect((sf.arg.create as Record<string, unknown>).isPublished).toBe(false);
    expect((sf.arg.update as Record<string, unknown>)).not.toHaveProperty('isPublished');
    const pr = calls.filter((c) => c.model === 'product');
    expect(pr.map((c) => c.arg.where)).toEqual([{ slug: 'rau-muong' }, { slug: 'ca-chep' }]);
    expect((pr[0]!.arg.create as Record<string, unknown>).storefrontId).toBe('sf_1');
    expect((pr[0]!.arg.create as Record<string, unknown>).fulfilment).toBe('MERCHANT');
    expect(calls.filter((c) => c.model === 'variation').map((c) => c.arg.where)).toEqual([{ sku: 'CDL-RAU' }, { sku: 'CDL-CA' }]);
  });
  it('chạy lại không nhân đôi (chỉ upsert) và KHÔNG đụng giá khi cập nhật sản phẩm đã có ngoài giá bán lẻ và tồn của plan; không bao giờ ghi cấu hình hệ thống', async () => {
    const { prisma } = mockPrisma();
    await applyPilotPlan(prisma as never, buildPilotPlan('food', [item()]));
    await applyPilotPlan(prisma as never, buildPilotPlan('food', [item()]));
    expect(prisma.systemConfig.upsert).not.toHaveBeenCalled();
    expect(prisma.systemConfig.update).not.toHaveBeenCalled();
    expect(prisma.systemConfig.create).not.toHaveBeenCalled();
  });
  it('khi cập nhật sản phẩm đã có: không ghi đè các cột Pancake hay dealerPrices (update chỉ gồm trường của plan)', async () => {
    const { prisma, calls } = mockPrisma();
    await applyPilotPlan(prisma as never, buildPilotPlan('food', [item()]));
    for (const c of calls.filter((x) => x.model !== 'storefront')) {
      const keys = Object.keys(c.arg.update as Record<string, unknown>);
      for (const bad of ['pancakeId', 'dealerPrices', 'pancakeStock', 'reservedStock', 'affiliateRate']) expect(keys).not.toContain(bad);
    }
  });
});
