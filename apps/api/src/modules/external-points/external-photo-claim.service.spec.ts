import { ConflictException, ForbiddenException, HttpException } from '@nestjs/common';
import { ExternalPhotoClaimService } from './external-photo-claim.service';
import { ExternalPhotoClaimsAdminController } from './external-photo-claims.controller';
import { checkPhotoPoints, photoClaimTakesCode, photoCodesOf, photoPointsLimits, PHOTO_LEDGER_REF_TYPE, PHOTO_REVIEW_GLOBAL_MAX } from './external-photo-claim.rules';

const PHONE_A = '0901000001';
const PHONE_STAFF = '0901000009';
const CODE = 'SPXVN0123456789';
const PHOTO = 'data:image/jpeg;base64,/9j/AAAA';

type Row = Record<string, unknown> & { id: string; code: string; phone: string; userId: string | null; state: string; points: number | null; createdAt: Date };
type UserRow = { id: string; phone: string | null; role: string; zaloId: string | null; isBlocked: boolean; mergedIntoId: string | null; phoneVerifiedAt: Date | null; fullName: string; pointsMarketplaceBalance: number };

/** Giả Prisma trong bộ nhớ, đủ cho luồng ảnh đơn: bảng external_photo_claims, users, sổ điểm, nhật ký; khoá advisory/FOR UPDATE là no-op. */
function build(opts: { users?: UserRow[]; order?: boolean | { phone: string | null; phoneMask?: string | null }; autoClaim?: boolean | { userId: string | null; orderPhone: string | null }; config?: Record<string, unknown> } = {}) {
  const now = new Date();
  const users: UserRow[] = opts.users ?? [
    { id: 'u1', phone: PHONE_A, role: 'CUSTOMER', zaloId: 'z1', isBlocked: false, mergedIntoId: null, phoneVerifiedAt: now, fullName: 'Khách', pointsMarketplaceBalance: 0 },
    { id: 'staff1', phone: PHONE_STAFF, role: 'STAFF', zaloId: 'z9', isBlocked: false, mergedIntoId: null, phoneVerifiedAt: now, fullName: 'NV', pointsMarketplaceBalance: 0 },
  ];
  const claims: Row[] = [];
  const ledger: { userId: string; delta: number; lot: string; reason: string; refType: string | null; refId: string | null; expiresAt: Date | null }[] = [];
  const events: Record<string, unknown>[] = [];
  let seq = 0;
  const match = (r: Record<string, unknown>, where: Record<string, unknown>): boolean =>
    Object.entries(where).every(([k, v]) => {
      if (v && typeof v === 'object' && 'in' in (v as object)) return (v as { in: unknown[] }).in.includes(r[k]);
      if (v && typeof v === 'object' && 'not' in (v as object)) return r[k] !== (v as { not: unknown }).not;
      if (k === 'NOT') return !match(r, v as Record<string, unknown>);
      if (v && typeof v === 'object' && 'startsWith' in (v as object)) return typeof r[k] === 'string' && (r[k] as string).startsWith((v as { startsWith: string }).startsWith);
      return r[k] === v;
    });
  const userWhere = (u: UserRow, w: Record<string, unknown>) => match(u as unknown as Record<string, unknown>, w);
  const db = {
    $executeRaw: jest.fn(async () => 1),
    $queryRaw: jest.fn(async () => []),
    user: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => users.find((u) => u.id === where.id) ?? null),
      findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) => users.find((u) => userWhere(u, where)) ?? null),
      findMany: jest.fn(async () => users.map((u) => ({ id: u.id, fullName: u.fullName }))),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, { increment: number }> }) => {
        const u = users.find((x) => x.id === where.id)!;
        for (const [k, v] of Object.entries(data)) (u as unknown as Record<string, number>)[k] = ((u as unknown as Record<string, number>)[k] ?? 0) + v.increment;
        return u;
      }),
    },
    externalOrder: { findFirst: jest.fn(async () => (opts.order ? { id: 'o1', trackingCodes: [CODE], marketplaceOrderSn: null, phone: null, phoneMask: null, ...(typeof opts.order === 'object' ? opts.order : {}) } : null) as unknown) },
    externalPointsClaim: {
      findFirst: jest.fn(async () => (opts.autoClaim ? { id: 'c1', userId: 'u2', orderPhone: '0987654321', ...(typeof opts.autoClaim === 'object' ? opts.autoClaim : {}) } : null)),
      findMany: jest.fn(async () => (opts.autoClaim ? [{ claimedCode: CODE }] : [])),
    },
    externalClaimEvent: { create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => (events.push(data), data)) },
    pointsTransaction: {
      createManyAndReturn: jest.fn(async ({ data }: { data: (typeof ledger)[number][] }) => {
        const d = data[0]!;
        if (ledger.some((l) => l.refType === d.refType && l.refId === d.refId)) return [];
        ledger.push(d);
        return [{ id: `pt${ledger.length}` }];
      }),
    },
    externalPhotoClaim: {
      findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) => claims.find((c) => match(c, where)) ?? null),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => claims.find((c) => c.id === where.id) ?? null),
      findUniqueOrThrow: jest.fn(async ({ where }: { where: { id: string } }) => {
        const c = claims.find((x) => x.id === where.id);
        if (!c) throw new Error('not found');
        return c;
      }),
      findMany: jest.fn(async ({ where }: { where: Record<string, unknown> }) => claims.filter((c) => match(c, where))),
      count: jest.fn(async ({ where }: { where: Record<string, unknown> }) => claims.filter((c) => match(c, where)).length),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `p${++seq}`, state: 'REVIEW', points: null, orderValue: null, decidedById: null, decidedAt: null, voidCode: null, staffNote: null, createdAt: new Date(), ...data } as unknown as Row;
        claims.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => Object.assign(claims.find((c) => c.id === where.id)!, data)),
      updateMany: jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const hit = claims.filter((c) => match(c, where));
        hit.forEach((c) => Object.assign(c, data));
        return { count: hit.length };
      }),
    },
  };
  const prisma = { ...db, $transaction: jest.fn(async (fn: (t: typeof db) => unknown) => fn(db)) };
  const conf: Record<string, unknown> = { 'loyalty.marketplace_claim_enabled': true, ...opts.config };
  const config = { get: jest.fn(async (k: string, d: unknown) => (k in conf ? conf[k] : d)) };
  const notifications = { notify: jest.fn(async () => undefined), forwardPointsByPhone: jest.fn(async () => undefined) };
  const svc = new ExternalPhotoClaimService(prisma as never, config as never, notifications as never);
  return { svc, claims, ledger, events, users, notifications, prisma };
}

