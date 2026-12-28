import type { HttpException } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { ExternalClaimService } from '../../src/modules/external-points/external-claim.service';
import { releaseClaim } from '../../src/modules/external-points/external-claim-release';
import { lapseExpiredScanClaims, linkScanClaimsByPhone } from '../../src/modules/external-points/external-scan-link';
import { ExternalPhotoClaimService } from '../../src/modules/external-points/external-photo-claim.service';
import { ExternalClaimsAdminService } from '../../src/modules/external-points/external-claims-admin.service';
import { loadChatConfig } from '../../src/modules/external-points/external-chat.config';
import { CONTEST_REVIEW_REASON, CONTESTED_RESULT, PHONE_MATCH_WEAK_REVIEW_REASON } from '../../src/modules/external-points/external-claim.rules';
import { createUser, deleteItData, pinConfig, randCode, summarize, warmPool } from './helpers';

const DAY = 864e5;

/**
 * r49: khách KHÔNG đăng nhập quét mã đơn sàn kèm SĐT, trên Postgres THẬT. Claim chưa có chủ mang SĐT gõ ở `orderPhone`, gắn vào thành viên khi
 * chủ SĐT đăng nhập, giữ rồi hết hạn nếu không ai nhận; admin/nhân viên quét thử không chiếm mã của khách thật.
 */
