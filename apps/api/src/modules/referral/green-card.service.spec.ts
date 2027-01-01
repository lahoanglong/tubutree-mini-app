import { NotFoundException } from '@nestjs/common';
import { GreenCardService } from './green-card.service';
import { REFERRAL_FIRST_ORDER_MIN_KEY, REFERRAL_VIRAL_ENABLED_KEY } from './viral-config';

function make(
  opts: {
    cfg?: Record<string, unknown>;
    user?: Record<string, unknown>;
    album?: () => Promise<unknown>;
    wasteSum?: number | null;
    monthCount?: number;
    /** Tài khoản từng nhận link mời khi là khách vãng lai. */
    invitedAsGuest?: boolean;
    event?: () => Promise<unknown>;
  } = {},
) {
  const cfg: Record<string, unknown> = { [REFERRAL_VIRAL_ENABLED_KEY]: true, ...opts.cfg };
  const prisma = {
    $queryRaw: jest.fn(async () => [{ marked: opts.invitedAsGuest === true }]),
    user: {
      findUniqueOrThrow: jest.fn(async () => ({ referralCode: 'TUBU123', role: 'CUSTOMER', isBlocked: false, metadata: null, phone: '0901111111', phoneVerifiedAt: null, zaloId: 'zalo-u', ...opts.user })),
    },
    pointsTransaction: {
      findMany: jest.fn(async () =>
        Array.from({ length: opts.monthCount ?? 0 }, (_, i) => ({ reason: `REFERRAL_FIRST_ORDER_REFERRER:f${i}`, refId: `o-f${i}` })),
      ),
      count: jest.fn(async () => 0),
    },
    wasteRequestLine: { aggregate: jest.fn(async () => ({ _sum: { receivedQty: opts.wasteSum === undefined ? 7 : opts.wasteSum } })) },
    seasonalEvent: { findFirst: jest.fn(opts.event ?? (async () => null)) },
    // Đơn đầu của các bạn còn giao thành công, chưa trả.
    order: { findMany: jest.fn(async (a: { where: { id: { in: string[] } } }) => a.where.id.in.map((id) => ({ id, subtotal: 250_000 }))) },
    returnRequest: { findMany: jest.fn(async () => []) },
    orderItem: { findMany: jest.fn(async () => []) },
  };
  const config = { get: async <T,>(k: string, fb?: T) => (k in cfg ? (cfg[k] as T) : (fb as T)) };
  const album = { album: jest.fn(opts.album ?? (async () => ({ seen: 12, total: 40, mastered: 3 }))) };
  return { svc: new GreenCardService(prisma as never, config as never, album as never), prisma, album };
}