const input = (over: Record<string, unknown> = {}) => ({ code: CODE, channel: 'shopee', photos: [PHOTO], ...over });

describe('ExternalPhotoClaimService.submit', () => {
  afterEach(() => jest.useRealTimers());

  describe('R66: khách vãng lai gửi ảnh cho đơn sàn đã về hệ thống (cờ loyalty.marketplace_claim_guest_masked_photo_enabled)', () => {
    const ON = { 'loyalty.marketplace_claim_guest_masked_photo_enabled': true };

    it('cờ tắt (mặc định): đơn đã về hệ thống vẫn 409 ORDER_FOUND như trước, không lưu', async () => {
      const t = build({ order: true });
      await expect(t.svc.submitGuest({ ...input(), phone: PHONE_A })).rejects.toMatchObject({ response: { code: 'ORDER_FOUND' } });
      expect(t.claims).toHaveLength(0);
    });

    it('cờ bật + đơn che hết SĐT: lưu chờ duyệt (REVIEW), ghi chú đơn che SĐT, không cộng điểm', async () => {
      const t = build({ order: { phone: null, phoneMask: '**********' }, config: ON });
      const r = await t.svc.submitGuest({ ...input(), phone: PHONE_A });
      expect(r.state).toBe('REVIEW');
      expect(t.claims).toHaveLength(1);
      expect(t.claims[0]).toMatchObject({ state: 'REVIEW', userId: 'u1', points: null });
      expect(t.events[0]).toMatchObject({ action: 'PHOTO_CREATED' });
      expect(String(t.events[0]!.note)).toContain('che hết SĐT');
      expect(t.ledger).toHaveLength(0);
    });

    it('cờ bật nhưng lối khách vãng lai tắt: 404, không lưu', async () => {
      const t = build({ order: true, config: { ...ON, 'loyalty.marketplace_claim_guest_enabled': false } });
      await expect(t.svc.submitGuest({ ...input(), phone: PHONE_A })).rejects.toMatchObject({ status: 404 });
      expect(t.claims).toHaveLength(0);
    });

    it('cờ bật + đơn còn SĐT để so (khách gõ sai): lưu REVIEW kèm ghi chú, lời trả giống hệt mã chưa có (không lộ mã thật)', async () => {
      const fake = build({ config: ON });
      const fakeRes = await fake.svc.submitGuest({ ...input(), phone: PHONE_A });
      const real = build({ order: { phone: '0987654321' }, config: ON });
      const realRes = await real.svc.submitGuest({ ...input(), phone: PHONE_A });
      expect(real.claims).toHaveLength(1);
      expect(real.claims[0]).toMatchObject({ state: 'REVIEW', points: null, phone: PHONE_A });
      expect(String(real.events[0]!.note)).toContain('khách gõ sai SĐT, đơn còn số để đối chiếu');
      expect(real.ledger).toHaveLength(0);
      expect({ ...realRes, id: 'x' }).toEqual({ ...fakeRes, id: 'x' });
      expect(fake.events[0]!.note).not.toContain('khách gõ sai');
    });

    it('cờ bật + đơn có SĐT dạng che còn số nhìn thấy: lưu REVIEW với ghi chú còn số để đối chiếu', async () => {
      const t = build({ order: { phone: null, phoneMask: '******78' }, config: ON });
      await t.svc.submitGuest({ ...input(), phone: PHONE_A });
      expect(t.claims).toHaveLength(1);
      expect(String(t.events[0]!.note)).toContain('đơn còn số để đối chiếu');
    });

    it('R68: cờ bật + đơn còn SĐT nhưng đã có claim tự động của số khác: lưu REVIEW ghi chú "đã tích tự động cho số khác", lời nhận giống mã chưa có', async () => {
      const fake = build({ config: ON });
      const fakeRes = await fake.svc.submitGuest({ ...input(), phone: PHONE_A });
      const t = build({ order: { phone: '0987654321' }, autoClaim: true, config: ON });
      const r = await t.svc.submitGuest({ ...input(), phone: PHONE_A });
      expect(t.claims).toHaveLength(1);
      expect(t.claims[0]).toMatchObject({ state: 'REVIEW', points: null, phone: PHONE_A, userId: 'u1' });
      expect(String(t.events[0]!.note)).toContain('đơn đã được tích tự động cho số khác');
      expect(String(t.events[0]!.note)).not.toContain('khách gõ sai');
      expect(t.ledger).toHaveLength(0);
      expect({ ...r, id: 'x' }).toEqual({ ...fakeRes, id: 'x' });
    });

    it('R68: cờ bật + đơn che hết SĐT nhưng đã có claim tự động của số khác: lưu REVIEW kèm ghi chú, cùng lời nhận', async () => {
      const t = build({ order: { phone: null, phoneMask: null }, autoClaim: true, config: ON });
      const r = await t.svc.submitGuest({ ...input(), phone: PHONE_A });
      expect(t.claims).toHaveLength(1);
      expect(String(t.events[0]!.note)).toContain('đơn đã được tích tự động cho số khác');
      expect(r.state).toBe('REVIEW');
    });

    it('R68: cờ bật + mã chưa có + đã có claim tự động: lưu REVIEW kèm ghi chú, không báo ALREADY_CLAIMED (không lộ)', async () => {
      const t = build({ autoClaim: true, config: ON });
      await expect(t.svc.submitGuest({ ...input(), phone: PHONE_A })).resolves.toMatchObject({ state: 'REVIEW' });
      expect(t.claims).toHaveLength(1);
      expect(String(t.events[0]!.note)).toContain('đơn đã được tích tự động cho số khác');
    });

    it('R68: claim tự động là của chính SĐT gõ (theo orderPhone hay thành viên của SĐT): không lưu gì, vẫn cùng lời nhận', async () => {
      for (const holder of [{ userId: null, orderPhone: PHONE_A }, { userId: 'u1', orderPhone: null }]) {
        const t = build({ order: { phone: '0987654321' }, autoClaim: holder, config: ON });
        const r = await t.svc.submitGuest({ ...input(), phone: PHONE_A });
        expect(t.claims).toHaveLength(0);
        expect(t.events).toHaveLength(0);
        expect(r).toMatchObject({ state: 'REVIEW', existing: false });
        expect(r.message).toContain('Tubu Tree đã nhận ảnh đơn');
      }
    });

    it('R68: sau khi lưu dòng "đã tích cho số khác", SĐT đó gửi lại thì nhận "đã nhận từ trước" như mọi mã khác', async () => {
      const t = build({ order: { phone: '0987654321' }, autoClaim: true, config: ON });
      await t.svc.submitGuest({ ...input(), phone: PHONE_A });
      const again = await t.svc.submitGuest({ ...input(), phone: PHONE_A });
      expect(again.existing).toBe(true);
      expect(t.claims).toHaveLength(1);
    });

    it('cờ bật: trần ngày vẫn chặn trước khi nhìn đơn, mã thật hay giả đều gặp 429', async () => {
      // Test và service cùng đọc đồng hồ: đứng giữa ngày để dayKey không lệch.
      jest.useFakeTimers({
        now: new Date('2026-12-16T12:00:00+07:00'),
        doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'hrtime'],
      });
      for (const order of [false, { phone: '0987654321' }] as const) {
        const t = build({ order, config: ON });
        const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
        for (let i = 0; i < 3; i++) t.claims.push({ id: `d${i}`, code: `D${i}`, phone: PHONE_A, userId: null, state: 'VOIDED', points: null, createdAt: new Date(), subject: `guest:${PHONE_A}`, dayKey });
        await expect(t.svc.submitGuest({ ...input(), phone: PHONE_A })).rejects.toMatchObject({ response: { code: 'PHOTO_DAILY_LIMIT' } });
      }
    });

    it('khách đăng nhập: đơn đã về hệ thống vẫn 409 dù cờ bật (cờ chỉ mở cho khách vãng lai)', async () => {
      const t = build({ order: { phone: null, phoneMask: null }, config: ON });
      await expect(t.svc.submitForUser('u1', input() as never)).rejects.toMatchObject({ response: { code: 'ORDER_FOUND' } });
    });
  });

  it('R62b A3: cờ khách vãng lai tắt thì lối ảnh vãng lai bị từ chối, không lưu gì; khách đăng nhập vẫn gửi được', async () => {
    const t = build({ config: { 'loyalty.marketplace_claim_guest_enabled': false } });
    await expect(t.svc.submitGuest({ ...input(), phone: PHONE_A })).rejects.toMatchObject({ status: 404 });
    expect(t.claims).toHaveLength(0);
    const r = await t.svc.submitForUser('u1', input() as never);
    expect(r.state).toBe('REVIEW');
  });

  it('mã không có trên hệ thống + ảnh: lưu yêu cầu chờ duyệt, ghi nhật ký, câu báo nhận', async () => {
    const t = build();
    const r = await t.svc.submitGuest({ ...input(), phone: PHONE_A });
    expect(r.state).toBe('REVIEW');
    expect(r.existing).toBe(false);
    expect(r.message).toContain('Tubu Tree đã nhận ảnh đơn');
    expect(r.message).not.toContain(CODE);
    expect(t.claims).toHaveLength(1);
    expect(t.claims[0]).toMatchObject({ code: CODE, channel: 'shopee', phone: PHONE_A, userId: 'u1', subject: `guest:${PHONE_A}`, photos: [PHOTO] });
    expect(t.events.map((e) => e.action)).toEqual(['PHOTO_CREATED']);
  });

  it('gửi lại cùng mã cùng SĐT: trả yêu cầu cũ, không tạo thêm', async () => {
    const t = build();
    await t.svc.submitGuest({ ...input(), phone: PHONE_A });
    const again = await t.svc.submitGuest({ ...input({ code: 'spxvn 0123456789' }), phone: PHONE_A });
    expect(again.existing).toBe(true);
    expect(t.claims).toHaveLength(1);
  });

  it('mã đã có người khác gửi ảnh: 409 PHOTO_TAKEN', async () => {
    const t = build();
    await t.svc.submitGuest({ ...input(), phone: PHONE_A });
    await expect(t.svc.submitGuest({ ...input(), phone: '0901000002' })).rejects.toMatchObject({ response: { code: 'PHOTO_TAKEN' } });
  });

  it('đơn đã về hệ thống: không nhận ảnh (409 ORDER_FOUND)', async () => {
    const t = build({ order: true });
    await expect(t.svc.submitGuest({ ...input(), phone: PHONE_A })).rejects.toMatchObject({ response: { code: 'ORDER_FOUND' } });
    expect(t.claims).toHaveLength(0);
  });

  it('trần 3 đơn mỗi ngày theo SĐT: lượt thứ 4 bị 429', async () => {
    const t = build();
    for (const c of ['SPXVN0000000001', 'SPXVN0000000002', 'SPXVN0000000003']) await t.svc.submitGuest({ ...input({ code: c }), phone: PHONE_A });
    const err = await t.svc.submitGuest({ ...input({ code: 'SPXVN0000000004' }), phone: PHONE_A }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect((err as HttpException).getStatus()).toBe(429);
  });

  it('cờ tắt, mã sai dạng, sàn lạ, không ảnh, SĐT sai: từ chối, không lưu', async () => {
    await expect(build({ config: { 'loyalty.marketplace_claim_enabled': false } }).svc.submitGuest({ ...input(), phone: PHONE_A })).rejects.toBeDefined();
    const t = build();
    await expect(t.svc.submitGuest({ ...input({ code: 'ab' }), phone: PHONE_A })).rejects.toBeDefined();
    await expect(t.svc.submitGuest({ ...input({ channel: 'sendo' }), phone: PHONE_A })).rejects.toBeDefined();
    await expect(t.svc.submitGuest({ ...input({ photos: [] }), phone: PHONE_A })).rejects.toBeDefined();
    await expect(t.svc.submitGuest({ ...input(), phone: '123' })).rejects.toBeDefined();
    expect(t.claims).toHaveLength(0);
  });

  it('nhân viên gửi thử: không lưu, không chiếm mã', async () => {
    const t = build();
    const r = await t.svc.submitForUser('staff1', input());
    expect(r.id).toBe('');
    expect(t.claims).toHaveLength(0);
  });
});

