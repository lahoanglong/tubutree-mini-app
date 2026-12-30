import { ConflictException, ForbiddenException, Logger, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { ZaloService } from './zalo.service';
import type { RbacService } from '../staff/rbac/rbac.service';
import type { VouchersService } from '../vouchers/vouchers.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { emailLoginZaloId } from './web-login/email-otp.rules';
import { isRealUser } from '../../common/real-user';
import {
  PHONE_ALREADY_LINKED_CODE,
  PHONE_LINK_HAS_OTHER_PHONE_CODE,
  PHONE_LINK_NOT_ALLOWED_CODE,
  PHONE_LINKED_ELSEWHERE_CODE,
  PHONE_LINK_RETRY_CODE,
} from './phone-link';

/**
 * tubu-r60: khách Email/Google/Zalo web gắn SĐT vừa xác minh bằng mã. DB giả trong bộ nhớ giữ ràng buộc unique của users (zaloId, phone,
 * referralCode) nên ca tranh chấp ném P2002 như Postgres thật.
 */
const configValues: Record<string, unknown> = { JWT_ACCESS_SECRET: 'access-secret', JWT_ACCESS_TTL: '15m', JWT_REFRESH_TTL_DAYS: 30 };
const EMAIL_KEY = emailLoginZaloId('lan@example.com');
const PHONE = '0912345678';
const OTHER_PHONE = '0987654321';

type Row = {
  id: string;
  zaloId: string | null;
  phone: string | null;
  phoneVerifiedAt: Date | null;
  role: string;
  isBlocked: boolean;
  mergedIntoId: string | null;
  referralCode: string;
  [k: string]: unknown;
};

const p2002 = () => new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' });

function setup(seed: Partial<Row>[], opts: { grant?: boolean } = {}) {
  const users: Row[] = seed.map((r, i) => ({
    id: `u${i + 1}`,
    zaloId: null,
    phone: null,
    phoneVerifiedAt: null,
    role: 'CUSTOMER',
    isBlocked: false,
    mergedIntoId: null,
    referralCode: `REF${i + 1}`,
    ...r,
  }));
  const events: { userId: string; kind: string; fromValue: string | null; toValue: string | null; reason: string | null; createdAt: Date }[] = [];
  const matches = (u: Row, where: Record<string, unknown>) => Object.entries(where).every(([k, v]) => u[k] === v);
  const find = (where: Record<string, unknown>) => users.find((u) => matches(u, where)) ?? null;
  const checkUnique = (data: Partial<Row>, selfId: string) => {
    for (const f of ['zaloId', 'phone', 'referralCode'] as const) {
      if (f in data && data[f] != null && users.some((u) => u.id !== selfId && u[f] === data[f])) throw p2002();
    }
  };
  /** Chạy một lần ngay trước lần ghi kế tiếp: chen một thay đổi đúng lúc giữa "kiểm" và "ghi". */
  const hooks: { beforeWrite?: () => void } = {};
  /** Thay đổi chen ngang đến từ phiên khác, không thuộc transaction: quay lại thì chạy lại chúng trên bản chép. */
  const concurrent: (() => void)[] = [];
  const user = {
    findUnique: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
      const row = find(where);
      return row ? { ...row } : null;
    }),
    findUniqueOrThrow: jest.fn(async ({ where }: { where: Record<string, unknown> }) => ({ ...find(where)! })),
    updateMany: jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Partial<Row> }) => {
      const h = hooks.beforeWrite;
      hooks.beforeWrite = undefined;
      if (h) {
        h();
        concurrent.push(h);
      }
      const rows = users.filter((u) => matches(u, where));
      for (const r of rows) checkUnique(data, r.id);
      for (const r of rows) Object.assign(r, data);
      return { count: rows.length };
    }),
  };
  const userAdminEvent = {
    create: jest.fn(async ({ data }: { data: Omit<(typeof events)[number], 'createdAt'> }) => {
      const e = { ...data, createdAt: new Date() };
      events.push(e);
      return e;
    }),
    findFirst: jest.fn(async ({ where }: { where: { userId: string; kind: string; toValue: string; createdAt: { gte: Date } } }) =>
      events.find((e) => e.userId === where.userId && e.kind === where.kind && e.toValue === where.toValue && e.createdAt >= where.createdAt.gte) ?? null,
    ),
  };
  const prisma = {
    user,
    userAdminEvent,
    refreshToken: { create: jest.fn().mockResolvedValue({}) },
    roleGrant: { findFirst: jest.fn().mockResolvedValue(opts.grant ? { phone: PHONE } : null) },
    // Transaction dạng hàm quay lại như Postgres khi ném: chép users và sổ trước, ném thì trả về bản chép.
    $transaction: jest.fn(async (arg: unknown): Promise<unknown> => {
      if (Array.isArray(arg)) return Promise.all(arg);
      concurrent.length = 0;
      const usersBefore = users.map((u) => ({ ...u }));
      const eventsBefore = events.length;
      try {
        return await (arg as (tx: unknown) => unknown)(prisma);
      } catch (err) {
        users.splice(0, users.length, ...usersBefore);
        events.splice(eventsBefore);
        for (const h of concurrent.splice(0)) h();
        throw err;
      }
    }),
  };
  const jwt = { signAsync: jest.fn().mockResolvedValue('access-jwt') } as unknown as JwtService;
  const config = { get: (k: string) => configValues[k] } as unknown as ConfigService<never, true>;
  const vouchers = { grantWelcomeNow: jest.fn().mockResolvedValue(true) };
  const rbac = { applyGrants: jest.fn(async (u: unknown) => u) } as unknown as RbacService;
  const notifications = { notifySafe: jest.fn().mockResolvedValue(true) };
  const svc = new AuthService(
    prisma as unknown as PrismaService,
    jwt,
    config,
    {} as unknown as ZaloService,
    rbac,
    notifications as unknown as NotificationsService,
    vouchers as unknown as VouchersService,
  );
  const row = (id: string) => users.find((u) => u.id === id)!;
  return { svc, users, events, user, vouchers, jwt, hooks, row, notifications };
}

