import { ConflictException, NotFoundException } from '@nestjs/common';
import { storedFlowerOf, validateFlowerOrder } from '@tubutree/shared-types';
import { FlowerPartnerAdminService } from './flower-partner-admin.service';

const STORE = { id: 'sf1', type: 'MERCHANT', isPartner: true, title: 'La Vie Est Belle - Flower & Gift' };
const item = (slug: string, price = 500_000) => ({
  sku: `LVEB-${slug}`, slug: `lveb-${slug}`, name: `Hoa ${slug}`, basePrice: price, description: 'mô tả',
  images: [`https://cdn.lavieestbelle.vn/media/images/products/${slug}.jpg`], tags: ['sinh-nhat'], sourceUrl: `https://lavieestbelle.vn/products/${slug}`,
});

function build(opts: { store?: unknown; zonesOn?: boolean; hidden?: unknown; existing?: unknown[]; orders?: unknown[]; order?: unknown } = {}) {
  const tx = {
    product: { create: jest.fn().mockResolvedValue({}), update: jest.fn().mockResolvedValue({}) },
    variation: { findUniqueOrThrow: jest.fn().mockResolvedValue({ attributes: {} }), update: jest.fn().mockResolvedValue({}) },
  };
  const prisma = {
    storefront: { findFirst: jest.fn().mockResolvedValue('store' in opts ? opts.store : STORE) },
    product: { findMany: jest.fn().mockImplementation(async (a: { where: { slug?: unknown } }) => (a.where.slug ? [] : (opts.existing ?? []))) },
    order: { findMany: jest.fn().mockResolvedValue(opts.orders ?? []), findFirst: jest.fn().mockResolvedValue(opts.order ?? null), update: jest.fn().mockResolvedValue({}) },
    $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<void>) => fn(tx)),
  };
  const config = { get: jest.fn(async (k: string) => (k === 'zones.enabled' ? (opts.zonesOn ?? true) : (opts.hidden ?? { flower: 'sf1' }))) };
  return { svc: new FlowerPartnerAdminService(prisma as never, config as never), prisma, tx };
}