describe('ExternalPhotoClaimService.approve / reject', () => {
  it('duyệt: CREDITED, sổ điểm lô MARKETPLACE đúng số điểm, có hạn, ví tăng, báo khách', async () => {
    const t = build();
    const { id } = await t.svc.submitForUser('u1', input());
    const r = await t.svc.approve('staff1', id, { points: 15_000, orderValue: 300_000 });
    expect(r).toEqual({ id, state: 'CREDITED', points: 15_000 });
    expect(t.ledger).toHaveLength(1);
    expect(t.ledger[0]).toMatchObject({ userId: 'u1', delta: 15_000, lot: 'MARKETPLACE', refType: PHOTO_LEDGER_REF_TYPE, refId: id });
    expect(t.ledger[0]!.reason.startsWith('MARKETPLACE_ORDER:')).toBe(true);
    expect(t.ledger[0]!.expiresAt).toBeInstanceOf(Date);
    expect(t.users.find((u) => u.id === 'u1')!.pointsMarketplaceBalance).toBe(15_000);
    expect(t.claims[0]).toMatchObject({ state: 'CREDITED', points: 15_000, orderValue: 300_000, decidedById: 'staff1', pointsTxId: 'pt1' });
    expect(t.events.map((e) => e.action)).toEqual(['PHOTO_CREATED', 'PHOTO_APPROVE']);
    expect(t.notifications.notify).toHaveBeenCalledWith('u1', 'EXTERNAL_POINTS_CREDITED', expect.objectContaining({ points: expect.any(String) }), { dedupeKey: `ext-photo-credit:${id}` });
    await expect(t.svc.approve('staff1', id, { points: 15_000 })).rejects.toBeInstanceOf(ConflictException);
    expect(t.ledger).toHaveLength(1);
  });

  it('điểm vượt mức gợi ý theo giá trị đơn: 409 cần xác nhận, gửi lại có confirmHigh thì cộng', async () => {
    const t = build();
    const { id } = await t.svc.submitForUser('u1', input());
    await expect(t.svc.approve('staff1', id, { points: 20_000, orderValue: 300_000 })).rejects.toMatchObject({ response: { code: 'POINTS_CONFIRM_REQUIRED' } });
    expect(t.ledger).toHaveLength(0);
    await expect(t.svc.approve('staff1', id, { points: 20_000, orderValue: 300_000, confirmHigh: true })).resolves.toMatchObject({ state: 'CREDITED' });
  });

  it('vượt trần cứng: 400 kể cả khi xác nhận', async () => {
    const t = build();
    const { id } = await t.svc.submitForUser('u1', input());
    await expect(t.svc.approve('staff1', id, { points: 10_000_000, confirmHigh: true })).rejects.toMatchObject({ response: { code: 'POINTS_INVALID' } });
  });

  it('nhân viên không tự duyệt yêu cầu của chính mình (cùng tài khoản hoặc cùng SĐT)', async () => {
    const t = build();
    const { id } = await t.svc.submitForUser('u1', input());
    await expect(t.svc.approve('u1', id, { points: 1_000 })).rejects.toBeInstanceOf(ForbiddenException);
    const g = await t.svc.submitGuest({ ...input({ code: 'SPXVN0000000009' }), phone: PHONE_STAFF });
    await expect(t.svc.approve('staff1', g.id, { points: 1_000 })).rejects.toMatchObject({ response: { code: 'SELF_ACTION' } });
    await expect(t.svc.reject('staff1', g.id, 'NOT_TUBU')).rejects.toBeInstanceOf(ForbiddenException);
    expect(t.ledger).toHaveLength(0);
  });

  it('đơn đã có claim tự động: chặn duyệt (AUTO_CLAIMED), không cộng hai lần', async () => {
    const t = build();
    const { id } = await t.svc.submitForUser('u1', input());
    t.prisma.externalPointsClaim.findFirst.mockResolvedValue({ id: 'c1', userId: 'u2', orderPhone: null });
    await expect(t.svc.approve('staff1', id, { points: 1_000 })).rejects.toMatchObject({ response: { code: 'AUTO_CLAIMED' } });
    expect(t.ledger).toHaveLength(0);
  });

  it('từ chối: VOIDED, lý do theo mã, báo khách bằng câu có sẵn, mã đã che', async () => {
    const t = build();
    const { id } = await t.svc.submitForUser('u1', input());
    await expect(t.svc.reject('staff1', id, 'UNCLEAR_PHOTO', ' ghi chú ')).resolves.toEqual({ id, state: 'VOIDED' });
    expect(t.claims[0]).toMatchObject({ state: 'VOIDED', voidCode: 'UNCLEAR_PHOTO', staffNote: 'ghi chú', decidedById: 'staff1' });
    const [, tpl, data] = t.notifications.notify.mock.calls[0] as unknown as [string, string, { code: string; detail: string }];
    expect(tpl).toBe('EXTERNAL_POINTS_VOIDED');
    expect(data.code).toContain('*');
    expect(data.detail).toBe(t.claims[0]!.voidReason);
    expect(t.ledger).toHaveLength(0);
    // Mã đã từ chối được gửi lại (partial unique chỉ tính yêu cầu còn hiệu lực).
    await expect(t.svc.submitForUser('u1', input())).resolves.toMatchObject({ existing: false });
  });

  it('khách chưa có tài khoản: duyệt thành HELD (giữ điểm), đăng nhập đúng SĐT thì cộng', async () => {
    const t = build({ users: [{ id: 'staff1', phone: PHONE_STAFF, role: 'STAFF', zaloId: 'z9', isBlocked: false, mergedIntoId: null, phoneVerifiedAt: new Date(), fullName: 'NV', pointsMarketplaceBalance: 0 }] });
    const { id } = await t.svc.submitGuest({ ...input(), phone: PHONE_A });
    expect(t.claims[0]!.userId).toBeNull();
    await expect(t.svc.approve('staff1', id, { points: 5_000 })).resolves.toEqual({ id, state: 'HELD', points: 5_000 });
    expect(t.ledger).toHaveLength(0);
    expect(t.notifications.forwardPointsByPhone).toHaveBeenCalledWith(PHONE_A, 'EXTERNAL_POINTS_PENDING', expect.any(Object), { dedupeKey: `ext-photo-held:${id}` });

    const member: UserRow = { id: 'u7', phone: PHONE_A, role: 'CUSTOMER', zaloId: 'z7', isBlocked: false, mergedIntoId: null, phoneVerifiedAt: new Date(), fullName: 'Mới', pointsMarketplaceBalance: 0 };
    t.users.push(member);
    await expect(t.svc.linkByPhone(member)).resolves.toEqual({ credited: 1 });
    expect(t.claims[0]).toMatchObject({ state: 'CREDITED', userId: 'u7' });
    expect(t.ledger).toEqual([expect.objectContaining({ userId: 'u7', delta: 5_000, refId: id })]);
    expect(member.pointsMarketplaceBalance).toBe(5_000);
    await expect(t.svc.linkByPhone(member)).resolves.toEqual({ credited: 0 });
    expect(t.ledger).toHaveLength(1);
  });
});