describe('GreenCardService.card', () => {
  it('cờ tắt: 404, không đọc gì', async () => {
    const { svc, prisma } = make({ cfg: { [REFERRAL_VIRAL_ENABLED_KEY]: false } });
    await expect(svc.card('u1')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.user.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('đủ số: thẻ đã mở, vỏ đã đổi (chỉ yêu cầu đã hoàn tất của chính khách), mã mời, luật thưởng đơn đầu', async () => {
    const { svc, prisma, album } = make({ cfg: { [REFERRAL_FIRST_ORDER_MIN_KEY]: 250_000 } });
    expect(await svc.card('u1')).toEqual({
      referralCode: 'TUBU123',
      album: { seen: 12, total: 40 },
      wasteItems: 7,
      firstOrderReward: { points: 100, minOrderAmount: 250_000 },
      earnsPoints: true,
      wheelSpins: null,
    });
    expect(album.album).toHaveBeenCalledWith('u1', { summary: true });
    expect(prisma.wasteRequestLine.aggregate).toHaveBeenCalledWith({ where: { request: { userId: 'u1', status: 'COMPLETED' } }, _sum: { receivedQty: true } });
  });

  it('Sổ tay tắt (404) hoặc lỗi: thẻ vẫn trả, album null; chưa đổi rác: 0', async () => {
    const { svc } = make({ album: async () => Promise.reject(new NotFoundException()), wasteSum: null });
    expect(await svc.card('u1')).toMatchObject({ album: null, wasteItems: 0 });
  });

  it.each([
    ['CTV', { role: 'AFFILIATE' }],
    ['khách chưa xác thực', { phone: null, zaloId: 'guest_abc' }],
    ['tài khoản bị khoá', { isBlocked: true }],
    ['chủ gian hàng mẫu', { metadata: { sampleStorefront: true } }],
  ])('không hứa thưởng khi máy chủ sẽ không trả: %s', async (_name, user) => {
    const { svc } = make({ user });
    expect(await svc.card('u1')).toMatchObject({ earnsPoints: false });
  });

  it('từng mời khi là khách vãng lai: chưa xác minh SĐT thì không hứa, xác minh rồi thì hứa lại', async () => {
    expect(await make({ invitedAsGuest: true }).svc.card('u1')).toMatchObject({ earnsPoints: false });
    expect(await make({ invitedAsGuest: true, user: { phoneVerifiedAt: new Date() } }).svc.card('u1')).toMatchObject({ earnsPoints: true });
  });

  it('đã đủ trần tháng: thẻ không hứa thưởng nữa', async () => {
    expect(await make({ monthCount: 10 }).svc.card('u1')).toMatchObject({ earnsPoints: false });
    expect(await make({ monthCount: 9 }).svc.card('u1')).toMatchObject({ earnsPoints: true });
  });

  describe('wheelSpins: lượt quay thêm cho mỗi bạn đặt đơn đầu (nhiệm vụ FRIEND_FIRST_ORDER)', () => {
    const WHEEL_ON = { 'event_wheel.enabled': true };
    const event = (max = 5) => async () => ({
      id: 'ev1',
      startsAt: new Date('2026-12-01T00:00:00Z'),
      endsAt: new Date('2099-12-31T00:00:00Z'),
      missions: [{ ticketsReward: 2, maxCompletions: max }],
    });

    it('vòng quay tắt: không hứa, không đọc sự kiện', async () => {
      const { svc, prisma } = make({ event: event() });
      expect(await svc.card('u1')).toMatchObject({ wheelSpins: null });
      expect(prisma.seasonalEvent.findFirst).not.toHaveBeenCalled();
    });

    it('sự kiện đang mở có nhiệm vụ: hứa số lượt của nhiệm vụ', async () => {
      const { svc, prisma } = make({ cfg: WHEEL_ON, event: event() });
      expect(await svc.card('u1')).toMatchObject({ earnsPoints: true, wheelSpins: 2 });
      const where = (prisma.seasonalEvent.findFirst.mock.calls[0] as unknown as [{ where: Record<string, unknown> }])[0].where;
      expect(where).toMatchObject({ isActive: true });
    });

    it('Zalo chưa có SĐT: vòng quay không cho nhận lượt nên không hứa', async () => {
      const { svc } = make({ cfg: WHEEL_ON, event: event(), user: { phone: null, zaloId: 'zalo-u' } });
      expect(await svc.card('u1')).toMatchObject({ wheelSpins: null });
    });

    it('không có sự kiện mở, đã nhận đủ số lần, hay tài khoản không nhận thưởng đơn đầu: không hứa', async () => {
      expect(await make({ cfg: WHEEL_ON }).svc.card('u1')).toMatchObject({ wheelSpins: null });
      expect(await make({ cfg: WHEEL_ON, event: event(3), monthCount: 3 }).svc.card('u1')).toMatchObject({ wheelSpins: null });
      expect(await make({ cfg: WHEEL_ON, event: event(), user: { role: 'AFFILIATE' } }).svc.card('u1')).toMatchObject({
        earnsPoints: false,
        wheelSpins: null,
      });
    });

    it('đọc sự kiện lỗi: thẻ vẫn trả, chỉ không hứa lượt', async () => {
      const { svc } = make({ cfg: WHEEL_ON, event: async () => Promise.reject(new Error('db')) });
      expect(await svc.card('u1')).toMatchObject({ referralCode: 'TUBU123', wheelSpins: null });
    });
  });
});
