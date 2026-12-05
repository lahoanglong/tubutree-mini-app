import { VouchersService } from './vouchers.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { phoneIdentityHash } from '../auth/web-login/phone-otp.rules';

jest.mock('../../common/cron-leader/run-exclusive');

interface FakeUser {
  id: string;
  phone: string | null;
  /** Mặc định đã xác minh khi có số. */
  verified?: boolean;
}
interface FakeCoupon {
  code: string;
  scopeMeta?: Record<string, unknown> | null;
  isActive?: boolean;
  endAt?: Date;
}

const PHONE = '0912345678';

/** Prisma giả có trạng thái: coupon.code @unique (create trùng ném P2002) để thử đua thật giữa hai đường cấp. */
function makeWorld(users: FakeUser[], seed: FakeCoupon[] = []) {
  const coupons = new Map<string, FakeCoupon>(seed.map((c) => [c.code, c]));
  const notify = jest.fn().mockResolvedValue(true);
  const prisma = {
    user: {
      findFirst: jest.fn(async ({ where }: { where: { id: string } }) => {
        const u = users.find((x) => x.id === where.id);
        return u ? { id: u.id, phone: u.phone, phoneVerifiedAt: u.phone && u.verified !== false ? new Date() : null } : null;
      }),
      findMany: jest.fn(async ({ where }: { where: { phone?: { in: string[] }; id?: { not: string } } }) => {
        if (where.phone) return users.filter((u) => u.phone && u.verified !== false && where.phone!.in.includes(u.phone) && u.id !== where.id?.not).map((u) => ({ id: u.id }));
        return users.map((u) => ({ id: u.id, phone: u.phone, phoneVerifiedAt: u.phone && u.verified !== false ? new Date() : null }));
      }),
    },
    coupon: {
      findUnique: jest.fn(async ({ where }: { where: { code: string } }) => coupons.get(where.code) ?? null),
      findFirst: jest.fn(async ({ where }: { where: { code: { in: string[] } } }) => {
        for (const code of where.code.in) {
          const c = coupons.get(code);
          if (c && c.scopeMeta?.reason === 'WELCOME') return c;
        }
        return null;
      }),
      create: jest.fn(async ({ data }: { data: FakeCoupon }) => {
        await Promise.resolve();
        if (coupons.has(data.code)) throw Object.assign(new Error('dup'), { code: 'P2002' });
        coupons.set(data.code, data);
        return data;
      }),
    },
  } as unknown as PrismaService;
  const config = { get: async <T>(_k: string, fb?: T) => fb as T } as unknown as SystemConfigService;
  const svc = new VouchersService(prisma, config, { notify, notifySafe: notify } as unknown as NotificationsService);
  const live = () => [...coupons.values()].filter((c) => c.scopeMeta?.reason === 'WELCOME');
  return { svc, coupons, notify, live };
}

