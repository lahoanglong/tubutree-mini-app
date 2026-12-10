import 'reflect-metadata';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ZoneStorefrontReadiness } from '@tubutree/shared-types';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { zonesReadinessLights, zonesReady } from './zones-readiness';
import { ZonesReadinessController } from './zones-readiness.controller';
import { ZonesReadinessService } from './zones-readiness.service';

const sf = (zone: 'food' | 'flower', over: Partial<ZoneStorefrontReadiness> = {}): ZoneStorefrontReadiness => ({
  zone,
  slug: zone === 'food' ? 'cho-deli' : 'la-vie-est-belle',
  exists: true,
  usable: true,
  isPublished: false,
  skus: 12,
  activeSkus: 0,
  ...over,
});
const okFacts = () => ({ validWardCodes: 40, hcmOnlyEnabled: true, storefronts: [sf('food'), sf('flower')] });
const light = (f: ReturnType<typeof okFacts>, key: string) => zonesReadinessLights(f).find((l) => l.key === key)!;

describe('zonesReadinessLights (bốn đèn)', () => {
  it('đủ điều kiện: bốn đèn xanh theo đúng thứ tự, ready', () => {
    const lights = zonesReadinessLights(okFacts());
    expect(lights.map((l) => l.key)).toEqual(['wards', 'storefronts', 'skus', 'checkout']);
    expect(lights.every((l) => l.ok)).toBe(true);
    expect(zonesReady(lights)).toBe(true);
  });
  it('đèn 1: chưa có mã phường loại hợp lệ → đỏ, nói rõ hậu quả (lọt hàng rào + checkout đóng) và cách nạp', () => {
    const l = light({ ...okFacts(), validWardCodes: 0 }, 'wards');
    expect(l.ok).toBe(false);
    expect(l.detail).toContain('lọt hàng rào');
    expect(l.detail).toContain('hcm-excluded-wards.ts');
  });
  it('đèn 2: thiếu gian hàng hoặc gian hàng bị gỡ → đỏ, nêu gian hàng nào', () => {
    const missing = light({ ...okFacts(), storefronts: [sf('food'), sf('flower', { exists: false, usable: false, skus: 0 })] }, 'storefronts');
    expect(missing.ok).toBe(false);
    expect(missing.detail).toContain('la-vie-est-belle');
    const down = light({ ...okFacts(), storefronts: [sf('food', { usable: false }), sf('flower')] }, 'storefronts');
    expect(down.ok).toBe(false);
    expect(down.detail).toContain('bị gỡ');
  });
  it('đèn 3: mỗi khu cần >= 10 SKU (đúng 10 xanh, 9 đỏ); nêu số từng khu và số đang bật', () => {
    expect(light({ ...okFacts(), storefronts: [sf('food', { skus: 10 }), sf('flower', { skus: 10, activeSkus: 3 })] }, 'skus').ok).toBe(true);
    const low = light({ ...okFacts(), storefronts: [sf('food', { skus: 12 }), sf('flower', { skus: 9, activeSkus: 2 })] }, 'skus');
    expect(low.ok).toBe(false);
    expect(low.detail).toContain('Hoa 9/10 (2 đang bật)');
    expect(low.detail).toContain('Thực phẩm 12/10');
  });
  it('đèn 4: công tắc hcm_only tắt → đỏ; bật → xanh', () => {
    expect(light({ ...okFacts(), hcmOnlyEnabled: false }, 'checkout').ok).toBe(false);
    expect(light(okFacts(), 'checkout').ok).toBe(true);
  });
  it('không có dữ liệu gian hàng thì không ready; một đèn đỏ là chưa ready', () => {
    expect(zonesReady([])).toBe(false);
    expect(zonesReady(zonesReadinessLights({ ...okFacts(), validWardCodes: 0 }))).toBe(false);
    expect(zonesReadinessLights({ ...okFacts(), storefronts: [] }).find((l) => l.key === 'skus')!.ok).toBe(false);
  });
});

