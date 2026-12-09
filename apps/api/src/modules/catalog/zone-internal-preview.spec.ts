import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { CatalogService } from './catalog.service';
import { ZONE_INTERNAL_PREVIEW_KEY, ZONE_INTERNAL_PREVIEW_RULES, ZONE_INTERNAL_PREVIEW_USERS_KEY, canSeeInternalPreview } from './zone-internal-preview';
import { ZONE_STOREFRONTS_KEY } from './zone-storefronts';

const cfg = (values: Record<string, unknown>) => ({ get: jest.fn(async (k: string, fb?: unknown) => (k in values ? values[k] : fb)) }) as unknown as Pick<SystemConfigService, 'get'>;
const ON = { [ZONE_INTERNAL_PREVIEW_KEY]: true, [ZONE_INTERNAL_PREVIEW_USERS_KEY]: ['tester1'], [ZONE_STOREFRONTS_KEY]: { food: 'sf_food', flower: ['sf_flower'] } };
const ADMIN = { sub: 'a1', role: 'ADMIN' as const };
const TESTER = { sub: 'tester1', role: 'CUSTOMER' as const };
const CUSTOMER = { sub: 'c1', role: 'CUSTOMER' as const };
const STAFF = { sub: 's1', role: 'STAFF' as const };

describe('canSeeInternalPreview', () => {
  it('khách vãng lai và thiếu cấu hình: không thấy', async () => {
    expect(await canSeeInternalPreview(cfg(ON), undefined)).toBe(false);
    expect(await canSeeInternalPreview(cfg(ON), null)).toBe(false);
    expect(await canSeeInternalPreview(undefined, ADMIN)).toBe(false);
  });
  it('cờ tắt hoặc không phải boolean true: ngay cả ADMIN cũng không thấy', async () => {
    for (const v of [false, 'true', 1, null, undefined]) {
      expect(await canSeeInternalPreview(cfg({ ...ON, [ZONE_INTERNAL_PREVIEW_KEY]: v }), ADMIN)).toBe(false);
    }
  });
  it('cờ bật: ADMIN và tài khoản test thấy; khách thường và STAFF không trong danh sách thì không', async () => {
    const c = cfg(ON);
    expect(await canSeeInternalPreview(c, ADMIN)).toBe(true);
    expect(await canSeeInternalPreview(c, TESTER)).toBe(true);
    expect(await canSeeInternalPreview(c, CUSTOMER)).toBe(false);
    expect(await canSeeInternalPreview(c, STAFF)).toBe(false);
  });
  it('danh sách hỏng: chỉ ADMIN còn thấy, tài khoản test thì không', async () => {
    for (const bad of ['tester1', { a: 1 }, 5, Array(51).fill('tester1')]) {
      const c = cfg({ ...ON, [ZONE_INTERNAL_PREVIEW_USERS_KEY]: bad });
      expect(await canSeeInternalPreview(c, ADMIN)).toBe(true);
      expect(await canSeeInternalPreview(c, TESTER)).toBe(false);
    }
  });
  it('mã gần giống không khớp (so khớp chính xác)', async () => {
    expect(await canSeeInternalPreview(cfg(ON), { sub: 'tester', role: 'CUSTOMER' })).toBe(false);
    expect(await canSeeInternalPreview(cfg(ON), { sub: 'Tester1', role: 'CUSTOMER' })).toBe(false);
  });
});

describe('quy tắc ghi cấu hình', () => {
  const flag = ZONE_INTERNAL_PREVIEW_RULES[ZONE_INTERNAL_PREVIEW_KEY]!;
  const users = ZONE_INTERNAL_PREVIEW_RULES[ZONE_INTERNAL_PREVIEW_USERS_KEY]!;
  it('cờ chỉ nhận boolean', () => {
    expect(flag(true)).toBeNull();
    expect(flag('true')).not.toBeNull();
  });
  it('danh sách tài khoản test: mảng mã hợp lệ, tối đa 50', () => {
    expect(users([])).toBeNull();
    expect(users(['u_1', 'abc-2'])).toBeNull();
    expect(users('u1')).not.toBeNull();
    expect(users(['có dấu'])).not.toBeNull();
    expect(users([1])).not.toBeNull();
    expect(users(Array(51).fill('u'))).not.toBeNull();
  });
});

