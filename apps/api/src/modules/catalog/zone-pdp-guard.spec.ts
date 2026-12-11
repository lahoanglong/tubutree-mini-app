import 'reflect-metadata';
import { Controller, Get, INestApplication, NotFoundException, Res } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FLOWER_STOREFRONT_SLUG } from '@tubutree/shared-types';
import type { Response } from 'express';
import type { AddressInfo } from 'net';
import { PublicCache, markPrivateResponse } from '../../common/decorators/public-cache.decorator';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';
import { ProductCompareService } from './product-compare.service';
import { ZONE_INTERNAL_PREVIEW_KEY, ZONE_INTERNAL_PREVIEW_USERS_KEY, closedZonesExclusionWhere, closedZones } from './zone-internal-preview';
import { ZONE_FLOWER_ENABLED_KEY, ZONE_FOOD_ENABLED_KEY, ZONE_STOREFRONTS_KEY } from './zone-storefronts';

const cfg = (values: Record<string, unknown>) => ({ get: jest.fn(async (k: string, fb?: unknown) => (k in values ? values[k] : fb)) }) as unknown as SystemConfigService;

const FOOD_SF = { id: 'sf_food', slug: 'cho-deli' };
const FLOWER_SF = { id: 'sf_flower', slug: FLOWER_STOREFRONT_SLUG };
const BASE = { [ZONE_STOREFRONTS_KEY]: { food: 'sf_food', flower: ['sf_flower'] }, [ZONE_INTERNAL_PREVIEW_USERS_KEY]: ['tester1'] };
const PREVIEW_ON = { ...BASE, [ZONE_INTERNAL_PREVIEW_KEY]: true };

const ANON = null;
const CUSTOMER = { sub: 'c1', role: 'CUSTOMER' as const };
const ADMIN = { sub: 'a1', role: 'ADMIN' as const };
const TESTER = { sub: 'tester1', role: 'CUSTOMER' as const };

const productOf = (storefront: { id: string; slug: string } | null) => ({
  id: 'p1',
  slug: 'mon',
  name: 'Món',
  isActive: true,
  approvalStatus: 'APPROVED',
  soldExternal: 0,
  soldApp: 0,
  quantityTiers: [],
  variations: [],
  fulfilment: 'MERCHANT',
  storefront: storefront && { ...storefront, title: 'Gian hàng', type: 'MERCHANT', shippingFee: null, freeShipFrom: null, ordersPausedAt: null, isPartner: true, owner: { role: 'MERCHANT', isBlocked: false } },
});

const prismaFor = (storefront: { id: string; slug: string } | null) =>
  ({
    product: { findUnique: jest.fn().mockResolvedValue(productOf(storefront)), findMany: jest.fn().mockResolvedValue([]) },
    review: { aggregate: jest.fn().mockResolvedValue({ _avg: { rating: null }, _count: { _all: 0 } }) },
    storefront: { findFirst: jest.fn().mockResolvedValue(null) },
  }) as unknown as PrismaService;

const svc = (storefront: { id: string; slug: string } | null, values: Record<string, unknown>) => new CatalogService(prismaFor(storefront), cfg(values));