describe('voucher chào mừng: mỗi NGƯỜI một lần (W300c)', () => {
  it('OTP trước, Zalo sau: tài khoản Zalo không lưu số vẫn bị chặn khi truyền số Zalo trả về', async () => {
    const w = makeWorld(
      [{ id: 'otp', phone: PHONE }, { id: 'zalo', phone: null }],
      [{ code: 'WELCOME-OTP', scopeMeta: { userId: 'otp', reason: 'WELCOME' } }],
    );
    expect(await w.svc.grantWelcomeNow('zalo', { becameRealNow: true, personPhone: PHONE })).toBe(false);
    expect(w.live().map((c) => c.scopeMeta?.userId)).toEqual(['otp']);
    expect(w.notify).not.toHaveBeenCalled();
  });

  it('OTP trước, Zalo sau: cron giờ sau không cấp bù cho tài khoản Zalo đã bị chặn', async () => {
    const w = makeWorld(
      [{ id: 'otp', phone: PHONE }, { id: 'zalo', phone: null }],
      [{ code: 'WELCOME-OTP', scopeMeta: { userId: 'otp', reason: 'WELCOME' } }],
    );
    await w.svc.grantWelcomeNow('zalo', { becameRealNow: true, personPhone: PHONE });
    await w.svc.welcomeVouchers();
    expect(w.live().map((c) => c.scopeMeta?.userId)).toEqual(['otp']);
    expect(w.notify).not.toHaveBeenCalled();
  });

  it('Zalo trước, OTP sau: tài khoản OTP cùng số không nhận thêm mã', async () => {
    const w = makeWorld([{ id: 'zalo', phone: PHONE }, { id: 'otp', phone: PHONE }]);
    expect(await w.svc.grantWelcomeNow('zalo', { becameRealNow: true, personPhone: PHONE })).toBe(true);
    expect(await w.svc.grantWelcomeNow('otp', { becameRealNow: true, personPhone: PHONE })).toBe(false);
    expect(w.live().map((c) => c.scopeMeta?.userId)).toEqual(['zalo']);
    expect(w.notify).toHaveBeenCalledTimes(1);
  });

  it('Zalo trước (số không lưu), OTP sau: chặn theo mã băm số, không cần tài khoản có số', async () => {
    const w = makeWorld([{ id: 'zalo', phone: null }, { id: 'otp', phone: PHONE }]);
    expect(await w.svc.grantWelcomeNow('zalo', { becameRealNow: true, personPhone: PHONE })).toBe(true);
    expect(await w.svc.grantWelcomeNow('otp', { becameRealNow: true, personPhone: PHONE })).toBe(false);
    expect(w.live()).toHaveLength(1);
  });

  it('chạy song song hai đường cấp cùng một người: đúng một mã, một tin nhắn', async () => {
    const w = makeWorld([{ id: 'zalo', phone: null }, { id: 'otp', phone: PHONE }]);
    const [a, b] = await Promise.all([
      w.svc.grantWelcomeNow('zalo', { becameRealNow: true, personPhone: PHONE }),
      w.svc.grantWelcomeNow('otp', { becameRealNow: true, personPhone: PHONE }),
    ]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    expect(w.live()).toHaveLength(1);
    expect(w.notify).toHaveBeenCalledTimes(1);
  });

  it('chạy song song cả cron (cả hai tài khoản đều biết số): vẫn một mã cho một người', async () => {
    const w = makeWorld([{ id: 'zalo', phone: PHONE }, { id: 'otp', phone: PHONE }]);
    await Promise.all([
      w.svc.grantWelcomeNow('zalo', { becameRealNow: true, personPhone: PHONE }),
      w.svc.grantWelcomeNow('otp', { becameRealNow: true, personPhone: PHONE }),
      w.svc.welcomeVouchers(),
    ]);
    expect(w.live()).toHaveLength(1);
  });

  it('cron: hai tài khoản cùng số đã xác minh, một bên đã có mã cũ (trước khi có luật) → bên kia không được cấp', async () => {
    const w = makeWorld(
      [{ id: 'a', phone: PHONE }, { id: 'b', phone: PHONE }],
      [{ code: 'WELCOME-A', scopeMeta: { userId: 'a', reason: 'WELCOME' } }],
    );
    await w.svc.welcomeVouchers();
    expect(w.live().map((c) => c.scopeMeta?.userId)).toEqual(['a']);
  });

  it('số tự gõ chưa xác minh không giữ chỗ cũng không chặn: chủ thật của số vẫn nhận mã', async () => {
    const w = makeWorld([{ id: 'typo', phone: PHONE, verified: false }, { id: 'real', phone: PHONE }]);
    expect(await w.svc.grantWelcomeNow('typo', { becameRealNow: true })).toBe(true);
    expect(await w.svc.grantWelcomeNow('real', { becameRealNow: true, personPhone: PHONE })).toBe(true);
  });

  it('số khác nhau: hai người khác nhau đều nhận mã', async () => {
    const w = makeWorld([{ id: 'a', phone: PHONE }, { id: 'b', phone: '0987654321' }]);
    expect(await w.svc.grantWelcomeNow('a', { becameRealNow: true, personPhone: PHONE })).toBe(true);
    expect(await w.svc.grantWelcomeNow('b', { becameRealNow: true, personPhone: '0987654321' })).toBe(true);
  });

  it('khách chưa biết số nào: giữ nguyên luật cũ, cấp bình thường', async () => {
    const w = makeWorld([{ id: 'a', phone: null }, { id: 'b', phone: null }]);
    expect(await w.svc.grantWelcomeNow('a', { becameRealNow: true })).toBe(true);
    expect(await w.svc.grantWelcomeNow('b', { becameRealNow: true })).toBe(true);
  });

  it('gọi lại cho chính người đã giữ phần quà (lần cấp trước lỗi sau khi giữ chỗ): vẫn cấp được', async () => {
    const w = makeWorld(
      [{ id: 'a', phone: PHONE }],
      [{ code: `WELCOMEP-${phoneIdentityHash(PHONE)}`.toUpperCase(), scopeMeta: { holderUserId: 'a', reason: 'WELCOME_PERSON' }, isActive: false }],
    );
    expect(await w.svc.grantWelcomeNow('a', { becameRealNow: true, personPhone: PHONE })).toBe(true);
  });
});
