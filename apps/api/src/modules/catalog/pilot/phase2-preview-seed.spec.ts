import { FLOWER_PRODUCT_SLUG_PREFIX, isChodeliProduct, isFlowerProductSlug } from '@tubutree/shared-types';
import { ZONE_INTERNAL_PREVIEW_KEY } from '../zone-internal-preview';
import { ZONES_ENABLED_KEY, ZONE_FLOWER_ENABLED_KEY, ZONE_FOOD_ENABLED_KEY, ZONE_HCM_EXCLUDED_WARDS_KEY, ZONE_HCM_ONLY_ENABLED_KEY, ZONE_STOREFRONTS_KEY } from '../zone-storefronts';
import {
  PHASE2_DELIVERY_NOTE,
  PHASE2_PREVIEW_TAG,
  PHASE2_SERVICE_AREA,
  phase2Preflight,
  phase2PreviewItems,
  runPhase2PreviewSeed,
  validatePhase2Payload,
  type Phase2State,
} from './phase2-preview-seed';

const realImages = (): Record<string, string> =>
  Object.fromEntries([...phase2PreviewItems('food'), ...phase2PreviewItems('flower')].map((it) => [it.sku, `https://cdn.tubutree.com/pilot/${it.sku}.jpg`]));
const payload = () => ({ food: phase2PreviewItems('food'), flower: phase2PreviewItems('flower') });

const READY: Phase2State = {
  config: {
    [ZONES_ENABLED_KEY]: true,
    [ZONE_STOREFRONTS_KEY]: { food: 'sf_food', flower: 'sf_flower' },
    [ZONE_HCM_EXCLUDED_WARDS_KEY]: ['84_VN7925741'],
    [ZONE_INTERNAL_PREVIEW_KEY]: true,
  },
  storefrontIds: { food: 'sf_food', flower: 'sf_flower' },
};

