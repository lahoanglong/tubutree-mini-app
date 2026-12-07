import { Logger, NotFoundException } from '@nestjs/common';
import { runInClientChannel } from '../../common/client-channel';
import { startOfVnDay } from '../../common/vn-time';
import type { PrismaService } from '../../prisma/prisma.service';
import { MINIAPP_RESTRICTED_SLUGS } from '../catalog/miniapp-restricted';
import { PUBLIC_PRODUCT_WHERE } from '../catalog/public-product';
import type { NotificationsService } from '../notifications/notifications.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { GroupBuyCron } from './groupbuy.cron';
import { GroupBuyService, groupBuyCouponCode } from './groupbuy.service';

const NOW = new Date('2026-12-07T03:00:00.000Z');
const HOUR = 3600 * 1000;

function makeConfig(overrides: Record<string, unknown> = {}): SystemConfigService {
  return { get: async <T>(k: string, fb?: T): Promise<T> => (k in overrides ? (overrides[k] as T) : (fb as T)) } as unknown as SystemConfigService;
}

interface MockModel {
  findUnique: jest.Mock;
  findMany: jest.Mock;
  count: jest.Mock;
  create: jest.Mock;
  update: jest.Mock;
  updateMany: jest.Mock;
}
interface MockPrisma {
  product: MockModel;
  user: MockModel;
  groupBuy: MockModel;
  groupBuyMember: MockModel;
  coupon: MockModel;
  variation: MockModel;
  $transaction: jest.Mock;
  $executeRaw: jest.Mock;
}

function makePrisma() {
  const base: Record<string, unknown> = {
    product: {
      findUnique: jest.fn().mockResolvedValue({ id: 'prod1', isActive: true, approvalStatus: 'APPROVED', basePrice: 100000, salePrice: null, name: 'X', slug: 'x', thumbnail: null }),
    },
    user: { findUnique: jest.fn().mockResolvedValue({ phone: '0900000001', zaloId: 'z1' }) },
    groupBuy: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'gb1', ...data })),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    groupBuyMember: { findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), create: jest.fn().mockResolvedValue({}) },
    coupon: { create: jest.fn().mockResolvedValue({}) },
    variation: { findMany: jest.fn().mockResolvedValue([]) },
    $executeRaw: jest.fn().mockResolvedValue(1),
  };
  base.$transaction = jest.fn().mockImplementation(async (arg: unknown) => (typeof arg === 'function' ? (arg as (t: unknown) => unknown)(base) : Promise.all(arg as unknown[])));
  return base as unknown as MockPrisma;
}

function group(extra: Record<string, unknown> = {}) {
  return {
    id: 'gb1',
    productId: 'prod1',
    initiatorId: 'u0',
    targetSize: 3,
    currentSize: 1,
    unitPrice: 85000,
    basePrice: 100000,
    status: 'OPEN',
    expiresAt: new Date(NOW.getTime() + 24 * HOUR),
    ...extra,
  };
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ['setTimeout', 'setImmediate', 'nextTick', 'queueMicrotask'] });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('GroupBuyCron.sweep: quét hết hạn rồi đối soát, lỗi một bước không chặn bước kia', () => {
  const make = (expire: jest.Mock, reconcile: jest.Mock) => new GroupBuyCron({ expireGroups: expire, reconcileSuccessfulGroups: reconcile } as unknown as GroupBuyService);

  it('chạy expireGroups trước, reconcileSuccessfulGroups sau', async () => {
    const order: string[] = [];
    const cron = make(
      jest.fn(async () => (order.push('expire'), 0)),
      jest.fn(async () => (order.push('reconcile'), 0)),
    );
    await cron.sweep();
    expect(order).toEqual(['expire', 'reconcile']);
  });

  it('expireGroups ném lỗi: sweep không ném, ghi log error, đối soát vẫn chạy', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const reconcile = jest.fn().mockResolvedValue(0);
    await expect(make(jest.fn().mockRejectedValue(new Error('db chết')), reconcile).sweep()).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]?.[0])).toContain('db chết');
    expect(reconcile).toHaveBeenCalledTimes(1);
  });

  it('reconcileSuccessfulGroups bị từ chối: sweep vẫn xong, chỉ cảnh báo (không error)', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    await expect(make(jest.fn().mockResolvedValue(0), jest.fn().mockRejectedValue(new Error('cấp lỗi'))).sweep()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('cấp lỗi');
    expect(error).not.toHaveBeenCalled();
  });

  it('chỉ log số nhóm hết hạn khi > 0', async () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    await make(jest.fn().mockResolvedValue(0), jest.fn().mockResolvedValue(0)).sweep();
    expect(log).not.toHaveBeenCalled();
    await make(jest.fn().mockResolvedValue(4), jest.fn().mockResolvedValue(0)).sweep();
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0]?.[0])).toContain('4 nhóm');
  });

  it('lịch: mỗi 15 phút', () => {
    const opts = Reflect.getMetadata('SCHEDULE_CRON_OPTIONS', GroupBuyCron.prototype.sweep) as { cronTime?: string };
    expect(opts.cronTime).toBe('0 */15 * * * *');
  });
});