describe('Điểm đơn sàn không đăng nhập (real Postgres)', () => {
  let prisma: PrismaService;
  const restore: (() => Promise<void>)[] = [];
  const userIds: string[] = [];
  const orderIds: string[] = [];
  const phones: string[] = [];
  const notify = jest.fn(async () => undefined);
  const forwardPointsByPhone = jest.fn(async () => undefined);
  const lookup = { lookupAndIngest: jest.fn(async () => false) };

  const freshConfig = () => new SystemConfigService(prisma);
  const freshService = () => new ExternalClaimService(prisma, freshConfig(), lookup as never, { notify, notifySafe: notify, forwardPointsByPhone } as never);
  const freshAdmin = () => new ExternalClaimsAdminService(prisma, freshConfig(), { notify, notifySafe: notify, forwardPointsByPhone } as never, freshService());
  const freshPhotoService = () => new ExternalPhotoClaimService(prisma, freshConfig(), { notify, forwardPointsByPhone } as never);
  const pin = async (key: string, value: string | number | boolean) => restore.push(await pinConfig(prisma, key, value));

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
  });
  beforeEach(async () => {
    notify.mockClear();
    forwardPointsByPhone.mockClear();
    await pin('loyalty.marketplace_claim_enabled', true);
    await pin('loyalty.point_expire_months', 12);
    await pin('loyalty.marketplace_earn_pct', 1);
  });
  afterEach(async () => {
    for (const r of restore.splice(0).reverse()) await r();
  });
  afterAll(async () => {
    const subjects = phones.map((p) => `guest:${p}`);
    const claimIds = (await prisma.externalPointsClaim.findMany({ where: { OR: [{ userId: { in: userIds } }, { orderPhone: { in: phones } }, { externalOrderId: { in: orderIds } }] }, select: { id: true } })).map((c) => c.id);
    const photoIds = (await prisma.externalPhotoClaim.findMany({ where: { phone: { in: phones } }, select: { id: true } })).map((c) => c.id);
    await prisma.externalClaimEvent.deleteMany({ where: { claimId: { in: [...claimIds, ...photoIds] } } });
    await prisma.externalPhotoClaim.deleteMany({ where: { id: { in: photoIds } } });
    await prisma.analyticsEvent.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.externalClaimAttempt.deleteMany({ where: { userId: { in: [...userIds, ...subjects] } } });
    await prisma.externalPointsClaim.deleteMany({ where: { id: { in: claimIds } } });
    await prisma.externalOrder.deleteMany({ where: { id: { in: orderIds } } });
    await deleteItData(prisma, { userIds });
    await prisma?.$disconnect();
  });

  const phone = () => {
    const p = `09${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')}78`;
    phones.push(p);
    return p;
  };
  async function mkMember(p: string, over: Record<string, unknown> = {}) {
    const u = await createUser(prisma, { phone: p, zaloId: `zalo_${randCode(10)}`, ...over });
    userIds.push(u.id);
    return u;
  }
  async function mkOrder(over: Record<string, unknown> = {}) {
    const code = `IT${randCode(10)}`;
    const now = new Date();
    const o = await prisma.externalOrder.create({
      data: {
        pancakeOrderId: `EXTGU${randCode(10)}`,
        source: 'MARKETPLACE',
        channel: 'shopee',
        sourceKey: '-3|it|-3',
        trackingCode: code,
        trackingCodes: [code],
        goodsValue: 200_000,
        pancakeStatus: 2,
        status: 'OPEN',
        pancakeInsertedAt: new Date(now.getTime() - DAY),
        pancakeUpdatedAt: now,
        lastPayload: {},
        // R68: đơn chỉ hiện 2 số mà SĐT khớp thì vào REVIEW; mẫu vị trí này cho so 4 số nên khớp vẫn PENDING.
        phoneMask: '09******78',
        ...over,
      },
    });
    orderIds.push(o.id);
    return { ...o, code };
  }
  const codeOf = (e: unknown) => ((e as HttpException).getResponse() as { code: string }).code;
  const claimOf = (orderId: string) => prisma.externalPointsClaim.findUnique({ where: { externalOrderId: orderId } });

  it('(a) chưa có thành viên: claim không chủ mang SĐT gõ, PENDING, báo Zalo theo SĐT, không tạo tin trong app', async () => {
    const p = phone();
    const o = await mkOrder();
    const res = await freshService().submitGuest({ code: o.code, phone: p });
    expect(res).toMatchObject({ status: 'CLAIMED', points: 2_000 });
    const c = (await claimOf(o.id))!;
    expect(c).toMatchObject({ userId: null, kind: 'SCAN', state: 'PENDING', orderPhone: p });
    expect(forwardPointsByPhone).toHaveBeenCalledWith(p, 'EXTERNAL_POINTS_PENDING', expect.objectContaining({ points: expect.any(String) }), expect.objectContaining({ dedupeKey: expect.stringContaining(c.id) }));
    expect(notify).not.toHaveBeenCalled();
    // gửi lại đúng mã đó: trả trạng thái claim của chính SĐT này, không tạo thêm, không tính là lần thử
    const again = await freshService().submitGuest({ code: o.code, phone: p });
    expect(again.claimId).toBe(c.id);
    expect(await prisma.externalPointsClaim.count({ where: { externalOrderId: o.id } })).toBe(1);
  });

  it('(a2) R62b: cờ loyalty.marketplace_claim_guest_enabled=false chặn lối vãng lai (404, không tạo claim, không lượt thử) mà khách đăng nhập vẫn tích', async () => {
    await pin('loyalty.marketplace_claim_guest_enabled', false);
    const p = phone();
    const o = await mkOrder();
    await expect(freshService().submitGuest({ code: o.code, phone: p })).rejects.toMatchObject({ status: 404 });
    expect(await claimOf(o.id)).toBeNull();
    expect(await prisma.externalClaimAttempt.count({ where: { userId: `guest:${p}` } })).toBe(0);
    await pin('loyalty.marketplace_claim_guest_enabled', true);
    expect(await freshService().submitGuest({ code: o.code, phone: p })).toMatchObject({ status: 'CLAIMED' });
  });

  it('(a3) R66: cờ ảnh đơn sàn: đơn che hết SĐT, đơn còn số (khách gõ sai) và mã giả đều vào hàng duyệt (REVIEW, không claim, không điểm) với cùng một lời nhận', async () => {
    const photo = { channel: 'shopee', photos: ['data:image/jpeg;base64,/9j/AAAA'] };
    const p = phone();
    const masked = await mkOrder({ phoneMask: null });
    const comparable = await mkOrder();
    const fakeCode = `IT${randCode(10)}`;
    // Cờ tắt (mặc định): đơn đã về hệ thống bị từ chối như trước.
    await expect(freshPhotoService().submitGuest({ code: masked.code, phone: p, ...photo })).rejects.toMatchObject({ response: { code: 'ORDER_FOUND' } });
    await pin('loyalty.marketplace_claim_guest_masked_photo_enabled', true);
    const a = await freshPhotoService().submitGuest({ code: masked.code, phone: p, ...photo });
    const b = await freshPhotoService().submitGuest({ code: comparable.code, phone: p, ...photo });
    const c = await freshPhotoService().submitGuest({ code: fakeCode, phone: p, ...photo });
    for (const r of [a, b, c]) expect(r).toMatchObject({ state: 'REVIEW', existing: false });
    const rows = await prisma.externalPhotoClaim.findMany({ where: { phone: p }, select: { id: true, code: true, state: true, userId: true } });
    expect(rows.map((r) => r.code).sort()).toEqual([masked.code, comparable.code, fakeCode].sort());
    const comparableRow = rows.find((r) => r.code === comparable.code)!;
    const ev = await prisma.externalClaimEvent.findFirst({ where: { claimId: comparableRow.id, action: 'PHOTO_CREATED' }, select: { note: true } });
    expect(ev?.note).toContain('khách gõ sai SĐT, đơn còn số để đối chiếu');
    expect(rows.every((r) => r.state === 'REVIEW')).toBe(true);
    expect(await claimOf(masked.id)).toBeNull();
    expect(await claimOf(comparable.id)).toBeNull();
    expect(await prisma.externalPhotoClaim.count({ where: { phone: p, pointsTxId: { not: null } } })).toBe(0);
  });

  it('(b) đã có thành viên xác minh SĐT: claim gắn thẳng vào họ, báo trong app; SĐT khác chỉ khớp 2 số cuối thì phải nhập 4 số cuối', async () => {
    const p = phone();
    const member = await mkMember(p);
    const o = await mkOrder();
    const res = await freshService().submitGuest({ code: o.code, phone: p });
    expect(res.status).toBe('CLAIMED');
    expect(await claimOf(o.id)).toMatchObject({ userId: member.id, state: 'PENDING', orderPhone: p });
    expect(notify).toHaveBeenCalledWith(member.id, 'EXTERNAL_POINTS_PENDING', expect.any(Object), expect.any(Object));
    expect(forwardPointsByPhone).not.toHaveBeenCalled();

    const other = phone().replace(/78$/, '55');
    const o2 = await mkOrder();
    let code = '';
    try {
      await freshService().submitGuest({ code: o2.code, phone: other });
    } catch (e) {
      code = codeOf(e);
    }
    expect(code).toBe('PHONE_CONFIRM_REQUIRED');
    expect(await claimOf(o2.id)).toBeNull();
  });

  it('(c) lần thử của người lạ gõ SĐT của bạn không khoá bạn: khoá đếm theo SĐT gõ, thành viên thật vẫn gửi mã được', async () => {
    const p = phone().replace(/78$/, '55');
    const member = await mkMember(p);
    for (let i = 0; i < 5; i++) await freshService().submitGuest({ code: `IT${randCode(10)}`, phone: p }).catch(() => undefined);
    const attempts = await prisma.externalClaimAttempt.findMany({ where: { userId: `guest:${p}` } });
    expect(attempts.length).toBe(5);
    expect(await prisma.externalClaimAttempt.count({ where: { userId: member.id } })).toBe(0);
    const o = await mkOrder({ phoneMask: '09******55' });
    expect((await freshService().submit(member.id, o.code)).status).toBe('CLAIMED');
  });

  it('(d) khách vãng lai gõ SĐT nhân viên/admin: quét thử, không tạo claim, không khoá mã; khách thật quét sau vẫn được ghi nhận', async () => {
    const p = phone();
    await mkMember(p, { role: 'ADMIN' });
    const o = await mkOrder();
    const res = await freshService().submitGuest({ code: o.code, phone: p });
    // R61 A4: lượt vãng lai không lộ chữ "quét thử" (lộ SĐT nhân viên); dòng lần thử vẫn là STAFF_TEST.
    expect(res).toMatchObject({ status: 'REVIEW', claimId: null, points: null });
    expect(res).not.toHaveProperty('test');
    expect(await prisma.externalClaimAttempt.count({ where: { userId: `guest:${p}`, result: 'STAFF_TEST' } })).toBe(1);
    expect(await claimOf(o.id)).toBeNull();
    expect(forwardPointsByPhone).not.toHaveBeenCalled();
    const real = phone();
    expect((await freshService().submitGuest({ code: o.code, phone: real })).status).toBe('CLAIMED');
    expect(await claimOf(o.id)).toMatchObject({ orderPhone: real });
  });

  it('(d2) quét vãng lai và quét đăng nhập chạy cùng lúc cho cùng SĐT: trần claim/ngày không bị vượt', async () => {
    await pin('loyalty.marketplace_claim_daily_max', 1);
    const p = phone();
    const member = await mkMember(p, { phoneVerifiedAt: new Date() });
    const [a, b] = [await mkOrder(), await mkOrder()];
    const results = await Promise.allSettled([freshService().submitGuest({ code: a.code, phone: p }), freshService().submit(member.id, b.code)]);
    const ok = results.filter((r) => r.status === 'fulfilled' && (r.value as { status: string }).status === 'CLAIMED');
    expect(ok).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined;
    expect(codeOf(rejected?.reason)).toBe('DAILY_MAX');
    expect(await prisma.externalPointsClaim.count({ where: { OR: [{ userId: member.id }, { orderPhone: p }], kind: 'SCAN' } })).toBe(1);
  });

  it('(d3) trần điểm/tháng tính cả claim vãng lai chưa có chủ của SĐT tài khoản (SĐT tự gõ chưa xác minh)', async () => {
    await pin('loyalty.marketplace_claim_monthly_points_cap', 2500);
    const p = phone();
    const member = await mkMember(p);
    const a = await mkOrder();
    expect((await freshService().submitGuest({ code: a.code, phone: p })).status).toBe('CLAIMED');
    const b = await mkOrder({ phoneMask: null, phoneLast3: null, phone: p });
    const err = await freshService().submit(member.id, b.code).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('MONTHLY_CAP');
  });

  it('(d4) R61 A6: duyệt claim vãng lai chưa có chủ kiểm trần tháng theo SĐT (tiền hàng tăng sau lúc tạo thì chốt ở trần)', async () => {
    await pin('loyalty.marketplace_claim_monthly_points_cap', 10_000);
    await pin('loyalty.marketplace_claim_review_above_vnd', 250_000);
    const p = phone();
    const admin = await mkMember(phone(), { role: 'ADMIN' });
    const a = await mkOrder();
    expect((await freshService().submitGuest({ code: a.code, phone: p })).status).toBe('CLAIMED');
    const b = await mkOrder({ goodsValue: 300_000 });
    expect((await freshService().submitGuest({ code: b.code, phone: p })).status).toBe('REVIEW');
    const cb = (await claimOf(b.id))!;
    expect(cb).toMatchObject({ userId: null, orderPhone: p, state: 'REVIEW', points: 3_000 });
    await pin('loyalty.marketplace_claim_monthly_points_cap', 6_000);
    await prisma.externalOrder.update({ where: { id: b.id }, data: { goodsValue: 500_000 } });
    await freshAdmin().approve(cb.id, admin.id);
    // 5.000 điểm theo tiền hàng mới, nhưng claim a (2.000) cùng SĐT đã chiếm trần: chốt 6.000 - 2.000 = 4.000.
    expect(await claimOf(b.id)).toMatchObject({ state: 'PENDING', points: 4_000 });
  });

  it('(r68) đơn chỉ hiện 2 số cuối: người đầu khớp thì claim REVIEW (không tự cộng); người thứ hai cũng khớp thì tranh chấp, vẫn đúng 1 claim', async () => {
    const o = await mkOrder({ phoneMask: '******78' });
    const [p1, p2] = [phone(), phone()];
    expect(await freshService().submitGuest({ code: o.code, phone: p1 })).toMatchObject({ status: 'REVIEW' });
    const c = (await claimOf(o.id))!;
    expect(c).toMatchObject({ state: 'REVIEW', orderPhone: p1, reviewReason: PHONE_MATCH_WEAK_REVIEW_REASON });
    expect(await freshService().submitGuest({ code: o.code, phone: p2 })).toMatchObject({ status: 'REVIEW', claimId: null, points: null });
    expect(await prisma.externalPointsClaim.count({ where: { externalOrderId: o.id } })).toBe(1);
    const after = (await claimOf(o.id))!;
    expect(after).toMatchObject({ id: c.id, state: 'REVIEW', orderPhone: p1 });
    expect(after.reviewReason).toBe(`${CONTEST_REVIEW_REASON}; ${PHONE_MATCH_WEAK_REVIEW_REASON}`);
    expect(await prisma.externalClaimAttempt.count({ where: { userId: `guest:${p2}`, externalOrderId: o.id, result: CONTESTED_RESULT, resolvedAt: null } })).toBe(1);
  });

  it('(e) chủ SĐT đăng nhập sau: claim PENDING gắn vào họ một lần dù hai phiên chạy song song, báo trong app một lần', async () => {
    const p = phone();
    const o = await mkOrder();
    await freshService().submitGuest({ code: o.code, phone: p });
    const member = await mkMember(p);
    const deps = { config: freshConfig(), notifier: { notify } };
    const results = await Promise.all([linkScanClaimsByPhone(prisma, deps, member), linkScanClaimsByPhone(prisma, deps, member)]);
    expect(results.map((r) => r.linked).sort()).toEqual([0, 1]);
    expect(await claimOf(o.id)).toMatchObject({ userId: member.id, state: 'PENDING' });
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('(f) đơn đã giao, chưa có thành viên: tới hạn thì HELD_NO_MEMBER (không cộng); thành viên đăng nhập trong hạn giữ thì về PENDING rồi được cộng', async () => {
    const p = phone();
    const o = await mkOrder({ status: 'DELIVERED', pancakeStatus: 3, deliveredAt: new Date(Date.now() - 20 * DAY) });
    await freshService().submitGuest({ code: o.code, phone: p });
    const c0 = (await claimOf(o.id))!;
    const chat = await loadChatConfig(freshConfig());
    const held = await releaseClaim(prisma, c0.id, { pendingDays: 7, expiryMonths: 12, chat });
    expect(held.outcome).toBe('HELD');
    const c1 = (await claimOf(o.id))!;
    expect(c1).toMatchObject({ state: 'HELD_NO_MEMBER', userId: null });
    expect(c1.holdUntil).not.toBeNull();
    expect(await prisma.pointsTransaction.count({ where: { reason: { startsWith: 'EXTERNAL' }, refId: c0.id } })).toBe(0);

    const member = await mkMember(p);
    expect((await linkScanClaimsByPhone(prisma, { config: freshConfig(), notifier: { notify } }, member)).linked).toBe(1);
    expect(await claimOf(o.id)).toMatchObject({ state: 'PENDING', userId: member.id, holdUntil: null });
    const done = await releaseClaim(prisma, c0.id, { pendingDays: 7, expiryMonths: 12, chat });
    expect(done.outcome).toBe('CREDITED');
    expect(done.userId).toBe(member.id);
  });

  it('(g) quá hạn giữ mà không ai nhận: LAPSED, không cộng điểm', async () => {
    const p = phone();
    const o = await mkOrder({ status: 'DELIVERED', pancakeStatus: 3, deliveredAt: new Date(Date.now() - 20 * DAY) });
    await freshService().submitGuest({ code: o.code, phone: p });
    const c0 = (await claimOf(o.id))!;
    await releaseClaim(prisma, c0.id, { pendingDays: 7, expiryMonths: 12, chat: await loadChatConfig(freshConfig()) });
    await prisma.externalPointsClaim.update({ where: { id: c0.id }, data: { holdUntil: new Date(Date.now() - DAY) } });
    expect(await lapseExpiredScanClaims(prisma, freshConfig())).toBeGreaterThanOrEqual(1);
    expect(await claimOf(o.id)).toMatchObject({ state: 'LAPSED', userId: null });
  });

  it('(h) admin quét mã X rồi khách thật quét mã X: admin chỉ là lượt thử, khách được ghi nhận', async () => {
    const p = phone();
    const admin = await mkMember(phone(), { role: 'ADMIN' });
    const customer = await mkMember(p);
    const o = await mkOrder();
    const adminRes = await freshService().submit(admin.id, o.code);
    expect(adminRes).toMatchObject({ test: true, claimId: null, points: null });
    expect(await claimOf(o.id)).toBeNull();
    expect(await prisma.externalClaimAttempt.count({ where: { userId: admin.id, result: 'STAFF_TEST' } })).toBe(1);
    const res = await freshService().submit(customer.id, o.code);
    expect(res).toMatchObject({ status: 'CLAIMED', points: 2_000 });
    expect(await claimOf(o.id)).toMatchObject({ userId: customer.id, state: 'PENDING' });
  });

  it('(i) 6 khách vãng lai cùng gửi MỘT mã song song: đúng một claim', async () => {
    const o = await mkOrder();
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => freshService().submitGuest({ code: o.code, phone: phone() })));
    const codes = results.filter((r) => r.status === 'rejected').map((r) => codeOf((r as PromiseRejectedResult).reason));
    expect(summarize(results).fulfilled.length + codes.length).toBe(6);
    expect(await prisma.externalPointsClaim.count({ where: { externalOrderId: o.id } })).toBe(1);
  });

  /** SĐT đủ số trên đơn: bằng chứng mạnh, không rơi vào tranh chấp của đơn chỉ hiện 2 số cuối. */
  const deliveredOrder = (p: string) => mkOrder({ phone: p, phoneMask: null, status: 'DELIVERED', pancakeStatus: 3, deliveredAt: new Date(Date.now() - 20 * DAY) });
  const releaseOpts = async () => ({ pendingDays: 7, expiryMonths: 12, chat: await loadChatConfig(freshConfig()) });
  const creditsOf = (claimId: string) => prisma.pointsTransaction.count({ where: { refType: 'EXTERNAL_ORDER', refId: claimId } });
  /** Tài khoản web đăng nhập bằng email: SĐT tự gõ, chưa có mốc xác minh. */
  const mkEmailMember = (p: string) => mkMember(p, { zaloId: null, email: `${randCode(12).toLowerCase()}@it.local`, phoneVerifiedAt: null });

  it('(j) khách quét không đăng nhập, được duyệt, đăng nhập email nhưng không quét lại: giữ rồi hết hạn, 0 điểm', async () => {
    await pin('loyalty.marketplace_claim_review_above_vnd', 150_000);
    const p = phone();
    const admin = await mkMember(phone(), { role: 'ADMIN' });
    const o = await deliveredOrder(p);
    expect((await freshService().submitGuest({ code: o.code, phone: p })).status).toBe('REVIEW');
    const c = (await claimOf(o.id))!;
    await freshAdmin().approve(c.id, admin.id);
    const member = await mkEmailMember(p);
    expect((await linkScanClaimsByPhone(prisma, { config: freshConfig(), notifier: { notify } }, member)).linked).toBe(0);
    expect((await releaseClaim(prisma, c.id, await releaseOpts())).outcome).toBe('HELD');
    await prisma.externalPointsClaim.update({ where: { id: c.id }, data: { holdUntil: new Date(Date.now() - DAY) } });
    await lapseExpiredScanClaims(prisma, freshConfig());
    expect(await claimOf(o.id)).toMatchObject({ state: 'LAPSED', userId: null });
    expect(await creditsOf(c.id)).toBe(0);
  });

  it('(j2) đối chứng: đăng nhập email trước rồi mới quét thì được cộng điểm', async () => {
    const p = phone();
    const member = await mkEmailMember(p);
    const o = await deliveredOrder(p);
    expect((await freshService().submit(member.id, o.code)).status).toBe('CLAIMED');
    const c = (await claimOf(o.id))!;
    expect(await releaseClaim(prisma, c.id, await releaseOpts())).toMatchObject({ outcome: 'CREDITED', userId: member.id });
  });

  it.each(['PENDING', 'HELD_NO_MEMBER'])('(k) đăng nhập rồi quét lại đúng mã đã quét lúc chưa đăng nhập (%s): yêu cầu về tài khoản, cộng đúng một lần', async (from) => {
    const p = phone();
    const o = await deliveredOrder(p);
    await freshService().submitGuest({ code: o.code, phone: p });
    const c = (await claimOf(o.id))!;
    if (from === 'HELD_NO_MEMBER') expect((await releaseClaim(prisma, c.id, await releaseOpts())).outcome).toBe('HELD');
    const member = await mkEmailMember(p);
    const twice = await Promise.all([freshService().submit(member.id, o.code), freshService().submit(member.id, o.code)]);
    for (const r of twice) expect(r).toMatchObject({ status: 'CLAIMED', claimId: c.id, points: 2_000 });
    expect(await claimOf(o.id)).toMatchObject({ userId: member.id, state: 'PENDING', holdUntil: null });
    expect(await prisma.externalClaimEvent.count({ where: { claimId: c.id, action: 'LINK_PHONE', userIdAfter: member.id } })).toBe(1);
    expect(await releaseClaim(prisma, c.id, await releaseOpts())).toMatchObject({ outcome: 'CREDITED', userId: member.id, points: 2_000 });
    expect((await releaseClaim(prisma, c.id, await releaseOpts())).outcome).toBe('SKIPPED');
    expect(await creditsOf(c.id)).toBe(1);
  });

  it('(k2) yêu cầu đang chờ kiểm tra: về tài khoản nhưng vẫn chờ người duyệt', async () => {
    await pin('loyalty.marketplace_claim_review_above_vnd', 150_000);
    const p = phone();
    const o = await deliveredOrder(p);
    await freshService().submitGuest({ code: o.code, phone: p });
    const member = await mkEmailMember(p);
    expect(await freshService().submit(member.id, o.code)).toMatchObject({ status: 'REVIEW', points: null });
    expect(await claimOf(o.id)).toMatchObject({ userId: member.id, state: 'REVIEW' });
  });

  it('(k5) trần yêu cầu/ngày: đủ trần khi đăng nhập thì quét thêm lúc chưa đăng nhập rồi quét lại không vượt được; qua ngày mới thì được, tính vào ngày đó', async () => {
    await pin('loyalty.marketplace_claim_daily_max', 2);
    const p = phone();
    const member = await mkEmailMember(p);
    const orders = [await deliveredOrder(p), await deliveredOrder(p), await deliveredOrder(p)];
    for (const o of orders.slice(0, 2)) expect((await freshService().submit(member.id, o.code)).status).toBe('CLAIMED');
    const extra = orders[2]!;
    expect((await freshService().submitGuest({ code: extra.code, phone: p })).status).toBe('CLAIMED');
    expect(codeOf(await freshService().submit(member.id, extra.code).catch((e: unknown) => e))).toBe('DAILY_MAX');
    expect(await claimOf(extra.id)).toMatchObject({ userId: null });

    const today = (await claimOf(extra.id))!.dayKey;
    await prisma.externalPointsClaim.updateMany({ where: { OR: [{ userId: member.id }, { orderPhone: p }] }, data: { dayKey: '2020-01-01' } });
    expect((await freshService().submit(member.id, extra.code)).status).toBe('CLAIMED');
    expect(await claimOf(extra.id)).toMatchObject({ userId: member.id, dayKey: today });
  });

  it('(k6) trần điểm/tháng: quét lúc chưa đăng nhập rồi quét lại không vượt được, kể cả yêu cầu đang giữ', async () => {
    await pin('loyalty.marketplace_claim_monthly_points_cap', 3_000);
    const p = phone();
    const member = await mkEmailMember(p);
    const [a, b] = [await deliveredOrder(p), await deliveredOrder(p)];
    expect((await freshService().submit(member.id, a.code)).status).toBe('CLAIMED');
    expect((await freshService().submitGuest({ code: b.code, phone: p })).status).toBe('CLAIMED');
    expect(codeOf(await freshService().submit(member.id, b.code).catch((e: unknown) => e))).toBe('MONTHLY_CAP');
    expect((await releaseClaim(prisma, (await claimOf(b.id))!.id, await releaseOpts())).outcome).toBe('HELD');
    expect(codeOf(await freshService().submit(member.id, b.code).catch((e: unknown) => e))).toBe('MONTHLY_CAP');
    expect(await claimOf(b.id)).toMatchObject({ userId: null });
  });

  it('(k7) yêu cầu đã duyệt mà SĐT tài khoản chưa xác minh: về tài khoản nhưng chờ duyệt lại, không cộng thẳng', async () => {
    await pin('loyalty.marketplace_claim_review_above_vnd', 150_000);
    const p = phone();
    const admin = await mkMember(phone(), { role: 'ADMIN' });
    const o = await deliveredOrder(p);
    await freshService().submitGuest({ code: o.code, phone: p });
    const c = (await claimOf(o.id))!;
    await freshAdmin().approve(c.id, admin.id);
    const member = await mkEmailMember(p);
    expect((await freshService().submit(member.id, o.code)).status).toBe('REVIEW');
    expect(await claimOf(o.id)).toMatchObject({ userId: member.id, state: 'REVIEW', decidedById: null });
    expect((await releaseClaim(prisma, c.id, await releaseOpts())).outcome).toBe('SKIPPED');
    await freshAdmin().approve(c.id, admin.id);
    expect(await releaseClaim(prisma, c.id, await releaseOpts())).toMatchObject({ outcome: 'CREDITED', userId: member.id });
  });

  it('(k3) không lấy được yêu cầu của người khác: SĐT khác, nhân viên, SĐT không còn khớp đơn, đã hết hạn giữ', async () => {
    const p = phone();
    const o = await deliveredOrder(p);
    await freshService().submitGuest({ code: o.code, phone: p });
    const c = (await claimOf(o.id))!;
    const expectOwnerless = async () => expect(await claimOf(o.id)).toMatchObject({ userId: null });
    const other = await mkEmailMember(phone());
    expect(codeOf(await freshService().submit(other.id, o.code).catch((e: unknown) => e))).toBe('PHONE_CONFIRM_REQUIRED');
    await freshService().submit(other.id, o.code, undefined, null, p).catch(() => undefined);
    await expectOwnerless();

    const member = await mkEmailMember(p);
    await prisma.user.update({ where: { id: member.id }, data: { role: 'STAFF' } });
    await freshService().submit(member.id, o.code).catch(() => undefined);
    await expectOwnerless();
    await prisma.user.update({ where: { id: member.id }, data: { role: 'CUSTOMER' } });

    await prisma.externalOrder.update({ where: { id: o.id }, data: { phone: phone() } });
    await freshService().submit(member.id, o.code).catch(() => undefined);
    await expectOwnerless();
    await prisma.externalOrder.update({ where: { id: o.id }, data: { phone: p } });

    await prisma.externalPointsClaim.update({ where: { id: c.id }, data: { state: 'HELD_NO_MEMBER', holdUntil: new Date(Date.now() - DAY) } });
    expect(codeOf(await freshService().submit(member.id, o.code).catch((e: unknown) => e))).toBe('ALREADY_CLAIMED');
    await expectOwnerless();
  });

  it('(k4) đơn sàn chỉ hiện 2 số cuối: không tự gắn, vào hàng CSKH như trước', async () => {
    const p = phone();
    const o = await mkOrder({ phoneMask: '******78' });
    await freshService().submitGuest({ code: o.code, phone: p });
    const member = await mkEmailMember(p);
    expect(await freshService().submit(member.id, o.code)).toMatchObject({ status: 'REVIEW', claimId: null });
    expect(await claimOf(o.id)).toMatchObject({ userId: null, state: 'REVIEW' });
    expect(await prisma.externalClaimAttempt.count({ where: { userId: member.id, externalOrderId: o.id, result: CONTESTED_RESULT, resolvedAt: null } })).toBe(1);
  });

  it('(l1) mã đang giữ vẫn chiếm trần điểm/tháng: khách chưa đăng nhập không quét thêm được quá trần', async () => {
    await pin('loyalty.marketplace_claim_monthly_points_cap', 3_000);
    const p = phone();
    const [a, b] = [await deliveredOrder(p), await deliveredOrder(p)];
    expect((await freshService().submitGuest({ code: a.code, phone: p })).status).toBe('CLAIMED');
    expect((await releaseClaim(prisma, (await claimOf(a.id))!.id, await releaseOpts())).outcome).toBe('HELD');
    expect(codeOf(await freshService().submitGuest({ code: b.code, phone: p }).catch((e: unknown) => e))).toBe('MONTHLY_CAP');
    expect(await claimOf(b.id)).toBeNull();
  });

  it('(l2) gom nhiều mã rồi đăng ký, nối tài khoản cùng lúc với lượt quét mới: tổng điểm cộng không vượt trần', async () => {
    await pin('loyalty.marketplace_claim_monthly_points_cap', 100_000);
    await pin('loyalty.marketplace_claim_daily_max', 50);
    const p = phone();
    const admin = await mkMember(phone(), { role: 'ADMIN' });
    const orders = [await deliveredOrder(p), await deliveredOrder(p), await deliveredOrder(p)];
    for (const o of orders) {
      await freshService().submitGuest({ code: o.code, phone: p });
      expect((await releaseClaim(prisma, (await claimOf(o.id))!.id, await releaseOpts())).outcome).toBe('HELD');
    }
    await pin('loyalty.marketplace_claim_monthly_points_cap', 3_000);
    const member = await mkMember(p, { phoneVerifiedAt: new Date() });
    const extra = await deliveredOrder(p);
    const link = () => linkScanClaimsByPhone(prisma, { config: freshConfig(), notifier: { notify } }, member);
    const [first, second] = await Promise.all([link(), link(), freshService().submit(member.id, extra.code).catch(() => null), freshService().submitGuest({ code: extra.code, phone: p }).catch(() => null)]);
    expect(first.linked + second.linked).toBe(3);
    expect(await claimOf(extra.id)).toBeNull();

    const claims = await prisma.externalPointsClaim.findMany({ where: { userId: member.id }, orderBy: { createdAt: 'asc' } });
    expect(claims.map((c) => c.points)).toEqual([2_000, 1_000, 0]);
    await Promise.allSettled(claims.filter((c) => c.state === 'REVIEW').map((c) => freshAdmin().approve(c.id, admin.id)));
    for (const c of claims) await releaseClaim(prisma, c.id, await releaseOpts());
    const credited = await prisma.pointsTransaction.aggregate({ where: { userId: member.id, refType: 'EXTERNAL_ORDER' }, _sum: { delta: true } });
    expect(credited._sum.delta).toBe(3_000);
  });

  it('(l3) đơn giao quá 44 ngày, vừa quét: giữ đủ 30 ngày kể từ lúc quét, không hết hạn ngay', async () => {
    const p = phone();
    const o = await deliveredOrder(p);
    await prisma.externalOrder.update({ where: { id: o.id }, data: { deliveredAt: new Date(Date.now() - 50 * DAY), pancakeInsertedAt: new Date(Date.now() - 55 * DAY) } });
    expect((await freshService().submitGuest({ code: o.code, phone: p })).status).toBe('CLAIMED');
    const c = (await claimOf(o.id))!;
    expect((await releaseClaim(prisma, c.id, await releaseOpts())).outcome).toBe('HELD');
    await lapseExpiredScanClaims(prisma, freshConfig());
    const held = (await claimOf(o.id))!;
    expect(held.state).toBe('HELD_NO_MEMBER');
    expect(held.holdUntil!.getTime()).toBeGreaterThanOrEqual(c.createdAt.getTime() + 30 * DAY);
  });
});