describe('R52 review: trùng đơn qua mã khác, gộp tài khoản, hàng chờ, quét SĐT', () => {
  it.each([
    ['CANCELLED', 'ORDER_CLOSED'],
    ['RETURNED', 'ORDER_CLOSED'],
    ['DELETED', 'ORDER_CLOSED'],
    ['RETURNING', 'ORDER_RETURNING'],
  ])('đơn đã về hệ thống ở trạng thái %s: chặn duyệt (%s), không cộng điểm', async (status, code) => {
    const t = build();
    const { id } = await t.svc.submitForUser('u1', input());
    t.prisma.externalOrder.findFirst.mockResolvedValue({ id: 'o9', trackingCodes: [CODE], marketplaceOrderSn: null, status });
    await expect(t.svc.approve('staff1', id, { points: 1_000 })).rejects.toMatchObject({ response: { code } });
    expect(t.ledger).toHaveLength(0);
    expect(t.claims[0]!.state).toBe('REVIEW');
  });

  it('HELD rồi đơn huỷ/hoàn trước khi chủ SĐT đăng nhập: không cộng, chuyển VOIDED; đơn đang hoàn thì vẫn giữ HELD', async () => {
    const t = build({ users: [{ id: 'staff1', phone: PHONE_STAFF, role: 'STAFF', zaloId: 'z9', isBlocked: false, mergedIntoId: null, phoneVerifiedAt: new Date(), fullName: 'NV', pointsMarketplaceBalance: 0 }] });
    const { id } = await t.svc.submitGuest({ ...input(), phone: PHONE_A });
    await expect(t.svc.approve('staff1', id, { points: 5_000 })).resolves.toMatchObject({ state: 'HELD' });
    const member: UserRow = { id: 'u7', phone: PHONE_A, role: 'CUSTOMER', zaloId: 'z7', isBlocked: false, mergedIntoId: null, phoneVerifiedAt: new Date(), fullName: 'Mới', pointsMarketplaceBalance: 0 };
    t.users.push(member);

    t.prisma.externalOrder.findFirst.mockResolvedValue({ id: 'o9', trackingCodes: [CODE], marketplaceOrderSn: null, status: 'RETURNING' });
    await expect(t.svc.linkByPhone(member)).resolves.toEqual({ credited: 0 });
    expect(t.claims[0]).toMatchObject({ state: 'HELD', userId: null });

    t.prisma.externalOrder.findFirst.mockResolvedValue({ id: 'o9', trackingCodes: [CODE], marketplaceOrderSn: null, status: 'RETURNED' });
    await expect(t.svc.linkByPhone(member)).resolves.toEqual({ credited: 0 });
    expect(t.claims[0]).toMatchObject({ state: 'VOIDED', voidCode: 'NOT_DELIVERED' });
    expect(t.ledger).toHaveLength(0);
    expect(member.pointsMarketplaceBalance).toBe(0);
    expect(t.notifications.notify).toHaveBeenCalledWith('u7', 'EXTERNAL_POINTS_VOIDED', expect.any(Object), { dedupeKey: `ext-photo-void:${id}` });
  });

  it('đơn về Pancake với mã đơn sàn + mã vận đơn: ảnh theo mã đơn sàn không duyệt được khi ảnh theo mã vận đơn đã cộng', async () => {
    const t = build();
    const a = await t.svc.submitForUser('u1', input());
    await t.svc.approve('staff1', a.id, { points: 1_000 });
    const b = await t.svc.submitForUser('u1', input({ code: '2412ABCDEF99' }));
    t.prisma.externalOrder.findFirst.mockResolvedValue({ id: 'o9', trackingCodes: [CODE], marketplaceOrderSn: '2412ABCDEF99' });
    await expect(t.svc.approve('staff1', b.id, { points: 1_000 })).rejects.toMatchObject({ response: { code: 'PHOTO_DUPLICATE' } });
    expect(t.ledger).toHaveLength(1);
  });

  it('claim tự động tạo từ mã khác của cùng đơn: chặn duyệt (so theo mọi mã và theo externalOrderId)', async () => {
    const t = build();
    const { id } = await t.svc.submitForUser('u1', input());
    t.prisma.externalOrder.findFirst.mockResolvedValue({ id: 'o9', trackingCodes: [CODE], marketplaceOrderSn: '2412ABCDEF99' });
    t.prisma.externalPointsClaim.findFirst.mockImplementation((async (a: { where: { OR: Record<string, unknown>[] } }) =>
      a.where.OR.some((w) => w.externalOrderId === 'o9') ? { id: 'c1' } : null) as never);
    await expect(t.svc.approve('staff1', id, { points: 1_000 })).rejects.toMatchObject({ response: { code: 'AUTO_CLAIMED' } });
    expect(t.ledger).toHaveLength(0);
  });

  it('người gửi đã gộp tài khoản: điểm vào tài khoản gốc', async () => {
    const t = build();
    const { id } = await t.svc.submitForUser('u1', input());
    t.users.push({ id: 'u2', phone: null, role: 'CUSTOMER', zaloId: 'z2', isBlocked: false, mergedIntoId: null, phoneVerifiedAt: null, fullName: 'Gốc', pointsMarketplaceBalance: 0 });
    t.users.find((u) => u.id === 'u1')!.mergedIntoId = 'u2';
    await expect(t.svc.approve('staff1', id, { points: 2_000 })).resolves.toMatchObject({ state: 'CREDITED' });
    expect(t.ledger[0]).toMatchObject({ userId: 'u2', delta: 2_000 });
    expect(t.users.find((u) => u.id === 'u2')!.pointsMarketplaceBalance).toBe(2_000);
  });

  it('hàng chờ chung đầy: lối khách vãng lai trả 429, không lưu', async () => {
    const t = build();
    t.prisma.externalPhotoClaim.count.mockImplementation((async (a: { where: Record<string, unknown> }) =>
      Object.keys(a.where).length === 1 && a.where.state === 'REVIEW' ? PHOTO_REVIEW_GLOBAL_MAX : 0) as never);
    await expect(t.svc.submitGuest({ ...input(), phone: PHONE_A })).rejects.toMatchObject({ response: { code: 'PHOTO_QUEUE_FULL' } });
    expect(t.claims).toHaveLength(0);
  });

  it('linkWaiting chỉ xử lý SĐT mà truy vấn ghép users trả về', async () => {
    const t = build();
    t.prisma.$queryRaw.mockResolvedValueOnce([{ phone: PHONE_A }] as never);
    const link = jest.spyOn(t.svc, 'linkByPhone').mockResolvedValue({ credited: 1 });
    await expect(t.svc.linkWaiting()).resolves.toBe(1);
    expect(link).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1' }), expect.any(Date));
  });

  it('gửi lại mã đã được cộng: báo đã tích, không nói "đang kiểm tra"', async () => {
    const t = build();
    const { id } = await t.svc.submitForUser('u1', input());
    await t.svc.approve('staff1', id, { points: 1_000 });
    const again = await t.svc.submitForUser('u1', input());
    expect(again).toMatchObject({ existing: true, state: 'CREDITED' });
    expect(again.message).toContain('đã được Tubu Tree kiểm tra và tích điểm');
  });
});

