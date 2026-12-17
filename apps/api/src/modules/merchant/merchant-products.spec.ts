import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CAMPAIGN_ENTITY_SLUG_MAX, CAMPAIGN_ENTITY_SLUG_RE } from '@tubutree/shared-types';
import { getMetadataStorage } from 'class-validator';
import * as crypto from 'crypto';

const actualCrypto = jest.requireActual<typeof import('crypto')>('crypto');
jest.mock('crypto', () => {
  const actual = jest.requireActual<typeof import('crypto')>('crypto');
  return { ...actual, randomBytes: jest.fn((n: number) => actual.randomBytes(n)) };
});
import { CreateMerchantProductDto } from './merchant.controller';
import { cardPriceEpoch } from '../catalog/card-price-signal';
import { CTV_CANNOT_CREATE_PRODUCT, MerchantService } from './merchant.service';
import {
  linkTubuFulfilledVariation,
  unlinkTubuFulfilledVariation,
  LINK_TAKEN_MESSAGE,
  PANCAKE_TAKEOVER_CHANGED,
  PANCAKE_TAKEOVER_UNCONFIRMED,
} from './merchant-pancake-link';
import { assertIdentifierAvailable } from '../storefront/identifier-validation';
import type { PrismaService } from '../../prisma/prisma.service';
import type { OrderStatusService } from '../orders/order-status.service';

const orderStatus = { setStatus: jest.fn() } as unknown as OrderStatusService;
const MERCHANT_STORE = { id: 'sf-a', type: 'MERCHANT', ownerUserId: 'u1', title: 'Xanh Shop', subdomain: 'xanh', customDomain: null, collections: [] };
const PANCAKE_ROW = {
  id: 'var-pk',
  pancakeId: 'PK-123',
  name: '500ml',
  retailPrice: 150_000,
  salePrice: 129_000,
  stock: 40,
  product: { id: 'tubu-shell', name: 'Mật ong rừng', storefrontId: null, isActive: false, approvalStatus: 'APPROVED' },
};

function build(opts: { role?: string; store?: Record<string, unknown>; pancakeRow?: unknown } = {}) {
  const productCreate = jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'prod-new', ...data }));
  const notify = jest.fn().mockResolvedValue(undefined);
  const prisma = {
    user: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', role: opts.role ?? 'DEALER' }),
      findMany: jest.fn().mockResolvedValue([{ id: 'admin-1' }]),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    storefront: { findFirst: jest.fn().mockResolvedValue(opts.store ?? MERCHANT_STORE), update: jest.fn() },
    variation: { findFirst: jest.fn().mockResolvedValue(opts.pancakeRow === undefined ? PANCAKE_ROW : opts.pancakeRow) },
    product: { create: productCreate },
    storefrontItem: { count: jest.fn(), create: jest.fn() },
    $queryRaw: jest.fn().mockResolvedValue([{ type: (opts.store ?? MERCHANT_STORE).type, isPartner: false, ownerUserId: 'u1' }]),
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(prisma));
  const svc = new MerchantService(prisma as unknown as PrismaService, orderStatus, { notify } as never);
  return { svc, prisma, productCreate, notify };
}

const BASE = { name: 'Mật ong', description: 'Mật ong rừng U Minh', basePrice: 200_000 };

describe('MerchantService — ảnh mới vào danh sách ảnh được đổi cỡ (R-182)', () => {
  it('gian hàng vừa bị gỡ chủ (admin giao người này gian hàng khác) giữa lúc mở form và lúc lưu: 409, KHÔNG tạo sản phẩm vào gian hàng không chủ', async () => {
    const { svc, prisma, productCreate } = build();
    prisma.$queryRaw.mockResolvedValue([{ type: 'MERCHANT', isPartner: true, ownerUserId: null }]);
    await expect(svc.createProduct('u1', BASE)).rejects.toMatchObject({ status: 409 });
    expect(productCreate).not.toHaveBeenCalled();
  });

  it('đăng sản phẩm có ảnh → đánh dấu danh sách cũ', async () => {
    const { prisma, notify } = build();
    const stale = { markStale: jest.fn() };
    const svc = new MerchantService(prisma as unknown as PrismaService, orderStatus, { notify } as never, undefined, stale as never);
    await svc.createProduct('u1', { ...BASE, images: ['https://res.cloudinary.com/x/a.jpg'] });
    expect(stale.markStale).toHaveBeenCalledTimes(1);
  });

  it('đăng sản phẩm không ảnh → không đánh dấu', async () => {
    const { prisma, notify } = build();
    const stale = { markStale: jest.fn() };
    const svc = new MerchantService(prisma as unknown as PrismaService, orderStatus, { notify } as never, undefined, stale as never);
    await svc.createProduct('u1', BASE);
    expect(stale.markStale).not.toHaveBeenCalled();
  });
});