describe('bộ món Phase 2: kiểm payload', () => {
  it('đúng 10 Thực phẩm + 10 Hoa, qua kiểm hợp lệ', () => {
    const p = payload();
    expect(p.food).toHaveLength(10);
    expect(p.flower).toHaveLength(10);
    expect(validatePhase2Payload(p)).toEqual([]);
  });

  it('SKU, slug duy nhất; slug sạch có tiền tố mảng; món được nhận ra đúng khu ở giỏ (Chợ Deli theo SKU, Hoa theo slug)', async () => {
    const { plans } = await runPhase2PreviewSeed(null, { zones: ['food', 'flower'], apply: false, activate: false });
    const products = plans.flatMap((pl) => pl.products);
    expect(new Set(products.map((p) => p.slug)).size).toBe(20);
    expect(new Set(products.map((p) => p.variations[0]!.sku)).size).toBe(20);
    for (const p of products) expect(p.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    const [food, flower] = plans;
    for (const p of food!.products) expect(isChodeliProduct({ brand: p.brand, sku: p.variations[0]!.sku })).toBe(true);
    for (const p of flower!.products) expect(p.slug.startsWith(FLOWER_PRODUCT_SLUG_PREFIX) && isFlowerProductSlug(p.slug)).toBe(true);
    for (const p of products) expect(p.tags).toContain(PHASE2_PREVIEW_TAG);
    expect(plans.every((pl) => pl.storefront.isPublished === false)).toBe(true);
  });

  it('giá bán lẻ là số nguyên đồng dương; giá 0, âm, lẻ đồng hay quá nhỏ đều bị từ chối', () => {
    for (const it of [...payload().food, ...payload().flower]) expect(Number.isInteger(it.retailPrice) && it.retailPrice > 1_000).toBe(true);
    for (const bad of [0, -5_000, 12_500.5, 500]) {
      const p = payload();
      p.food[0] = { ...p.food[0]!, retailPrice: bad };
      expect(validatePhase2Payload(p).some((e) => e.includes(p.food[0]!.sku))).toBe(true);
    }
  });

  it('thiếu/thừa món, slug trùng hoặc SKU sai tiền tố: bị từ chối', () => {
    const short = payload();
    short.flower.pop();
    expect(validatePhase2Payload(short).join()).toContain('cần đúng 10 món');
    const dup = payload();
    dup.food[1] = { ...dup.food[1]!, name: dup.food[0]!.name.toUpperCase() };
    expect(validatePhase2Payload(dup).join()).toContain('cùng slug');
    const prefix = payload();
    prefix.flower[0] = { ...prefix.flower[0]!, sku: 'CDL-SAI-MANG' };
    expect(validatePhase2Payload(prefix).join()).toContain('LVEB-');
  });

  it('luật khu giao: chỉ TP.HCM cũ + TP. Thủ Đức; mọi mô tả kết thúc bằng câu lịch giao của mảng (D+1 21:00 / hoả tốc từ 2 giờ 08:00–20:00)', () => {
    expect(PHASE2_SERVICE_AREA.allowed).toEqual(['TP.HCM cũ', 'TP. Thủ Đức']);
    expect(PHASE2_SERVICE_AREA.excluded).toEqual(['Bình Dương cũ', 'Bà Rịa - Vũng Tàu cũ', 'Côn Đảo']);
    expect(PHASE2_DELIVERY_NOTE.food).toMatch(/D\+1.*21:00.*ngày hôm sau/);
    expect(PHASE2_DELIVERY_NOTE.flower).toMatch(/Hoả tốc từ 2 giờ.*08:00–20:00/);
    expect(PHASE2_DELIVERY_NOTE.flower).not.toMatch(/2[–-]4/);
    for (const note of Object.values(PHASE2_DELIVERY_NOTE)) for (const a of [...PHASE2_SERVICE_AREA.allowed, ...PHASE2_SERVICE_AREA.excluded]) expect(note).toContain(a);
    const p = payload();
    for (const it of p.food) expect(it.description.endsWith(PHASE2_DELIVERY_NOTE.food)).toBe(true);
    for (const it of p.flower) expect(it.description.endsWith(PHASE2_DELIVERY_NOTE.flower)).toBe(true);
  });

  it('món hứa giao ngoài khu hoặc thiếu câu lịch giao: bị từ chối', () => {
    const outside = payload();
    outside.food[0] = { ...outside.food[0]!, name: 'Gạo giao toàn quốc 5kg' };
    expect(validatePhase2Payload(outside).join()).toContain('ngoài TP.HCM cũ');
    const hanoi = payload();
    hanoi.flower[0] = { ...hanoi.flower[0]!, description: `Giao cả Hà Nội.\n\n${PHASE2_DELIVERY_NOTE.flower}` };
    expect(validatePhase2Payload(hanoi).join()).toContain('ngoài TP.HCM cũ');
    const noNote = payload();
    noNote.food[0] = { ...noNote.food[0]!, description: 'Thịt ngon.' };
    expect(validatePhase2Payload(noNote).join()).toContain('thiếu câu lịch giao');
    const wrongNote = payload();
    wrongNote.flower[0] = { ...wrongNote.flower[0]!, description: `Hoa đẹp.\n\n${PHASE2_DELIVERY_NOTE.food}` };
    expect(validatePhase2Payload(wrongNote).join()).toContain('thiếu câu lịch giao');
  });
});

describe('cổng an toàn', () => {
  it('cờ công khai bật: chặn mọi ghi', () => {
    for (const key of [ZONE_FOOD_ENABLED_KEY, ZONE_FLOWER_ENABLED_KEY]) {
      expect(phase2Preflight({ ...READY, config: { ...READY.config, [key]: true } }, ['food', 'flower']).blockers.join()).toContain(key);
    }
    expect(phase2Preflight(READY, ['food', 'flower']).blockers).toEqual([]);
  });

  it('đủ điều kiện: không chặn kích hoạt; báo số mã phường loại và Côn Đảo chặn trong code', () => {
    const p = phase2Preflight(READY, ['food', 'flower']);
    expect(p.activationBlockers).toEqual([]);
    expect(p.wards.validCodes).toBe(1);
    expect(p.wards.alwaysExcludedByCode).toContain('con dao');
  });

  it('thiếu phường loại, hcm_only tắt, zones.enabled tắt, gian hàng chưa khai trong zone_storefronts: chặn kích hoạt', () => {
    const cases: [Partial<Phase2State['config']>, string][] = [
      [{ [ZONE_HCM_EXCLUDED_WARDS_KEY]: ['84_VN0126740', 'Phường X'] }, ZONE_HCM_EXCLUDED_WARDS_KEY],
      [{ [ZONE_HCM_ONLY_ENABLED_KEY]: false }, ZONE_HCM_ONLY_ENABLED_KEY],
      [{ [ZONES_ENABLED_KEY]: false }, ZONES_ENABLED_KEY],
      [{ [ZONE_STOREFRONTS_KEY]: { food: 'sf_food' } }, `${ZONE_STOREFRONTS_KEY}".flower`],
    ];
    for (const [patch, expected] of cases) expect(phase2Preflight({ ...READY, config: { ...READY.config, ...patch } }, ['food', 'flower']).activationBlockers.join()).toContain(expected);
    expect(phase2Preflight({ ...READY, storefrontIds: { food: null, flower: 'sf_flower' } }, ['food']).activationBlockers.join()).toContain('cho-deli chưa có');
  });
});

describe('runPhase2PreviewSeed: chỉ ghi khi --apply, không bao giờ ghi cấu hình', () => {
  const fakeDb = (config: Record<string, unknown>) => {
    const writes: string[] = [];
    const tx = {
      storefront: { upsert: jest.fn(async ({ where }: { where: { slug: string } }) => ({ id: where.slug === 'cho-deli' ? 'sf_food' : 'sf_flower' })) },
      product: { findUnique: jest.fn(async () => null), upsert: jest.fn(async () => ({ id: 'p' })) },
      variation: { findUnique: jest.fn(async () => null), upsert: jest.fn(async () => ({ id: 'v' })) },
      systemConfig: { findUnique: jest.fn(async ({ where }: { where: { key: string } }) => (where.key in config ? { value: config[where.key] } : null)) },
    };
    const systemConfig = {
      findMany: jest.fn(async () => Object.entries(config).map(([key, value]) => ({ key, value }))),
      upsert: jest.fn(async () => writes.push('upsert')),
      update: jest.fn(async () => writes.push('update')),
      create: jest.fn(async () => writes.push('create')),
    };
    const db = {
      $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
      storefront: { findUnique: jest.fn(async ({ where }: { where: { slug: string } }) => ({ id: where.slug === 'cho-deli' ? 'sf_food' : 'sf_flower' })) },
      systemConfig,
    };
    return { db, tx, writes };
  };

  it('dry-run mặc định: không giao dịch nào', async () => {
    const { db } = fakeDb(READY.config);
    const r = await runPhase2PreviewSeed(db as never, { zones: ['food', 'flower'], apply: false, activate: false });
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(r.written).toEqual([]);
    expect(r.preflight?.blockers).toEqual([]);
  });

  it('--apply còn ảnh giữ chỗ: dừng trước khi ghi', async () => {
    const { db } = fakeDb(READY.config);
    await expect(runPhase2PreviewSeed(db as never, { zones: ['food'], apply: true, activate: false })).rejects.toThrow('example.com');
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('--apply đủ ảnh: ghi 10 + 10 món TẮT, KHÔNG ghi systemConfig, cờ công khai giữ nguyên', async () => {
    const { db, tx, writes } = fakeDb(READY.config);
    const r = await runPhase2PreviewSeed(db as never, { zones: ['food', 'flower'], apply: true, activate: false, images: realImages() });
    expect(r.written).toEqual([
      { zone: 'food', products: 10, activated: false },
      { zone: 'flower', products: 10, activated: false },
    ]);
    expect(writes).toEqual([]);
    const creates = tx.product.upsert.mock.calls.map((c) => (c as unknown as [{ create: { isActive: boolean } }])[0].create);
    expect(creates.every((c) => c.isActive === false)).toBe(true);
    expect(READY.config[ZONE_FOOD_ENABLED_KEY]).toBeUndefined();
    expect(READY.config[ZONE_FLOWER_ENABLED_KEY]).toBeUndefined();
  });

  it('cờ công khai đang bật: dừng, không ghi gì', async () => {
    const { db } = fakeDb({ ...READY.config, [ZONE_FOOD_ENABLED_KEY]: true });
    await expect(runPhase2PreviewSeed(db as never, { zones: ['flower'], apply: true, activate: false, images: realImages() })).rejects.toThrow(ZONE_FOOD_ENABLED_KEY);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('--activate khi danh sách chung chưa ẩn gian hàng khu: dừng, không ghi gì', async () => {
    const { db } = fakeDb({ ...READY.config, [ZONES_ENABLED_KEY]: false });
    await expect(runPhase2PreviewSeed(db as never, { zones: ['food'], apply: true, activate: true, images: realImages() })).rejects.toThrow(ZONES_ENABLED_KEY);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('--activate ngay lần chạy đầu: món thật sự được bật (lượt cập nhật mang isActive true)', async () => {
    const { db, tx } = fakeDb({ ...READY.config, [ZONE_HCM_EXCLUDED_WARDS_KEY]: ['84_VN7925741'] });
    const r = await runPhase2PreviewSeed(db as never, { zones: ['food'], apply: true, activate: true, images: realImages() });
    expect(r.written).toEqual([{ zone: 'food', products: 10, activated: true }]);
    const updates = tx.product.upsert.mock.calls.map((c) => (c as unknown as [{ update: { isActive?: boolean } }])[0].update);
    expect(updates.slice(10).every((u) => u.isActive === true)).toBe(true);
  });

  it('chạy lại cùng lệnh: cùng khoá upsert (slug/SKU), không nhân đôi', async () => {
    const { db, tx } = fakeDb(READY.config);
    const opts = { zones: ['food'] as const, apply: true, activate: false, images: realImages() };
    await runPhase2PreviewSeed(db as never, opts);
    await runPhase2PreviewSeed(db as never, opts);
    const keys = tx.product.upsert.mock.calls.map((c) => (c as unknown as [{ where: { slug: string } }])[0].where.slug);
    expect(keys.slice(0, 10)).toEqual(keys.slice(10));
  });
});
