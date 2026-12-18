import type { PrismaClient } from '@prisma/client';
import { ChodeliClientError, ChodeliMenuClient, type ChodeliFetch } from './chodeli-client';
import { CHODELI_JSON_RULES, CHODELI_CONFIG_RANGES, isOn, stockOf } from './chodeli-flags';
import { ChodeliSyncError, ChodeliSyncService } from './chodeli-sync.service';

const SF = 'sf_chodeli_1';
const feed = (items: unknown[]) => ({ branch: { code: 'HCM', name: 'HCM' }, source: 'DAILY', items });
const item = (id: string, price: unknown = 25000, name = `Rau ${id}`) => ({ id, name, unit: 'kg', price, category: 'Rau', imageUrl: null, publicSummary: null });

type Existing = { updatedAt: Date; id: string; storefrontId: string; fulfilment: 'MERCHANT'; approvalStatus: 'APPROVED'; isActive: boolean; name: string; basePrice: number; salePrice: number | null; variations: { id: string; sku: string; name: string; retailPrice: number; salePrice: number | null; isActive: boolean; attributes: unknown }[] };
const STAMP = '2026-12-05T01:00:00.000Z';
const existing = (id: string, over: Partial<Existing> & { attrs?: unknown; vActive?: boolean } = {}): Existing => ({
  updatedAt: over.updatedAt ?? new Date(STAMP),
  id: `p_${id}`,
  storefrontId: SF,
  fulfilment: 'MERCHANT',
  approvalStatus: 'APPROVED',
  isActive: over.isActive ?? true,
  name: over.name ?? `Rau ${id}`,
  basePrice: over.basePrice ?? 25000,
  salePrice: null,
  variations: [{ id: `v_${id}`, sku: `CDL-${id}`, name: '1 kg', retailPrice: 25000, salePrice: null, isActive: over.vActive ?? over.isActive ?? true, attributes: over.attrs ?? { unit: 'kg' } }],
});