describe('R52: vai chỉ xem thấy SĐT đã che', () => {
  it('listForAdmin: vai duyệt nhận SĐT đầy đủ; vai chỉ xem nhận số che, có cờ phoneMasked', async () => {
    const t = build();
    await t.svc.submitGuest({ ...input(), phone: PHONE_A });
    const full = await t.svc.listForAdmin('staff1', { state: 'REVIEW', page: 1, limit: 20 }, { fullPhone: true });
    expect(full.data[0]!.phone).toBe(PHONE_A);
    expect(full.data[0]!.phoneMasked).toBeUndefined();
    const view = await t.svc.listForAdmin('staff1', { state: 'REVIEW', page: 1, limit: 20 }, { fullPhone: false });
    expect(view.data[0]!.phone).not.toBe(PHONE_A);
    expect(view.data[0]!.phone).not.toContain(PHONE_A.slice(3, 7));
    // Chủ chốt 13/12: Kế toán chỉ thấy 3 số cuối (không lộ đầu số).
    expect(view.data[0]!.phone).toBe(`*******${PHONE_A.slice(-3)}`);
    expect(view.data[0]!.phoneMasked).toBe(true);
    const dflt = await t.svc.listForAdmin('staff1', { state: 'REVIEW', page: 1, limit: 20 });
    expect(dflt.data[0]!.phoneMasked).toBe(true);
  });

  it('controller: ADMIN và nhóm CSKH nhận số đầy đủ; Kế toán nhận số che', async () => {
    const photos = { listForAdmin: jest.fn(async () => ({ data: [] })) };
    const ctl = new ExternalPhotoClaimsAdminController(photos as never);
    const q = { state: 'REVIEW', page: 1, limit: 20 } as never;
    await ctl.list({ sub: 'a', role: 'ADMIN' } as never, q);
    await ctl.list({ sub: 's', role: 'STAFF', staffPermissions: ['CSKH'] } as never, q);
    await ctl.list({ sub: 'k', role: 'STAFF', staffPermissions: ['KE_TOAN'] } as never, q);
    expect((photos.listForAdmin.mock.calls as unknown[][]).map((c) => c[2])).toEqual([{ fullPhone: true }, { fullPhone: true }, { fullPhone: false }]);
  });
});

