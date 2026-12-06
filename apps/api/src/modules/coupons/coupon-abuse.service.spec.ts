import { BadRequestException, Logger } from '@nestjs/common';
import { resetWarnThrottleForTest } from '../../common/warn-throttled';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';
import { COUPON_ABUSE_EVENT, CouponAbuseGuard } from './coupon-abuse.service';
import { COUPON_PER_PERSON_CODE } from './coupon-abuse';

const ADDR = { recipient: 'A', phone: '0912345678', street: '12 ngõ 34 Cầu Giấy', ward: 'Dịch Vọng', district: 'Cầu Giấy', province: 'Hà Nội' };

function setup(opts: { mode?: unknown; perUserLimit?: number; priors?: { userId: string; orderId: string; addr: Record<string, unknown> }[]; configFails?: boolean } = {}) {
  const priors = opts.priors ?? [];
  const prisma = {
    coupon: { findUnique: jest.fn().mockResolvedValue({ id: 'c1', perUserLimit: opts.perUserLimit ?? 1 }) },
    couponRedemption: { findMany: jest.fn().mockResolvedValue(priors.map((p) => ({ userId: p.userId, orderId: p.orderId }))) },
    order: {
      findMany: jest.fn().mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) =>
        priors.filter((p) => where.id.in.includes(p.orderId)).map((p) => ({ id: p.orderId, shippingAddress: p.addr })),
      ),
    },
  };
  const config = { get: opts.configFails ? jest.fn().mockRejectedValue(new Error('db')) : jest.fn().mockResolvedValue(opts.mode) };
  const analytics = { recordBestEffort: jest.fn().mockResolvedValue(undefined) };
  const guard = new CouponAbuseGuard(prisma as unknown as PrismaService, config as unknown as SystemConfigService, analytics as unknown as AnalyticsEventsService);
  return { guard, prisma, analytics };
}
const input = { code: 'TUBU1212', userId: 'u1', shippingAddress: ADDR, platform: 'web' as const };
const sameRow = { userId: 'u2', orderId: 'o2', addr: ADDR };