describe('MerchantService — đăng sản phẩm (SELLER-1, D4)', () => {
  it('CTV (gian hàng CTV) không được đăng sản phẩm riêng', async () => {
    const { svc, productCreate } = build({ role: 'AFFILIATE', store: { ...MERCHANT_STORE, type: 'CTV' } });
    await expect(svc.createProduct('u1', BASE)).rejects.toThrow(new ForbiddenException(CTV_CANNOT_CREATE_PRODUCT));
    expect(productCreate).not.toHaveBeenCalled();
  });

  it('ADMIN trên gian hàng CTV cũng không đăng được: sản phẩm tự giao trên gian hàng không phải đối tác không có ai xử lý đơn', async () => {
    const { svc, productCreate } = build({ role: 'ADMIN', store: { ...MERCHANT_STORE, type: 'CTV' } });
    await expect(svc.createProduct('u1', BASE)).rejects.toThrow(new ForbiddenException(CTV_CANNOT_CREATE_PRODUCT));
    await expect(svc.checkPancakeVariation('u1', 'PK-123')).rejects.toThrow(ForbiddenException);
    expect(productCreate).not.toHaveBeenCalled();
  });

  it('cờ đối tác bị tắt giữa lúc kiểm và lúc chèn (đọc lại dưới khoá dòng gian hàng): từ chối, không tạo sản phẩm', async () => {
    const { svc, prisma, productCreate } = build();
    prisma.$queryRaw.mockResolvedValue([{ type: 'CTV', isPartner: false, ownerUserId: 'u1' }]);
    await expect(svc.createProduct('u1', BASE)).rejects.toThrow(new ForbiddenException(CTV_CANNOT_CREATE_PRODUCT));
    expect(productCreate).not.toHaveBeenCalled();
  });

  it('chủ đã bị khoá/ẩn danh (đọc dưới khoá users): từ chối, không tạo sản phẩm', async () => {
    const { svc, prisma, productCreate } = build();
    prisma.$queryRaw.mockResolvedValueOnce([{ type: 'MERCHANT', isPartner: true, ownerUserId: 'u1' }]).mockResolvedValueOnce([{ isBlocked: true }]);
    await expect(svc.createProduct('u1', BASE)).rejects.toThrow(ForbiddenException);
    expect(productCreate).not.toHaveBeenCalled();
  });

  it('đối tác tự giao (mặc định): fulfilment MERCHANT, KHÔNG có mã Pancake nào (không còn mã giả MCH_), báo admin chờ duyệt', async () => {
    const { svc, productCreate, notify } = build();
    await svc.createProduct('u1', { ...BASE, stock: 12 });
    const data = productCreate.mock.calls[0][0].data;
    expect(data.pancakeId).toBeNull();
    expect(data.fulfilment).toBe('MERCHANT');
    expect(data.pancakeLinkCode).toBeNull();
    expect(data.approvalStatus).toBe('PENDING_REVIEW');
    expect(data.variations.create.pancakeId).toBeNull();
    expect(data.variations.create.stock).toBe(12);
    expect(JSON.stringify(data)).not.toContain('MCH_');
    expect(notify).toHaveBeenCalledWith('admin-1', 'OPS_MERCHANT_PRODUCT_PENDING', expect.objectContaining({ mode: 'Đối tác tự giao' }));
  });

  it('slug sinh từ tên dài nhất DTO cho phép cộng hậu tố thời gian (kể cả đến năm 2100) vừa CAMPAIGN_ENTITY_SLUG_MAX và khớp CAMPAIGN_ENTITY_SLUG_RE, để chiến dịch gắn được vào sản phẩm đối tác', async () => {
    const nameMax = (getMetadataStorage() as unknown as { getTargetValidationMetadatas: (t: unknown, s: unknown, a: boolean, b: boolean) => Array<{ propertyName: string; name?: string; constraints?: number[] }> })
      .getTargetValidationMetadatas(CreateMerchantProductDto, null, false, false)
      .find((m) => m.propertyName === 'name' && m.name === 'maxLength')!.constraints![0]!;
    const year2100 = jest.spyOn(Date, 'now').mockReturnValue(Date.UTC(2100, 0, 1));
    try {
      const { svc, productCreate } = build();
      await svc.createProduct('u1', { ...BASE, name: 'a'.repeat(nameMax) });
      const slug = productCreate.mock.calls[0][0].data.slug as string;
      expect(slug.length).toBeLessThanOrEqual(CAMPAIGN_ENTITY_SLUG_MAX);
      expect(slug).toMatch(CAMPAIGN_ENTITY_SLUG_RE);
    } finally {
      year2100.mockRestore();
    }
  });

  it('tên toàn ký hiệu: phần tên slug là "san-pham", slug hợp lệ (không bắt đầu bằng "-"); tên bình thường giữ nguyên dạng cũ', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    try {
      const code = (1_800_000_000_000).toString(36);
      const slugOf = async (name: string) => {
        const { svc, productCreate } = build();
        await svc.createProduct('u1', { ...BASE, name });
        return productCreate.mock.calls[0][0].data.slug as string;
      };
      expect(await slugOf('!!! ???')).toMatch(new RegExp(`^san-pham-${code}[0-9a-f]{6}$`));
      expect(await slugOf('()')).toMatch(CAMPAIGN_ENTITY_SLUG_RE);
      expect(await slugOf('Mật ong rừng')).toMatch(new RegExp(`^mat-ong-rung-${code}[0-9a-f]{6}$`));
    } finally {
      now.mockRestore();
    }
  });

  it('hai sản phẩm cùng tên đăng cùng một mili giây cho slug và sku khác nhau (không đụng unique), vẫn vừa trần', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    const rand = (crypto.randomBytes as unknown as jest.Mock)
      .mockImplementationOnce(() => Buffer.from([0xaa, 0xbb, 0xcc]) as never)
      .mockImplementationOnce(() => Buffer.from([0x11, 0x22, 0x33]) as never);
    try {
      const a = build();
      const b = build();
      await a.svc.createProduct('u1', { ...BASE, name: 'Mật ong rừng' });
      await b.svc.createProduct('u1', { ...BASE, name: 'Mật ong rừng' });
      const dataA = a.productCreate.mock.calls[0][0].data;
      const dataB = b.productCreate.mock.calls[0][0].data;
      expect(dataA.slug).not.toBe(dataB.slug);
      expect(dataA.variations.create.sku).not.toBe(dataB.variations.create.sku);
      expect(dataA.slug).toMatch(/^mat-ong-rung-[0-9a-z]+aabbcc$/);
      expect(dataA.variations.create.sku).toMatch(/^MCH-[0-9A-Z]+-AABBCC$/);
      expect(dataA.slug).toMatch(CAMPAIGN_ENTITY_SLUG_RE);
    } finally {
      rand.mockReset().mockImplementation((n: number) => actualCrypto.randomBytes(n));
      now.mockRestore();
    }
  });

  it('định dạng hậu tố với số ngẫu nhiên thật: slug kết thúc bằng 6 hex, sku là MCH-<mã thời gian>-<6 hex viết hoa>', async () => {
    const { svc, productCreate } = build();
    await svc.createProduct('u1', { ...BASE, name: 'Mật ong rừng' });
    const data = productCreate.mock.calls[0][0].data;
    expect(data.slug).toMatch(/^mat-ong-rung-[0-9a-z]+[0-9a-f]{6}$/);
    expect(data.variations.create.sku).toMatch(/^MCH-[0-9A-Z]+-[0-9A-F]{6}$/);
  });

  it('không nhập tồn kho → 0, không tự hứa 100 sản phẩm', async () => {
    const { svc, productCreate } = build();
    await svc.createProduct('u1', BASE);
    expect(productCreate.mock.calls[0][0].data.variations.create.stock).toBe(0);
  });

  it('"Tubu giao hộ" với mã hợp lệ: ghi mã xin liên kết, giá theo Pancake, chờ admin duyệt mới chuyển biến thể', async () => {
    const { svc, productCreate } = build();
    await svc.createProduct('u1', { ...BASE, tubuFulfils: true, pancakeCode: ' PK-123 ' });
    const data = productCreate.mock.calls[0][0].data;
    expect(data.pancakeLinkCode).toBe('PK-123');
    expect(data.pancakeId).toBeNull();
    expect(data.basePrice).toBe(150_000);
    expect(data.salePrice).toBe(129_000);
  });

  it('"Tubu giao hộ" với mã không có trong danh mục (hoặc đã có chủ) → 400, không tạo', async () => {
    const { svc, productCreate } = build({ pancakeRow: null });
    await expect(svc.createProduct('u1', { ...BASE, tubuFulfils: true, pancakeCode: 'XX' })).rejects.toThrow(BadRequestException);
    expect(productCreate).not.toHaveBeenCalled();
  });

  it('kiểm mã: chỉ biến thể Pancake đang bán, kho Tubu giao, thuộc sản phẩm Tubu chưa có chủ — không lấy mã của gian hàng nào', async () => {
    const { svc, prisma } = build();
    const res = await svc.checkPancakeVariation('u1', 'PK-123');
    expect(res).toEqual({
      pancakeId: 'PK-123',
      productName: 'Mật ong rừng',
      variationName: '500ml',
      retailPrice: 150_000,
      salePrice: 129_000,
      stock: 40,
      requiresAdminConfirm: false,
    });
    const where = prisma.variation.findFirst.mock.calls[0][0].where;
    expect(JSON.stringify(where)).toContain('"fulfilment":"TUBU"');
    expect(where.AND[1]).toEqual({ pancakeId: 'PK-123', isActive: true, product: { OR: [{ storefrontId: null }] } });
  });

  it('R2-MERCHANT-1: mã của sản phẩm Tubu ĐANG BÁN → đối tác chỉ gửi xin được (cần admin xác nhận), không thấy tồn kho Tubu', async () => {
    const onSale = { ...PANCAKE_ROW, product: { ...PANCAKE_ROW.product, isActive: true } };
    const { svc, productCreate, notify } = build({ pancakeRow: onSale });
    const res = await svc.checkPancakeVariation('u1', 'PK-123');
    expect(res.requiresAdminConfirm).toBe(true);
    expect(res.stock).toBeNull();
    expect(res).not.toHaveProperty('variationId');
    expect(res).not.toHaveProperty('productId');
    await svc.createProduct('u1', { ...BASE, tubuFulfils: true, pancakeCode: 'PK-123' });
    expect(productCreate.mock.calls[0][0].data.pancakeLinkCode).toBe('PK-123');
    expect(notify).toHaveBeenCalledWith(
      'admin-1',
      'OPS_MERCHANT_PRODUCT_PENDING',
      expect.objectContaining({ mode: expect.stringContaining('cần admin xác nhận') }),
    );
  });

  it('SELLER-14: giá khuyến mãi cao hơn giá gốc → 400', async () => {
    const { svc } = build();
    await expect(svc.createProduct('u1', { ...BASE, salePrice: 250_000 })).rejects.toThrow('Giá khuyến mãi phải thấp hơn giá gốc');
  });

  it('W24: giá khuyến mãi bằng giá gốc cũng 400 (không phải khuyến mãi), thấp hơn thì lưu', async () => {
    const { svc } = build();
    await expect(svc.createProduct('u1', { ...BASE, salePrice: 200_000 })).rejects.toThrow('Giá khuyến mãi phải thấp hơn giá gốc');
    await expect(svc.createProduct('u1', { ...BASE, salePrice: 199_000 })).resolves.toBeDefined();
  });
});