describe('getBySlug: hàng khu Thực phẩm/Hoa đang đóng công khai', () => {
  for (const [zone, sf, flag] of [
    ['food', FOOD_SF, ZONE_FOOD_ENABLED_KEY],
    ['flower', FLOWER_SF, ZONE_FLOWER_ENABLED_KEY],
  ] as const) {
    describe(zone, () => {
      it('(a) khách vãng lai: 404 dù thử nghiệm nội bộ bật', async () => {
        await expect(svc(sf, PREVIEW_ON).getBySlug('mon', { viewer: ANON })).rejects.toBeInstanceOf(NotFoundException);
        await expect(svc(sf, PREVIEW_ON).getBySlug('mon')).rejects.toBeInstanceOf(NotFoundException);
      });

      it('(b) khách đã đăng nhập thường: 404', async () => {
        await expect(svc(sf, PREVIEW_ON).getBySlug('mon', { viewer: CUSTOMER })).rejects.toBeInstanceOf(NotFoundException);
      });

      it('(c) ADMIN hoặc tài khoản test khi thử nghiệm nội bộ bật: 200, đánh dấu bản riêng', async () => {
        for (const viewer of [ADMIN, TESTER]) {
          const r = await svc(sf, PREVIEW_ON).getBySlug('mon', { viewer });
          expect(r.id).toBe('p1');
          expect(r).toHaveProperty('internalPreviewOnly', true);
        }
      });

      it('(c) thử nghiệm nội bộ tắt: ADMIN cũng 404', async () => {
        for (const v of [false, undefined, 'true']) {
          await expect(svc(sf, { ...BASE, [ZONE_INTERNAL_PREVIEW_KEY]: v }).getBySlug('mon', { viewer: ADMIN })).rejects.toBeInstanceOf(NotFoundException);
        }
      });

      it('(d) cờ công khai bật: ai cũng 200 và không đánh dấu bản riêng', async () => {
        for (const viewer of [ANON, CUSTOMER]) {
          const r = await svc(sf, { ...BASE, [flag]: true }).getBySlug('mon', { viewer });
          expect(r.id).toBe('p1');
          expect(r).not.toHaveProperty('internalPreviewOnly');
        }
      });

      it('cờ công khai không phải boolean true ("true", 1) vẫn là đóng', async () => {
        for (const v of ['true', 1]) await expect(svc(sf, { ...BASE, [flag]: v }).getBySlug('mon', { viewer: CUSTOMER })).rejects.toBeInstanceOf(NotFoundException);
      });
    });
  }

  it('nhận ra hàng khu theo slug gian hàng cố định khi chưa khai catalog.zone_storefronts', async () => {
    await expect(svc({ id: 'sf_x', slug: 'cho-deli' }, {}).getBySlug('mon', { viewer: CUSTOMER })).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc({ id: 'sf_y', slug: FLOWER_STOREFRONT_SLUG }, {}).getBySlug('mon', { viewer: CUSTOMER })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('(e) hàng Gia dụng (không gian hàng, hoặc gian hàng đối tác khác): luôn 200 cho mọi người, mọi trạng thái cờ', async () => {
    for (const sf of [null, { id: 'sf_other', slug: 'doi-tac-khac' }]) {
      for (const values of [{}, BASE, PREVIEW_ON]) {
        for (const viewer of [ANON, CUSTOMER, ADMIN]) {
          const r = await svc(sf, values).getBySlug('mon', { viewer });
          expect(r.id).toBe('p1');
          expect(r).not.toHaveProperty('internalPreviewOnly');
        }
      }
    }
  });
});

describe('khối gợi ý công khai (related, bought-together) không dẫn tới hàng khu đóng', () => {
  it('related/bought-together của chính món khu đóng: 404', async () => {
    await expect(svc(FOOD_SF, PREVIEW_ON).related('mon')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc(FLOWER_SF, PREVIEW_ON).boughtTogether('mon')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('điều kiện loại hàng khu đóng giữ hàng không gian hàng và loại theo cả mã lẫn slug', async () => {
    const closed = await closedZones(cfg({ ...BASE, [ZONE_FLOWER_ENABLED_KEY]: true }));
    expect(closed.map((z) => z.zone)).toEqual(['food']);
    expect(closedZonesExclusionWhere(closed)).toEqual({
      OR: [{ storefrontId: null }, { AND: [{ storefrontId: { notIn: ['sf_food'] } }, { storefront: { is: { slug: { notIn: ['cho-deli'] } } } }] }],
    });
    expect(closedZonesExclusionWhere(await closedZones(cfg({ [ZONE_FOOD_ENABLED_KEY]: true, [ZONE_FLOWER_ENABLED_KEY]: true })))).toBeNull();
    expect(await closedZones(undefined)).toEqual([]);
  });

  it('bảng so sánh (cache chung) của món khu đóng: 404 kể cả khi thử nghiệm nội bộ bật', async () => {
    const prisma = prismaFor(FOOD_SF);
    (prisma.product.findUnique as jest.Mock).mockResolvedValue({ ...productOf(FOOD_SF), forSegment: [] });
    const compare = new ProductCompareService(prisma, cfg({ ...PREVIEW_ON, 'catalog.pdp_compare_enabled': true }));
    await expect(compare.compare('mon')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('related của món Gia dụng bỏ hàng khu đóng khỏi danh sách', async () => {
    const prisma = prismaFor(null);
    (prisma.product.findUnique as jest.Mock).mockResolvedValue({ id: 'p1', brand: 'Fuwa3e', storefront: null });
    await new CatalogService(prisma, cfg(BASE)).related('mon');
    const where = (prisma.product.findMany as jest.Mock).mock.calls[0][0].where;
    expect(JSON.stringify(where)).toContain('"notIn":["cho-deli","' + FLOWER_STOREFRONT_SLUG + '"]');
  });
});

describe('controller /products/:slug: bản riêng của người thử nghiệm không vào cache chung', () => {
  const resMock = () => ({ locals: {} as Record<string, unknown>, setHeader: jest.fn() });

  it('bản thử nghiệm nội bộ: private, no-store; truyền người xem xuống service', async () => {
    const catalog = { getBySlug: jest.fn().mockResolvedValue({ id: 'p1', slug: 'mon', name: 'Món', internalPreviewOnly: true }) };
    const res = resMock();
    const out = (await new CatalogController(catalog as unknown as CatalogService).detail('mon', ADMIN as never, res as unknown as Response)) as Record<string, unknown>;
    expect(catalog.getBySlug).toHaveBeenCalledWith('mon', { viewer: ADMIN });
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
    expect(out).not.toHaveProperty('internalPreviewOnly');
  });

  it('bản công khai: không đụng header (interceptor gắn cache công khai như cũ); khách vãng lai đi viewer null', async () => {
    const catalog = { getBySlug: jest.fn().mockResolvedValue({ id: 'p1', slug: 'mon', name: 'Món' }) };
    const res = resMock();
    await new CatalogController(catalog as unknown as CatalogService).detail('mon', undefined, res as unknown as Response);
    expect(catalog.getBySlug).toHaveBeenCalledWith('mon', { viewer: null });
    expect(res.setHeader).not.toHaveBeenCalled();
  });
});

@Controller('t')
class FakeController {
  @PublicCache('CATALOG')
  @Get('private')
  priv(@Res({ passthrough: true }) res: Response) {
    markPrivateResponse(res);
    return { ok: true };
  }
}

describe('PublicCache tôn trọng markPrivateResponse', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = (await Test.createTestingModule({ controllers: [FakeController] }).compile()).createNestApplication();
    await app.listen(0, '127.0.0.1');
  });
  afterAll(() => app.close());

  it('200 đã đánh dấu riêng giữ private, no-store (interceptor không ghi đè thành public)', async () => {
    const res = await fetch(`http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/t/private`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });
});