describe('FlowerPartnerAdminService.dryRun', () => {
  it('không ghi gì; trả kế hoạch tạo mới', async () => {
    const { svc, prisma, tx } = build();
    const r = await svc.dryRun([item('a'), item('b')]);
    expect(r.summary).toMatchObject({ creates: 2, halted: null });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.product.create).not.toHaveBeenCalled();
  });
  it('chưa có gian hàng hoa: 404; không phải đối tác: 409', async () => {
    await expect(build({ store: null }).svc.dryRun([item('a')])).rejects.toBeInstanceOf(NotFoundException);
    await expect(build({ store: { ...STORE, isPartner: false } }).svc.dryRun([item('a')])).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('FlowerPartnerAdminService.apply', () => {
  const expectFor = async (b: ReturnType<typeof build>, items: unknown[]) => (await b.svc.dryRun(items)).summary;

  it('chưa ẩn khỏi catalog chung (cờ tắt hoặc thiếu id): 409 và không ghi', async () => {
    for (const o of [{ zonesOn: false }, { hidden: {} }, { hidden: { flower: 'other' } }]) {
      const b = build(o);
      await expect(b.svc.apply([item('a')], await expectFor(b, [item('a')]))).rejects.toBeInstanceOf(ConflictException);
      expect(b.prisma.$transaction).not.toHaveBeenCalled();
    }
  });

  it('kế hoạch lệch bản dry-run: 409 và không ghi', async () => {
    const b = build();
    await expect(b.svc.apply([item('a')], { creates: 5 })).rejects.toBeInstanceOf(ConflictException);
    await expect(b.svc.apply([item('a')], undefined)).rejects.toBeInstanceOf(ConflictException);
    expect(b.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('tạo mới: APPROVED, MERCHANT, gắn gian hàng hoa, tồn 99, biến thể SKU LVEB-', async () => {
    const b = build();
    const items = [item('a')];
    const r = await b.svc.apply(items, await expectFor(b, items));
    expect(r.applied).toBe(true);
    const data = b.tx.product.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ storefrontId: 'sf1', approvalStatus: 'APPROVED', fulfilment: 'MERCHANT', slug: 'lveb-a', basePrice: 500_000, thumbnail: items[0]!.images[0] });
    expect(data.variations.create).toMatchObject({ sku: 'LVEB-a', stock: 99, retailPrice: 500_000, isActive: true });
  });

  it('vắng khỏi nguồn: ngừng bán + dấu lvebHold; bật lại khi quay về xoá dấu', async () => {
    const existing = Array.from({ length: 10 }, (_, i) => ({
      id: `p${i}`, slug: `lveb-s${i}`, name: `Hoa s${i}`, description: 'mô tả', basePrice: 500_000, images: [item(`s${i}`).images[0]], tags: ['sinh-nhat'], isActive: true,
      variations: [{ id: `v${i}`, sku: `LVEB-s${i}`, attributes: {} }],
    }));
    const b = build({ existing });
    const items = Array.from({ length: 9 }, (_, i) => item(`s${i}`));
    await b.svc.apply(items, await expectFor(b, items));
    expect(b.tx.product.update).toHaveBeenCalledWith({ where: { id: 'p9' }, data: { isActive: false } });
    expect(b.tx.variation.update.mock.calls[0][0].data.attributes).toEqual({ lvebHold: 'MISSING_FROM_FEED' });

    const held = build({ existing: [{ ...existing[0], isActive: false, variations: [{ id: 'v0', sku: 'LVEB-s0', attributes: { lvebHold: 'MISSING_FROM_FEED' } }] }] });
    const one = [item('s0')];
    await held.svc.apply(one, await expectFor(held, one));
    expect(held.tx.variation.update.mock.calls[0][0].data).toMatchObject({ isActive: true, attributes: {} });
  });
});

describe('attachPreDeliveryPhoto', () => {
  const flowerAddr = (photo: boolean) => {
    const r = validateFlowerOrder({ cardMessage: null, recipientName: 'Lan', recipientPhone: '0912345678', deliverySlot: '10:00-12:00', deliveryDate: '2099-01-02', photoBeforeDelivery: photo }, new Date('2099-01-01T00:00:00Z'));
    if (!r.ok) throw new Error('fx');
    return { flower: storedFlowerOf(r.value) };
  };
  const URL = 'https://cdn.example.test/p.jpg';

  it('ghi flowerPhoto khi khách xin ảnh và đơn chưa kết thúc', async () => {
    const b = build({ order: { id: 'o1', status: 'PACKED', shippingAddress: flowerAddr(true) } });
    await b.svc.attachPreDeliveryPhoto('TB1', URL, 'admin1');
    const addr = b.prisma.order.update.mock.calls[0][0].data.shippingAddress;
    expect(addr.flowerPhoto).toMatchObject({ url: URL, by: 'admin1' });
    expect(addr.flower).toBeDefined();
  });
  it('từ chối: khách không xin ảnh, đơn đã giao, không có dữ liệu hoa, url không https, đơn không thuộc gian hàng hoa', async () => {
    await expect(build({ order: { id: 'o', status: 'PACKED', shippingAddress: flowerAddr(false) } }).svc.attachPreDeliveryPhoto('T', URL, null)).rejects.toBeInstanceOf(ConflictException);
    await expect(build({ order: { id: 'o', status: 'DELIVERED', shippingAddress: flowerAddr(true) } }).svc.attachPreDeliveryPhoto('T', URL, null)).rejects.toBeInstanceOf(ConflictException);
    await expect(build({ order: { id: 'o', status: 'PACKED', shippingAddress: {} } }).svc.attachPreDeliveryPhoto('T', URL, null)).rejects.toBeInstanceOf(ConflictException);
    await expect(build({ order: { id: 'o', status: 'PACKED', shippingAddress: flowerAddr(true) } }).svc.attachPreDeliveryPhoto('T', 'http://x/a.jpg', null)).rejects.toThrow();
    await expect(build({ order: null }).svc.attachPreDeliveryPhoto('T', URL, null)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('reconciliation', () => {
  it('lọc theo gian hàng hoa + đơn đã giao + đã thu tiền; khoảng ngày theo giờ VN', async () => {
    const b = build();
    await b.svc.reconciliation('2099-01-02', '2099-01-03');
    const w = b.prisma.order.findMany.mock.calls[0][0].where;
    expect(w).toMatchObject({ fulfillerStorefrontId: 'sf1', fulfiller: 'MERCHANT', status: 'DELIVERED' });
    expect(w.deliveredAt.gte.toISOString()).toBe('2099-01-01T17:00:00.000Z');
    expect(w.deliveredAt.lt.toISOString()).toBe('2099-01-03T17:00:00.000Z');
  });
  it('ngày sai: 400', async () => {
    await expect(build().svc.reconciliation('2099-01-03', '2099-01-02')).rejects.toThrow();
    await expect(build().svc.reconciliation('x', 'y')).rejects.toThrow();
  });
});