describe('linkTubuFulfilledVariation — admin duyệt "Tubu giao hộ"', () => {
  function tx(opts: { moved?: number; left?: number; row?: unknown; originActive?: boolean; store?: unknown; rate?: number | null } = {}) {
    return {
      // Lần 1: gian hàng (FOR KEY SHARE); các lần sau: % hoa hồng biến thể bị khoá.
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce(opts.store === undefined ? [{ type: 'CTV', isPartner: true, title: 'Gian hàng A' }] : opts.store)
        .mockResolvedValue([{ affiliateRate: opts.rate === undefined || opts.rate === null ? null : new Prisma.Decimal(opts.rate) }]),
      variation: {
        findFirst: jest.fn().mockResolvedValue(opts.row === undefined ? PANCAKE_ROW : opts.row),
        updateMany: jest.fn().mockResolvedValue({ count: opts.moved ?? 1 }),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        count: jest.fn().mockResolvedValue(opts.left ?? 0),
      },
      product: {
        update: jest.fn().mockResolvedValue({}),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ isActive: opts.originActive ?? true }),
      },
      merchantPancakeLink: { create: jest.fn().mockResolvedValue({}) },
      commissionRateHistory: { create: jest.fn().mockResolvedValue({}) },
    };
  }
  const OPTS = { adminId: 'admin-1' };
  const product = { id: 'prod-a', storefrontId: 'sf-a', pancakeLinkCode: 'PK-123' };

  it('lưu % hoa hồng của biến thể lúc liên kết (kể cả 0) vào dòng liên kết', async () => {
    for (const rate of [12, 0]) {
      const t = tx({ rate });
      await linkTubuFulfilledVariation(t as never, product, OPTS);
      const data = t.merchantPancakeLink.create.mock.calls[0][0].data;
      expect(data.affiliateRateCaptured).toBe(true);
      expect(Number(data.affiliateRateAtLink)).toBe(rate);
    }
  });

  it('liên kết xoá % hoa hồng đang đặt thì ghi lịch sử (từ % cũ sang mặc định, người duyệt); % vốn là mặc định thì không ghi', async () => {
    const t = tx({ rate: 12 });
    await linkTubuFulfilledVariation(t as never, product, OPTS);
    expect(t.commissionRateHistory.create).toHaveBeenCalledTimes(1);
    const data = t.commissionRateHistory.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ variationId: 'var-pk', toPct: null, actorId: 'admin-1' });
    expect(Number(data.fromPct)).toBe(12);
    const none = tx({ rate: null });
    await linkTubuFulfilledVariation(none as never, product, OPTS);
    expect(none.commissionRateHistory.create).not.toHaveBeenCalled();
  });

  it('gian hàng không còn là đối tác (CTV đã tắt cờ) hoặc đã mất → 409 nêu rõ, không đụng biến thể', async () => {
    for (const store of [[{ type: 'CTV', isPartner: false, title: 'Gian hàng A' }], []]) {
      const t = tx({ store });
      await expect(linkTubuFulfilledVariation(t as never, product, OPTS)).rejects.toThrow(/không còn là gian hàng đối tác/);
      expect(t.variation.findFirst).not.toHaveBeenCalled();
      expect(t.variation.updateMany).not.toHaveBeenCalled();
    }
  });

  it('chuyển CHÍNH dòng biến thể Pancake sang sản phẩm đối tác (có điều kiện productId cũ), xoá biến thể tạm, tắt sản phẩm vỏ', async () => {
    const t = tx();
    await linkTubuFulfilledVariation(t as never, product, OPTS);
    expect(t.variation.updateMany).toHaveBeenCalledWith({
      where: { id: 'var-pk', productId: 'tubu-shell' },
      data: { productId: 'prod-a', affiliateRate: null },
    });
    expect(t.variation.deleteMany).toHaveBeenCalledWith({ where: { productId: 'prod-a', pancakeId: null } });
    expect(t.product.update).toHaveBeenCalledWith({
      where: { id: 'prod-a' },
      data: { fulfilment: 'TUBU', basePrice: 150_000, salePrice: 129_000 },
    });
    expect(t.product.update).toHaveBeenCalledWith({ where: { id: 'tubu-shell' }, data: { isActive: false } });
    expect(t.merchantPancakeLink.create).toHaveBeenCalledWith({
      data: {
        productId: 'prod-a',
        storefrontId: 'sf-a',
        variationId: 'var-pk',
        originProductId: 'tubu-shell',
        originDeactivated: true,
        takeover: false,
        stockAtLink: 40,
        affiliateRateAtLink: null,
        affiliateRateCaptured: true,
        linkedBy: 'admin-1',
      },
    });
  });

  it('R2-MERCHANT-1: mã của sản phẩm Tubu đang bán, admin chưa xác nhận chuyển → 409 có mã riêng, không chuyển gì', async () => {
    const t = tx({ row: { ...PANCAKE_ROW, product: { ...PANCAKE_ROW.product, isActive: true } } });
    await expect(linkTubuFulfilledVariation(t as never, product, OPTS)).rejects.toMatchObject({
      response: expect.objectContaining({ code: PANCAKE_TAKEOVER_UNCONFIRMED }),
    });
    expect(t.variation.updateMany).not.toHaveBeenCalled();
    expect(t.merchantPancakeLink.create).not.toHaveBeenCalled();
  });

  it('R2-MERCHANT-1: admin xác nhận chuyển → chuyển và ghi takeover để gỡ liên kết trả về đúng chỗ', async () => {
    const t = tx({ row: { ...PANCAKE_ROW, product: { ...PANCAKE_ROW.product, isActive: true } } });
    await linkTubuFulfilledVariation(t as never, product, { adminId: 'admin-1', confirmTakeover: true, takeoverProductId: 'tubu-shell' });
    expect(t.variation.updateMany).toHaveBeenCalledWith({ where: { id: 'var-pk', productId: 'tubu-shell' }, data: { productId: 'prod-a', affiliateRate: null } });
    expect(t.merchantPancakeLink.create.mock.calls[0][0].data).toMatchObject({ takeover: true, originDeactivated: true });
  });

  it('R2-MERCHANT-1: xác nhận chuyển cho sản phẩm đang bán khác sản phẩm đang giữ mã → 409 PANCAKE_TAKEOVER_CHANGED, không chuyển gì', async () => {
    const t = tx({ row: { ...PANCAKE_ROW, product: { ...PANCAKE_ROW.product, isActive: true } } });
    await expect(
      linkTubuFulfilledVariation(t as never, product, { adminId: 'admin-1', confirmTakeover: true, takeoverProductId: 'tubu-other' }),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: PANCAKE_TAKEOVER_CHANGED }) });
    expect(t.variation.updateMany).not.toHaveBeenCalled();
    expect(t.merchantPancakeLink.create).not.toHaveBeenCalled();
  });

  it.each([
    ['không kèm sản phẩm đã xem', undefined],
    ['kèm sản phẩm đã xem null', null],
  ])('xác nhận chuyển %s → chuyển sản phẩm đang giữ mã và báo lại liên kết vừa tạo để ghi cảnh báo', async (_label, takeoverProductId) => {
    const t = tx({ row: { ...PANCAKE_ROW, product: { ...PANCAKE_ROW.product, isActive: true } } });
    t.merchantPancakeLink.create.mockResolvedValue({ id: 'link-9' });
    const linked = await linkTubuFulfilledVariation(t as never, product, { adminId: 'admin-1', confirmTakeover: true, takeoverProductId });
    expect(t.variation.updateMany).toHaveBeenCalledWith({ where: { id: 'var-pk', productId: 'tubu-shell' }, data: { productId: 'prod-a', affiliateRate: null } });
    expect(t.merchantPancakeLink.create.mock.calls[0][0].data).toMatchObject({ takeover: true, originProductId: 'tubu-shell' });
    expect(linked).toEqual({ linkId: 'link-9', originProductId: 'tubu-shell', takeover: true });
  });

  it('sản phẩm vỏ còn biến thể khác → giữ nguyên đang bán, gỡ liên kết không tự bật/tắt nó', async () => {
    const t = tx({ left: 2 });
    await linkTubuFulfilledVariation(t as never, product, OPTS);
    expect(t.product.update).not.toHaveBeenCalledWith({ where: { id: 'tubu-shell' }, data: { isActive: false } });
    expect(t.merchantPancakeLink.create.mock.calls[0][0].data.originDeactivated).toBe(false);
  });

  it('mã vừa bị sản phẩm khác lấy (cập nhật có điều kiện trượt) → ConflictException để rollback cả lần duyệt', async () => {
    const t = tx({ moved: 0 });
    await expect(linkTubuFulfilledVariation(t as never, product, OPTS)).rejects.toThrow(new ConflictException(LINK_TAKEN_MESSAGE));
    expect(t.variation.deleteMany).not.toHaveBeenCalled();
  });

  it('duyệt lại sau khi đối tác sửa nội dung: biến thể Pancake đã thuộc chính sản phẩm này → không làm gì, không ném lỗi', async () => {
    const t = tx({ row: { ...PANCAKE_ROW, product: { ...PANCAKE_ROW.product, id: 'prod-a', storefrontId: 'sf-a' } } });
    await expect(linkTubuFulfilledVariation(t as never, product, OPTS)).resolves.toBeUndefined();
    expect(t.variation.updateMany).not.toHaveBeenCalled();
    expect(t.variation.deleteMany).not.toHaveBeenCalled();
    expect(t.product.update).not.toHaveBeenCalled();
  });

  it('duyệt lại khi biến thể đã liên kết đang tạm ngừng bán (không còn "liên kết được") → vẫn coi là đã liên kết', async () => {
    const t = tx({ row: null });
    t.variation.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'var-pk' });
    await expect(linkTubuFulfilledVariation(t as never, product, OPTS)).resolves.toBeUndefined();
    expect(t.variation.findFirst).toHaveBeenLastCalledWith({
      where: { productId: 'prod-a', pancakeId: 'PK-123' },
      select: { id: true },
    });
    expect(t.variation.updateMany).not.toHaveBeenCalled();
  });

  it('mã không còn trong danh mục và chưa thuộc sản phẩm này → ConflictException', async () => {
    const t = tx({ row: null });
    await expect(linkTubuFulfilledVariation(t as never, product, OPTS)).rejects.toThrow(new ConflictException(LINK_TAKEN_MESSAGE));
  });

  it('sản phẩm không xin "Tubu giao hộ" → không làm gì', async () => {
    const t = tx();
    await linkTubuFulfilledVariation(t as never, { ...product, pancakeLinkCode: null }, OPTS);
    expect(t.variation.findFirst).not.toHaveBeenCalled();
  });
});