describe('groupBuyCouponCode', () => {
  it('GBUY- + 8 ký tự cuối của nhóm + 8 ký tự cuối của khách, viết hoa; cùng đầu vào cho cùng mã', () => {
    expect(groupBuyCouponCode('cmgroupabcdefgh', 'cmuserijklmnop')).toBe('GBUY-ABCDEFGH-IJKLMNOP');
    expect(groupBuyCouponCode('cmgroupabcdefgh', 'cmuserijklmnop')).toBe(groupBuyCouponCode('cmgroupabcdefgh', 'cmuserijklmnop'));
  });

  it('khác khách hoặc khác nhóm thì khác mã; id ngắn hơn 8 ký tự dùng nguyên', () => {
    expect(groupBuyCouponCode('g1', 'uA')).not.toBe(groupBuyCouponCode('g1', 'uB'));
    expect(groupBuyCouponCode('g1', 'uA')).not.toBe(groupBuyCouponCode('g2', 'uA'));
    expect(groupBuyCouponCode('g1', 'uA')).toBe('GBUY-G1-UA');
  });
});

describe('GroupBuyService.join: mốc hết hạn', () => {
  it('đúng mili-giây hết hạn (expiresAt = bây giờ): từ chối "đã hết hạn", chưa chạm thành viên', async () => {
    const prisma = makePrisma();
    prisma.groupBuy.findUnique.mockResolvedValue(group({ expiresAt: new Date(NOW.getTime()) }));
    await expect(new GroupBuyService(prisma as unknown as PrismaService, makeConfig()).join('u1', 'gb1')).rejects.toThrow('Nhóm đã hết hạn.');
    expect(prisma.groupBuyMember.create).not.toHaveBeenCalled();
  });

  it('còn 1 mili-giây: vẫn được vào', async () => {
    const prisma = makePrisma();
    prisma.groupBuy.findUnique.mockResolvedValue(group({ expiresAt: new Date(NOW.getTime() + 1), currentSize: 2, targetSize: 3 }));
    await expect(new GroupBuyService(prisma as unknown as PrismaService, makeConfig()).join('u1', 'gb1')).resolves.toMatchObject({ joined: true, currentSize: 2, status: 'OPEN' });
  });

  it('tăng chỗ bằng updateMany có guard: còn OPEN, currentSize < targetSize (không phải <=), expiresAt > bây giờ (không phải >=)', async () => {
    const prisma = makePrisma();
    prisma.groupBuy.findUnique.mockResolvedValue(group({ currentSize: 2, targetSize: 3 }));
    await new GroupBuyService(prisma as unknown as PrismaService, makeConfig()).join('u1', 'gb1');
    const inc = prisma.groupBuy.updateMany.mock.calls.map((c) => c[0]).find((a: { data: unknown }) => JSON.stringify(a.data).includes('increment'));
    expect(inc).toEqual({ where: { id: 'gb1', status: 'OPEN', currentSize: { lt: 3 }, expiresAt: { gt: NOW } }, data: { currentSize: { increment: 1 } } });
  });

  it('nhóm không OPEN bị từ chối "đã đóng" trước cả kiểm hạn', async () => {
    const prisma = makePrisma();
    prisma.groupBuy.findUnique.mockResolvedValue(group({ status: 'FAILED', expiresAt: new Date(NOW.getTime() - HOUR) }));
    await expect(new GroupBuyService(prisma as unknown as PrismaService, makeConfig()).join('u1', 'gb1')).rejects.toThrow('Nhóm đã đóng.');
  });
});

