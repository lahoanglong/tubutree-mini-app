import 'reflect-metadata';
import { BadRequestException, type ForbiddenException } from '@nestjs/common';
import { THROTTLER_LIMIT, THROTTLER_TTL } from '@nestjs/throttler/dist/throttler.constants';
import { GUEST_ORDER_BLOCK_REASONS } from '@tubutree/shared-types';
import { GuestCheckoutController } from './guest-checkout.controller';
import { GuestCheckoutService, GUEST_LIMIT, GUEST_LIMIT_MESSAGE } from './guest-checkout.service';
import { GUEST_DAILY_IP_CAP_DEFAULT, readGuestCheckoutSettings } from './guest-checkout.config';
import { GUEST_ORDER_BLOCKED_EVENT, guestOrderBlockStats } from './guest-order-block-stats';

const PHONE = '0901234567';
const IP = '203.0.113.7';
const DEVICE = 'w_may-khach-1';

type Counts = { open?: number; window?: number; ip?: number; device?: number };
interface Over {
  blockedPhones?: string[];
  userBlocked?: boolean;
  placeOrder?: jest.Mock;
}

function txWith(counts: Counts) {
  const row = { open: 0n, window: 0n, ip: 0n, device: 0n, ...Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, BigInt(v)])) };
  return { $executeRaw: jest.fn().mockResolvedValue(0), $queryRaw: jest.fn().mockResolvedValue([row]) };
}

function setup(counts: Counts = {}, over: Over = {}) {
  const recordBestEffort = jest.fn().mockResolvedValue(undefined);
  const placeOrder =
    over.placeOrder ??
    jest.fn(async (_u: string, _d: unknown, _k: string, _p: string, ctx: { assertCaps: (t: unknown) => Promise<void> }) => {
      await ctx.assertCaps(txWith(counts));
      return { id: 'o1' };
    });
  const prisma = {
    order: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'o1', code: 'TB1', status: 'CONFIRMED', paymentMethod: 'COD', total: 100, checkoutGroup: null, guestTokenHash: null, createdAt: new Date(0) }),
    },
  };
  const values: Record<string, unknown> = { 'web.guest_checkout_enabled': true, 'checkout.guest_blocked_phones': over.blockedPhones ?? [] };
  const config = { get: jest.fn(async (key: string, fallback: unknown) => (key in values ? values[key] : fallback)) };
  const auth = { ensureGuestUser: jest.fn().mockResolvedValue({ id: 'g1', phone: null, zaloId: `guest_${DEVICE}`, isBlocked: over.userBlocked === true }) };
  const env = { get: () => 'bi-mat-thu' };
  const svc = new GuestCheckoutService(prisma as never, { placeOrder } as never, auth as never, {} as never, config as never, { recordBestEffort } as never, env as never, {} as never);
  const priv = svc as unknown as Record<string, unknown>;
  priv.syncCart = jest.fn().mockResolvedValue(undefined);
  priv.addressFor = jest.fn().mockResolvedValue('addr1');
  const place = (dto: Record<string, unknown> = {}) =>
    svc.placeOrder(
      { deviceId: DEVICE, ip: IP },
      { address: { phone: PHONE }, lines: [], paymentMethod: 'COD', trackingKey: 'k'.repeat(32), fillMs: 60_000, ...dto } as never,
      'a'.repeat(32),
    );
  const blocks = () => recordBestEffort.mock.calls.map((c) => c[0]).filter((e) => e.eventName === GUEST_ORDER_BLOCKED_EVENT);
  return { place, blocks };
}

async function expectRefused(p: Promise<unknown>) {
  const err = (await p.then(
    () => null,
    (e: unknown) => e,
  )) as ForbiddenException;
  // Câu trả cho khách không lộ lớp nào đã chặn.
  expect(err.getResponse()).toEqual({ statusCode: 403, error: 'Forbidden', code: GUEST_LIMIT, message: GUEST_LIMIT_MESSAGE });
}