describe('unlinkTubuFulfilledVariation — gỡ liên kết trả biến thể về sản phẩm gốc (R2-MERCHANT-1)', () => {
  function tx(link: Record<string, unknown> | null, closed = 1) {
    return {
      merchantPancakeLink: {
        findFirst: jest.fn().mockResolvedValue(link),
        updateMany: jest.fn().mockResolvedValue({ count: closed }),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
      variation: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn().mockResolvedValue({}),
        findUnique: jest.fn().mockResolvedValue({ affiliateRate: null }),
      },
      commissionRateHistory: { create: jest.fn().mockResolvedValue({}) },
      product: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ basePrice: 150_000, salePrice: null }),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
  }
  const LINK = { id: 'l1', variationId: 'var-pk', originProductId: 'tubu-shell', originDeactivated: true, affiliateRateCaptured: true, affiliateRateAtLink: null };

  it('gỡ liên kết đổi % hoa hồng (đặt ở gian hàng đối tác → % lúc liên kết) thì ghi lịch sử; không đổi thì không ghi', async () => {
    const t = tx({ ...LINK, affiliateRateAtLink: new Prisma.Decimal(12) });
    t.variation.findUnique.mockResolvedValue({ affiliateRate: new Prisma.Decimal(7) });
    await unlinkTubuFulfilledVariation(t as never, 'prod-a', { actorId: 'admin-1', reason: 'Nhầm', deactivate: true });
    const data = t.commissionRateHistory.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ variationId: 'var-pk', actorId: 'admin-1' });
    expect([Number(data.fromPct), Number(data.toPct)]).toEqual([7, 12]);
    const same = tx(LINK);
    await unlinkTubuFulfilledVariation(same as never, 'prod-a', { actorId: 'admin-1', reason: 'Nhầm', deactivate: true });
    expect(same.commissionRateHistory.create).not.toHaveBeenCalled();
  });

  it('trả biến thể về sản phẩm gốc, bật lại sản phẩm gốc, sản phẩm đối tác nhận biến thể tạm và tắt bán', async () => {
    const t = tx(LINK);
    const res = await unlinkTubuFulfilledVariation(t as never, 'prod-a', { actorId: 'admin-1', reason: 'Nhầm', deactivate: true });
    expect(res).toEqual({ id: 'l1', variationId: 'var-pk', originProductId: 'tubu-shell' });
    expect(t.merchantPancakeLink.updateMany).toHaveBeenCalledWith({
      where: { id: 'l1', unlinkedAt: null },
      data: expect.objectContaining({ unlinkedBy: 'admin-1', unlinkReason: 'Nhầm' }),
    });
    expect(t.variation.updateMany).toHaveBeenCalledWith({
      where: { id: 'var-pk', productId: 'prod-a' },
      data: { productId: 'tubu-shell', affiliateRate: null },
    });
    expect(t.variation.create.mock.calls[0][0].data).toMatchObject({ productId: 'prod-a', pancakeId: null, stock: 0 });
    const productLock = t.$queryRaw.mock.calls[0] as unknown as [string[], ...unknown[]];
    expect(productLock[0].join('?')).toContain('"products"');
    expect(productLock[0].join('?')).toContain('FOR NO KEY UPDATE');
    expect(productLock[1]).toBe('prod-a');
    const lock = t.$queryRaw.mock.calls[1] as unknown as [string[], ...unknown[]];
    expect(lock[0].join('?')).toContain('FOR NO KEY UPDATE');
    expect(lock[1]).toBe('var-pk');
    // mốc gỡ liên kết lấy SAU khi giành khoá biến thể
    expect(t.$queryRaw.mock.invocationCallOrder[1]).toBeLessThan(t.merchantPancakeLink.updateMany.mock.invocationCallOrder[0]!);
    expect(t.product.update).toHaveBeenCalledWith({ where: { id: 'prod-a' }, data: { fulfilment: 'MERCHANT', isActive: false } });
    expect(t.product.updateMany).toHaveBeenCalledWith({ where: { id: 'tubu-shell', isActive: false }, data: { isActive: true } });
  });

  it.each([[12], [0], [null]])('gỡ liên kết trả đúng %% lúc liên kết (%s)', async (rate) => {
    const t = tx({ ...LINK, affiliateRateCaptured: true, affiliateRateAtLink: rate === null ? null : new Prisma.Decimal(rate) });
    await unlinkTubuFulfilledVariation(t as never, 'prod-a', { actorId: 'admin-1', reason: 'Nhầm', deactivate: true });
    const data = t.variation.updateMany.mock.calls[0][0].data;
    expect(data.productId).toBe('tubu-shell');
    expect(data.affiliateRate === null ? null : Number(data.affiliateRate)).toBe(rate);
  });

  it('liên kết có từ trước cột lưu % → gỡ không đụng affiliateRate', async () => {
    const t = tx({ ...LINK, affiliateRateCaptured: false, affiliateRateAtLink: null });
    await unlinkTubuFulfilledVariation(t as never, 'prod-a', { actorId: 'admin-1', reason: 'Nhầm', deactivate: true });
    expect(t.variation.updateMany.mock.calls[0][0].data).toEqual({ productId: 'tubu-shell' });
  });

  it('lần liên kết không tắt sản phẩm gốc → gỡ cũng không bật nó (admin có thể đã tắt vì lý do khác)', async () => {
    const t = tx({ ...LINK, originDeactivated: false });
    await unlinkTubuFulfilledVariation(t as never, 'prod-a', { actorId: 'a', reason: 'x', deactivate: false });
    expect(t.product.updateMany).not.toHaveBeenCalled();
    expect(t.product.update).toHaveBeenCalledWith({ where: { id: 'prod-a' }, data: { fulfilment: 'MERCHANT' } });
  });

  it('không có liên kết mở, hoặc lần gỡ khác vừa đóng nó → không làm gì', async () => {
    const none = tx(null);
    await expect(unlinkTubuFulfilledVariation(none as never, 'prod-a', { actorId: 'a', reason: 'x', deactivate: true })).resolves.toBeNull();
    const raced = tx(LINK, 0);
    await expect(unlinkTubuFulfilledVariation(raced as never, 'prod-a', { actorId: 'a', reason: 'x', deactivate: true })).resolves.toBeNull();
    expect(raced.variation.updateMany).not.toHaveBeenCalled();
  });

  it('liên kết cũ không rõ sản phẩm gốc: admin gỡ tay → 400; ngừng bán/từ chối → bỏ qua', async () => {
    const t = tx({ ...LINK, originProductId: null });
    await expect(
      unlinkTubuFulfilledVariation(t as never, 'prod-a', { actorId: 'a', reason: 'x', deactivate: true, legacy: 'throw' }),
    ).rejects.toThrow(BadRequestException);
    await expect(unlinkTubuFulfilledVariation(t as never, 'prod-a', { actorId: 'a', reason: 'x', deactivate: true })).resolves.toBeNull();
    expect(t.variation.updateMany).not.toHaveBeenCalled();
  });
});

describe('SELLER-5: định danh gian hàng vừa nhả có thời gian cách ly', () => {
  const recent = new Date(Date.now() - 5 * 86_400_000);
  const prisma = (released: unknown) => ({
    storefront: { findFirst: jest.fn().mockResolvedValue(null) },
    user: { findFirst: jest.fn().mockResolvedValue(null) },
    releasedStorefrontIdentifier: { findUnique: jest.fn().mockResolvedValue(released) },
  });

  it('gian hàng khác xin subdomain vừa bị nhả 5 ngày trước → 400', async () => {
    await expect(
      assertIdentifierAvailable(prisma({ value: 'lan', storefrontId: 'sf-old', releasedAt: recent }) as never, 'lan', 'sf-new', 90),
    ).rejects.toThrow('tạm thời chưa thể đăng ký lại');
  });

  it('chủ cũ lấy lại tên của chính mình → được', async () => {
    await expect(
      assertIdentifierAvailable(prisma({ value: 'lan', storefrontId: 'sf-old', releasedAt: recent }) as never, 'lan', 'sf-old', 90),
    ).resolves.toBeUndefined();
  });

  it('quá thời gian cách ly → được', async () => {
    const old = new Date(Date.now() - 100 * 86_400_000);
    await expect(
      assertIdentifierAvailable(prisma({ value: 'lan', storefrontId: 'sf-old', releasedAt: old }) as never, 'lan', 'sf-new', 90),
    ).resolves.toBeUndefined();
  });

  it('đổi subdomain → ghi tên cũ vào danh sách cách ly', async () => {
    const upsert = jest.fn().mockResolvedValue({});
    const p = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', role: 'DEALER' }), findFirst: jest.fn().mockResolvedValue(null) },
      storefront: {
        findFirst: jest.fn().mockResolvedValueOnce(MERCHANT_STORE).mockResolvedValue(null),
        update: jest.fn().mockResolvedValue({}),
      },
      releasedStorefrontIdentifier: { findUnique: jest.fn().mockResolvedValue(null), upsert },
    };
    const tx = { ...p, $executeRaw: jest.fn().mockResolvedValue(0) };
    (tx as Record<string, unknown>).$transaction = (fn: (t: unknown) => unknown) => fn(tx);
    const svc = new MerchantService(tx as unknown as PrismaService, orderStatus);
    await svc.updateStore('u1', { subdomain: 'xanh-moi' });
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { value: 'xanh' }, create: expect.objectContaining({ value: 'xanh', storefrontId: 'sf-a' }) }),
    );
  });
});

describe('SELLER-5: đơn của gian hàng lọc theo khoá ngoại, không so chuỗi slug', () => {
  it('listMerchantOrders lọc storefrontId, không còn storefrontSlug', async () => {
    const count = jest.fn().mockResolvedValue(0);
    const findMany = jest.fn().mockResolvedValue([]);
    const p = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', role: 'AFFILIATE' }) },
      storefront: { findFirst: jest.fn().mockResolvedValue({ ...MERCHANT_STORE, type: 'CTV', slug: 'abc' }) },
      variation: { findMany: jest.fn().mockResolvedValue([]) },
      merchantPancakeLink: { findMany: jest.fn().mockResolvedValue([]) },
      order: { count, findMany },
    };
    const svc = new MerchantService(p as unknown as PrismaService, orderStatus);
    await svc.listMerchantOrders('u1');
    const where = findMany.mock.calls[0][0].where;
    expect(where.OR).toEqual([{ storefrontId: 'sf-a' }]);
    expect(JSON.stringify(where)).not.toContain('storefrontSlug');
  });
});