function setup(opts: { cfg?: Record<string, unknown>; products?: Existing[]; storefront?: unknown; feedBody?: unknown; slugs?: string[]; counts?: number; cfgInTx?: unknown; txStorefront?: unknown } = {}) {
  const cfg: Record<string, unknown> = { 'food.sync.enabled': true, 'food.chodeli_storefront_id': SF, 'food.chodeli.default_stock': 7, ...opts.cfg };
  const writes = {
    productCreate: jest.fn().mockResolvedValue({}),
    productUpdateMany: jest.fn().mockResolvedValue({ count: opts.counts ?? 1 }),
    variationUpdateMany: jest.fn().mockResolvedValue({ count: opts.counts ?? 1 }),
    variationFindFirst: jest.fn().mockImplementation(async ({ where }: { where: { productId: string; sku: string } }) => ({ id: `v_${where.sku.slice(4)}`, attributes: { unit: 'kg' } })),
    auditCreate: jest.fn().mockResolvedValue({}),
    productFindMany: jest.fn().mockResolvedValue((opts.slugs ?? []).map((slug) => ({ slug }))),
  };
  const txFlag = { value: (cfg['food.sync.enabled'] as unknown) };
  const products = opts.products ?? [];
  const tx = {
    product: { create: writes.productCreate, updateMany: writes.productUpdateMany, findMany: writes.productFindMany, findUnique: jest.fn(async () => ({ updatedAt: new Date('2026-12-05T01:00:00.000Z') })) },
    variation: { updateMany: writes.variationUpdateMany, findFirst: writes.variationFindFirst, findMany: jest.fn(async () => products.map((p) => ({ attributes: p.variations[0]!.attributes }))), findUnique: jest.fn(async ({ where }: { where: { id: string } }) => ({ attributes: products.flatMap((p) => p.variations).find((v) => v.id === where.id)?.attributes ?? {} })) },
    systemConfig: { findUnique: jest.fn(async () => ({ value: opts.cfgInTx !== undefined ? opts.cfgInTx : txFlag.value })) },
    storefront: { findUnique: jest.fn(async () => ('txStorefront' in opts ? opts.txStorefront : { type: 'MERCHANT', isPartner: true })) },
    $executeRaw: jest.fn().mockResolvedValue(0),
    adminAuditLog: { create: writes.auditCreate },
  };
  const prisma = {
    storefront: { findUnique: jest.fn().mockResolvedValue('storefront' in opts ? opts.storefront : { id: SF, type: 'MERCHANT', isPartner: true }) },
    product: { findMany: jest.fn().mockResolvedValue(products), create: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
    variation: { findMany: jest.fn().mockResolvedValue(products.flatMap((p) => p.variations.map((v) => ({ sku: v.sku })))), update: jest.fn(), updateMany: jest.fn() },
    $transaction: jest.fn(async (fn: (t: unknown) => unknown) => fn(tx)),
  };
  const fetchImpl = jest.fn<ReturnType<ChodeliFetch>, Parameters<ChodeliFetch>>().mockResolvedValue({ ok: true, status: 200, json: async () => opts.feedBody ?? feed([]) });
  const client = new ChodeliMenuClient('https://chodeli.example', fetchImpl);
  const config = { get: jest.fn(async (k: string, fb?: unknown) => (k in cfg ? cfg[k] : fb)) };
  const service = new ChodeliSyncService(prisma as unknown as PrismaClient, config as never, client);
  return { service, prisma, writes, fetchImpl, config };
}

const noOutsideWrites = (t: ReturnType<typeof setup>) => {
  expect(t.prisma.product.create).not.toHaveBeenCalled();
  expect(t.prisma.product.update).not.toHaveBeenCalled();
  expect(t.prisma.product.updateMany).not.toHaveBeenCalled();
  expect(t.prisma.variation.update).not.toHaveBeenCalled();
  expect(t.prisma.variation.updateMany).not.toHaveBeenCalled();
};

describe('ChodeliSyncService', () => {
  it('cờ tắt thì apply bị từ chối trước khi gọi Chodeli hay ghi', async () => {
    const t = setup({ cfg: { 'food.sync.enabled': false } });
    await expect(t.service.run({ apply: true, branchCode: 'HCM' })).rejects.toMatchObject({ code: 'sync_disabled' });
    expect(t.fetchImpl).not.toHaveBeenCalled();
    expect(t.prisma.$transaction).not.toHaveBeenCalled();
    noOutsideWrites(t);
  });

  it('cờ là chuỗi "true" vẫn tính là tắt', async () => {
    const t = setup({ cfg: { 'food.sync.enabled': 'true' } });
    await expect(t.service.run({ apply: true, branchCode: 'HCM' })).rejects.toMatchObject({ code: 'sync_disabled' });
  });

  it('dry-run không ghi: không transaction, không create/update, kể cả khi cờ bật', async () => {
    const t = setup({ feedBody: feed([item('A1'), item('B2')]), products: [existing('C3')] });
    const s = await t.service.run({ apply: false, branchCode: 'HCM' });
    expect(s.mode).toBe('dry-run');
    expect(s.plan.create.map((c) => c.sku)).toEqual(['CDL-A1', 'CDL-B2']);
    expect(s.written).toEqual({ created: 0, updated: 0, deactivated: 0 });
    expect(t.prisma.$transaction).not.toHaveBeenCalled();
    expect(t.writes.productCreate).not.toHaveBeenCalled();
    noOutsideWrites(t);
  });

  it('dry-run chạy được khi cờ tắt (chỉ in diff)', async () => {
    const t = setup({ cfg: { 'food.sync.enabled': false }, feedBody: feed([item('A1')]) });
    const s = await t.service.run({ apply: false, branchCode: 'HCM' });
    expect(s.plan.create).toHaveLength(1);
  });

  it('food.chodeli_storefront_id rỗng thì dừng với lỗi rõ, không gọi Chodeli', async () => {
    for (const bad of ['', '   ', undefined, 5]) {
      const t = setup({ cfg: { 'food.chodeli_storefront_id': bad } });
      await expect(t.service.run({ apply: false, branchCode: 'HCM' })).rejects.toMatchObject({ code: 'storefront_not_set', message: expect.stringContaining('food.chodeli_storefront_id') });
      expect(t.fetchImpl).not.toHaveBeenCalled();
    }
  });

  it('gian hàng không có, hoặc không phải MERCHANT đối tác: dừng', async () => {
    for (const storefront of [null, { id: SF, type: 'CTV', isPartner: false }, { id: SF, type: 'MERCHANT', isPartner: false }]) {
      const t = setup({ storefront });
      await expect(t.service.run({ apply: false, branchCode: 'HCM' })).rejects.toMatchObject({ code: 'storefront_invalid' });
      expect(t.fetchImpl).not.toHaveBeenCalled();
    }
  });

  it('apply tạo sản phẩm mới luôn PENDING_REVIEW, MERCHANT, đúng gian hàng, tồn = cấu hình', async () => {
    const t = setup({ feedBody: feed([item('A1', 30000)]) });
    const s = await t.service.run({ apply: true, branchCode: 'HCM' });
    expect(s.written).toEqual({ created: 1, updated: 0, deactivated: 0 });
    const data = t.writes.productCreate.mock.calls[0]![0].data;
    expect(data).toMatchObject({ storefrontId: SF, fulfilment: 'MERCHANT', approvalStatus: 'PENDING_REVIEW', slug: 'cdl-a1', basePrice: 30000, brand: 'Chodeli' });
    expect(data.approvedAt).toBeUndefined();
    expect(data.variations.create).toMatchObject({ sku: 'CDL-A1', retailPrice: 30000, stock: 7, isActive: true });
  });

  it('tồn mặc định 0 khi chưa đặt, và khi cấu hình hỏng', async () => {
    for (const cfg of [{ 'food.chodeli.default_stock': undefined }, { 'food.chodeli.default_stock': -3 }, { 'food.chodeli.default_stock': 2.5 }]) {
      const t = setup({ cfg, feedBody: feed([item('A1')]) });
      await t.service.run({ apply: true, branchCode: 'HCM' });
      expect(t.writes.productCreate.mock.calls[0]![0].data.variations.create.stock).toBe(0);
    }
  });

  it('slug đã có thì thêm hậu tố ổn định, không trùng', async () => {
    const t = setup({ feedBody: feed([item('A1'), item('a1')]), slugs: ['cdl-a1'] });
    await t.service.run({ apply: true, branchCode: 'HCM' });
    const slugs = t.writes.productCreate.mock.calls.map((c) => c[0].data.slug as string);
    expect(new Set(slugs).size).toBe(2);
    expect(slugs.every((s) => s.startsWith('cdl-a1-'))).toBe(true);
  });

  it('apply cập nhật giá/tên, chỉ trong đúng gian hàng', async () => {
    const t = setup({ feedBody: feed([item('A1', 30000, 'Rau mới')]), products: [existing('A1')] });
    const s = await t.service.run({ apply: true, branchCode: 'HCM' });
    expect(s.written.updated).toBe(1);
    expect(t.writes.productUpdateMany.mock.calls[0]![0]).toEqual({ where: { id: 'p_A1', storefrontId: SF, fulfilment: 'MERCHANT', updatedAt: new Date(STAMP) }, data: { basePrice: 30000 } });
    expect(s.plan.nameChangePending).toEqual([{ productId: 'p_A1', sku: 'CDL-A1' }]);
    expect(t.writes.variationUpdateMany.mock.calls[0]![0]).toEqual({ where: { id: 'v_A1', productId: 'p_A1' }, data: { retailPrice: 30000 } });
  });

  it('đổi giá ghi một dòng nhật ký (cũ → mới, nguồn); đổi ảnh ghi ảnh và ảnh đại diện', async () => {
    const t = setup({ feedBody: feed([{ ...item('A1', 25000), priceB2c: 27500, imageUrl: 'https://img.example/a.jpg' }]), products: [existing('A1', { attrs: { unit: 'kg', chodeliImage: 'https://img.example/old.jpg' } })] });
    await t.service.run({ apply: true, branchCode: 'HCM' });
    expect(t.writes.auditCreate).toHaveBeenCalledTimes(1);
    expect(t.writes.auditCreate.mock.calls[0]![0].data).toMatchObject({ action: 'CHODELI_PRICE_CHANGE', targetType: 'PRODUCT', targetIds: ['p_A1'], payload: { sku: 'CDL-A1', from: 25000, to: 27500, source: 'B2C' } });
    expect(t.writes.productUpdateMany.mock.calls[0]![0].data).toMatchObject({ basePrice: 27500, images: ['https://img.example/a.jpg'], thumbnail: 'https://img.example/a.jpg' });
  });

  it('Q-T28: món đã duyệt cũ chưa có mốc ảnh feed: chỉ ghi mốc vào biến thể, không đụng ảnh/ảnh đại diện của sản phẩm', async () => {
    const t = setup({ feedBody: feed([{ ...item('A1', 25000), imageUrl: 'https://img.example/a.jpg' }]), products: [existing('A1')] });
    await t.service.run({ apply: true, branchCode: 'HCM' });
    expect(t.writes.productUpdateMany).not.toHaveBeenCalled();
    expect(t.writes.variationUpdateMany.mock.calls[0]![0].data).toEqual({ attributes: { unit: 'kg', chodeliImage: 'https://img.example/a.jpg' } });
  });

  it('giá không đổi thì không ghi nhật ký', async () => {
    const t = setup({ feedBody: feed([item('A1', 25000)]), products: [existing('A1')] });
    await t.service.run({ apply: true, branchCode: 'HCM' });
    expect(t.writes.auditCreate).not.toHaveBeenCalled();
  });

  it('món rời thực đơn bị tắt kèm dấu giữ; lần sau trở lại thì bật lại và xoá dấu', async () => {
    const stay = ['A1', 'B2', 'C3', 'D4', 'E5'];
    const gone = setup({ feedBody: feed(stay.map((i) => item(i))), products: [...stay.map((i) => existing(i)), existing('Z9')] });
    const s1 = await gone.service.run({ apply: true, branchCode: 'HCM' });
    expect(s1.written.deactivated).toBe(1);
    expect(gone.writes.productUpdateMany.mock.calls[0]![0]).toMatchObject({ where: { id: 'p_Z9', isActive: true }, data: { isActive: false } });
    expect(gone.writes.variationUpdateMany.mock.calls[0]![0].data).toMatchObject({ isActive: false, attributes: { unit: 'kg', chodeliHold: 'MISSING_FROM_FEED' } });

    const back = setup({ feedBody: feed([item('Z9')]), products: [existing('Z9', { isActive: false, attrs: { unit: 'kg', chodeliHold: 'MISSING_FROM_FEED' } })] });
    const s2 = await back.service.run({ apply: true, branchCode: 'HCM' });
    expect(s2.written.updated).toBe(1);
    const vdata = back.writes.variationUpdateMany.mock.calls[0]![0].data;
    expect(vdata).toMatchObject({ isActive: true, attributes: { unit: 'kg' } });
    expect(vdata.attributes).not.toHaveProperty('chodeliHold');
  });

  it('cờ bị tắt giữa lúc lấy thực đơn: huỷ trong transaction, không ghi', async () => {
    const t = setup({ feedBody: feed([item('A1')]), cfgInTx: false });
    await expect(t.service.run({ apply: true, branchCode: 'HCM' })).rejects.toMatchObject({ code: 'sync_disabled' });
    expect(t.writes.productCreate).not.toHaveBeenCalled();
  });

  it('gian hàng bị thu hồi giữa chừng: huỷ trong transaction', async () => {
    const t = setup({ feedBody: feed([item('A1')]), txStorefront: { type: 'MERCHANT', isPartner: false } });
    await expect(t.service.run({ apply: true, branchCode: 'HCM' })).rejects.toMatchObject({ code: 'storefront_invalid' });
    expect(t.writes.productCreate).not.toHaveBeenCalled();
  });

  it('sản phẩm tạo ra mang chi nhánh; chạy chi nhánh khác thì từ chối, không ghi', async () => {
    const t = setup({ feedBody: feed([item('A1')]) });
    await t.service.run({ apply: true, branchCode: 'HCM' });
    expect(t.writes.productCreate.mock.calls[0]![0].data.variations.create.attributes).toMatchObject({ chodeliBranch: 'HCM' });
    const other = setup({ feedBody: { branch: { code: 'PQ' }, source: 'DAILY', items: [item('A1')] }, products: [existing('A1', { attrs: { unit: 'kg', chodeliBranch: 'HCM' } })] });
    await expect(other.service.run({ apply: true, branchCode: 'PQ' })).rejects.toMatchObject({ code: 'branch_mismatch' });
    await expect(other.service.run({ apply: false, branchCode: 'PQ' })).rejects.toMatchObject({ code: 'branch_mismatch' });
    expect(other.writes.productUpdateMany).not.toHaveBeenCalled();
  });

  it('dấu giữ cũ trên sản phẩm đang bật bị xoá, và không còn được coi là dấu giữ của sync', async () => {
    const t = setup({ feedBody: feed([item('Z9')]), products: [existing('Z9', { attrs: { unit: 'kg', chodeliHold: 'MISSING_FROM_FEED' } })] });
    await t.service.run({ apply: true, branchCode: 'HCM' });
    const calls = t.writes.variationUpdateMany.mock.calls.map((c) => c[0]);
    expect(calls).toContainEqual({ where: { id: 'v_Z9' }, data: { attributes: { unit: 'kg' } } });
    // thương nhân tắt tay sau đó: dấu đã xoá nên sync không tự bật lại
    const later = setup({ feedBody: feed([item('Z9')]), products: [existing('Z9', { isActive: false, attrs: { unit: 'kg' } })] });
    const s = await later.service.run({ apply: true, branchCode: 'HCM' });
    expect(s.plan.heldInactive).toHaveLength(1);
    expect(s.plan.update).toHaveLength(0);
  });

  it('dấu giữ có dấu thời gian: sync tắt rồi thương nhân bật tắt lại (updatedAt đổi) thì dấu giữ vô hiệu, sync không tự bật lại', async () => {
    const held = { unit: 'kg', chodeliHold: 'MISSING_FROM_FEED', chodeliHoldStamp: STAMP };
    // chưa ai đụng vào sản phẩm: dấu giữ còn hiệu lực, sync bật lại khi món quay về thực đơn
    const fresh = setup({ feedBody: feed([item('Z9')]), products: [existing('Z9', { isActive: false, attrs: held })] });
    expect((await fresh.service.run({ apply: true, branchCode: 'HCM' })).written.updated).toBe(1);
    // thương nhân đã bật rồi tắt (updatedAt khác dấu): dấu giữ bị xoá, không bật lại
    const touched = setup({ feedBody: feed([item('Z9')]), products: [existing('Z9', { isActive: false, updatedAt: new Date('2026-12-05T02:00:00.000Z'), attrs: held })] });
    const s = await touched.service.run({ apply: true, branchCode: 'HCM' });
    expect(s.plan.heldInactive).toHaveLength(1);
    expect(s.plan.update).toHaveLength(0);
    expect(touched.writes.variationUpdateMany.mock.calls[0]![0]).toEqual({ where: { id: 'v_Z9' }, data: { attributes: { unit: 'kg' } } });
    expect(touched.writes.productUpdateMany).not.toHaveBeenCalled();
  });

  it('tắt món ghi dấu thời gian của sản phẩm vào dấu giữ', async () => {
    const stay = ['A1', 'B2', 'C3', 'D4', 'E5'];
    const t = setup({ feedBody: feed(stay.map((i) => item(i))), products: [...stay.map((i) => existing(i)), existing('Z9')] });
    await t.service.run({ apply: true, branchCode: 'HCM' });
    expect(t.writes.variationUpdateMany.mock.calls[0]![0].data.attributes).toMatchObject({ chodeliHold: 'MISSING_FROM_FEED', chodeliHoldStamp: STAMP });
  });

  it('transaction giành khoá theo gian hàng và kiểm lại chi nhánh sau khoá', async () => {
    const t = setup({ feedBody: feed([item('A1')]), products: [existing('A1', { attrs: { unit: 'kg', chodeliBranch: 'HCM' } })] });
    await t.service.run({ apply: true, branchCode: 'HCM' });
    // chạy chi nhánh khác khi dữ liệu đã đổi giữa lúc load và khoá: load thấy HCM (không lệch) nhưng trong tx đã có PQ
    const racing = setup({ feedBody: feed([item('A1')]), products: [existing('A1', { attrs: { unit: 'kg' } })] });
    (racing.prisma.$transaction as jest.Mock).mockImplementationOnce(async (fn: (t: unknown) => unknown) =>
      fn({
        systemConfig: { findUnique: async () => ({ value: true }) },
        storefront: { findUnique: async () => ({ type: 'MERCHANT', isPartner: true }) },
        $executeRaw: jest.fn(),
        variation: { findMany: async () => [{ attributes: { chodeliBranch: 'PQ' } }], findUnique: jest.fn(), updateMany: jest.fn(), findFirst: jest.fn() },
        product: { create: racing.writes.productCreate, updateMany: racing.writes.productUpdateMany, findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn() },
      }),
    );
    await expect(racing.service.run({ apply: true, branchCode: 'HCM' })).rejects.toMatchObject({ code: 'branch_mismatch' });
    expect(racing.writes.productCreate).not.toHaveBeenCalled();
  });

  it('ảnh: chỉ https; http, data:, javascript: bị bỏ khỏi images và thumbnail', async () => {
    const withImg = (u: string | null) => ({ ...item('A1'), imageUrl: u });
    for (const bad of ['http://x.test/a.jpg', 'data:image/svg+xml,<svg/>', 'javascript:alert(1)', `https://x.test/${'a'.repeat(2100)}`]) {
      const t = setup({ feedBody: feed([withImg(bad)]) });
      await t.service.run({ apply: true, branchCode: 'HCM' });
      const d = t.writes.productCreate.mock.calls[0]![0].data;
      expect(d.images).toEqual([]);
      expect(d.thumbnail).toBeNull();
    }
    const ok = setup({ feedBody: feed([withImg('https://img.example/a.jpg')]) });
    await ok.service.run({ apply: true, branchCode: 'HCM' });
    expect(ok.writes.productCreate.mock.calls[0]![0].data).toMatchObject({ images: ['https://img.example/a.jpg'], thumbnail: 'https://img.example/a.jpg' });
  });

  it('dòng đã đổi giữa chừng (count 0): huỷ cả lượt bằng lỗi write_conflict', async () => {
    const t = setup({ feedBody: feed([item('A1', 30000)]), products: [existing('A1')], counts: 0 });
    await expect(t.service.run({ apply: true, branchCode: 'HCM' })).rejects.toBeInstanceOf(ChodeliSyncError);
    await expect(t.service.run({ apply: true, branchCode: 'HCM' })).rejects.toMatchObject({ code: 'write_conflict' });
  });

  it('feed sai nhánh: ném, không ghi', async () => {
    const t = setup({ feedBody: { branch: { code: 'PQ' }, source: 'DAILY', items: [] } });
    await expect(t.service.run({ apply: true, branchCode: 'HCM' })).rejects.toThrow(/branch/);
    expect(t.prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('ChodeliMenuClient (chỉ GET)', () => {
  const ok = (body: unknown = {}) => ({ ok: true, status: 200, json: async () => body });

  it('chỉ gửi GET tới /api/public/storefront-menu?branch=, không body', async () => {
    const f = jest.fn<ReturnType<ChodeliFetch>, Parameters<ChodeliFetch>>().mockResolvedValue(ok({ a: 1 }));
    const body = await new ChodeliMenuClient('https://chodeli.example/', f).fetchMenu('HCM');
    expect(body).toEqual({ a: 1 });
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe('https://chodeli.example/api/public/storefront-menu?branch=HCM');
    expect(init.method).toBe('GET');
    expect(init.redirect).toBe('error');
    expect(init).not.toHaveProperty('body');
    // Mọi phương thức đều là đọc (GET): thêm phương thức mới phải thêm vào đây có chủ ý.
    expect(Object.getOwnPropertyNames(ChodeliMenuClient.prototype).sort()).toEqual([
      'constructor',
      'fetchB2cCatalog',
      'fetchMenu',
      'getJson',
    ]);
  });

  it('danh mục B2C (hàng Mua hộ) cũng chỉ là GET tới /api/public/b2c-catalog?branch=', async () => {
    const f = jest
      .fn<ReturnType<ChodeliFetch>, Parameters<ChodeliFetch>>()
      .mockResolvedValue(ok({ b: 1 }));
    expect(
      await new ChodeliMenuClient('https://chodeli.example', f).fetchB2cCatalog('HCM'),
    ).toEqual({ b: 1 });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe('https://chodeli.example/api/public/b2c-catalog?branch=HCM');
    expect(init).toMatchObject({ method: 'GET', redirect: 'error' });
    expect(init).not.toHaveProperty('body');
    await expect(
      new ChodeliMenuClient('https://x.test', f).fetchB2cCatalog('../x'),
    ).rejects.toMatchObject({ kind: 'bad_branch' });
  });

  it('thiếu CHODELI_BASE_URL, mã nhánh lạ, HTTP lỗi, JSON hỏng, mạng lỗi, quá giờ', async () => {
    const f = jest.fn<ReturnType<ChodeliFetch>, Parameters<ChodeliFetch>>();
    await expect(new ChodeliMenuClient(undefined, f).fetchMenu('HCM')).rejects.toMatchObject({ kind: 'not_configured' });
    await expect(new ChodeliMenuClient('ftp://x', f).fetchMenu('HCM')).rejects.toMatchObject({ kind: 'not_configured' });
    await expect(new ChodeliMenuClient('http://chodeli.example', f).fetchMenu('HCM')).rejects.toMatchObject({ kind: 'not_configured' });
    await expect(new ChodeliMenuClient('https://x.test', f).fetchMenu('../x')).rejects.toMatchObject({ kind: 'bad_branch' });
    expect(f).not.toHaveBeenCalled();
    f.mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({}) });
    await expect(new ChodeliMenuClient('https://x.test', f).fetchMenu('ZZ')).rejects.toMatchObject({ kind: 'http', status: 404 });
    f.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error('x');
      },
    });
    await expect(new ChodeliMenuClient('https://x.test', f).fetchMenu('HCM')).rejects.toMatchObject({ kind: 'bad_json' });
    f.mockRejectedValueOnce(new Error('ECONNRESET'));
    await expect(new ChodeliMenuClient('https://x.test', f).fetchMenu('HCM')).rejects.toBeInstanceOf(ChodeliClientError);
    f.mockImplementationOnce((_u, init) => new Promise((_r, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted')))));
    await expect(new ChodeliMenuClient('https://x.test', f, 20).fetchMenu('HCM')).rejects.toMatchObject({ kind: 'timeout' });
  });
});

describe('chodeli-flags', () => {
  it('isOn chỉ nhận boolean true; stockOf về 0 khi sai', () => {
    expect(isOn(true)).toBe(true);
    for (const v of [false, 'true', 1, null, undefined]) expect(isOn(v)).toBe(false);
    expect(stockOf(12)).toBe(12);
    for (const v of ['5', -1, 1.5, 10_001, null]) expect(stockOf(v)).toBe(0);
  });

  it('luật ghi: cờ phải boolean, mã gian hàng là chuỗi id hoặc rỗng, tồn là số nguyên 0..10000', () => {
    expect(CHODELI_JSON_RULES['food.sync.enabled']!('true')).not.toBeNull();
    expect(CHODELI_JSON_RULES['food.sync.enabled']!(true)).toBeNull();
    expect(CHODELI_JSON_RULES['food.chodeli_storefront_id']!('')).toBeNull();
    expect(CHODELI_JSON_RULES['food.chodeli_storefront_id']!('ckx123_-')).toBeNull();
    for (const bad of ['a b', 5, 'x'.repeat(65), "a';--"]) expect(CHODELI_JSON_RULES['food.chodeli_storefront_id']!(bad)).not.toBeNull();
    expect(CHODELI_CONFIG_RANGES['food.chodeli.default_stock']).toMatchObject({ min: 0, max: 10_000, integer: true });
  });
  it('mọi lần ghi sản phẩm kèm updatedAt đã đọc: thương nhân sửa chen giữa thì count 0 và huỷ cả lượt (không bật lại, không đè giá)', async () => {
    const back = setup({ feedBody: feed([item('Z9')]), products: [existing('Z9', { isActive: false, attrs: { unit: 'kg', chodeliHold: 'MISSING_FROM_FEED' } })] });
    await back.service.run({ apply: true, branchCode: 'HCM' });
    expect(back.writes.productUpdateMany.mock.calls[0]![0].where).toEqual({ id: 'p_Z9', storefrontId: SF, fulfilment: 'MERCHANT', updatedAt: new Date(STAMP), isActive: false });
    const raced = setup({ feedBody: feed([item('A1', 26000)]), products: [existing('A1')], counts: 0 });
    await expect(raced.service.run({ apply: true, branchCode: 'HCM' })).rejects.toMatchObject({ code: 'write_conflict' });
    const stay = ['A1', 'B2', 'C3', 'D4', 'E5'];
    const gone = setup({ feedBody: feed(stay.map((i) => item(i))), products: [...stay.map((i) => existing(i)), existing('Z9')] });
    await gone.service.run({ apply: true, branchCode: 'HCM' });
    expect(gone.writes.productUpdateMany.mock.calls.at(-1)![0].where).toMatchObject({ id: 'p_Z9', isActive: true, updatedAt: new Date(STAMP) });
  });

  it('dấu giữ cũ trên dòng Mua hộ (CDL-MH*) không bị sửa: không nằm trong staleHolds', async () => {
    const mh = existing('MH7', { attrs: { unit: 'kg', chodeliHold: 'MISSING_FROM_FEED' } });
    const t = setup({ feedBody: feed([item('A1')]), products: [mh] });
    await t.service.run({ apply: true, branchCode: 'HCM' });
    expect(t.writes.variationUpdateMany).not.toHaveBeenCalled();
    expect(t.writes.productUpdateMany).not.toHaveBeenCalled();
  });
});
