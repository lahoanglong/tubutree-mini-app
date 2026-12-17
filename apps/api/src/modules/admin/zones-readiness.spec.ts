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
  ownerState: 'ok',
  ...over,
});
const okFacts = () => ({ validWardCodes: 40, hcmOnlyEnabled: true, storefronts: [sf('food'), sf('flower')] });
const light = (f: ReturnType<typeof okFacts>, key: string) => zonesReadinessLights(f).find((l) => l.key === key)!;

describe('zonesReadinessLights (năm đèn)', () => {
  it('đủ điều kiện: năm đèn xanh theo đúng thứ tự, ready', () => {
    const lights = zonesReadinessLights(okFacts());
    expect(lights.map((l) => l.key)).toEqual(['wards', 'storefronts', 'owners', 'skus', 'checkout']);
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
  it('đèn chủ gian hàng: thiếu chủ, chủ bị khoá, chủ sai vai hoặc tạm nghỉ → đỏ, nêu gian hàng nào và việc phải làm', () => {
    expect(light(okFacts(), 'owners').ok).toBe(true);
    const cases = [
      ['no_owner', /cho-deli.*chưa có chủ/s],
      ['owner_blocked', /cho-deli.*bị khoá/s],
      ['owner_role', /cho-deli.*Đại lý, Cộng tác viên hoặc Quản trị/s],
      ['paused', /cho-deli.*Tạm nghỉ/s],
    ] as const;
    for (const [state, text] of cases) {
      const l = light({ ...okFacts(), storefronts: [sf('food', { ownerState: state }), sf('flower')] }, 'owners');
      expect(l.ok).toBe(false);
      expect(l.detail).toMatch(text);
      expect(l.detail).not.toContain('la-vie-est-belle');
      expect(zonesReady(zonesReadinessLights({ ...okFacts(), storefronts: [sf('food', { ownerState: state }), sf('flower')] }))).toBe(false);
    }
  });
  it('đèn chủ gian hàng: nêu cả hai gian hàng khi cả hai thiếu chủ (PROD 17/12: cả hai ownerUserId NULL)', () => {
    const l = light({ ...okFacts(), storefronts: [sf('food', { ownerState: 'no_owner' }), sf('flower', { ownerState: 'no_owner' })] }, 'owners');
    expect(l.detail).toContain('cho-deli');
    expect(l.detail).toContain('la-vie-est-belle');
  });
  it('đèn chủ gian hàng: gian hàng chưa có thì đèn này cũng đỏ (không báo xanh khi chưa có gian hàng nào để có chủ)', () => {
    expect(light({ ...okFacts(), storefronts: [sf('food'), sf('flower', { exists: false, usable: false, skus: 0, ownerState: 'no_owner' })] }, 'owners').ok).toBe(false);
    expect(light({ ...okFacts(), storefronts: [] }, 'owners').ok).toBe(false);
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
  const build = (cfg: Record<string, unknown>, stores: Record<string, { type?: string; isPartner?: boolean; takenDownAt?: Date | null; isPublished?: boolean; id?: string; ordersPausedAt?: Date | null; owner?: { role: string; isBlocked: boolean } | null }>, counts: Record<string, [number, number]> = {}) => {
    const config = { get: jest.fn(async (k: string, fb?: unknown) => (k in cfg ? cfg[k] : fb)) };
    const prisma = {
      storefront: { findFirst: jest.fn(async ({ where }: { where: { slug: string } }) => (stores[where.slug] ? { id: `id_${where.slug}`, type: 'MERCHANT', isPartner: true, takenDownAt: null, isPublished: false, ordersPausedAt: null, owner: { role: 'DEALER', isBlocked: false }, ...stores[where.slug] } : null)) },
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
      { zone: 'food', slug: 'cho-deli', exists: true, usable: true, isPublished: true, skus: 12, activeSkus: 12, ownerState: 'ok' },
      { zone: 'flower', slug: 'la-vie-est-belle', exists: true, usable: true, isPublished: false, skus: 11, activeSkus: 0, ownerState: 'ok' },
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
  it('PROD hiện tại (chưa có gì): danh sách rỗng, chưa có gian hàng → các đèn đỏ trừ checkout, không ready', async () => {
    const { svc, prisma } = build({}, {});
    const r = await svc.overview();
    expect(r.ready).toBe(false);
    expect(r.lights.map((l) => [l.key, l.ok])).toEqual([['wards', false], ['storefronts', false], ['owners', false], ['skus', false], ['checkout', true]]);
    expect(prisma.variation.count).not.toHaveBeenCalled();
  });
  it('gian hàng bị gỡ hoặc không phải MERCHANT: usable false', async () => {
    const { svc } = build({ 'zones.hcm_excluded_wards': ['84_VN7926740'] }, { 'cho-deli': { takenDownAt: new Date() }, 'la-vie-est-belle': { type: 'OWNED' } }, { 'cho-deli': [12, 0], 'la-vie-est-belle': [12, 0] });
    const r = await svc.overview();
    expect(r.storefronts.map((s) => s.usable)).toEqual([false, false]);
    expect(r.lights.find((l) => l.key === 'storefronts')!.ok).toBe(false);
  });
  it('PROD 17/12: cả hai gian hàng chưa có chủ (ownerUserId NULL) → ownerState no_owner, đèn owners đỏ, KHÔNG ready dù bốn đèn kia xanh', async () => {
    const { svc } = build(
      { 'zones.hcm_excluded_wards': ['84_VN7926740'] },
      { 'cho-deli': { owner: null }, 'la-vie-est-belle': { owner: null } },
      { 'cho-deli': [12, 0], 'la-vie-est-belle': [12, 0] },
    );
    const r = await svc.overview();
    expect(r.storefronts.map((s) => s.ownerState)).toEqual(['no_owner', 'no_owner']);
    expect(r.lights.map((l) => [l.key, l.ok])).toEqual([['wards', true], ['storefronts', true], ['owners', false], ['skus', true], ['checkout', true]]);
    expect(r.ready).toBe(false);
  });
  it('ownerState theo đúng luật của giỏ: chủ bị khoá, chủ sai vai, tạm nghỉ, chủ hợp lệ', async () => {
    const { svc } = build(
      { 'zones.hcm_excluded_wards': ['84_VN7926740'] },
      { 'cho-deli': { owner: { role: 'DEALER', isBlocked: true } }, 'la-vie-est-belle': { owner: { role: 'CUSTOMER', isBlocked: false } } },
      { 'cho-deli': [12, 0], 'la-vie-est-belle': [12, 0] },
    );
    expect((await svc.overview()).storefronts.map((s) => s.ownerState)).toEqual(['owner_blocked', 'owner_role']);
    const p = build({ 'zones.hcm_excluded_wards': ['84_VN7926740'] }, { 'cho-deli': { ordersPausedAt: new Date() }, 'la-vie-est-belle': {} }, { 'cho-deli': [12, 0], 'la-vie-est-belle': [12, 0] });
    expect((await p.svc.overview()).storefronts.map((s) => s.ownerState)).toEqual(['paused', 'ok']);
  });
  it('đọc gian hàng kèm chủ và giờ tạm nghỉ (cùng trường mà giỏ dùng)', async () => {
    const { svc, prisma } = build({}, { 'cho-deli': {} });
    await svc.overview();
    expect(prisma.storefront.findFirst).toHaveBeenCalledWith(expect.objectContaining({ select: expect.objectContaining({ ordersPausedAt: true, owner: { select: { role: true, isBlocked: true } } }) }));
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