function build(values: Record<string, unknown> | null) {
  const findMany = jest.fn().mockResolvedValue([]);
  const count = jest.fn().mockResolvedValue(0);
  const prisma = {
    product: { findMany, count },
    storefront: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn(async () => [[], 0]),
    $queryRaw: jest.fn().mockResolvedValue([]),
  } as unknown as PrismaService;
  const config = values ? (cfg(values) as unknown as SystemConfigService) : undefined;
  return { svc: new CatalogService(prisma, config), prisma };
}

describe('CatalogService.internalPreviewStatus', () => {
  it('khách thường: eligible false, không lộ khu nào', async () => {
    expect(await build(ON).svc.internalPreviewStatus(CUSTOMER)).toEqual({ eligible: false, zones: [] });
    expect(await build(ON).svc.internalPreviewStatus(undefined)).toEqual({ eligible: false, zones: [] });
  });
  it('ADMIN và tài khoản test thấy đúng các khu đã khai gian hàng', async () => {
    expect(await build(ON).svc.internalPreviewStatus(ADMIN)).toEqual({ eligible: true, zones: ['food', 'flower'] });
    expect(await build({ ...ON, [ZONE_STOREFRONTS_KEY]: { food: 'sf_food' } }).svc.internalPreviewStatus(TESTER)).toEqual({ eligible: true, zones: ['food'] });
  });
  it('không có SystemConfigService: eligible false', async () => {
    expect(await build(null).svc.internalPreviewStatus(ADMIN)).toEqual({ eligible: false, zones: [] });
  });
});

describe('CatalogService.internalPreviewProducts', () => {
  it.each([
    ['khách thường', CUSTOMER, 'food'],
    ['khách vãng lai', undefined, 'food'],
    ['khu lạ', ADMIN, 'gifts'],
    ['khu lạ dạng đường dẫn', ADMIN, '../food'],
  ])('%s: 404 và không đụng DB sản phẩm', async (_n, viewer, zone) => {
    const t = build(ON);
    await expect(t.svc.internalPreviewProducts(viewer, zone, {})).rejects.toBeInstanceOf(NotFoundException);
    expect((t.prisma.product.findMany as jest.Mock)).not.toHaveBeenCalled();
  });
  it('cờ tắt: ADMIN cũng nhận 404', async () => {
    await expect(build({ ...ON, [ZONE_INTERNAL_PREVIEW_KEY]: false }).svc.internalPreviewProducts(ADMIN, 'food', {})).rejects.toBeInstanceOf(NotFoundException);
  });
  it('khu chưa khai gian hàng: 404', async () => {
    await expect(build({ ...ON, [ZONE_STOREFRONTS_KEY]: { flower: 'sf_flower' } }).svc.internalPreviewProducts(ADMIN, 'food', {})).rejects.toBeInstanceOf(NotFoundException);
  });
  it('ADMIN: truy vấn chỉ lấy gian hàng của khu đó', async () => {
    const t = build(ON);
    await t.svc.internalPreviewProducts(ADMIN, 'flower', {});
    const wheres = JSON.stringify([...(t.prisma.product.findMany as jest.Mock).mock.calls, ...(t.prisma.product.count as jest.Mock).mock.calls, ...(t.prisma.$transaction as jest.Mock).mock.calls].map((c) => c[0]));
    expect(wheres).toContain('sf_flower');
    expect(wheres).not.toContain('sf_food');
  });
});

describe('CatalogController: đường thử nghiệm nội bộ', () => {
  // Guard JWT mặc định chặn mọi route không khai @Public, và PublicCache là thứ cho phép CDN giữ phản hồi dùng chung.
  const { CatalogController } = jest.requireActual('./catalog.controller') as typeof import('./catalog.controller');
  const { IS_PUBLIC_KEY } = jest.requireActual('../../common/decorators/public.decorator') as typeof import('../../common/decorators/public.decorator');
  const { PUBLIC_CACHE_POLICY_KEY } = jest.requireActual('../../common/decorators/public-cache.decorator') as typeof import('../../common/decorators/public-cache.decorator');
  it.each(['internalPreview', 'internalPreviewProducts'] as const)('%s: không @Public, không cache chung, trả no-store', (name) => {
    const handler = CatalogController.prototype[name];
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, handler)).toBeUndefined();
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, CatalogController)).toBeUndefined();
    expect(Reflect.getMetadata(PUBLIC_CACHE_POLICY_KEY, handler)).toBeUndefined();
    const headers = Reflect.getMetadata('__headers__', handler) as { name: string; value: string }[];
    expect(headers).toContainEqual({ name: 'Cache-Control', value: 'private, no-store' });
  });
});