const codeOf = (e: unknown) => ((e as { getResponse?: () => unknown }).getResponse?.() as { code?: string } | undefined)?.code;

async function rejectsWith(p: Promise<unknown>, type: abstract new (...a: never[]) => Error, code?: string) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(type);
  if (code) expect(codeOf(err)).toBe(code);
}

describe('AuthService.linkVerifiedPhone — gắn SĐT bằng mã (tubu-r60)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('tài khoản Email chưa có số: gắn số + mốc xác minh, thành user thật, ghi sổ PHONE_LINKED với số đã che, cấp quà theo số, token mới, trả LINKED', async () => {
    const { svc, events, vouchers, jwt, row } = setup([{ zaloId: EMAIL_KEY }]);
    expect(isRealUser(row('u1'))).toBe(false);

    const res = await svc.linkVerifiedPhone('u1', PHONE);

    expect(res.phoneLink).toBe('LINKED');
    expect(res.user.id).toBe('u1');
    expect(res.accessToken).toBe('access-jwt');
    expect(row('u1').phone).toBe(PHONE);
    expect(row('u1').phoneVerifiedAt).toBeInstanceOf(Date);
    expect(isRealUser(row('u1'))).toBe(true);
    expect(events).toEqual([expect.objectContaining({ userId: 'u1', kind: 'PHONE_LINKED', fromValue: null })]);
    expect(events[0]!.toValue).not.toContain(PHONE);
    expect(vouchers.grantWelcomeNow).toHaveBeenCalledWith('u1', { becameRealNow: true, personPhone: PHONE });
    expect(jwt.signAsync).toHaveBeenCalledTimes(1);
  });

  it('tài khoản Zalo web chưa có số: gắn được như Email', async () => {
    const { svc, row } = setup([{ zaloId: '5544332211' }]);
    const res = await svc.linkVerifiedPhone('u1', PHONE);
    expect(res.phoneLink).toBe('LINKED');
    expect(row('u1')).toMatchObject({ phone: PHONE });
  });

  it('tài khoản Email có số liên hệ tự gõ khác: số vừa xác minh thay số tự gõ, sổ ghi số cũ và mới đều đã che', async () => {
    const { svc, events, row } = setup([{ zaloId: EMAIL_KEY, phone: OTHER_PHONE }]);
    await svc.linkVerifiedPhone('u1', PHONE);
    expect(row('u1').phone).toBe(PHONE);
    expect(events[0]!.fromValue).toBeTruthy();
    expect(events[0]!.fromValue).not.toContain(OTHER_PHONE);
    expect(events[0]!.reason).toContain('thay số liên hệ tự gõ');
  });

  it('tài khoản Email có đúng số đó nhưng tự gõ: chỉ thêm mốc xác minh', async () => {
    const { svc, row, events } = setup([{ zaloId: EMAIL_KEY, phone: PHONE }]);
    const res = await svc.linkVerifiedPhone('u1', PHONE);
    expect(res.phoneLink).toBe('LINKED');
    expect(row('u1').phoneVerifiedAt).toBeInstanceOf(Date);
    expect(events[0]!.reason).toContain('xác minh số liên hệ');
  });

  it('đã có đúng số này, đã xác minh (bấm lại, hai tab): ALREADY_LINKED, không ghi gì, không quà', async () => {
    const { svc, events, vouchers, user } = setup([{ zaloId: EMAIL_KEY, phone: PHONE, phoneVerifiedAt: new Date('2026-12-01') }]);
    const res = await svc.linkVerifiedPhone('u1', PHONE);
    expect(res.phoneLink).toBe('ALREADY_LINKED');
    expect(user.updateMany).not.toHaveBeenCalled();
    expect(events).toEqual([]);
    expect(vouchers.grantWelcomeNow).not.toHaveBeenCalled();
  });

  it('số đã thuộc tài khoản khác: 409 PHONE_LINKED_ELSEWHERE, không gộp, không đổi gì, sổ admin ở cả hai tài khoản một lần trong 24 giờ, sổ không chứa số', async () => {
    const { svc, events, row, vouchers } = setup([{ zaloId: EMAIL_KEY }, { zaloId: '999', phone: PHONE, phoneVerifiedAt: new Date() }]);

    await rejectsWith(svc.linkVerifiedPhone('u1', PHONE), ConflictException, PHONE_LINKED_ELSEWHERE_CODE);
    await rejectsWith(svc.linkVerifiedPhone('u1', PHONE), ConflictException, PHONE_LINKED_ELSEWHERE_CODE);

    expect(row('u1').phone).toBeNull();
    expect(row('u2').phone).toBe(PHONE);
    expect(row('u2').mergedIntoId).toBeNull();
    expect(events.map((e) => [e.userId, e.kind, e.toValue])).toEqual([
      ['u1', 'PHONE_LINK_CONFLICT', 'u2'],
      ['u2', 'PHONE_LINK_CONFLICT', 'u1'],
    ]);
    expect(JSON.stringify(events)).not.toContain(PHONE);
    expect(vouchers.grantWelcomeNow).not.toHaveBeenCalled();
  });

  it('R63 cách 1: số chỉ là số tự gõ (chưa xác minh) của tài khoản Email khác → người qua mã thắng: gỡ số khỏi tài khoản kia, gắn vào tài khoản này, sổ hai bên, báo tài khoản kia trong app', async () => {
    const { svc, events, row, notifications, vouchers } = setup([{ zaloId: EMAIL_KEY }, { zaloId: emailLoginZaloId('ke-xau@example.com'), phone: PHONE }]);

    const res = await svc.linkVerifiedPhone('u1', PHONE);

    expect(res.phoneLink).toBe('LINKED');
    expect(row('u1')).toMatchObject({ phone: PHONE });
    expect(row('u1').phoneVerifiedAt).toBeInstanceOf(Date);
    expect(row('u2').phone).toBeNull();
    expect(row('u2').mergedIntoId).toBeNull();
    expect(events.map((e) => [e.userId, e.kind])).toEqual([
      ['u2', 'PHONE_UNLINKED'],
      ['u1', 'PHONE_LINKED'],
    ]);
    expect(events[0]!.reason).toContain('u1');
    expect(events[1]!.reason).toContain('u2');
    expect(JSON.stringify(events)).not.toContain(PHONE);
    expect(notifications.notifySafe).toHaveBeenCalledWith('u2', 'PHONE_LINK_REMOVED', { phone: expect.not.stringContaining(PHONE) }, expect.objectContaining({ dedupeKey: expect.any(String) }), expect.any(String));
    expect(vouchers.grantWelcomeNow).toHaveBeenCalledWith('u1', expect.objectContaining({ personPhone: PHONE }));
  });

  it('số tự gõ (chưa xác minh) của tài khoản Zalo: người qua mã lấy được, tài khoản kia chỉ mất số và được báo', async () => {
    const { svc, row, notifications } = setup([{ zaloId: EMAIL_KEY }, { zaloId: '5544332211', phone: PHONE }]);
    await svc.linkVerifiedPhone('u1', PHONE);
    expect(row('u2').phone).toBeNull();
    expect(row('u1').phone).toBe(PHONE);
    expect(notifications.notifySafe).toHaveBeenCalledWith('u2', 'PHONE_LINK_REMOVED', expect.anything(), expect.anything(), 'phone-link');
  });

  it('số đã xác minh, hay số ở tài khoản không có đường đăng nhập khác: không gỡ, vẫn 409, không báo ai', async () => {
    for (const owner of [{ zaloId: null, phone: PHONE },{ zaloId: emailLoginZaloId('b@example.com'), phone: PHONE, phoneVerifiedAt: new Date() }, { zaloId: null, phone: PHONE, phoneVerifiedAt: new Date() }]) {
      const { svc, row, notifications } = setup([{ zaloId: EMAIL_KEY }, owner]);
      await rejectsWith(svc.linkVerifiedPhone('u1', PHONE), ConflictException, PHONE_LINKED_ELSEWHERE_CODE);
      expect(row('u2').phone).toBe(PHONE);
      expect(notifications.notifySafe).not.toHaveBeenCalled();
    }
  });

  it('R63: chủ kia vừa xác minh số giữa lúc kiểm và lúc ghi: không gỡ, không gắn, 409 PHONE_LINK_RETRY', async () => {
    const { svc, hooks, row, events, notifications } = setup([{ zaloId: EMAIL_KEY }, { zaloId: emailLoginZaloId('b@example.com'), phone: PHONE }]);
    hooks.beforeWrite = () => Object.assign(row('u2'), { phoneVerifiedAt: new Date() });
    await rejectsWith(svc.linkVerifiedPhone('u1', PHONE), ConflictException, PHONE_LINK_RETRY_CODE);
    expect(row('u2').phone).toBe(PHONE);
    expect(row('u1').phone).toBeNull();
    expect(events).toEqual([]);
    expect(notifications.notifySafe).not.toHaveBeenCalled();
  });

  it('R63 M1: số tự gõ của tài khoản Email là nhân sự, CTV hay bị khoá: không gỡ, vẫn 409, không báo ai', async () => {
    for (const extra of [{ role: 'STAFF' }, { role: 'ADMIN' }, { role: 'AFFILIATE' }, { isBlocked: true }]) {
      const { svc, row, notifications } = setup([{ zaloId: EMAIL_KEY }, { zaloId: emailLoginZaloId('b@example.com'), phone: PHONE, ...extra }]);
      await rejectsWith(svc.linkVerifiedPhone('u1', PHONE), ConflictException, PHONE_LINKED_ELSEWHERE_CODE);
      expect(row('u2').phone).toBe(PHONE);
      expect(row('u1').phone).toBeNull();
      expect(notifications.notifySafe).not.toHaveBeenCalled();
    }
  });

  it('R63 M1: chủ kia vừa bị khoá giữa lúc kiểm và lúc ghi: không gỡ, không gắn, 409 PHONE_LINK_RETRY', async () => {
    const { svc, hooks, row, events } = setup([{ zaloId: EMAIL_KEY }, { zaloId: emailLoginZaloId('b@example.com'), phone: PHONE }]);
    hooks.beforeWrite = () => Object.assign(row('u2'), { isBlocked: true });
    await rejectsWith(svc.linkVerifiedPhone('u1', PHONE), ConflictException, PHONE_LINK_RETRY_CODE);
    expect(row('u2').phone).toBe(PHONE);
    expect(row('u1').phone).toBeNull();
    expect(events).toEqual([]);
  });

  it('R63 mục 4: đã gỡ số của tài khoản kia nhưng ghi số cho tài khoản này hụt (tab khác vừa đổi số): cả lượt quay lại, tài khoản kia giữ số, không sổ, không báo', async () => {
    const { svc, user, hooks, row, events, notifications, vouchers } = setup([{ zaloId: EMAIL_KEY }, { zaloId: emailLoginZaloId('b@example.com'), phone: PHONE }]);
    const realUpdate = user.updateMany.getMockImplementation()!;
    let calls = 0;
    user.updateMany.mockImplementation(async (args) => {
      calls += 1;
      // Lần ghi thứ hai là câu gắn số cho u1: tab khác của u1 vừa gõ số liên hệ khác.
      if (calls === 2) hooks.beforeWrite = () => Object.assign(row('u1'), { phone: OTHER_PHONE });
      return realUpdate(args);
    });

    await rejectsWith(svc.linkVerifiedPhone('u1', PHONE), ConflictException, PHONE_LINK_RETRY_CODE);

    expect(row('u2').phone).toBe(PHONE);
    expect(row('u1').phone).toBe(OTHER_PHONE);
    expect(row('u1').phoneVerifiedAt).toBeNull();
    expect(events).toEqual([]);
    expect(notifications.notifySafe).not.toHaveBeenCalled();
    expect(vouchers.grantWelcomeNow).not.toHaveBeenCalled();
  });

  it('tài khoản Zalo đã có số khác, hay Email đã có số khác đã xác minh: 409 PHONE_LINK_HAS_OTHER_PHONE, giữ số cũ', async () => {
    for (const seed of [
      { zaloId: '5544332211', phone: OTHER_PHONE, phoneVerifiedAt: null },
      { zaloId: EMAIL_KEY, phone: OTHER_PHONE, phoneVerifiedAt: new Date() },
    ]) {
      const { svc, row } = setup([seed]);
      await rejectsWith(svc.linkVerifiedPhone('u1', PHONE), ConflictException, PHONE_LINK_HAS_OTHER_PHONE_CODE);
      expect(row('u1').phone).toBe(OTHER_PHONE);
    }
  });

  it('phiên khách guest_, tài khoản chỉ-SĐT (zaloId null), tài khoản bị khoá: 403 PHONE_LINK_NOT_ALLOWED', async () => {
    for (const seed of [{ zaloId: 'guest_abc' }, { zaloId: null, phone: OTHER_PHONE, phoneVerifiedAt: new Date() }, { zaloId: EMAIL_KEY, isBlocked: true }]) {
      const { svc, user } = setup([seed]);
      await rejectsWith(svc.linkVerifiedPhone('u1', PHONE), ForbiddenException, PHONE_LINK_NOT_ALLOWED_CODE);
      expect(user.updateMany).not.toHaveBeenCalled();
    }
  });

  it('số còn lời mời nhân sự: 403, không gắn (gắn là lên quyền chỉ nhờ một mã SIM)', async () => {
    const { svc, row } = setup([{ zaloId: EMAIL_KEY }], { grant: true });
    await rejectsWith(svc.linkVerifiedPhone('u1', PHONE), ForbiddenException, PHONE_LINK_NOT_ALLOWED_CODE);
    expect(row('u1').phone).toBeNull();
  });

  it('tài khoản đã gộp hay không còn: 401', async () => {
    const { svc } = setup([{ zaloId: EMAIL_KEY, mergedIntoId: 'x' }]);
    await rejectsWith(svc.linkVerifiedPhone('u1', PHONE), UnauthorizedException);
    await rejectsWith(svc.linkVerifiedPhone('nope', PHONE), UnauthorizedException);
  });

  it('tài khoản khác giữ số chen vào giữa lúc kiểm và lúc ghi (P2002): 409 như số thuộc tài khoản khác, tài khoản này giữ nguyên', async () => {
    const { svc, users, hooks, row } = setup([{ zaloId: EMAIL_KEY }]);
    hooks.beforeWrite = () => {
      users.push({ id: 'u9', zaloId: '777', phone: PHONE, phoneVerifiedAt: new Date(), role: 'CUSTOMER', isBlocked: false, mergedIntoId: null, referralCode: 'R9' });
    };
    await rejectsWith(svc.linkVerifiedPhone('u1', PHONE), ConflictException, PHONE_LINKED_ELSEWHERE_CODE);
    expect(row('u1').phone).toBeNull();
  });

  it('hai tab: tab kia vừa gắn đúng số này giữa lúc kiểm và lúc ghi → ALREADY_LINKED, không ghi sổ lần hai, không quà lần hai', async () => {
    const { svc, hooks, row, events, vouchers } = setup([{ zaloId: EMAIL_KEY }]);
    hooks.beforeWrite = () => Object.assign(row('u1'), { phone: PHONE, phoneVerifiedAt: new Date() });
    const res = await svc.linkVerifiedPhone('u1', PHONE);
    expect(res.phoneLink).toBe('ALREADY_LINKED');
    expect(events).toEqual([]);
    expect(vouchers.grantWelcomeNow).not.toHaveBeenCalled();
  });

  it('log không chứa số đầy đủ', async () => {
    const logs: string[] = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => void logs.push(String(args[0])));
    }
    const ok = setup([{ zaloId: EMAIL_KEY }]);
    await ok.svc.linkVerifiedPhone('u1', PHONE);
    const clash = setup([{ zaloId: EMAIL_KEY }, { zaloId: '999', phone: PHONE }]);
    await clash.svc.linkVerifiedPhone('u1', PHONE).catch(() => undefined);
    expect(logs.length).toBeGreaterThan(0);
    expect(logs.join('\n')).not.toContain(PHONE);
  });
});