describe('external-photo-claim.rules', () => {
  const limits = photoPointsLimits({ earnPct: 5, reviewAboveVnd: 2_000_000, monthlyPointsCap: 200_000 });
  it('mức mềm = 5% của 2 triệu, trần cứng = trần tháng', () => {
    expect(limits).toEqual({ earnPct: 5, softCapPoints: 100_000, hardCapPoints: 200_000 });
  });
  it('kiểm điểm: số lạ, vượt mềm, vượt gợi ý, vượt cứng', () => {
    expect(checkPhotoPoints(0, null, limits, false)).toMatchObject({ ok: false, kind: 'INVALID' });
    expect(checkPhotoPoints(1.5, null, limits, false)).toMatchObject({ ok: false, kind: 'INVALID' });
    expect(checkPhotoPoints(5_000, null, limits, false)).toEqual({ ok: true });
    expect(checkPhotoPoints(150_000, null, limits, false)).toMatchObject({ kind: 'CONFIRM_REQUIRED' });
    expect(checkPhotoPoints(150_000, null, limits, true)).toEqual({ ok: true });
    expect(checkPhotoPoints(6_000, 100_000, limits, false)).toMatchObject({ kind: 'CONFIRM_REQUIRED' });
    expect(checkPhotoPoints(250_000, null, limits, true)).toMatchObject({ kind: 'OVER_HARD_CAP' });
  });
  it('photoClaimTakesCode: chỉ yêu cầu đã duyệt (HELD/CREDITED) theo mọi mã của đơn chiếm mã của luồng tự động', async () => {
    const findFirst = jest.fn(async () => null as unknown);
    await expect(photoClaimTakesCode({ externalPhotoClaim: { findFirst } } as never, [CODE, '2412ABCDEF99'])).resolves.toBe(false);
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { code: { in: [CODE, '2412ABCDEF99'] }, state: { in: ['HELD', 'CREDITED'] } } }));
  });
  it('photoCodesOf: mã gõ + mã vận đơn + mã đơn sàn, chuẩn hoá, bỏ trùng, xếp tăng', () => {
    expect(photoCodesOf(CODE, { trackingCodes: [CODE, 'spxvn 999999999'], marketplaceOrderSn: '2412abcdef99' })).toEqual(['2412ABCDEF99', CODE, 'SPXVN999999999']);
    expect(photoCodesOf(CODE, null)).toEqual([CODE]);
  });
});