describe('trần đặt đơn không đăng nhập: đếm lượt bị chặn theo loại trần', () => {
  it.each<[string, Counts, string]>([
    ['cùng mạng', { ip: 20 }, 'NETWORK'],
    ['SĐT còn đơn chưa xong', { open: 2 }, 'PHONE_OPEN'],
    ['SĐT trong 30 ngày', { window: 4 }, 'PHONE_WINDOW'],
    ['cùng máy', { device: 3 }, 'DEVICE'],
    // Nới trần mạng không cứu được hai đơn này nên không tính cho mạng.
    ['chạm cả SĐT lẫn mạng', { window: 4, ip: 20 }, 'PHONE_WINDOW'],
    ['chạm cả máy lẫn mạng', { device: 3, ip: 20 }, 'DEVICE'],
  ])('%s: đếm đúng một lượt, chỉ mang loại trần', async (_name, counts, reason) => {
    const s = setup(counts);
    await expectRefused(s.place());
    // toEqual cả sự kiện: không SĐT, địa chỉ mạng, mã máy hay tài khoản, kể cả dạng băm.
    expect(s.blocks()).toEqual([{ eventName: GUEST_ORDER_BLOCKED_EVENT, platform: 'web', props: { reason } }]);
  });

  it.each<[string, Over, Record<string, unknown>]>([
    ['ô bẫy', {}, { website: 'http://x' }],
    ['điền quá nhanh', {}, { fillMs: 500 }],
    ['SĐT trong danh sách chặn', { blockedPhones: [PHONE] }, {}],
    ['máy bị khoá', { userBlocked: true }, {}],
  ])('bộ lọc (%s): đếm một lượt FILTER', async (_name, over, dto) => {
    const s = setup({}, over);
    await expectRefused(s.place(dto));
    expect(s.blocks().map((e) => e.props)).toEqual([{ reason: 'FILTER' }]);
  });

  it('đơn thứ 20 cùng một mạng, khác SĐT và khác máy: đặt được, không đếm', async () => {
    const s = setup({ ip: 19 });
    await expect(s.place()).resolves.toMatchObject({ code: 'TB1' });
    expect(s.blocks()).toEqual([]);
  });

  it('gửi lại đúng đơn đã đặt (checkout trả đơn cũ dù trần đã đầy): không đếm là bị chặn', async () => {
    const placeOrder = jest.fn(async (_u: string, _d: unknown, _k: string, _p: string, ctx: { assertCaps: (t: unknown) => Promise<void> }) => {
      await ctx.assertCaps(txWith({ ip: 20 })).catch(() => undefined);
      return { id: 'o1' };
    });
    const s = setup({}, { placeOrder });
    await s.place();
    expect(s.blocks()).toEqual([]);
  });

  it('lỗi khác của lần đặt (hết hàng): không đếm là bị chặn', async () => {
    const s = setup({}, { placeOrder: jest.fn().mockRejectedValue(new BadRequestException('hết hàng')) });
    await expect(s.place()).rejects.toBeInstanceOf(BadRequestException);
    expect(s.blocks()).toEqual([]);
  });
});

describe('trần theo mạng: mặc định và số admin đặt', () => {
  const read = (value: unknown) =>
    readGuestCheckoutSettings({
      get: (async (key: string, fallback: unknown) => (key === 'checkout.guest_daily_ip_cap' && value !== undefined ? value : fallback)) as never,
    });

  it('mặc định 20 đơn mỗi 24 giờ; admin đặt số khác thì theo số đó', async () => {
    expect(GUEST_DAILY_IP_CAP_DEFAULT).toBe(20);
    expect((await read(undefined)).dailyIpCap).toBe(20);
    expect((await read(8)).dailyIpCap).toBe(8);
  });

  it('mỗi phút một mạng gửi được 10 lượt đặt, đúng mức cao nhất rate-limit-scan cho phép', () => {
    expect(Reflect.getMetadata(`${THROTTLER_LIMIT}default`, GuestCheckoutController.prototype.placeOrder)).toBe(10);
    expect(Reflect.getMetadata(`${THROTTLER_TTL}default`, GuestCheckoutController.prototype.placeOrder)).toBe(60_000);
  });
});

describe('guestOrderBlockStats', () => {
  it('đủ mọi loại kể cả 0, bigint thành number, bỏ lý do lạ, lọc theo kỳ', async () => {
    const $queryRaw = jest.fn().mockResolvedValue([
      { event: 'guest_order_placed', reason: null, n: 12n },
      { event: GUEST_ORDER_BLOCKED_EVENT, reason: 'NETWORK', n: 3n },
      { event: GUEST_ORDER_BLOCKED_EVENT, reason: 'LA', n: 9n },
    ]);
    const since = new Date('2026-12-24T17:00:00.000Z');
    const until = new Date('2026-12-25T09:00:00.000Z');
    const out = await guestOrderBlockStats({ $queryRaw } as never, since, until);
    expect(out).toEqual({ placed: 12, blocked: { NETWORK: 3, PHONE_OPEN: 0, PHONE_WINDOW: 0, DEVICE: 0, FILTER: 0 } });
    expect(Object.keys(out.blocked)).toEqual([...GUEST_ORDER_BLOCK_REASONS]);
    expect($queryRaw.mock.calls[0]).toEqual(expect.arrayContaining([since.toISOString(), until.toISOString()]));
  });
});