describe('CouponAbuseGuard.enforce', () => {
  it('mặc định (chưa cấu hình) là report: ghi sự kiện, KHÔNG chặn', async () => {
    const { guard, analytics } = setup({ mode: undefined, priors: [sameRow] });
    await expect(guard.enforce(input)).resolves.toBeUndefined();
    expect(analytics.recordBestEffort).toHaveBeenCalledTimes(1);
    const ev = analytics.recordBestEffort.mock.calls[0]![0];
    expect(ev).toMatchObject({ eventName: COUPON_ABUSE_EVENT, userId: 'u1', platform: 'web', props: { couponCode: 'TUBU1212', matchedOn: 'both', otherAccounts: 1, priorUserIds: ['u2'], blocked: false, mode: 'report' } });
  });

  it('sự kiện không chứa số điện thoại hay địa chỉ thô, chỉ dấu băm', async () => {
    const { guard, analytics } = setup({ mode: 'report', priors: [sameRow] });
    await guard.enforce(input);
    const json = JSON.stringify(analytics.recordBestEffort.mock.calls[0]![0]);
    for (const secret of ['0912345678', '912345678', 'Cầu Giấy', 'ngõ 34', 'Dịch Vọng']) expect(json).not.toContain(secret);
    expect(analytics.recordBestEffort.mock.calls[0]![0].props.phoneMark).toMatch(/^[0-9a-f]{16}$/);
  });

  it('block: ghi sự kiện rồi từ chối 400 COUPON_PER_PERSON kèm lời nhắn bỏ mã', async () => {
    const { guard, analytics } = setup({ mode: 'block', priors: [sameRow] });
    const err = await guard.enforce(input).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).getResponse()).toMatchObject({ code: COUPON_PER_PERSON_CODE, message: expect.stringContaining('bỏ mã') });
    expect(analytics.recordBestEffort.mock.calls[0]![0].props).toMatchObject({ blocked: true, mode: 'block' });
  });

  it('off: không đọc gì, không ghi, không chặn', async () => {
    const { guard, prisma, analytics } = setup({ mode: 'off', priors: [sameRow] });
    await guard.enforce(input);
    expect(prisma.coupon.findUnique).not.toHaveBeenCalled();
    expect(analytics.recordBestEffort).not.toHaveBeenCalled();
  });

  it('cấu hình hỏng hay giá trị lạ: về report (không tự bật chặn); lỗi đọc cấu hình cũng vậy', async () => {
    for (const mode of ['BLOCK', 'chan', 5, null]) {
      const { guard } = setup({ mode, priors: [sameRow] });
      await expect(guard.enforce(input)).resolves.toBeUndefined();
    }
    const { guard, analytics } = setup({ configFails: true, priors: [sameRow] });
    await expect(guard.enforce(input)).resolves.toBeUndefined();
    expect(analytics.recordBestEffort.mock.calls[0]![0].props.mode).toBe('report');
  });

  it('không trùng (khác SĐT và địa chỉ), mã không giới hạn theo người: không ghi, không chặn', async () => {
    const other = { recipient: 'B', phone: '0987654321', street: '99 Lê Lợi', ward: 'Bến Nghé', district: 'Quận 1', province: 'Hồ Chí Minh' };
    for (const setupOpts of [
      { mode: 'block', priors: [{ userId: 'u2', orderId: 'o2', addr: other }] },
      { mode: 'block', perUserLimit: 0, priors: [sameRow] },
    ]) {
      const { guard, analytics } = setup(setupOpts);
      await expect(guard.enforce(input)).resolves.toBeUndefined();
      expect(analytics.recordBestEffort).not.toHaveBeenCalled();
    }
  });

  it('block: chỉ trùng địa chỉ (khác SĐT) thì chỉ báo cáo, KHÔNG chặn; trùng SĐT khác địa chỉ thì chặn', async () => {
    const otherPhone = { ...ADDR, phone: '0987654321' };
    const a = setup({ mode: 'block', priors: [{ ...sameRow, addr: otherPhone }] });
    await expect(a.guard.enforce(input)).resolves.toBeUndefined();
    expect(a.analytics.recordBestEffort.mock.calls[0]![0].props).toMatchObject({ matchedOn: 'address', blocked: false });
    const otherAddr = { ...ADDR, street: '77 Phố Huế', ward: 'Ngô Thì Nhậm', district: 'Hai Bà Trưng' };
    const b = setup({ mode: 'block', priors: [{ ...sameRow, addr: otherAddr }] });
    await expect(b.guard.enforce(input)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lỗi đọc dữ liệu ở chế độ block không làm hỏng đơn (nuốt, không chặn)', async () => {
    const { guard, prisma } = setup({ mode: 'block', priors: [sameRow] });
    prisma.couponRedemption.findMany.mockRejectedValue(new Error('db down'));
    await expect(guard.enforce(input)).resolves.toBeUndefined();
  });

  it('chỉ đọc lượt dùng của TÀI KHOẢN KHÁC có đơn, giới hạn số dòng quét', async () => {
    const { guard, prisma } = setup({ mode: 'report', priors: [] });
    await guard.enforce(input);
    expect(prisma.couponRedemption.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { couponId: 'c1', userId: { not: 'u1' }, orderId: { not: null } }, take: 3000 }));
  });
});

describe('CouponAbuseGuard.mode: đọc cấu hình lỗi (P-T-415)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    resetWarnThrottleForTest();
  });
  it('lỗi đọc cấu hình: vẫn trả chế độ mặc định (không đổi hành vi khách) nhưng log warn; lặp nhiều lần chỉ một dòng mỗi phút', async () => {
    resetWarnThrottleForTest();
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { guard } = setup({ configFails: true });
    const modes = await Promise.all([guard.mode(), guard.mode(), guard.mode()]);
    expect(modes).toEqual(['report', 'report', 'report']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain('db');
  });
});
