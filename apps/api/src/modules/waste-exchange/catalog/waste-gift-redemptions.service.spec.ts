import { BadRequestException, ConflictException, ForbiddenException, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { maskPhoneOrNull } from '../../../common/mask-pii';
import { writeWasteEvent } from '../core/waste-events';
import { wasteGiftOverdueWhere } from '../core/waste-queue-filters';
import { customerView } from '../core/waste-mask';
import { lookupMissMeta } from '../waste-codes';
import { WasteGiftRedemptionsService } from './waste-gift-redemptions.service';

jest.mock('../core/waste-events', () => ({
  ...jest.requireActual('../core/waste-events'),
  writeWasteEvent: jest.fn().mockResolvedValue({ id: 'ev-1' }),
}));

const writeEvent = writeWasteEvent as unknown as jest.Mock;

const CANCEL_ATTACHED = 'Quà này đang gửi kèm một đơn hàng của khách nên chưa huỷ được. Chờ đơn giao xong hoặc huỷ đơn trước rồi huỷ quà.';
const ALREADY = 'Lượt đổi quà này đã được trao hoặc đã huỷ.';
const NOT_FOUND_CODE = 'Không tìm thấy mã';
const OVERDUE = 'Quà đã quá hạn nhận, quầy không trao được nữa. Tubu sẽ xử lý lượt đổi này và báo khách.';
const ATTACHED = 'Quà này đang gửi kèm một đơn hàng của khách nên quầy chưa trao trực tiếp được. Chờ đơn giao xong hoặc huỷ rồi trao tiếp.';

const ready = {
  id: 'r1',
  userId: 'u1',
  giftId: 'g1',
  giftKind: 'GIFT',
  giftName: 'Túi vải Tubu',
  pointsCost: 30_000,
  status: 'READY',
  code: 'QG-ABCDEFGH',
  couponId: null,
  idempotencyKey: 'k',
  claimExpiresAt: new Date('2099-12-16T00:00:00Z'),
  fulfilledAt: null,
  fulfilledByUserId: null,
  fulfilledPointId: null,
  cancelledAt: null,
  cancelledByUserId: null,
  cancelReason: null,
  refundedPoints: null,
  createdAt: new Date('2026-10-17T00:00:00Z'),
};

const warehouseAccess = { pointId: 'wh', kind: 'WAREHOUSE', giftHandoverEnabled: false, actorRole: 'STAFF', status: 'ACTIVE' };

function setup() {
  const order: string[] = [];
  const tx = {
    wasteGiftRedemption: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUnique: jest.fn().mockResolvedValue(ready),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ ...ready, status: 'FULFILLED', fulfilledAt: new Date('2026-10-18T00:00:00Z') }),
    },
    user: { findUnique: jest.fn().mockResolvedValue({ isBlocked: false, metadata: null }) },
    wasteUserFlags: { findUnique: jest.fn().mockResolvedValue(null) },
    wasteRequest: { count: jest.fn().mockResolvedValue(0) },
    $executeRaw: jest.fn().mockResolvedValue(1),
  };
  const prisma = {
    wasteGiftRedemption: { findUnique: jest.fn().mockResolvedValue(ready), findMany: jest.fn().mockResolvedValue([]) },
    wasteUserFlags: { findUnique: jest.fn().mockResolvedValue(null) },
    wasteRequest: { count: jest.fn().mockResolvedValue(0) },
    user: { findUnique: jest.fn().mockResolvedValue({ id: 'a1', role: 'ADMIN', isBlocked: false, mergedIntoId: null, phone: '0900000000', staffPermissions: ['KHO'] }) },
    $transaction: jest.fn(async (cb: (t: unknown) => unknown) => {
      const r = await cb(tx);
      order.push('tx end');
      return r;
    }),
  };
  const access = {
    assertPointAccess: jest.fn().mockResolvedValue(warehouseAccess),
    assertWarehouseActor: jest.fn().mockResolvedValue({ id: 's1', role: 'STAFF', phone: null }),
    warehousePoint: jest.fn().mockResolvedValue({ id: 'wh' }),
  };
  const config = { snapshot: jest.fn().mockResolvedValue({ enabled: true }) };
  const rewards = {
    grant: jest.fn().mockResolvedValue(true),
    expiresAt: jest.fn().mockResolvedValue(new Date('2027-10-17T00:00:00Z')),
  };
  const notifier = {
    giftCancelled: jest.fn(async () => {
      order.push('giftCancelled');
    }),
    giftExpired: jest.fn().mockResolvedValue(undefined),
  };
  const svc = new WasteGiftRedemptionsService(prisma as never, access as never, config as never, rewards as never, notifier as never);
  const setRole = (role: 'STAFF' | 'ADMIN' | 'CUSTOMER') =>
    prisma.user.findUnique.mockResolvedValue({ id: 'a1', role, isBlocked: false, mergedIntoId: null, phone: '0900000000', staffPermissions: ['KHO'] });
  return { svc, prisma, tx, access, config, rewards, notifier, order, setRole };
}

let h: ReturnType<typeof setup>;