describe('AuthService.assertCanVerifyPhoneLink — kiểm trước khi tiêu mã (R63)', () => {
  it('tài khoản không gắn được thì ném như lúc gắn; đúng số đã xác minh thì qua (lượt bấm lại nhận ALREADY_LINKED)', async () => {
    await expect(setup([{ zaloId: EMAIL_KEY, phone: PHONE, phoneVerifiedAt: new Date() }]).svc.assertCanVerifyPhoneLink('u1', PHONE)).resolves.toBeUndefined();
    await expect(setup([{ zaloId: EMAIL_KEY }]).svc.assertCanVerifyPhoneLink('u1', PHONE)).resolves.toBeUndefined();
    await rejectsWith(setup([{ zaloId: 'guest_x' }]).svc.assertCanVerifyPhoneLink('u1', PHONE), ForbiddenException, PHONE_LINK_NOT_ALLOWED_CODE);
    await rejectsWith(setup([{ zaloId: '5544', phone: OTHER_PHONE }]).svc.assertCanVerifyPhoneLink('u1', PHONE), ConflictException, PHONE_LINK_HAS_OTHER_PHONE_CODE);
    await rejectsWith(setup([{ zaloId: EMAIL_KEY, mergedIntoId: 'x' }]).svc.assertCanVerifyPhoneLink('u1', PHONE), UnauthorizedException);
  });
});