describe('MerchantService — sửa/ngừng bán sản phẩm', () => {
  function buildEdit(product: Record<string, unknown>, linkable: unknown = PANCAKE_ROW, stale?: { markStale: jest.Mock }, flashItem: unknown = null) {
    const variationFindFirst = jest.fn().mockResolvedValue(linkable);
    const productUpdate = jest.fn().mockResolvedValue({});
    const productUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
    const variationUpdate = jest.fn().mockResolvedValue({});
    const draftUpsert = jest.fn().mockResolvedValue({});
    const draftDelete = jest.fn().mockResolvedValue({ count: 1 });
    const notify = jest.fn().mockResolvedValue(undefined);
    const flashItemFindFirst = jest.fn().mockResolvedValue(flashItem);
    const p = {
      user: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', role: 'DEALER' }),
        findMany: jest.fn().mockResolvedValue([{ id: 'admin-1' }]),
      },
      storefront: { findFirst: jest.fn().mockResolvedValue(MERCHANT_STORE) },
      product: {
        findFirst: jest.fn().mockResolvedValue(product),
        update: productUpdate,
        updateMany: productUpdateMany,
        findUniqueOrThrow: jest.fn().mockResolvedValue({ ...product, editDraft: null }),
      },
      productEditDraft: { upsert: draftUpsert, deleteMany: draftDelete },
      variation: { update: variationUpdate, findFirst: variationFindFirst },
      flashSaleItem: { findFirst: flashItemFindFirst },
      $queryRaw: jest.fn().mockResolvedValue([{ type: 'MERCHANT', isPartner: true, isBlocked: false }]),
      $transaction: jest.fn(),
    };
    p.$transaction.mockImplementation((cb: (tx: unknown) => unknown) => cb(p));
    return {
      svc: new MerchantService(p as unknown as PrismaService, orderStatus, { notify } as never, undefined, stale as never),
      variationFindFirst,
      productUpdate,
      productUpdateMany,
      variationUpdate,
      draftUpsert,
      draftDelete,
      notify,
      flashItemFindFirst,
    };
  }
  const OWN = {
    id: 'prod-a',
    name: 'Mật ong',
    description: 'x',
    shortDesc: null,
    images: [],
    thumbnail: null,
    basePrice: 200_000,
    salePrice: null,
    approvalStatus: 'APPROVED',
    fulfilment: 'MERCHANT',
    editDraft: null,
    variations: [{ id: 'v-a' }],
  };
  const DRAFT = { id: 'd1', name: 'Mật ong rừng', description: 'x', shortDesc: null, images: [], thumbnail: null };

  describe('W418b: món có suất Giờ vàng đang mở hoặc sắp mở không đổi giá được', () => {
    const FLASH = { id: 'fi1', flashSale: { title: 'Giờ vàng 12h' } };
    it('đổi giá gốc → 400, không ghi gì', async () => {
      const { svc, variationUpdate, productUpdate } = buildEdit(OWN, PANCAKE_ROW, undefined, FLASH);
      await expect(svc.updateProduct('u1', 'prod-a', { basePrice: 300_000 })).rejects.toThrow('Giờ vàng');
      expect(variationUpdate).not.toHaveBeenCalled();
      expect(productUpdate).not.toHaveBeenCalled();
    });
    it('đổi giá khuyến mãi → 400', async () => {
      const { svc } = buildEdit(OWN, PANCAKE_ROW, undefined, FLASH);
      await expect(svc.updateProduct('u1', 'prod-a', { salePrice: 150_000 })).rejects.toThrow('Giờ vàng');
    });
    it('gửi lại đúng giá cũ → không tính là đổi giá, không bị chặn', async () => {
      const { svc, variationUpdate } = buildEdit(OWN, PANCAKE_ROW, undefined, FLASH);
      await svc.updateProduct('u1', 'prod-a', { basePrice: 200_000, stock: 3 });
      expect(variationUpdate).toHaveBeenCalledTimes(1);
    });
    it('đổi tồn kho hoặc tên khi có suất Giờ vàng → vẫn được', async () => {
      const { svc } = buildEdit(OWN, PANCAKE_ROW, undefined, FLASH);
      await expect(svc.updateProduct('u1', 'prod-a', { stock: 9, name: 'Mật ong rừng' })).resolves.toBeDefined();
    });
    it('truy vấn bỏ qua đợt đã tắt', async () => {
      const { svc, flashItemFindFirst } = buildEdit(OWN);
      await svc.updateProduct('u1', 'prod-a', { basePrice: 180_000 });
      expect(flashItemFindFirst.mock.calls[0]![0].where.flashSale.isActive).toBe(true);
    });
    it('không có suất mở hoặc sắp mở → đổi giá bình thường, và truy vấn chỉ tính đợt chưa kết thúc', async () => {
      const { svc, flashItemFindFirst } = buildEdit(OWN);
      await svc.updateProduct('u1', 'prod-a', { basePrice: 180_000 });
      const where = flashItemFindFirst.mock.calls[0]![0].where;
      expect(where.variation).toEqual({ productId: 'prod-a' });
      expect(where.flashSale.endAt.gt).toBeInstanceOf(Date);
    });
  });

  describe('R-182: ảnh ghi thẳng vào sản phẩm thì danh sách ảnh được đổi cỡ bị đánh dấu cũ', () => {
    const NEW_IMG = ['https://res.cloudinary.com/x/new.jpg'];
    it('sản phẩm bị từ chối, đối tác đổi ảnh (ghi thẳng vào sản phẩm) → đánh dấu', async () => {
      const stale = { markStale: jest.fn() };
      const { svc, productUpdate } = buildEdit({ ...OWN, approvalStatus: 'REJECTED', rejectReason: 'Ảnh mờ' }, PANCAKE_ROW, stale);
      await svc.updateProduct('u1', 'prod-a', { images: NEW_IMG });
      expect(productUpdate.mock.calls[0]![0].data.images).toEqual(NEW_IMG);
      expect(stale.markStale).toHaveBeenCalledTimes(1);
    });
    it('sản phẩm bị từ chối, chỉ đổi tên (ảnh y nguyên) → không đánh dấu', async () => {
      const stale = { markStale: jest.fn() };
      const { svc } = buildEdit({ ...OWN, approvalStatus: 'REJECTED', rejectReason: 'x' }, PANCAKE_ROW, stale);
      await svc.updateProduct('u1', 'prod-a', { name: 'Mật ong rừng' });
      expect(stale.markStale).not.toHaveBeenCalled();
    });
    it('sản phẩm đang bán, ảnh mới vào bản chờ duyệt (chưa vào sản phẩm) → không đánh dấu', async () => {
      const stale = { markStale: jest.fn() };
      const { svc } = buildEdit(OWN, PANCAKE_ROW, stale);
      await svc.updateProduct('u1', 'prod-a', { images: NEW_IMG });
      expect(stale.markStale).not.toHaveBeenCalled();
    });
  });

  it('đổi giá/tồn có hiệu lực ngay, không phải duyệt lại; bộ lọc "Đang ưu đãi" đọc lại ngay (w25-01), lần sửa bị từ chối thì không', async () => {
    const { svc, productUpdate, variationUpdate, draftUpsert } = buildEdit(OWN);
    const epoch = cardPriceEpoch();
    await expect(svc.updateProduct('u1', 'prod-a', { salePrice: 250_000 })).rejects.toThrow('Giá khuyến mãi phải thấp hơn giá gốc');
    expect(cardPriceEpoch()).toBe(epoch);
    await svc.updateProduct('u1', 'prod-a', { basePrice: 180_000, stock: 5 });
    expect(cardPriceEpoch()).toBe(epoch + 1);
    expect(productUpdate.mock.calls[0][0].data.approvalStatus).toBeUndefined();
    expect(draftUpsert).not.toHaveBeenCalled();
    expect(variationUpdate).toHaveBeenCalledWith({
      where: { id: 'v-a' },
      data: { retailPrice: 180_000, salePrice: null, stock: 5 },
    });
  });

  describe('W24: giá khuyến mãi phải thấp hơn giá gốc khi sửa', () => {
    it('đối tác gửi giá khuyến mãi bằng hoặc cao hơn giá gốc → 400, không ghi gì', async () => {
      for (const salePrice of [200_000, 250_000]) {
        const { svc, productUpdate } = buildEdit(OWN);
        await expect(svc.updateProduct('u1', 'prod-a', { salePrice })).rejects.toThrow('Giá khuyến mãi phải thấp hơn giá gốc');
        expect(productUpdate).not.toHaveBeenCalled();
      }
    });

    it('gửi giá khuyến mãi thấp hơn giá gốc → lưu', async () => {
      const { svc, productUpdate } = buildEdit(OWN);
      await svc.updateProduct('u1', 'prod-a', { salePrice: 150_000 });
      expect(productUpdate.mock.calls[0]![0].data).toMatchObject({ basePrice: 200_000, salePrice: 150_000 });
    });

    it('hạ giá gốc xuống bằng hoặc dưới giá khuyến mãi đã lưu (không gửi lại giá khuyến mãi) → 400, không để giá khuyến mãi bằng giá gốc', async () => {
      for (const basePrice of [150_000, 120_000]) {
        const { svc, productUpdate } = buildEdit({ ...OWN, salePrice: 150_000 });
        await expect(svc.updateProduct('u1', 'prod-a', { basePrice })).rejects.toThrow('Giá khuyến mãi phải thấp hơn giá gốc');
        expect(productUpdate).not.toHaveBeenCalled();
      }
    });

    it('đặt giá gốc cao hơn giá khuyến mãi đã lưu → lưu, giá khuyến mãi giữ nguyên', async () => {
      const { svc, productUpdate } = buildEdit({ ...OWN, salePrice: 150_000 });
      await svc.updateProduct('u1', 'prod-a', { basePrice: 180_000 });
      expect(productUpdate.mock.calls[0]![0].data).toMatchObject({ basePrice: 180_000, salePrice: 150_000 });
    });

    it('giá khuyến mãi đã lưu bằng giá gốc từ trước: sửa tên vẫn lưu (không bắt đối tác sửa giá)', async () => {
      const { svc, draftUpsert } = buildEdit({ ...OWN, salePrice: 200_000 });
      await svc.updateProduct('u1', 'prod-a', { name: 'Mật ong rừng U Minh' });
      expect(draftUpsert).toHaveBeenCalled();
    });

    it('giá khuyến mãi đã lưu cao hơn giá gốc: vẫn chặn như trước', async () => {
      const { svc } = buildEdit({ ...OWN, salePrice: 250_000 });
      await expect(svc.updateProduct('u1', 'prod-a', { name: 'Mật ong rừng U Minh' })).rejects.toThrow('Giá khuyến mãi phải thấp hơn giá gốc');
    });
  });

  describe('R3-MERCHANT-4: sửa nội dung sản phẩm đang bán không gỡ nó khỏi trang bán', () => {
    it('đổi tên → lưu bản sửa chờ duyệt, tên/mô tả/ảnh đang bán và trạng thái APPROVED giữ nguyên', async () => {
      const { svc, productUpdate, draftUpsert } = buildEdit(OWN);
      await svc.updateProduct('u1', 'prod-a', { name: 'Mật ong rừng U Minh' });
      expect(draftUpsert).toHaveBeenCalledWith({
        where: { productId: 'prod-a' },
        create: { productId: 'prod-a', name: 'Mật ong rừng U Minh', description: 'x', shortDesc: null, images: [], thumbnail: null },
        update: { name: 'Mật ong rừng U Minh', description: 'x', shortDesc: null, images: [], thumbnail: null },
      });
      const data = productUpdate.mock.calls[0]?.[0].data ?? {};
      expect(data.approvalStatus).toBeUndefined();
      expect(data.name).toBeUndefined();
      expect(data.description).toBeUndefined();
      expect(data.images).toBeUndefined();
    });

    it('báo admin một lần có bản sửa mới; đối tác sửa tiếp khi bản trước còn chờ thì gộp vào bản chờ, không báo lại', async () => {
      const first = buildEdit(OWN);
      await first.svc.updateProduct('u1', 'prod-a', { name: 'Mật ong rừng' });
      expect(first.notify).toHaveBeenCalledWith('admin-1', 'OPS_MERCHANT_PRODUCT_EDIT_PENDING', expect.objectContaining({ product_name: 'Mật ong rừng' }));

      const again = buildEdit({ ...OWN, editDraft: DRAFT });
      await again.svc.updateProduct('u1', 'prod-a', { description: 'Mật ong U Minh nguyên chất' });
      expect(again.draftUpsert.mock.calls[0]![0].update).toEqual({
        name: 'Mật ong rừng',
        description: 'Mật ong U Minh nguyên chất',
        shortDesc: null,
        images: [],
        thumbnail: null,
      });
      expect(again.notify).not.toHaveBeenCalled();
    });

    it('sửa về đúng nội dung đang bán → bỏ bản chờ, không còn gì để duyệt', async () => {
      const { svc, draftUpsert, draftDelete } = buildEdit({ ...OWN, editDraft: DRAFT });
      await svc.updateProduct('u1', 'prod-a', { name: 'Mật ong' });
      expect(draftUpsert).not.toHaveBeenCalled();
      expect(draftDelete).toHaveBeenCalledWith({ where: { productId: 'prod-a' } });
    });

    it('lưu lại đúng nội dung (không đổi gì) → không tạo bản sửa, không báo admin', async () => {
      const { svc, draftUpsert, notify } = buildEdit(OWN);
      await svc.updateProduct('u1', 'prod-a', { name: 'Mật ong', description: 'x' });
      expect(draftUpsert).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
    });

    it('đổi cả giá lẫn tên cùng lúc: giá có hiệu lực ngay, tên chờ duyệt', async () => {
      const { svc, productUpdate, variationUpdate, draftUpsert } = buildEdit(OWN);
      await svc.updateProduct('u1', 'prod-a', { name: 'Mật ong rừng', basePrice: 190_000 });
      expect(productUpdate.mock.calls[0]![0].data).toMatchObject({ basePrice: 190_000 });
      expect(productUpdate.mock.calls[0]![0].data.name).toBeUndefined();
      expect(variationUpdate.mock.calls[0]![0].data).toMatchObject({ retailPrice: 190_000 });
      expect(draftUpsert).toHaveBeenCalledTimes(1);
    });

    it('sản phẩm "Tubu giao hộ" đã liên kết: sửa mô tả không về chờ duyệt, nên mã Pancake vẫn bán', async () => {
      const { svc, productUpdate, draftUpsert } = buildEdit({ ...OWN, fulfilment: 'TUBU', pancakeLinkCode: 'PK-1' });
      await svc.updateProduct('u1', 'prod-a', { shortDesc: 'Sửa lỗi chính tả' });
      expect(draftUpsert).toHaveBeenCalledTimes(1);
      expect(productUpdate.mock.calls[0]?.[0].data.approvalStatus).toBeUndefined();
    });

    it('sản phẩm chưa được duyệt (chờ duyệt): sửa thẳng vào sản phẩm, không có bản sửa riêng và không báo lại', async () => {
      const { svc, productUpdate, draftUpsert, notify } = buildEdit({ ...OWN, approvalStatus: 'PENDING_REVIEW' });
      await svc.updateProduct('u1', 'prod-a', { name: 'Mật ong rừng' });
      expect(draftUpsert).not.toHaveBeenCalled();
      expect(productUpdate.mock.calls[0]![0].data).toMatchObject({ name: 'Mật ong rừng' });
      expect(productUpdate.mock.calls[0]![0].data.approvalStatus).toBeUndefined();
      expect(notify).not.toHaveBeenCalled();
    });

    it('sản phẩm bị từ chối: sửa xong về chờ duyệt (chưa từng bán nên không có gì phải giữ)', async () => {
      const { svc, productUpdate, draftUpsert, notify } = buildEdit({ ...OWN, approvalStatus: 'REJECTED', rejectReason: 'Ảnh mờ' });
      await svc.updateProduct('u1', 'prod-a', { name: 'Mật ong rừng' });
      expect(draftUpsert).not.toHaveBeenCalled();
      expect(productUpdate.mock.calls[0]![0].data).toMatchObject({ name: 'Mật ong rừng', approvalStatus: 'PENDING_REVIEW', rejectReason: null });
      expect(notify).toHaveBeenCalledWith('admin-1', 'OPS_MERCHANT_PRODUCT_PENDING', expect.objectContaining({ product_name: 'Mật ong rừng' }));
    });

    it('mở bán lại sản phẩm đã gỡ liên kết: về chờ duyệt, bản sửa đang chờ được gộp vào sản phẩm', async () => {
      const { svc, productUpdate, draftDelete } = buildEdit({
        ...OWN,
        fulfilment: 'MERCHANT',
        pancakeLinkCode: 'PK-1',
        isActive: false,
        editDraft: DRAFT,
      });
      await svc.updateProduct('u1', 'prod-a', { isActive: true });
      expect(productUpdate.mock.calls[0]![0].data).toMatchObject({ name: 'Mật ong rừng', approvalStatus: 'PENDING_REVIEW', isActive: true });
      expect(draftDelete).toHaveBeenCalledWith({ where: { productId: 'prod-a' } });
    });

    it('đối tác xem lại: danh sách sản phẩm kèm bản sửa đang chờ (pendingEdit) bên cạnh nội dung đang bán', async () => {
      const submitted = new Date('2026-10-14T03:00:00Z');
      const findMany = jest.fn().mockResolvedValue([{ ...OWN, variations: [], editDraft: { ...DRAFT, updatedAt: submitted } }]);
      const p = {
        user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', role: 'DEALER' }) },
        storefront: { findFirst: jest.fn().mockResolvedValue(MERCHANT_STORE) },
        product: { count: jest.fn().mockResolvedValue(1), findMany },
        storefrontItem: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
        orderItem: { groupBy: jest.fn().mockResolvedValue([]) },
      };
      const res = await new MerchantService(p as unknown as PrismaService, orderStatus).listMyProducts('u1');
      const row = res.ownProducts[0] as unknown as Record<string, unknown>;
      expect(row.name).toBe('Mật ong');
      expect(row.pendingEdit).toEqual({ name: 'Mật ong rừng', description: 'x', shortDesc: null, images: [], thumbnail: null, submittedAt: submitted });
      expect(row).not.toHaveProperty('editDraft');
    });
  });

  describe('R4-PARTNER-6: sản phẩm đã gỡ liên kết đổi được mã Pancake hoặc chuyển sang tự giao', () => {
    const UNLINKED = {
      ...OWN,
      fulfilment: 'MERCHANT',
      pancakeLinkCode: 'PK-OLD',
      isActive: false,
      variations: [{ id: 'v-a' }],
    };

    it('bỏ mã (null) → chuyển hẳn sang tự giao: xoá mã, vẫn APPROVED, không báo admin, không cần duyệt lại', async () => {
      const { svc, productUpdate, productUpdateMany, notify } = buildEdit(UNLINKED);
      await svc.updateProduct('u1', 'prod-a', { pancakeCode: null });
      expect(productUpdateMany).toHaveBeenCalledWith({
        where: { id: 'prod-a', fulfilment: { not: 'TUBU' }, pancakeLinkCode: 'PK-OLD' },
        data: { pancakeLinkCode: null },
      });
      expect(productUpdate.mock.calls[0]![0].data.approvalStatus).toBeUndefined();
      expect(notify).not.toHaveBeenCalled();
    });

    it('chuỗi rỗng cũng là bỏ mã; bỏ mã cùng lúc với sửa giá và tồn kho thì sửa được ngay (không còn "chờ liên kết")', async () => {
      const { svc, productUpdate, productUpdateMany, variationUpdate } = buildEdit(UNLINKED);
      await svc.updateProduct('u1', 'prod-a', { pancakeCode: '  ', basePrice: 90_000, stock: 5 });
      expect(productUpdateMany.mock.calls[0]![0].data).toEqual({ pancakeLinkCode: null });
      expect(productUpdate.mock.calls[0]![0].data).toMatchObject({ basePrice: 90_000 });
      expect(variationUpdate).toHaveBeenCalledWith({ where: { id: 'v-a' }, data: { retailPrice: 90_000, salePrice: null, stock: 5 } });
    });

    describe('WEB-1: giá khuyến mãi Pancake mang theo không còn sống sót khi đối tác tự đặt giá', () => {
      const CARRIED = { ...UNLINKED, basePrice: 150_000, salePrice: 129_000 };

      it('bỏ mã kèm giá mới: giá khuyến mãi cũ bị xoá, giá khách trả (biến thể và sản phẩm) bằng giá đối tác nhập', async () => {
        const { svc, productUpdate, variationUpdate } = buildEdit(CARRIED);
        await svc.updateProduct('u1', 'prod-a', { pancakeCode: null, basePrice: 140_000 });
        expect(productUpdate.mock.calls[0]![0].data).toMatchObject({ basePrice: 140_000, salePrice: null });
        expect(variationUpdate).toHaveBeenCalledWith({ where: { id: 'v-a' }, data: { retailPrice: 140_000, salePrice: null } });
      });

      it('bỏ mã kèm giá thấp hơn giá khuyến mãi cũ: không còn 400, giá mới là giá bán', async () => {
        const { svc, productUpdate, variationUpdate } = buildEdit(CARRIED);
        await svc.updateProduct('u1', 'prod-a', { pancakeCode: null, basePrice: 100_000 });
        expect(productUpdate.mock.calls[0]![0].data).toMatchObject({ basePrice: 100_000, salePrice: null });
        expect(variationUpdate.mock.calls[0]![0].data).toMatchObject({ retailPrice: 100_000, salePrice: null });
      });

      it('bỏ mã không gửi giá: giữ nguyên cả hai giá như lúc gỡ liên kết (giá khách trả vẫn khớp danh sách)', async () => {
        const { svc, productUpdate, variationUpdate } = buildEdit(CARRIED);
        await svc.updateProduct('u1', 'prod-a', { pancakeCode: null });
        expect(productUpdate.mock.calls[0]![0].data).toMatchObject({ basePrice: 150_000, salePrice: 129_000 });
        expect(variationUpdate.mock.calls[0]![0].data).toMatchObject({ retailPrice: 150_000, salePrice: 129_000 });
      });

      it('bỏ mã và gửi cả giá khuyến mãi: dùng đúng giá đối tác gửi, vẫn kiểm sale <= base', async () => {
        const ok = buildEdit(CARRIED);
        await ok.svc.updateProduct('u1', 'prod-a', { pancakeCode: null, basePrice: 140_000, salePrice: 120_000 });
        expect(ok.productUpdate.mock.calls[0]![0].data).toMatchObject({ basePrice: 140_000, salePrice: 120_000 });
        const bad = buildEdit(CARRIED);
        await expect(bad.svc.updateProduct('u1', 'prod-a', { pancakeCode: null, basePrice: 100_000, salePrice: 120_000 })).rejects.toThrow(
          'Giá khuyến mãi phải thấp hơn giá gốc',
        );
      });

      it('sản phẩm còn liên kết/chờ liên kết vẫn không sửa được giá (400 "Tubu giao hộ" giữ nguyên)', async () => {
        const { svc, productUpdate } = buildEdit(CARRIED);
        await expect(svc.updateProduct('u1', 'prod-a', { basePrice: 100_000 })).rejects.toThrow('theo kho Tubu');
        expect(productUpdate).not.toHaveBeenCalled();
      });
    });

    it('chưa bỏ mã thì vẫn không sửa được giá/tồn kho (400 như trước)', async () => {
      const { svc, productUpdate } = buildEdit(UNLINKED);
      await expect(svc.updateProduct('u1', 'prod-a', { stock: 5 })).rejects.toThrow('theo kho Tubu');
      expect(productUpdate).not.toHaveBeenCalled();
    });

    it('đổi sang mã khác còn liên kết được → ghi mã mới, về chờ duyệt, báo admin "Tubu giao hộ"', async () => {
      const { svc, productUpdate, productUpdateMany, notify, variationFindFirst } = buildEdit(
        { ...UNLINKED, isActive: true },
        { ...PANCAKE_ROW, pancakeId: 'PK-NEW' },
      );
      await svc.updateProduct('u1', 'prod-a', { pancakeCode: ' PK-NEW ' });
      expect(variationFindFirst).toHaveBeenCalled();
      expect(productUpdateMany.mock.calls[0]![0].data).toEqual({ pancakeLinkCode: 'PK-NEW' });
      expect(productUpdate.mock.calls[0]![0].data).toMatchObject({ approvalStatus: 'PENDING_REVIEW', rejectReason: null });
      expect(notify).toHaveBeenCalledWith('admin-1', 'OPS_MERCHANT_PRODUCT_PENDING', expect.objectContaining({ mode: 'Tubu giao hộ' }));
    });

    it('sản phẩm đã bị admin gỡ liên kết (isActive=false) xin mã khác → mở bán lại cùng lúc, nếu không duyệt xong vẫn ẩn và SKU không bán ở đâu', async () => {
      const { svc, productUpdate } = buildEdit(UNLINKED, { ...PANCAKE_ROW, pancakeId: 'PK-NEW' });
      await svc.updateProduct('u1', 'prod-a', { pancakeCode: 'PK-NEW' });
      expect(productUpdate.mock.calls[0]![0].data).toMatchObject({ approvalStatus: 'PENDING_REVIEW', isActive: true, approvedAt: expect.any(Date) });
    });

    it('sản phẩm bị từ chối rồi ngừng bán xin mã khác → cũng mở bán lại cùng lúc xin mã', async () => {
      const { svc, productUpdate } = buildEdit({ ...UNLINKED, approvalStatus: 'REJECTED', rejectReason: 'Mã đã có chủ' }, { ...PANCAKE_ROW, pancakeId: 'PK-NEW' });
      await svc.updateProduct('u1', 'prod-a', { pancakeCode: 'PK-NEW' });
      expect(productUpdate.mock.calls[0]![0].data).toMatchObject({ approvalStatus: 'PENDING_REVIEW', isActive: true });
    });

    it('R5-PARTNER-2: đổi sang mã khác → giá bán lấy theo biến thể Pancake của mã mới (như lúc đăng), cả sản phẩm lẫn biến thể chờ liên kết', async () => {
      const { svc, productUpdate, variationUpdate } = buildEdit(
        { ...UNLINKED, isActive: true, basePrice: 120_000, salePrice: 99_000 },
        { ...PANCAKE_ROW, pancakeId: 'PK-NEW', retailPrice: 70_000, salePrice: null },
      );
      await svc.updateProduct('u1', 'prod-a', { pancakeCode: 'PK-NEW' });
      expect(productUpdate.mock.calls[0]![0].data).toMatchObject({ basePrice: 70_000, salePrice: null });
      expect(variationUpdate).toHaveBeenCalledWith({ where: { id: 'v-a' }, data: { retailPrice: 70_000, salePrice: null } });
    });

    it('R5-PARTNER-2: mã mới có giá khuyến mãi của Pancake → giữ cả giá gốc lẫn giá khuyến mãi theo Pancake, không bị chặn bởi giá cũ', async () => {
      const { svc, productUpdate } = buildEdit(
        { ...UNLINKED, isActive: true, basePrice: 50_000, salePrice: null },
        { ...PANCAKE_ROW, pancakeId: 'PK-NEW', retailPrice: 150_000, salePrice: 129_000 },
      );
      await svc.updateProduct('u1', 'prod-a', { pancakeCode: 'PK-NEW' });
      expect(productUpdate.mock.calls[0]![0].data).toMatchObject({ basePrice: 150_000, salePrice: 129_000 });
    });

    it('R5-PARTNER-2: bỏ mã (tự giao) hoặc gửi lại đúng mã đang có thì không đụng tới giá', async () => {
      const dropped = buildEdit({ ...UNLINKED, basePrice: 120_000, salePrice: 99_000 });
      await dropped.svc.updateProduct('u1', 'prod-a', { pancakeCode: null });
      expect(dropped.productUpdate.mock.calls[0]![0].data).toMatchObject({ basePrice: 120_000, salePrice: 99_000 });
      const same = buildEdit({ ...UNLINKED, basePrice: 120_000, salePrice: 99_000 }, { ...PANCAKE_ROW, retailPrice: 70_000, salePrice: null });
      await same.svc.updateProduct('u1', 'prod-a', { pancakeCode: 'PK-OLD' });
      expect(same.productUpdate.mock.calls[0]![0].data).toMatchObject({ basePrice: 120_000, salePrice: 99_000 });
    });

    it('vừa ngừng bán vừa xin mã Pancake mới là yêu cầu mâu thuẫn → 400, không ghi gì', async () => {
      const { svc, productUpdate, productUpdateMany } = buildEdit(UNLINKED, { ...PANCAKE_ROW, pancakeId: 'PK-NEW' });
      await expect(svc.updateProduct('u1', 'prod-a', { pancakeCode: 'PK-NEW', isActive: false })).rejects.toThrow('vừa ngừng bán vừa xin mã Pancake mới');
      expect(productUpdateMany).not.toHaveBeenCalled();
      expect(productUpdate).not.toHaveBeenCalled();
    });

    it('bỏ mã (tự giao) không tự mở bán: trạng thái bán do đối tác chọn', async () => {
      const { svc, productUpdate } = buildEdit(UNLINKED);
      await svc.updateProduct('u1', 'prod-a', { pancakeCode: null });
      expect(productUpdate.mock.calls[0]![0].data.isActive).toBeUndefined();
    });

    it('mã mới không có trong danh mục hoặc đã có chủ → 400, không ghi gì', async () => {
      const { svc, productUpdate, productUpdateMany, notify } = buildEdit(UNLINKED, null);
      await expect(svc.updateProduct('u1', 'prod-a', { pancakeCode: 'PK-XX' })).rejects.toThrow('Mã biến thể Pancake không có trong danh mục');
      expect(productUpdate).not.toHaveBeenCalled();
      expect(productUpdateMany).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
    });

    it('đổi mã cùng lúc với sửa giá/tồn kho → 400 (sản phẩm đang chờ liên kết lấy giá và tồn theo Pancake)', async () => {
      const { svc, productUpdate } = buildEdit(UNLINKED);
      await expect(svc.updateProduct('u1', 'prod-a', { pancakeCode: 'PK-NEW', basePrice: 90_000 })).rejects.toThrow('theo kho Tubu');
      expect(productUpdate).not.toHaveBeenCalled();
    });

    it('gửi lại đúng mã đang có → không đổi gì', async () => {
      const { svc, productUpdate, productUpdateMany, notify } = buildEdit(UNLINKED);
      await svc.updateProduct('u1', 'prod-a', { pancakeCode: 'PK-OLD' });
      expect(productUpdateMany).not.toHaveBeenCalled();
      expect(productUpdate.mock.calls[0]![0].data.approvalStatus).toBeUndefined();
      expect(notify).not.toHaveBeenCalled();
    });

    it('sản phẩm bị từ chối vì mã đã có chủ: nhập mã khác → về chờ duyệt, xoá lý do từ chối cũ', async () => {
      const { svc, productUpdate, productUpdateMany } = buildEdit({ ...UNLINKED, approvalStatus: 'REJECTED', rejectReason: 'Mã đã liên kết cho sản phẩm khác', isActive: true }, { ...PANCAKE_ROW, pancakeId: 'PK-NEW' });
      await svc.updateProduct('u1', 'prod-a', { pancakeCode: 'PK-NEW' });
      expect(productUpdateMany.mock.calls[0]![0].data).toEqual({ pancakeLinkCode: 'PK-NEW' });
      expect(productUpdate.mock.calls[0]![0].data).toMatchObject({ approvalStatus: 'PENDING_REVIEW', rejectReason: null });
    });

    it('sản phẩm bị từ chối: bỏ mã chuyển sang tự giao → gửi duyệt lại kiểu "Đối tác tự giao"', async () => {
      const { svc, productUpdate, productUpdateMany, notify } = buildEdit({ ...UNLINKED, approvalStatus: 'REJECTED', rejectReason: 'Mã đã liên kết cho sản phẩm khác', isActive: true });
      await svc.updateProduct('u1', 'prod-a', { pancakeCode: null });
      expect(productUpdateMany.mock.calls[0]![0].data).toEqual({ pancakeLinkCode: null });
      expect(productUpdate.mock.calls[0]![0].data).toMatchObject({ approvalStatus: 'PENDING_REVIEW', rejectReason: null });
      expect(notify).toHaveBeenCalledWith('admin-1', 'OPS_MERCHANT_PRODUCT_PENDING', expect.objectContaining({ mode: 'Đối tác tự giao' }));
    });

    it('sản phẩm Tubu giao hộ đang liên kết: không đổi/bỏ mã được, phải ngừng bán để gỡ liên kết trước', async () => {
      const { svc, productUpdate } = buildEdit({ ...OWN, fulfilment: 'TUBU', pancakeLinkCode: 'PK-1' });
      await expect(svc.updateProduct('u1', 'prod-a', { pancakeCode: null })).rejects.toThrow('đang được Tubu giao hộ');
      await expect(svc.updateProduct('u1', 'prod-a', { pancakeCode: 'PK-2' })).rejects.toThrow('đang được Tubu giao hộ');
      expect(productUpdate).not.toHaveBeenCalled();
    });

    it('sản phẩm tự giao chưa có mã: không đổi sang Tubu giao hộ bằng cách thêm mã (đã có đơn/biến thể gắn với hàng của gian hàng)', async () => {
      const { svc, productUpdate, productUpdateMany } = buildEdit(OWN);
      await expect(svc.updateProduct('u1', 'prod-a', { pancakeCode: 'PK-9' })).rejects.toThrow('Sản phẩm tự giao không đổi sang Tubu giao hộ');
      expect(productUpdate).not.toHaveBeenCalled();
      await svc.updateProduct('u1', 'prod-a', { pancakeCode: null, basePrice: 180_000 });
      expect(productUpdateMany).not.toHaveBeenCalled();
    });

    it('admin duyệt (liên kết) cùng lúc: đổi mã có điều kiện trượt → 409, không ghi đè mã lên sản phẩm đã nhận biến thể', async () => {
      const { svc, productUpdate, productUpdateMany } = buildEdit(UNLINKED);
      productUpdateMany.mockResolvedValue({ count: 0 });
      await expect(svc.updateProduct('u1', 'prod-a', { pancakeCode: null })).rejects.toThrow(ConflictException);
      expect(productUpdate).not.toHaveBeenCalled();
    });
  });

  describe('R5-PARTNER-1: bản sửa không ghi lên sản phẩm vừa được duyệt/đổi trạng thái giữa lúc đọc và lúc ghi', () => {
    const p2025 = () => new Prisma.PrismaClientKnownRequestError('Record to update not found.', { code: 'P2025', clientVersion: 'test' });

    it('ghi sản phẩm có điều kiện theo trạng thái duyệt đã đọc, để admin duyệt chen giữa thì lần ghi trượt', async () => {
      const { svc, productUpdate } = buildEdit({ ...OWN, approvalStatus: 'PENDING_REVIEW' });
      await svc.updateProduct('u1', 'prod-a', { name: 'Tên mới' });
      expect(productUpdate.mock.calls[0]![0].where).toEqual({ id: 'prod-a', approvalStatus: 'PENDING_REVIEW' });
    });

    it('trượt (sản phẩm vừa được duyệt) → 409 tải lại rồi sửa lại, không báo admin', async () => {
      const { svc, productUpdate, notify } = buildEdit({ ...OWN, approvalStatus: 'PENDING_REVIEW' });
      productUpdate.mockRejectedValue(p2025());
      await expect(svc.updateProduct('u1', 'prod-a', { name: 'Tên mới' })).rejects.toThrow(ConflictException);
      expect(notify).not.toHaveBeenCalled();
    });

    it('lỗi khác của DB vẫn nổi lên nguyên dạng, không bị đổi thành 409', async () => {
      const { svc, productUpdate } = buildEdit({ ...OWN, approvalStatus: 'PENDING_REVIEW' });
      productUpdate.mockRejectedValue(new Error('connection reset'));
      await expect(svc.updateProduct('u1', 'prod-a', { name: 'Tên mới' })).rejects.toThrow('connection reset');
    });
  });

  it('sản phẩm Tubu giao hộ: không sửa giá/tồn ở đây', async () => {
    const { svc } = buildEdit({ ...OWN, fulfilment: 'TUBU' });
    await expect(svc.updateProduct('u1', 'prod-a', { stock: 3 })).rejects.toThrow('theo kho Tubu');
  });

  it('ngừng bán: tắt sản phẩm và biến thể, không xoá', async () => {
    const { svc, productUpdate, variationUpdate } = buildEdit(OWN);
    await svc.stopSellingProduct('u1', 'prod-a');
    expect(productUpdate.mock.calls[0][0].data.isActive).toBe(false);
    expect(variationUpdate.mock.calls[0][0].data.isActive).toBe(false);
  });
});