describe('GroupBuyService.join: thông báo là phụ, mã giảm là chính', () => {
  const fullJoin = (svc: (p: ReturnType<typeof makePrisma>) => GroupBuyService) => {
    const prisma = makePrisma();
    prisma.groupBuy.findUnique.mockResolvedValueOnce(group({ currentSize: 2 })).mockResolvedValueOnce(group({ currentSize: 3 }));
    prisma.groupBuyMember.findMany.mockResolvedValue([{ userId: 'u0' }, { userId: 'uA' }, { userId: 'u1' }]);
    return { prisma, run: () => svc(prisma).join('u1', 'gb1') };
  };
  const markedGranted = (prisma: ReturnType<typeof makePrisma>) => prisma.groupBuy.update.mock.calls.some((c) => c[0]?.data?.couponsGrantedAt instanceof Date);

  it('không có dịch vụ thông báo: nhóm vẫn SUCCESS, đủ 3 mã, đã đánh dấu phát đủ', async () => {
    const { prisma, run } = fullJoin((p) => new GroupBuyService(p as unknown as PrismaService, makeConfig()));
    await expect(run()).resolves.toMatchObject({ status: 'SUCCESS', currentSize: 3 });
    expect(prisma.coupon.create).toHaveBeenCalledTimes(3);
    expect(markedGranted(prisma)).toBe(true);
  });

  it('thông báo GROUP_BUY_SUCCESS lỗi: nuốt lỗi, mã vẫn cấp đủ và đánh dấu phát đủ (không để đối soát cấp lại)', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const notify = jest.fn().mockRejectedValue(new Error('zns chết'));
    const { prisma, run } = fullJoin((p) => new GroupBuyService(p as unknown as PrismaService, makeConfig(), { notify } as unknown as NotificationsService));
    await expect(run()).resolves.toMatchObject({ status: 'SUCCESS' });
    expect(notify).toHaveBeenCalledTimes(3);
    expect(prisma.coupon.create).toHaveBeenCalledTimes(3);
    expect(markedGranted(prisma)).toBe(true);
  });
});