describe('ZonesReadinessService', () => {
  const build = (cfg: Record<string, unknown>, stores: Record<string, { type?: string; isPartner?: boolean; takenDownAt?: Date | null; isPublished?: boolean; id?: string }>, counts: Record<string, [number, number]> = {}) => {
    const config = { get: jest.fn(async (k: string, fb?: unknown) => (k in cfg ? cfg[k] : fb)) };
    const prisma = {
      storefront: { findFirst: jest.fn(async ({ where }: { where: { slug: string } }) => (stores[where.slug] ? { id: `id_${where.slug}`, type: 'MERCHANT', isPartner: true, takenDownAt: null, isPublished: false, ...stores[where.slug] } : null)) },
      variation: {
        count: jest.fn(async ({ where }: { where: { isActive?: boolean; product: { storefrontId: string } } }) => {
          const slug = where.product.storefrontId.replace('id_', '');
          const [all, active] = counts[slug] ?? [0, 0];
          return where.isActive ? active : all;
        }),
      },
    };
    return { svc: new ZonesReadinessService(prisma as never, config as never), prisma };
  };

  it('đọc đúng cấu hình và gian hàng; chỉ đếm mã 84_VN79… hợp lệ (bỏ tên, mã ngoài tỉnh, trùng); cờ khu phản ánh trạng thái', async () => {
    const { svc } = build(
      { 'zones.hcm_excluded_wards': ['84_VN7926740', '84_vn79_26740', 'Thủ Dầu Một', '84_VN0112345', '84_VN7926741'], 'zones.enabled': true, 'zones.food_enabled': true },
      { 'cho-deli': { isPublished: true }, 'la-vie-est-belle': {} },
      { 'cho-deli': [12, 12], 'la-vie-est-belle': [11, 0] },
    );
    const r = await svc.overview(new Date('2026-12-09T20:00:00Z'));
    expect(r.excludedWardCount).toBe(2);
    expect(r.flags).toEqual({ zonesEnabled: true, foodEnabled: true, flowerEnabled: false, hcmOnlyEnabled: true, internalPreviewEnabled: false });
    expect(r.internalPreviewUserCount).toBe(0);
    expect(r.storefronts).toEqual([
      { zone: 'food', slug: 'cho-deli', exists: true, usable: true, isPublished: true, skus: 12, activeSkus: 12 },
      { zone: 'flower', slug: 'la-vie-est-belle', exists: true, usable: true, isPublished: false, skus: 11, activeSkus: 0 },
    ]);
    expect(r.ready).toBe(true);
    expect(r.generatedAt).toBe('2026-12-09T20:00:00.000Z');
  });
  it('thử nghiệm nội bộ: chỉ boolean true mới tính là bật; đếm tài khoản test, danh sách hỏng đọc như 0', async () => {
    const on = build({ 'zones.internal_preview_enabled': true, 'zones.internal_preview_user_ids': ['u1', 'u2'] }, {});
    const a = await on.svc.overview();
    expect(a.flags.internalPreviewEnabled).toBe(true);
    expect(a.internalPreviewUserCount).toBe(2);
    const bad = build({ 'zones.internal_preview_enabled': 'true', 'zones.internal_preview_user_ids': 'u1' }, {});
    const b = await bad.svc.overview();
    expect(b.flags.internalPreviewEnabled).toBe(false);
    expect(b.internalPreviewUserCount).toBe(0);
  });
  it('PROD hiện tại (chưa có gì): danh sách rỗng, chưa có gian hàng → bốn đèn đỏ trừ checkout, không ready', async () => {
    const { svc, prisma } = build({}, {});
    const r = await svc.overview();
    expect(r.ready).toBe(false);
    expect(r.lights.map((l) => [l.key, l.ok])).toEqual([['wards', false], ['storefronts', false], ['skus', false], ['checkout', true]]);
    expect(prisma.variation.count).not.toHaveBeenCalled();
  });
  it('gian hàng bị gỡ hoặc không phải MERCHANT: usable false', async () => {
    const { svc } = build({ 'zones.hcm_excluded_wards': ['84_VN7926740'] }, { 'cho-deli': { takenDownAt: new Date() }, 'la-vie-est-belle': { type: 'OWNED' } }, { 'cho-deli': [12, 0], 'la-vie-est-belle': [12, 0] });
    const r = await svc.overview();
    expect(r.storefronts.map((s) => s.usable)).toEqual([false, false]);
    expect(r.lights.find((l) => l.key === 'storefronts')!.ok).toBe(false);
  });
  it('chỉ đọc: không gọi bất kỳ hàm ghi nào', async () => {
    const { prisma } = build({}, { 'cho-deli': {} });
    expect(Object.keys(prisma.storefront)).toEqual(['findFirst']);
    expect(Object.keys(prisma.variation)).toEqual(['count']);
  });
});

describe('ZonesReadinessController', () => {
  it('chỉ ADMIN (nhân viên và khách bị 403)', () => {
    const roles = Reflect.getMetadata(ROLES_KEY, ZonesReadinessController) as string[];
    expect(roles).toEqual(['ADMIN']);
    const guard = new RolesGuard(new Reflector());
    const ctx = (role: string) =>
      ({ getHandler: () => ZonesReadinessController.prototype.overview, getClass: () => ZonesReadinessController, switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }) }) as unknown as ExecutionContext;
    expect(guard.canActivate(ctx('ADMIN'))).toBe(true);
    for (const r of ['STAFF', 'CUSTOMER']) expect(() => guard.canActivate(ctx(r))).toThrow(ForbiddenException);
  });
});