describe('R61 E3: danh sách admin chỉ trả số ảnh, ảnh tải theo dòng', () => {
  it('listForAdmin không đọc cột ảnh, trả photoCount đếm ở DB', async () => {
    const t = build();
    await t.svc.submitGuest({ ...input({ photos: [PHOTO, PHOTO] }), phone: PHONE_A });
    t.prisma.$queryRaw.mockResolvedValueOnce([{ id: t.claims[0]!.id, n: 2 }] as never);
    const res = await t.svc.listForAdmin('staff1', { state: 'REVIEW', page: 1, limit: 20 }, { fullPhone: true });
    const findArgs = (t.prisma.externalPhotoClaim.findMany.mock.calls as unknown as [{ select?: Record<string, unknown> }][]).at(-1)![0];
    expect(findArgs.select).toBeDefined();
    expect(findArgs.select).not.toHaveProperty('photos');
    expect(res.data[0]).toMatchObject({ photoCount: 2 });
    expect(res.data[0]).not.toHaveProperty('photos');
  });
  it('photosForAdmin trả ảnh của đúng một yêu cầu; không có thì 404', async () => {
    const t = build();
    await t.svc.submitGuest({ ...input(), phone: PHONE_A });
    await expect(t.svc.photosForAdmin(t.claims[0]!.id)).resolves.toEqual({ id: t.claims[0]!.id, photos: [PHOTO] });
    await expect(t.svc.photosForAdmin('nope')).rejects.toMatchObject({ status: 404 });
  });
});