describe('AuthService.assertCanRequestPhoneLink — kiểm trước khi tốn tin', () => {
  it('chỉ xét tài khoản của phiên, không tra số thuộc ai: số đã thuộc tài khoản khác vẫn qua (không dò được số nào có tài khoản)', async () => {
    const { svc, user } = setup([{ zaloId: EMAIL_KEY }, { zaloId: '999', phone: PHONE }]);
    await expect(svc.assertCanRequestPhoneLink('u1', PHONE)).resolves.toBeUndefined();
    expect(user.findUnique).toHaveBeenCalledTimes(1);
    expect(user.findUnique.mock.calls[0]![0]).toMatchObject({ where: { id: 'u1' } });
  });

  it('đúng số đã xác minh: 409 PHONE_ALREADY_LINKED; phiên khách: 403; đã có số khác: 409; tài khoản đã gộp: 401', async () => {
    await rejectsWith(setup([{ zaloId: EMAIL_KEY, phone: PHONE, phoneVerifiedAt: new Date() }]).svc.assertCanRequestPhoneLink('u1', PHONE), ConflictException, PHONE_ALREADY_LINKED_CODE);
    await rejectsWith(setup([{ zaloId: 'guest_x' }]).svc.assertCanRequestPhoneLink('u1', PHONE), ForbiddenException, PHONE_LINK_NOT_ALLOWED_CODE);
    await rejectsWith(setup([{ zaloId: '5544', phone: OTHER_PHONE }]).svc.assertCanRequestPhoneLink('u1', PHONE), ConflictException, PHONE_LINK_HAS_OTHER_PHONE_CODE);
    await rejectsWith(setup([{ zaloId: EMAIL_KEY, mergedIntoId: 'x' }]).svc.assertCanRequestPhoneLink('u1', PHONE), UnauthorizedException);
  });
});