describe('GroupBuyService.create: cấu hình quyết định giá, hạn và số người', () => {
  const productAt = (basePrice: number) => ({ id: 'prod1', isActive: true, approvalStatus: 'APPROVED', basePrice, salePrice: null, name: 'X', slug: 'x', thumbnail: null });

  it('mặc định 15% / 3 người / 48 giờ; giá nhóm làm tròn: 99.999 → 84.999', async () => {
    const prisma = makePrisma();
    prisma.product.findUnique.mockResolvedValue(productAt(99999));
    const view = await new GroupBuyService(prisma as unknown as PrismaService, makeConfig()).create('u1', 'prod1');
    const data = prisma.groupBuy.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ targetSize: 3, currentSize: 1, basePrice: 99999, unitPrice: 84999, status: 'OPEN', initiatorId: 'u1' });
    expect((data.expiresAt as Date).getTime()).toBe(NOW.getTime() + 48 * HOUR);
    expect(view).toMatchObject({ discountPct: 15, isOwner: true, joined: true });
  });

  it('đổi cấu hình: 10% / 5 người / 24 giờ được dùng đúng', async () => {
    const prisma = makePrisma();
    prisma.product.findUnique.mockResolvedValue(productAt(99999));
    const cfg = makeConfig({ 'groupbuy.discount_pct': 10, 'groupbuy.target_size': 5, 'groupbuy.window_hours': 24 });
    await new GroupBuyService(prisma as unknown as PrismaService, cfg).create('u1', 'prod1');
    const data = prisma.groupBuy.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ targetSize: 5, unitPrice: 89999 });
    expect((data.expiresAt as Date).getTime()).toBe(NOW.getTime() + 24 * HOUR);
  });

  it('trần nhóm mở theo cấu hình: 1 nhóm đang mở với trần 1 → từ chối, nêu số nhóm; trần 2 thì cho', async () => {
    const prisma = makePrisma();
    prisma.groupBuy.count.mockResolvedValue(1);
    await expect(new GroupBuyService(prisma as unknown as PrismaService, makeConfig({ 'groupbuy.max_open_per_user': 1 })).create('u1', 'prod1')).rejects.toThrow(/đang có 1 nhóm/);
    expect(prisma.groupBuy.create).not.toHaveBeenCalled();
    await expect(new GroupBuyService(prisma as unknown as PrismaService, makeConfig({ 'groupbuy.max_open_per_user': 2 })).create('u1', 'prod1')).resolves.toMatchObject({ isOwner: true });
  });

  it('kiểm sản phẩm trước kiểm tài khoản: sản phẩm tắt + tài khoản khách vẫn báo "không khả dụng"', async () => {
    const prisma = makePrisma();
    prisma.product.findUnique.mockResolvedValue({ ...productAt(100000), isActive: false });
    prisma.user.findUnique.mockResolvedValue({ phone: null, zaloId: 'guest_x' });
    await expect(new GroupBuyService(prisma as unknown as PrismaService, makeConfig()).create('u1', 'prod1')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('GroupBuyService.expireGroups: tham số truy vấn', () => {
  it('chỉ nhóm OPEN có expiresAt <= bây giờ, cũ nhất trước, tối đa 200 mỗi lần quét', async () => {
    const prisma = makePrisma();
    await new GroupBuyService(prisma as unknown as PrismaService, makeConfig()).expireGroups();
    expect(prisma.groupBuy.findMany.mock.calls[0][0]).toMatchObject({
      where: { status: 'OPEN', expiresAt: { lte: NOW } },
      orderBy: { expiresAt: 'asc' },
      take: 200,
    });
  });

  it('lật từng nhóm bằng updateMany có guard OPEN và hạn; nhóm bị cron khác giành trước (count 0) không tính, không báo', async () => {
    const prisma = makePrisma();
    prisma.groupBuy.findMany.mockResolvedValue([
      { id: 'a', product: { name: 'A', slug: 'a' } },
      { id: 'b', product: { name: 'B', slug: 'b' } },
    ]);
    prisma.groupBuy.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
    prisma.groupBuyMember.findMany.mockResolvedValue([{ userId: 'u1' }]);
    const notify = jest.fn().mockResolvedValue(undefined);
    const n = await new GroupBuyService(prisma as unknown as PrismaService, makeConfig(), { notify } as unknown as NotificationsService).expireGroups();
    expect(n).toBe(1);
    expect(prisma.groupBuy.updateMany.mock.calls[0][0]).toEqual({ where: { id: 'a', status: 'OPEN', expiresAt: { lte: NOW } }, data: { status: 'FAILED' } });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('u1', 'GROUP_BUY_FAILED', { product: 'B', product_slug: 'b' });
  });
});

describe('GroupBuyService.reconcileSuccessfulGroups: phạm vi quét và cách đếm', () => {
  it('mặc định 72 giờ, tối đa 100 nhóm; tham số maxAgeHours đổi mốc createdAt', async () => {
    const prisma = makePrisma();
    const svc = new GroupBuyService(prisma as unknown as PrismaService, makeConfig());
    await svc.reconcileSuccessfulGroups();
    expect(prisma.groupBuy.findMany.mock.calls[0][0]).toMatchObject({
      where: { status: 'SUCCESS', couponsGrantedAt: null, createdAt: { gte: new Date(NOW.getTime() - 72 * HOUR) } },
      take: 100,
    });
    await svc.reconcileSuccessfulGroups(6);
    expect(prisma.groupBuy.findMany.mock.calls[1][0].where.createdAt).toEqual({ gte: new Date(NOW.getTime() - 6 * HOUR) });
  });

  it('chỉ đếm nhóm đã phát ĐỦ mã: nhóm còn một thành viên lỗi thật không được đánh dấu và không tính', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const prisma = makePrisma();
    prisma.groupBuy.findMany.mockResolvedValue([group({ id: 'gbOK' }), group({ id: 'gbBAD' })]);
    prisma.groupBuyMember.findMany.mockResolvedValue([{ userId: 'u0' }, { userId: 'u1' }]);
    prisma.coupon.create.mockImplementation(async ({ data }: { data: { code: string } }) => {
      if (data.code.includes('GBBAD') && data.code.endsWith('U1')) throw new Error('db chập chờn');
      return {};
    });
    const n = await new GroupBuyService(prisma as unknown as PrismaService, makeConfig()).reconcileSuccessfulGroups();
    expect(n).toBe(1);
    const marked = prisma.groupBuy.update.mock.calls.filter((c) => c[0]?.data?.couponsGrantedAt).map((c) => c[0].where.id);
    expect(marked).toEqual(['gbOK']);
  });

  it('P2002 (mã đã có từ lần trước) tính là đã phát: nhóm được đánh dấu, không báo lại', async () => {
    const prisma = makePrisma();
    prisma.groupBuy.findMany.mockResolvedValue([group({ id: 'gbDUP' })]);
    prisma.groupBuyMember.findMany.mockResolvedValue([{ userId: 'u0' }]);
    prisma.coupon.create.mockRejectedValue(Object.assign(new Error('dup'), { code: 'P2002' }));
    const notify = jest.fn();
    const n = await new GroupBuyService(prisma as unknown as PrismaService, makeConfig(), { notify } as unknown as NotificationsService).reconcileSuccessfulGroups();
    expect(n).toBe(1);
    expect(notify).not.toHaveBeenCalled();
  });
});

describe('GroupBuyService: view nhóm (mã giảm, % giảm, kênh)', () => {
  const view = (g: Record<string, unknown>, opts: { userId?: string; joined?: boolean; slug?: string } = {}) => {
    const prisma = makePrisma();
    prisma.groupBuy.findUnique.mockResolvedValue({
      ...g,
      product: { name: 'X', slug: opts.slug ?? 'x', thumbnail: null, brand: null, categoryIds: [], mssEnrichment: null },
      _count: { members: 2 },
      ...(opts.userId ? { members: opts.joined ? [{ id: 'm1' }] : [] } : {}),
    });
    return new GroupBuyService(prisma as unknown as PrismaService, makeConfig()).getGroup('gb1', opts.userId);
  };

  it('chỉ nhóm SUCCESS + đã tham gia + có người xem mới có couponCode', async () => {
    const done = group({ status: 'SUCCESS' });
    expect(await view(done, { userId: 'u1', joined: true })).toMatchObject({ couponCode: groupBuyCouponCode('gb1', 'u1') });
    expect(await view(done, { userId: 'u1', joined: false })).not.toHaveProperty('couponCode');
    expect(await view(done)).not.toHaveProperty('couponCode');
    expect(await view(group({ status: 'OPEN' }), { userId: 'u1', joined: true })).not.toHaveProperty('couponCode');
    expect(await view(group({ status: 'FAILED' }), { userId: 'u1', joined: true })).not.toHaveProperty('couponCode');
  });

  it('discountPct làm tròn từ giá đã lưu; giá gốc 0 thì 0%, không chia cho 0', async () => {
    expect(await view(group({ basePrice: 99999, unitPrice: 84999 }))).toMatchObject({ discountPct: 15 });
    expect(await view(group({ basePrice: 3, unitPrice: 2 }))).toMatchObject({ discountPct: 33 });
    expect(await view(group({ basePrice: 0, unitPrice: 0 }))).toMatchObject({ discountPct: 0 });
  });

  it('isOwner: đúng người mở nhóm; khách (không userId) luôn false', async () => {
    expect(await view(group({ initiatorId: 'u1' }), { userId: 'u1' })).toMatchObject({ isOwner: true });
    expect(await view(group({ initiatorId: 'u1' }), { userId: 'u2' })).toMatchObject({ isOwner: false });
    expect(await view(group({ initiatorId: 'u1' }))).toMatchObject({ isOwner: false });
  });

  it('nhóm không tồn tại → NotFound', async () => {
    const prisma = makePrisma();
    prisma.groupBuy.findUnique.mockResolvedValue(null);
    await expect(new GroupBuyService(prisma as unknown as PrismaService, makeConfig()).getGroup('nope')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('Mini App ẩn hàng hạn chế: link mời của nhóm trên hàng đó là NotFound; web và Mini App cờ tắt vẫn xem được', async () => {
    const slug = MINIAPP_RESTRICTED_SLUGS[0];
    await expect(runInClientChannel({ miniapp: true, hideRestricted: true }, () => view(group(), { slug }))).rejects.toBeInstanceOf(NotFoundException);
    await expect(runInClientChannel({ miniapp: true, hideRestricted: false }, () => view(group(), { slug }))).resolves.toMatchObject({ id: 'gb1' });
    await expect(view(group(), { slug })).resolves.toMatchObject({ id: 'gb1' });
  });
});

describe('GroupBuyService.listOpen: giới hạn và cửa sổ thời gian', () => {
  it('nhóm đang mở: mới nhất trước, tối đa 30, còn hạn', async () => {
    const prisma = makePrisma();
    await new GroupBuyService(prisma as unknown as PrismaService, makeConfig()).listOpen();
    expect(prisma.groupBuy.findMany.mock.calls[0][0]).toMatchObject({ orderBy: { createdAt: 'desc' }, take: 30 });
    expect(prisma.groupBuy.findMany.mock.calls[0][0].where.expiresAt).toEqual({ gt: NOW });
    expect(prisma.groupBuy.findMany.mock.calls[0][0].where.status).toBe('OPEN');
  });

  it('khách đã đăng nhập: thêm nhóm SUCCESS của mình, tối đa 10, hạn từ 0h VN của 30 ngày trước, chỉ sản phẩm đang bán', async () => {
    const prisma = makePrisma();
    await new GroupBuyService(prisma as unknown as PrismaService, makeConfig()).listOpen('u1');
    expect(prisma.groupBuy.findMany).toHaveBeenCalledTimes(2);
    expect(prisma.groupBuy.findMany.mock.calls[1][0]).toMatchObject({
      where: {
        status: 'SUCCESS',
        members: { some: { userId: 'u1' } },
        expiresAt: { gte: startOfVnDay(new Date(NOW.getTime() - 30 * 864e5)) },
        product: PUBLIC_PRODUCT_WHERE,
      },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });
  });

  it('khách chưa đăng nhập: chỉ một truy vấn nhóm, không truy vấn nhóm đã đủ', async () => {
    const prisma = makePrisma();
    await new GroupBuyService(prisma as unknown as PrismaService, makeConfig()).listOpen();
    expect(prisma.groupBuy.findMany).toHaveBeenCalledTimes(1);
  });
});
