import { buildPilotPlan, type PilotItemInput } from './storefront-pilot-plan';
import { applyPilotPlan } from './storefront-pilot-apply';

const item = (over: Partial<PilotItemInput> = {}): PilotItemInput => ({ sku: 'CDL-RAU', name: 'Rau muống', description: 'Rau tươi.', retailPrice: 18000, stock: 9, images: ['https://cdn.example.com/a.jpg'], ...over });

/** Danh sách chung đã ẩn gian hàng khu food (mã sf_1 là mã mockPrisma trả ra): điều kiện để --activate không làm lộ món ra khách. */
const HIDDEN = { 'zones.enabled': true, 'catalog.zone_storefronts': { food: 'sf_1' } };

function mockPrisma(existing: { products?: Record<string, { storefrontId: string | null }>; skus?: Record<string, { product: { slug: string } }>; config?: Record<string, unknown> } = {}) {
  const calls: { model: string; op: string; arg: Record<string, unknown> }[] = [];
  const mk = (model: string, ret: unknown, find: (where: Record<string, string>) => unknown) => ({
    upsert: jest.fn(async (arg: Record<string, unknown>) => {
      calls.push({ model, op: 'upsert', arg });
      return ret;
    }),
    findUnique: jest.fn(async (arg: { where: Record<string, string> }) => find(arg.where)),
  });
  const tx = {
    storefront: mk('storefront', { id: 'sf_1' }, () => null),
    product: mk('product', { id: 'pr_1' }, (w) => existing.products?.[w.slug!] ?? null),
    variation: mk('variation', { id: 'v_1' }, (w) => existing.skus?.[w.sku!] ?? null),
    systemConfig: { findUnique: jest.fn(async (arg: { where: { key: string } }) => (arg.where.key in (existing.config ?? {}) ? { value: existing.config![arg.where.key] } : null)) },
  };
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
    expect(pr.map((c) => c.arg.where)).toEqual([{ slug: 'cdl-rau-muong' }, { slug: 'cdl-ca-chep' }]);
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

  it('món tạo ra ở trạng thái TẮT (isActive false, không lộ ra danh sách công khai); cập nhật không đụng isActive nếu không activate', async () => {
    const { prisma, calls } = mockPrisma();
    await applyPilotPlan(prisma as never, buildPilotPlan('food', [item()]));
    const pr = calls.find((c) => c.model === 'product')!;
    expect((pr.arg.create as Record<string, unknown>).isActive).toBe(false);
    expect(pr.arg.update as Record<string, unknown>).not.toHaveProperty('isActive');
  });
  it('--activate: cập nhật đặt isActive true (kích hoạt SAU khi cờ khu bật), chỉ với món của chính gian hàng', async () => {
    const { prisma, calls } = mockPrisma({ products: { 'cdl-rau-muong': { storefrontId: 'sf_1' } }, config: { ...HIDDEN, 'zones.hcm_excluded_wards': ['84_VN7926740'] } });
    await applyPilotPlan(prisma as never, buildPilotPlan('food', [item()]), { activate: true });
    const pr = calls.find((c) => c.model === 'product')!;
    expect((pr.arg.update as Record<string, unknown>).isActive).toBe(true);
    expect((pr.arg.create as Record<string, unknown>).isActive).toBe(false);
  });
  it('slug đã thuộc sản phẩm Tubu (không gian hàng) hoặc gian hàng khác: DỪNG, không ghi gì (không ghi đè tên/giá/ảnh)', async () => {
    for (const storefrontId of [null, 'sf_khac']) {
      const { prisma, calls } = mockPrisma({ products: { 'cdl-rau-muong': { storefrontId } } });
      await expect(applyPilotPlan(prisma as never, buildPilotPlan('food', [item()]))).rejects.toThrow(/slug "cdl-rau-muong" đã thuộc/);
      expect(calls.filter((c) => c.model !== 'storefront')).toEqual([]);
    }
  });
  it('SKU đã thuộc sản phẩm có slug khác: DỪNG, không kéo SKU CDL- sang sản phẩm mới', async () => {
    const { prisma, calls } = mockPrisma({ skus: { 'CDL-RAU': { product: { slug: 'cdl-mon-khac' } } } });
    await expect(applyPilotPlan(prisma as never, buildPilotPlan('food', [item()]))).rejects.toThrow(/SKU "CDL-RAU" đã thuộc sản phẩm "cdl-mon-khac"/);
    expect(calls.filter((c) => c.model === 'variation')).toEqual([]);
  });
  it('chạy lại với món đã thuộc đúng gian hàng này: cho qua (không dừng)', async () => {
    const { prisma } = mockPrisma({ products: { 'cdl-rau-muong': { storefrontId: 'sf_1' } }, skus: { 'CDL-RAU': { product: { slug: 'cdl-rau-muong' } } } });
    await expect(applyPilotPlan(prisma as never, buildPilotPlan('food', [item()]))).resolves.toMatchObject({ products: 1 });
  });
  it('--activate bị chặn khi danh sách phường loại chưa có mã 84_VN79 hợp lệ (rỗng, tên, rác) hoặc hcm_only tắt: không ghi gì, kể cả gian hàng', async () => {
    for (const config of [{}, { 'zones.hcm_excluded_wards': [] }, { 'zones.hcm_excluded_wards': ['Thủ Dầu Một'] }, { 'zones.hcm_excluded_wards': ['84_VN7926740'], 'zones.hcm_only_enabled': false }]) {
      const { prisma, calls } = mockPrisma({ config: { ...HIDDEN, ...config } });
      await expect(applyPilotPlan(prisma as never, buildPilotPlan('food', [item()]), { activate: true })).rejects.toThrow(/chưa kích hoạt được món/);
      expect(calls).toEqual([]);
    }
  });
  it('--activate bị chặn khi danh sách chung CHƯA ẩn gian hàng khu (zones.enabled tắt/không phải true, hoặc zone_storefronts thiếu mã gian hàng, mã của khu khác): không ghi món nào', async () => {
    const wards = { 'zones.hcm_excluded_wards': ['84_VN7926740'] };
    for (const config of [
      { ...wards },
      { ...wards, 'zones.enabled': false, 'catalog.zone_storefronts': { food: 'sf_1' } },
      { ...wards, 'zones.enabled': 'true', 'catalog.zone_storefronts': { food: 'sf_1' } },
      { ...wards, 'zones.enabled': true },
      { ...wards, 'zones.enabled': true, 'catalog.zone_storefronts': { food: 'sf_khac' } },
      { ...wards, 'zones.enabled': true, 'catalog.zone_storefronts': { flower: 'sf_1' } },
    ]) {
      const { prisma, calls } = mockPrisma({ config });
      await expect(applyPilotPlan(prisma as never, buildPilotPlan('food', [item()]), { activate: true })).rejects.toThrow(/zones\.enabled.*lộ ra danh sách/);
      expect(calls.filter((c) => c.model === 'product')).toEqual([]);
    }
  });
  it('không --activate: không đọc cấu hình, chạy như cũ (món tạo TẮT)', async () => {
    const { prisma, tx } = mockPrisma();
    await applyPilotPlan(prisma as never, buildPilotPlan('food', [item()]));
    expect(tx.systemConfig.findUnique).not.toHaveBeenCalled();
  });
});