describe('thumbnail sản phẩm đối tác: đường dẫn chỉ cho sản phẩm từng công khai (D3)', () => {
  const DATA = `data:image/png;base64,${Buffer.alloc(300, 1).toString('base64')}`;
  const OTHER = `data:image/png;base64,${'AAAA'.repeat(20)}`;
  const SVG = 'data:image/svg+xml;base64,PHN2Zy8+';

  it('đăng với ảnh đầu base64: sản phẩm chưa từng được duyệt giữ thumbnail là data URL (màn duyệt của admin cần ảnh thật, endpoint ảnh chưa phát), cột images giữ bản gốc', async () => {
    const { svc, prisma, productCreate } = build();
    (prisma.product as unknown as { update: jest.Mock }).update = jest.fn().mockResolvedValue({});
    const out = await svc.createProduct('u1', { ...BASE, images: [DATA, OTHER] });
    expect(productCreate.mock.calls[0]![0].data.images).toEqual([DATA, OTHER]);
    expect(productCreate.mock.calls[0]![0].data.thumbnail).toBe(DATA);
    expect((prisma.product as unknown as { update: jest.Mock }).update).not.toHaveBeenCalled();
    expect(out.thumbnail).toBe(DATA);
  });

  it('đăng với ảnh https hoặc không ảnh: thumbnail như cũ, không ghi thêm', async () => {
    const a = build();
    (a.prisma.product as unknown as { update: jest.Mock }).update = jest.fn();
    const out = await a.svc.createProduct('u1', { ...BASE, images: ['https://res.cloudinary.com/x/a.jpg'] });
    expect(out.thumbnail).toBe('https://res.cloudinary.com/x/a.jpg');
    expect((a.prisma.product as unknown as { update: jest.Mock }).update).not.toHaveBeenCalled();
    const b = build();
    expect((await b.svc.createProduct('u1', BASE)).thumbnail).toBeNull();
  });

  it('thumbnail gửi riêng khác ảnh đầu: giữ nguyên', async () => {
    const { svc, productCreate } = build();
    await svc.createProduct('u1', { ...BASE, images: [DATA], thumbnail: OTHER });
    expect(productCreate.mock.calls[0]![0].data.thumbnail).toBe(OTHER);
  });

  const editHarness = (prodExtra: Record<string, unknown>) => {
    const productUpdate = jest.fn().mockResolvedValue({});
    const prod = { id: 'prod-a', name: 'Mật ong', description: 'x', shortDesc: null, images: [DATA], thumbnail: DATA, basePrice: 200_000, salePrice: null, approvalStatus: 'REJECTED', fulfilment: 'MERCHANT', editDraft: null, pancakeLinkCode: null, approvedAt: null, variations: [{ id: 'v-a' }], ...prodExtra };
    const p = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', role: 'DEALER' }), findMany: jest.fn().mockResolvedValue([]) },
      storefront: { findFirst: jest.fn().mockResolvedValue(MERCHANT_STORE) },
      product: { findFirst: jest.fn().mockResolvedValue(prod), update: productUpdate, findUniqueOrThrow: jest.fn().mockResolvedValue({ ...prod, editDraft: null }) },
      productEditDraft: { upsert: jest.fn(), deleteMany: jest.fn() },
      variation: { update: jest.fn().mockResolvedValue({}) },
      $queryRaw: jest.fn().mockResolvedValue([{ type: 'MERCHANT', isPartner: true, isBlocked: false }]),
      $transaction: jest.fn(),
    };
    p.$transaction.mockImplementation((cb: (tx: unknown) => unknown) => cb(p));
    return { svc: new MerchantService(p as unknown as PrismaService, orderStatus, { notify: jest.fn() } as never), productUpdate };
  };
  const REF_A = /^\/public-image\/product\/prod-a\/0\?v=[0-9a-f]{16}$/;

  it('sửa sản phẩm bị từ chối chưa từng được duyệt: thumbnail base64 giữ nguyên, không đổi thành đường dẫn 404', async () => {
    const { svc, productUpdate } = editHarness({});
    await svc.updateProduct('u1', 'prod-a', { images: [DATA, OTHER] });
    const data = productUpdate.mock.calls[0]![0].data;
    expect(data.images).toEqual([DATA, OTHER]);
    expect(data.thumbnail).toBe(DATA);
  });

  it('sản phẩm từng được duyệt, đang chờ duyệt lại, sửa chữ không đụng ảnh: thumbnail trùng ảnh đầu thành đường dẫn (vẫn đang phát ảnh)', async () => {
    const { svc, productUpdate } = editHarness({ approvalStatus: 'PENDING_REVIEW', approvedAt: new Date() });
    await svc.updateProduct('u1', 'prod-a', { name: 'Mật ong rừng' });
    expect(productUpdate.mock.calls[0]![0].data.thumbnail).toMatch(REF_A);
  });

  it('sản phẩm từng được duyệt nhưng đổi ảnh (approvedAt bị xoá, ảnh ngừng phát): thumbnail đường dẫn cũ trả về ảnh đầu mới dạng data URL', async () => {
    const stale = `/public-image/product/prod-a/0?v=${'a'.repeat(16)}`;
    const { svc, productUpdate } = editHarness({ approvalStatus: 'PENDING_REVIEW', approvedAt: new Date(), thumbnail: stale });
    await svc.updateProduct('u1', 'prod-a', { images: [OTHER], thumbnail: stale });
    const data = productUpdate.mock.calls[0]![0].data;
    expect(data.approvedAt).toBeNull();
    expect(data.thumbnail).toBe(OTHER);
  });

  it('ảnh đầu là SVG: thumbnail giữ nguyên dù sản phẩm từng công khai', async () => {
    const { svc, productUpdate } = editHarness({ approvalStatus: 'PENDING_REVIEW', approvedAt: new Date(), images: [SVG], thumbnail: SVG });
    await svc.updateProduct('u1', 'prod-a', { name: 'Mật ong rừng' });
    expect(productUpdate.mock.calls[0]![0].data.thumbnail).toBe(SVG);
  });
});