beforeEach(() => {
  writeEvent.mockClear();
  h = setup();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('WasteGiftRedemptionsService.fulfilAtDesk', () => {
  const staffWith = (staffPermissions: string[]) => h.prisma.user.findUnique.mockResolvedValue({ role: 'STAFF', staffPermissions } as never);

  it.each(['CSKH', 'MARKETING', 'KE_TOAN'])('quầy kho: nhân viên chỉ có nhóm %s bị 403, không đọc mã, không ghi', async (group) => {
    staffWith([group]);

    await expect(h.svc.fulfilAtDesk('s1', { code: 'QG-ABCDEFGH', pointId: 'wh' })).rejects.toThrow(ForbiddenException);

    expect(h.prisma.wasteGiftRedemption.findUnique).not.toHaveBeenCalled();
    expect(h.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('điểm đối tác được bật trao quà: không đòi nhóm KHO', async () => {
    staffWith([]);
    h.access.assertPointAccess.mockResolvedValue({ ...warehouseAccess, pointId: 'p1', kind: 'PARTNER', giftHandoverEnabled: true, actorRole: 'PARTNER' });

    await expect(h.svc.fulfilAtDesk('s1', { code: 'QG-ABCDEFGH', pointId: 'p1' })).resolves.toMatchObject({ status: 'FULFILLED' });
  });

  it('hands over at the warehouse: normalises the code, one guarded updateMany, one GIFT_FULFILLED event', async () => {
    const res = await h.svc.fulfilAtDesk('s1', { code: ' qg-abcd efgh ', pointId: 'wh' });

    expect(h.prisma.wasteGiftRedemption.findUnique).toHaveBeenCalledWith({ where: { code: 'QG-ABCDEFGH' } });
    expect(h.tx.wasteGiftRedemption.updateMany).toHaveBeenCalledWith({
      where: { code: 'QG-ABCDEFGH', status: 'READY', attachedOrderId: null, OR: [{ claimExpiresAt: null }, { claimExpiresAt: { gte: expect.any(Date) } }] },
      data: { status: 'FULFILLED', fulfilledAt: expect.any(Date), fulfilledByUserId: 's1', fulfilledPointId: 'wh' },
    });
    expect(writeEvent).toHaveBeenCalledTimes(1);
    expect(writeEvent).toHaveBeenCalledWith(
      h.tx,
      expect.objectContaining({
        kind: 'GIFT_FULFILLED',
        actorUserId: 's1',
        actorRole: 'STAFF',
        pointId: 'wh',
        giftRedemptionId: 'r1',
        meta: { giftId: 'g1', subjectUserId: 'u1', before: { status: 'READY' }, after: { status: 'FULFILLED' } },
      }),
    );
    expect(res.status).toBe('FULFILLED');
  });

  it('unknown code: 404 and one LOOKUP_MISS event, nothing updated', async () => {
    h.prisma.wasteGiftRedemption.findUnique.mockResolvedValue(null);

    await expect(h.svc.fulfilAtDesk('s1', { code: ' qg-zzzz zzzz ', pointId: 'wh' })).rejects.toThrow(new NotFoundException(NOT_FOUND_CODE));

    expect(writeEvent).toHaveBeenCalledTimes(1);
    expect(writeEvent).toHaveBeenCalledWith(
      h.prisma,
      expect.objectContaining({ kind: 'LOOKUP_MISS', actorUserId: 's1', actorRole: 'STAFF', pointId: 'wh', meta: lookupMissMeta(' qg-zzzz zzzz ') }),
    );
    expect(h.tx.wasteGiftRedemption.updateMany).not.toHaveBeenCalled();
  });

  it('overdue READY row at the desk: 409 with the overdue sentence, no transaction', async () => {
    h.prisma.wasteGiftRedemption.findUnique.mockResolvedValue({ ...ready, claimExpiresAt: new Date(Date.now() - 86_400_000) });

    await expect(h.svc.fulfilAtDesk('s1', { code: 'QG-ABCDEFGH', pointId: 'wh' })).rejects.toThrow(new ConflictException(OVERDUE));

    expect(h.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('count 0 (already fulfilled or cancelled): 409 and no event', async () => {
    h.tx.wasteGiftRedemption.updateMany.mockResolvedValue({ count: 0 });

    await expect(h.svc.fulfilAtDesk('s1', { code: 'QG-ABCDEFGH', pointId: 'wh' })).rejects.toThrow(new ConflictException(ALREADY));

    expect(writeEvent).not.toHaveBeenCalled();
  });

  it('quà đang gắn một đơn mua: quầy bị chặn bằng câu rõ ràng, không mở transaction, không ghi gì (tránh khách nhận hai lần)', async () => {
    h.prisma.wasteGiftRedemption.findUnique.mockResolvedValue({ ...ready, attachedOrderId: 'o1' });

    await expect(h.svc.fulfilAtDesk('s1', { code: 'QG-ABCDEFGH', pointId: 'wh' })).rejects.toThrow(new ConflictException(ATTACHED));

    expect(h.prisma.$transaction).not.toHaveBeenCalled();
    expect(writeEvent).not.toHaveBeenCalled();
  });

  it('đơn gắn quà chen vào giữa lúc đọc và lúc ghi: updateMany không thắng, câu trả lời vẫn là câu quà đang gắn đơn', async () => {
    h.tx.wasteGiftRedemption.updateMany.mockResolvedValue({ count: 0 });
    h.tx.wasteGiftRedemption.findUnique.mockResolvedValue({ ...ready, attachedOrderId: 'o1' });

    await expect(h.svc.fulfilAtDesk('s1', { code: 'QG-ABCDEFGH', pointId: 'wh' })).rejects.toThrow(new ConflictException(ATTACHED));

    expect(writeEvent).not.toHaveBeenCalled();
  });

  it('quà đã trao rồi vẫn nhận câu cũ dù còn dấu đơn đã mang nó', async () => {
    h.prisma.wasteGiftRedemption.findUnique.mockResolvedValue({ ...ready, status: 'FULFILLED', attachedOrderId: 'o1' });
    h.tx.wasteGiftRedemption.updateMany.mockResolvedValue({ count: 0 });
    h.tx.wasteGiftRedemption.findUnique.mockResolvedValue({ ...ready, status: 'FULFILLED', attachedOrderId: 'o1' });

    await expect(h.svc.fulfilAtDesk('s1', { code: 'QG-ABCDEFGH', pointId: 'wh' })).rejects.toThrow(new ConflictException(ALREADY));
  });

  it('PARTNER point without gift handover: 403, the code is never looked up', async () => {
    h.access.assertPointAccess.mockResolvedValue({ ...warehouseAccess, pointId: 'p1', kind: 'PARTNER', giftHandoverEnabled: false, actorRole: 'POINT_STAFF' });

    await expect(h.svc.fulfilAtDesk('s1', { code: 'QG-ABCDEFGH', pointId: 'p1' })).rejects.toThrow(
      new ForbiddenException('Điểm nhận này chưa được bật trao quà; khách nhận quà tại kho Tubu.'),
    );

    expect(h.prisma.wasteGiftRedemption.findUnique).not.toHaveBeenCalled();
  });

  it('waste.enabled off: the warehouse still hands over (programmeEnabled false goes to the access helper)', async () => {
    h.config.snapshot.mockResolvedValue({ enabled: false });

    const res = await h.svc.fulfilAtDesk('s1', { code: 'QG-ABCDEFGH', pointId: 'wh' });

    expect(h.access.assertPointAccess).toHaveBeenCalledWith('s1', 'wh', { programmeEnabled: false });
    expect(res.status).toBe('FULFILLED');
  });
});

describe('WasteGiftRedemptionsService.fulfilById', () => {
  it('refuses an OVERDUE READY row before opening a transaction: the cron cancels and refunds it', async () => {
    h.access.assertWarehouseActor.mockResolvedValue({ id: 's1', role: 'ADMIN', phone: null });
    h.prisma.wasteGiftRedemption.findUnique.mockResolvedValue({ ...ready, claimExpiresAt: new Date(Date.now() - 86_400_000) });

    await expect(h.svc.fulfilById('s1', 'r1', { code: 'qg-abcdefgh' })).rejects.toThrow(new ConflictException(OVERDUE));

    expect(h.prisma.$transaction).not.toHaveBeenCalled();
    expect(writeEvent).not.toHaveBeenCalled();
  });

  it('puts the claim-deadline condition in the updateMany where so the desk and the cron cannot both win', async () => {
    h.access.assertWarehouseActor.mockResolvedValue({ id: 's1', role: 'ADMIN', phone: null });

    await h.svc.fulfilById('s1', 'r1', { code: 'qg-abcdefgh' });

    expect(h.tx.wasteGiftRedemption.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', status: 'READY', attachedOrderId: null, OR: [{ claimExpiresAt: null }, { claimExpiresAt: { gte: expect.any(Date) } }] },
      data: expect.objectContaining({ fulfilledPointId: 'wh', fulfilledByUserId: 's1' }),
    });
  });

  it('count 0 because the deadline day ended between the read and the write: the overdue sentence, not the generic one', async () => {
    h.tx.wasteGiftRedemption.updateMany.mockResolvedValue({ count: 0 });
    h.tx.wasteGiftRedemption.findUnique.mockResolvedValue({ ...ready, claimExpiresAt: new Date('2026-10-15T09:00:00Z') });
    jest.useFakeTimers().setSystemTime(new Date('2026-10-17T03:00:00Z'));

    await expect(h.svc.fulfilById('s1', 'r1', { code: 'QG-ABCDEFGH' })).rejects.toThrow(new ConflictException(OVERDUE));
  });

  it('the updateMany guard is the start of the VN day: a deadline earlier today does not block, one from yesterday does', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-10-17T07:00:00Z'));
    h.access.assertWarehouseActor.mockResolvedValue({ id: 's1', role: 'ADMIN', phone: null });

    await h.svc.fulfilById('s1', 'r1', { code: 'qg-abcdefgh' });

    expect(h.tx.wasteGiftRedemption.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'r1', status: 'READY', attachedOrderId: null, OR: [{ claimExpiresAt: null }, { claimExpiresAt: { gte: new Date('2026-10-16T17:00:00Z') } }] },
      }),
    );
  });

  it('a deadline at 09:00 today (VN) is still open at 14:00 the same day; the desk is not refused up front', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-10-17T07:00:00Z'));
    h.access.assertWarehouseActor.mockResolvedValue({ id: 's1', role: 'ADMIN', phone: null });
    h.prisma.wasteGiftRedemption.findUnique.mockResolvedValue({ ...ready, claimExpiresAt: new Date('2026-10-17T02:00:00Z') });

    await expect(h.svc.fulfilById('s1', 'r1', { code: 'qg-abcdefgh' })).resolves.toBeDefined();
  });

  it('wrong code: 404 plus one LOOKUP_MISS event pinned to the warehouse, nothing updated', async () => {
    await expect(h.svc.fulfilById('s1', 'r1', { code: 'QG-ZZZZZZZZ' })).rejects.toThrow(new NotFoundException(NOT_FOUND_CODE));

    expect(writeEvent).toHaveBeenCalledTimes(1);
    expect(writeEvent).toHaveBeenCalledWith(
      h.prisma,
      expect.objectContaining({ kind: 'LOOKUP_MISS', actorUserId: 's1', actorRole: 'STAFF', pointId: 'wh', meta: lookupMissMeta('QG-ZZZZZZZZ') }),
    );
    expect(h.tx.wasteGiftRedemption.updateMany).not.toHaveBeenCalled();
  });

  it('unknown id: the same 404 and LOOKUP_MISS', async () => {
    h.prisma.wasteGiftRedemption.findUnique.mockResolvedValue(null);

    await expect(h.svc.fulfilById('s1', 'nope', { code: 'QG-ABCDEFGH' })).rejects.toThrow(new NotFoundException(NOT_FOUND_CODE));

    expect(writeEvent).toHaveBeenCalledTimes(1);
    expect(writeEvent).toHaveBeenCalledWith(h.prisma, expect.objectContaining({ kind: 'LOOKUP_MISS', pointId: 'wh' }));
  });

  it('count 0: 409 with the same sentence and no event', async () => {
    h.tx.wasteGiftRedemption.updateMany.mockResolvedValue({ count: 0 });

    await expect(h.svc.fulfilById('s1', 'r1', { code: 'QG-ABCDEFGH' })).rejects.toThrow(new ConflictException(ALREADY));

    expect(writeEvent).not.toHaveBeenCalled();
  });

  it('quà đang gắn một đơn mua: cũng bị chặn ở đường trao theo id', async () => {
    h.prisma.wasteGiftRedemption.findUnique.mockResolvedValue({ ...ready, attachedOrderId: 'o1' });

    await expect(h.svc.fulfilById('s1', 'r1', { code: 'QG-ABCDEFGH' })).rejects.toThrow(new ConflictException(ATTACHED));

    expect(h.prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('Trao quà bị chặn vì thiếu nhóm KHO: nhật ký và câu báo rõ (P-T-293)', () => {
  const staffWith = (staffPermissions: string[]) => h.prisma.user.findUnique.mockResolvedValue({ role: 'STAFF', staffPermissions } as never);
  const denied = () => writeEvent.mock.calls.map((c) => c[1] as { kind: string; actorUserId: string; actorRole: string; meta?: Record<string, unknown>; pointId?: string }).filter((e) => e.kind === 'GIFT_FULFIL_DENIED');

  beforeEach(() => writeEvent.mockClear());

  it('quầy kho: ghi một dòng GIFT_FULFIL_DENIED (ai, vai trò, đường quầy, lý do), không ghi SĐT hay mã quà; câu báo nói rõ cần được gán nhóm Kho', async () => {
    staffWith(['CSKH']);
    const err = await h.svc.fulfilAtDesk('s1', { code: 'QG-ABCDEFGH', pointId: 'wh' }).then(() => new Error('không ném'), (e: unknown) => e as Error);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(err.message).toBe('Tài khoản chưa được gán nhóm Kho. Nhờ quản trị viên gán nhóm Kho rồi thử lại.');
    expect(denied()).toHaveLength(1);
    const [e] = denied();
    expect(e).toMatchObject({ actorUserId: 's1', actorRole: 'STAFF', meta: { reason: 'NO_WAREHOUSE_GROUP', via: 'desk' } });
    const dump = JSON.stringify(e);
    expect(dump).not.toMatch(/0900000000|QG-ABCDEFGH|phone/i);
  });

  it('hàng chờ admin (fulfilById): cùng nhật ký, via = queue', async () => {
    staffWith([]);
    await expect(h.svc.fulfilById('s1', 'r1', { code: 'qg-abcdefgh' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(denied()).toHaveLength(1);
    expect(denied()[0]).toMatchObject({ actorUserId: 's1', actorRole: 'STAFF', meta: { reason: 'NO_WAREHOUSE_GROUP', via: 'queue' } });
  });

  it('nhân viên có nhóm KHO hoặc ADMIN: không ghi dòng chặn', async () => {
    staffWith(['KHO']);
    await h.svc.fulfilById('s1', 'r1', { code: 'qg-abcdefgh' });
    expect(denied()).toHaveLength(0);
  });

  it('ghi nhật ký lỗi thì VẪN trả 403 (nhật ký không được che quyết định chặn)', async () => {
    staffWith([]);
    writeEvent.mockRejectedValueOnce(new Error('db'));
    await expect(h.svc.fulfilById('s1', 'r1', { code: 'qg-abcdefgh' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('ghi nhật ký lỗi: để lại một dòng log cảnh báo (mã người dùng, đường vào), không SĐT, không mã quà, không nuốt im lặng (P-T-296)', async () => {
    staffWith([]);
    writeEvent.mockRejectedValueOnce(new Error('db 0900000000'));
    const warn = jest.spyOn((h.svc as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn').mockImplementation(() => undefined);
    await expect(h.svc.fulfilAtDesk('s1', { code: 'QG-ABCDEFGH', pointId: 'wh' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(warn).toHaveBeenCalledTimes(1);
    const line = String(warn.mock.calls[0]![0]);
    expect(line).toContain('s1');
    expect(line).toContain('desk');
    expect(line).not.toMatch(/0900000000|QG-ABCDEFGH/);
    warn.mockRestore();
  });

  it('đường quầy ghi pointId của quầy vào dòng GIFT_FULFIL_DENIED; hàng chờ không có quầy thì không có pointId (P-T-296)', async () => {
    staffWith([]);
    await expect(h.svc.fulfilAtDesk('s1', { code: 'QG-ABCDEFGH', pointId: 'wh' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(denied()[0]).toMatchObject({ pointId: 'wh' });
    writeEvent.mockClear();
    await expect(h.svc.fulfilById('s1', 'r1', { code: 'qg-abcdefgh' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(denied()[0]).not.toHaveProperty('pointId');
  });
});

describe('WasteGiftRedemptionsService.fulfilById — cùng luật KHO với quầy kho', () => {
  const staffWith = (staffPermissions: string[]) => h.prisma.user.findUnique.mockResolvedValue({ role: 'STAFF', staffPermissions } as never);

  it.each([[[]], [['MARKETING']], [['CSKH', 'KE_TOAN']]] as const)('nhân viên nhóm %j: 403, chưa đọc lượt đổi quà, không mở giao dịch', async (groups) => {
    staffWith([...groups]);
    await expect(h.svc.fulfilById('s1', 'r1', { code: 'qg-abcdefgh' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(h.prisma.wasteGiftRedemption.findUnique).not.toHaveBeenCalled();
    expect(h.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('nhân viên có nhóm KHO: trao được', async () => {
    staffWith(['KHO']);
    await expect(h.svc.fulfilById('s1', 'r1', { code: 'qg-abcdefgh' })).resolves.toBeDefined();
  });

  it('ADMIN: không cần đọc nhóm', async () => {
    h.access.assertWarehouseActor.mockResolvedValue({ id: 's1', role: 'ADMIN', phone: null });
    h.prisma.user.findUnique.mockClear();
    await expect(h.svc.fulfilById('s1', 'r1', { code: 'qg-abcdefgh' })).resolves.toBeDefined();
    expect(h.prisma.user.findUnique).not.toHaveBeenCalled();
  });
});

describe('WasteGiftRedemptionsService.cancel', () => {
  const cancelledRow = { ...ready, status: 'CANCELLED', cancelledAt: new Date('2026-10-18T00:00:00Z'), cancelReason: 'Khách đổi ý', refundedPoints: 30_000 };

  it('default refund: guarded updateMany, grant, stock back, one event, notify after commit, in lock order 12', async () => {
    h.tx.wasteGiftRedemption.findUniqueOrThrow.mockResolvedValue(cancelledRow);

    const res = await h.svc.cancel('a1', 'r1', { reason: 'Khách đổi ý' });

    expect(h.tx.wasteGiftRedemption.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', status: 'READY', attachedOrderId: null },
      data: { status: 'CANCELLED', cancelledAt: expect.any(Date), cancelledByUserId: 'a1', cancelReason: 'Khách đổi ý', refundedPoints: 30_000 },
    });
    expect(h.rewards.grant).toHaveBeenCalledWith('u1', 30_000, 'GIFT_REFUND:QG-ABCDEFGH', 'GIFT_REFUND', 'r1', h.tx, new Date('2027-10-17T00:00:00Z'));
    expect(h.rewards.expiresAt.mock.invocationCallOrder[0]).toBeLessThan(h.prisma.$transaction.mock.invocationCallOrder[0]!);

    const [strings, ...values] = h.tx.$executeRaw.mock.calls[0] as unknown as [TemplateStringsArray, ...unknown[]];
    const sql = strings.join('?');
    expect(sql).toContain('SET "stock" = "stock" + 1');
    expect(sql).toContain('"stock" IS NOT NULL');
    expect(values).toEqual(['g1']);

    const upd = h.tx.wasteGiftRedemption.updateMany.mock.invocationCallOrder[0]!;
    const grant = h.rewards.grant.mock.invocationCallOrder[0]!;
    const stock = h.tx.$executeRaw.mock.invocationCallOrder[0]!;
    expect(upd).toBeLessThan(grant);
    expect(grant).toBeLessThan(stock);

    expect(writeEvent).toHaveBeenCalledTimes(1);
    expect(writeEvent).toHaveBeenCalledWith(
      h.tx,
      expect.objectContaining({
        kind: 'GIFT_CANCELLED',
        actorUserId: 'a1',
        actorRole: 'ADMIN',
        giftRedemptionId: 'r1',
        meta: {
          giftId: 'g1',
          subjectUserId: 'u1',
          reason: 'Khách đổi ý',
          before: { status: 'READY' },
          after: { status: 'CANCELLED', refundedPoints: 30_000 },
        },
      }),
    );
    expect(h.notifier.giftCancelled).toHaveBeenCalledWith('u1', { id: 'r1', giftName: 'Túi vải Tubu' }, 30_000);
    expect(h.order.indexOf('tx end')).toBeLessThan(h.order.indexOf('giftCancelled'));
    expect(res.status).toBe('CANCELLED');
  });

  it('refundPoints false: no grant, refundedPoints 0, and an explicit choice skips the blocked/reversed check', async () => {
    h.tx.wasteGiftRedemption.findUniqueOrThrow.mockResolvedValue({ ...cancelledRow, refundedPoints: 0 });

    await h.svc.cancel('a1', 'r1', { reason: 'Khách đổi ý', refundPoints: false });

    expect(h.rewards.grant).not.toHaveBeenCalled();
    expect(h.tx.wasteGiftRedemption.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ refundedPoints: 0 }) }));
    expect(h.notifier.giftCancelled).toHaveBeenCalledWith('u1', { id: 'r1', giftName: 'Túi vải Tubu' }, 0);

    h.tx.wasteGiftRedemption.updateMany.mockClear();
    h.rewards.grant.mockClear();
    h.prisma.wasteUserFlags.findUnique.mockClear();
    h.prisma.wasteRequest.count.mockClear();
    h.prisma.wasteUserFlags.findUnique.mockResolvedValue({ blockedAt: new Date() });
    h.prisma.wasteRequest.count.mockResolvedValue(1);

    await expect(h.svc.cancel('a1', 'r1', { reason: 'Gian lận', refundPoints: false })).resolves.toBeDefined();

    expect(h.tx.wasteGiftRedemption.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ refundedPoints: 0 }) }));
    expect(h.rewards.grant).not.toHaveBeenCalled();
    expect(h.prisma.wasteUserFlags.findUnique).not.toHaveBeenCalled();
    expect(h.prisma.wasteRequest.count).not.toHaveBeenCalled();
  });

  it.each([
    ['blocked customer', () => h.prisma.wasteUserFlags.findUnique.mockResolvedValue({ blockedAt: new Date() })],
    ['customer with a REVERSED request', () => h.prisma.wasteRequest.count.mockResolvedValue(1)],
  ])('%s and no refundPoints in the body: 400, no transaction', async (_name, arrange) => {
    arrange();

    await expect(h.svc.cancel('a1', 'r1', { reason: 'Khách đổi ý' })).rejects.toThrow(
      new BadRequestException('Khách đang bị khoá hoặc từng bị thu hồi điểm đổi rác: hãy chọn rõ có hoàn điểm hay không.'),
    );

    expect(h.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('customer blocked at account level (users.isBlocked) and no refundPoints in the body: 400, no transaction', async () => {
    h.prisma.user.findUnique
      .mockResolvedValueOnce({ id: 'a1', role: 'ADMIN', isBlocked: false, mergedIntoId: null, phone: '0900000000' })
      .mockResolvedValueOnce({ isBlocked: true, metadata: null });

    await expect(h.svc.cancel('a1', 'r1', { reason: 'Khách đổi ý' })).rejects.toThrow(
      new BadRequestException('Khách đang bị khoá hoặc từng bị thu hồi điểm đổi rác: hãy chọn rõ có hoàn điểm hay không.'),
    );

    expect(h.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('grant returns false: 500 with the pinned sentence, no notification', async () => {
    h.rewards.grant.mockResolvedValue(false);

    await expect(h.svc.cancel('a1', 'r1', { reason: 'Khách đổi ý' })).rejects.toThrow(
      new InternalServerErrorException('Không ghi được điểm hoàn cho lượt đổi quà, thao tác đã huỷ.'),
    );

    expect(h.notifier.giftCancelled).not.toHaveBeenCalled();
  });

  it('quà đang gắn một đơn (attachedOrderId): admin KHÔNG huỷ được, không hoàn điểm, không cộng kho, không mở giao dịch (P-T1-461)', async () => {
    h.prisma.wasteGiftRedemption.findUnique.mockResolvedValue({ ...ready, attachedOrderId: 'o1' });

    await expect(h.svc.cancel('a1', 'r1', { reason: 'Khách đổi ý' })).rejects.toThrow(new ConflictException(CANCEL_ATTACHED));

    expect(h.prisma.$transaction).not.toHaveBeenCalled();
    expect(h.tx.wasteGiftRedemption.updateMany).not.toHaveBeenCalled();
    expect(h.rewards.grant).not.toHaveBeenCalled();
    expect(h.tx.$executeRaw).not.toHaveBeenCalled();
    expect(h.notifier.giftCancelled).not.toHaveBeenCalled();
  });

  it('đơn vừa gắn quà SAU lúc đọc (count 0 và dòng hiện gắn đơn): báo đúng lý do gắn đơn, không hoàn điểm (P-T1-461)', async () => {
    h.tx.wasteGiftRedemption.updateMany.mockResolvedValue({ count: 0 });
    h.tx.wasteGiftRedemption.findUnique.mockResolvedValue({ status: 'READY', attachedOrderId: 'o1' });

    await expect(h.svc.cancel('a1', 'r1', { reason: 'Khách đổi ý' })).rejects.toThrow(new ConflictException(CANCEL_ATTACHED));

    expect(h.rewards.grant).not.toHaveBeenCalled();
    expect(h.tx.$executeRaw).not.toHaveBeenCalled();
  });

  it('a FULFILLED row is not cancellable; a row changed after the pre-read hits count 0 and writes nothing', async () => {
    h.prisma.wasteGiftRedemption.findUnique.mockResolvedValue({ ...ready, status: 'FULFILLED' });

    await expect(h.svc.cancel('a1', 'r1', { reason: 'Khách đổi ý' })).rejects.toThrow(new ConflictException('Chỉ huỷ được lượt đổi quà đang chờ nhận.'));
    expect(h.prisma.$transaction).not.toHaveBeenCalled();

    h.prisma.wasteGiftRedemption.findUnique.mockResolvedValue(ready);
    h.tx.wasteGiftRedemption.updateMany.mockResolvedValue({ count: 0 });

    await expect(h.svc.cancel('a1', 'r1', { reason: 'Khách đổi ý' })).rejects.toThrow(new ConflictException(ALREADY));

    expect(h.rewards.grant).not.toHaveBeenCalled();
    expect(h.tx.$executeRaw).not.toHaveBeenCalled();
    expect(writeEvent).not.toHaveBeenCalled();
    expect(h.notifier.giftCancelled).not.toHaveBeenCalled();
  });

  it('a STAFF caller is refused by assertActiveAdmin and nothing is written', async () => {
    h.setRole('STAFF');

    await expect(h.svc.cancel('a1', 'r1', { reason: 'Khách đổi ý' })).rejects.toBeInstanceOf(ForbiddenException);

    expect(h.prisma.$transaction).not.toHaveBeenCalled();
    expect(writeEvent).not.toHaveBeenCalled();
  });
});

describe('WasteGiftRedemptionsService.queue', () => {
  const user = { id: 'u1', fullName: 'Nguyễn Văn An', phone: '0987654321' };

  it('chờ trao xếp hạn gần nhất trước; đã trao và đã huỷ xếp mới nhất trước, để lượt vừa làm không rơi khỏi 200 dòng', async () => {
    h.setRole('ADMIN');
    h.prisma.wasteGiftRedemption.findMany.mockResolvedValue([]);
    const orderOf = async (q: Parameters<typeof h.svc.queue>[1]) => {
      await h.svc.queue('s1', q);
      return h.prisma.wasteGiftRedemption.findMany.mock.lastCall![0].orderBy;
    };
    const byDeadline = [{ claimExpiresAt: 'asc' }, { createdAt: 'asc' }];
    expect(await orderOf({})).toEqual(byDeadline);
    expect(await orderOf({ overdue: true, status: 'FULFILLED' })).toEqual(byDeadline);
    expect(await orderOf({ status: 'FULFILLED' })).toEqual([{ fulfilledAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }]);
    expect(await orderOf({ status: 'CANCELLED' })).toEqual([{ cancelledAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }]);
  });

  it('STAFF sees masked name and phone, the last two code characters, no code and no userId, and the overdue flag', async () => {
    h.setRole('STAFF');
    h.prisma.wasteGiftRedemption.findMany.mockResolvedValue([{ ...ready, claimExpiresAt: new Date(Date.now() - 86_400_000), user }]);

    const [row] = await h.svc.queue('s1', {});

    expect(row!.customerName).toBe(customerView(user, false).name);
    expect(row!.customerPhone).toBe(maskPhoneOrNull('0987654321'));
    expect(row!.codeLast2).toBe('GH');
    expect('code' in row!).toBe(false);
    expect('userId' in row!).toBe(false);
    expect(row!.overdue).toBe(true);
  });

  it('passes the cancel reason through so the queue can show an auto-cancel by deadline', async () => {
    h.prisma.wasteGiftRedemption.findMany.mockResolvedValue([{ ...ready, status: 'CANCELLED', cancelReason: 'Quá hạn nhận', user }]);

    const [row] = await h.svc.queue('a1', { status: 'CANCELLED' });

    expect(row!.cancelReason).toBe('Quá hạn nhận');
  });

  it('ADMIN sees the full code, userId, name and phone', async () => {
    h.prisma.wasteGiftRedemption.findMany.mockResolvedValue([{ ...ready, user }]);

    const [row] = await h.svc.queue('a1', {});

    expect(row).toEqual(expect.objectContaining({ code: 'QG-ABCDEFGH', userId: 'u1', customerName: 'Nguyễn Văn An', customerPhone: '0987654321', codeLast2: 'GH' }));
  });

  it('filters: overdue uses wasteGiftOverdueWhere(now), no filter is READY, an explicit status wins', async () => {
    const now = new Date('2026-10-17T03:00:00Z');
    jest.useFakeTimers().setSystemTime(now);

    await h.svc.queue('a1', { overdue: true });
    await h.svc.queue('a1', {});
    await h.svc.queue('a1', { status: 'FULFILLED' });

    const wheres = h.prisma.wasteGiftRedemption.findMany.mock.calls.map((c) => (c[0] as { where: unknown }).where);
    expect(wheres[0]).toEqual(wasteGiftOverdueWhere(now));
    expect(wheres[1]).toEqual({ status: 'READY' });
    expect(wheres[2]).toEqual({ status: 'FULFILLED' });
    expect(h.prisma.wasteGiftRedemption.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ claimExpiresAt: 'asc' }, { createdAt: 'asc' }],
        take: 200,
        include: { user: { select: { id: true, fullName: true, phone: true } } },
      }),
    );
  });
});

describe('WasteGiftRedemptionsService.expireOverdue', () => {
  const NOW = new Date('2026-11-20T01:00:00Z');
  const overdueRow = { ...ready, claimExpiresAt: new Date('2026-11-19T00:00:00Z') };

  it('cancels with a guard on READY + overdue, refunds pointsCost through rewards.grant, restocks, one SYSTEM event, one notice', async () => {
    h.prisma.wasteGiftRedemption.findMany.mockResolvedValueOnce([{ id: 'r1' }]);
    h.tx.wasteGiftRedemption.findUnique.mockResolvedValue(overdueRow);

    const res = await h.svc.expireOverdue(NOW);

    expect(res).toEqual({ expired: 1, failed: 0, held: 0 });
    expect(h.prisma.wasteGiftRedemption.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { ...wasteGiftOverdueWhere(NOW), attachedOrderId: null } }));
    expect(h.tx.wasteGiftRedemption.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', status: 'READY', claimExpiresAt: { lt: new Date('2026-11-19T17:00:00Z') }, attachedOrderId: null },
      data: { status: 'CANCELLED', cancelledAt: NOW, cancelledByUserId: null, cancelReason: 'Quá hạn nhận', refundedPoints: 30_000 },
    });
    expect(h.rewards.grant).toHaveBeenCalledWith('u1', 30_000, 'GIFT_REFUND:QG-ABCDEFGH', 'GIFT_REFUND', 'r1', h.tx, expect.any(Date));
    expect(h.tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(writeEvent).toHaveBeenCalledTimes(1);
    expect(writeEvent).toHaveBeenCalledWith(
      h.tx,
      expect.objectContaining({
        kind: 'GIFT_EXPIRED',
        actorUserId: null,
        actorRole: 'SYSTEM',
        giftRedemptionId: 'r1',
        meta: expect.objectContaining({ before: { status: 'READY' }, after: { status: 'CANCELLED', refundedPoints: 30_000 } }),
      }),
    );
    expect(h.notifier.giftExpired).toHaveBeenCalledTimes(1);
    expect(h.notifier.giftExpired).toHaveBeenCalledWith('u1', { id: 'r1', giftName: 'Túi vải Tubu' }, 30_000);
  });

  it.each([
    ['blocked customer', () => h.tx.wasteUserFlags.findUnique.mockResolvedValue({ blockedAt: new Date() })],
    ['customer with a REVERSED request', () => h.tx.wasteRequest.count.mockResolvedValue(1)],
    ['account blocked at user level (no waste flag)', () => h.tx.user.findUnique.mockResolvedValue({ isBlocked: true, metadata: null })],
    ['anonymized account', () => h.tx.user.findUnique.mockResolvedValue({ isBlocked: false, metadata: { anonymizedAt: '2026-11-01T00:00:00.000Z' } })],
  ])('%s: the cron leaves the gift READY for the admin, no refund, no event, no notice', async (_n, arrange) => {
    h.prisma.wasteGiftRedemption.findMany.mockResolvedValueOnce([{ id: 'r1' }]);
    h.tx.wasteGiftRedemption.findUnique.mockResolvedValue(overdueRow);
    arrange();

    expect(await h.svc.expireOverdue(NOW)).toEqual({ expired: 0, failed: 0, held: 1 });

    expect(h.tx.wasteGiftRedemption.updateMany).not.toHaveBeenCalled();
    expect(h.rewards.grant).not.toHaveBeenCalled();
    expect(writeEvent).not.toHaveBeenCalled();
    expect(h.notifier.giftExpired).not.toHaveBeenCalled();
  });

  it('quà quá hạn nhưng đang gắn một đơn mua (gắn sau lúc quét danh sách): bỏ qua, không huỷ, không hoàn điểm, không báo khách', async () => {
    h.prisma.wasteGiftRedemption.findMany.mockResolvedValueOnce([{ id: 'r1' }]);
    h.tx.wasteGiftRedemption.findUnique.mockResolvedValue({ ...overdueRow, attachedOrderId: 'o1' });

    expect(await h.svc.expireOverdue(NOW)).toEqual({ expired: 0, failed: 0, held: 0 });

    expect(h.tx.wasteGiftRedemption.updateMany).not.toHaveBeenCalled();
    expect(h.rewards.grant).not.toHaveBeenCalled();
    expect(writeEvent).not.toHaveBeenCalled();
    expect(h.notifier.giftExpired).not.toHaveBeenCalled();
  });

  it('phân trang cũng giữ điều kiện chưa gắn đơn', async () => {
    const page = Array.from({ length: 200 }, (_, i) => ({ id: `r${String(i).padStart(3, '0')}` }));
    h.prisma.wasteGiftRedemption.findMany.mockResolvedValueOnce(page).mockResolvedValueOnce([]);
    h.tx.wasteGiftRedemption.findUnique.mockResolvedValue(null);

    await h.svc.expireOverdue(NOW);

    expect(h.prisma.wasteGiftRedemption.findMany.mock.calls[1]![0].where).toEqual({
      AND: [{ ...wasteGiftOverdueWhere(NOW), attachedOrderId: null }, { id: { gt: 'r199' } }],
    });
  });

  it('lost the race to the desk (count 0): no refund, no event, no notice', async () => {
    h.prisma.wasteGiftRedemption.findMany.mockResolvedValueOnce([{ id: 'r1' }]);
    h.tx.wasteGiftRedemption.findUnique.mockResolvedValue(overdueRow);
    h.tx.wasteGiftRedemption.updateMany.mockResolvedValue({ count: 0 });

    expect(await h.svc.expireOverdue(NOW)).toEqual({ expired: 0, failed: 0, held: 0 });

    expect(h.rewards.grant).not.toHaveBeenCalled();
    expect(writeEvent).not.toHaveBeenCalled();
    expect(h.notifier.giftExpired).not.toHaveBeenCalled();
  });

  it('a failing row is counted and the next one still runs', async () => {
    h.prisma.wasteGiftRedemption.findMany.mockResolvedValueOnce([{ id: 'r1' }, { id: 'r2' }]);
    h.tx.wasteGiftRedemption.findUnique.mockResolvedValue(overdueRow);
    h.rewards.grant.mockRejectedValueOnce(new Error('boom')).mockResolvedValue(true);

    expect(await h.svc.expireOverdue(NOW)).toEqual({ expired: 1, failed: 1, held: 0 });
    expect(h.notifier.giftExpired).toHaveBeenCalledTimes(1);
  });

  it('nothing overdue: nothing touched', async () => {
    expect(await h.svc.expireOverdue(NOW)).toEqual({ expired: 0, failed: 0, held: 0 });
    expect(h.prisma.$transaction).not.toHaveBeenCalled();
  });
});
