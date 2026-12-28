import { maskClaimCode } from './external-points-rate';
import { HttpException } from '@nestjs/common';
import { CONTEST_REVIEW_REASON, CONTESTED_RESULT, PHONE_CONFIRM_FAILED_REVIEW_REASON, PHONE_CONFIRM_RESULTS, PHONE_CONFIRM_WEAK_FULL_REVIEW_REASON, PHONE_CONFIRM_WEAK_REVIEW_REASON, PHONE_CONFIRMED_NOTE, PHONE_MATCH_WEAK_REVIEW_REASON, PHONE_MISMATCH_REVIEW_REASON } from './external-claim.rules';
import { ExternalClaimService, LOCK_COUNTED_RESULTS } from './external-claim.service';

const NOW = new Date();
const flagOn = { 'loyalty.marketplace_claim_enabled': true };

function build(
  opts: { config?: Record<string, unknown>; order?: Record<string, unknown> | null; user?: Record<string, unknown> | null; appOrder?: boolean; deliveredAppOrders?: number; guestOwner?: string; guestStaff?: boolean } = {},
) {
  const calls: string[] = [];
  const attemptCreate = jest.fn(async () => ({}));
  const tx = {
    $executeRaw: jest.fn(async () => {
      calls.push('lock');
      return 1;
    }),
    $queryRaw: jest.fn(async () => {
      calls.push('rowlock');
      return [];
    }),
    user: {
      findFirst: jest.fn(async (a?: { where?: { role?: { in?: string[] } } }) => (a?.where?.role?.in ? (opts.guestStaff ? { id: 's1' } : null) : opts.guestOwner ? { id: opts.guestOwner } : null)),
      findUnique: jest.fn(async () =>
        opts.user === undefined
          ? { id: 'u1', phone: '0912345678', phoneVerifiedAt: NOW, zaloId: 'z1', isBlocked: false, role: 'CUSTOMER' }
          : opts.user,
      ),
    },
    externalClaimAttempt: {
      findMany: jest.fn(async () => []),
      count: jest.fn(async () => 0),
      create: attemptCreate,
      createMany: jest.fn(async () => ({ count: 1 })),
      findFirst: jest.fn(async () => null as unknown),
      findUnique: jest.fn(async () => null as unknown),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    externalClaimEvent: { create: jest.fn(async () => ({})) },
    externalPhotoClaim: { findFirst: jest.fn(async () => null as unknown) },
    analyticsEvent: { create: jest.fn(async () => ({})) },
    order: { findFirst: jest.fn(async () => (opts.appOrder ? { id: 'o1' } : null)), count: jest.fn(async () => opts.deliveredAppOrders ?? 0) },
    externalOrder: {
      findFirst: jest.fn(async () => (opts.order ? { id: 'x1' } : null)),
      findUniqueOrThrow: jest.fn(async () => opts.order),
      findMany: jest.fn(async () => [] as unknown[]),
    },
    externalPointsClaim: {
      findUnique: jest.fn(async () => null as unknown),
      findUniqueOrThrow: jest.fn(async () => ({ points: 2_000, releaseAt: null })),
      findMany: jest.fn(async () => [] as unknown[]),
      count: jest.fn(async () => 0),
      aggregate: jest.fn(async () => ({ _sum: { points: 0 } })),
      createManyAndReturn: jest.fn(async () => [{ id: 'c1' }]),
      updateMany: jest.fn(async () => ({ count: 1 })),
      update: jest.fn(async () => ({})),
    },
  };
  const prisma = { ...tx, $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
  const config = { get: jest.fn(async (k: string, d: unknown) => (opts.config && k in opts.config ? opts.config[k] : d)) };
  const lookup = { lookupAndIngest: jest.fn(async () => false) };
  const notifications = { notify: jest.fn(async () => undefined), forwardPointsByPhone: jest.fn(async () => undefined) };
  const svc = new ExternalClaimService(prisma as never, config as never, lookup as never, notifications as never);
  return { svc, tx, calls, lookup, notifications, attemptCreate };
}

const order = (over: Record<string, unknown> = {}) => ({
  id: 'x1',
  pancakeOrderId: 'P1',
  source: 'MARKETPLACE',
  channel: 'shopee',
  status: 'OPEN',
  trackingCode: 'SPXVN0123456789',
  trackingCodes: ['SPXVN0123456789'],
  marketplaceOrderSn: null,
  goodsValue: 200_000,
  // Sàn che SĐT người mua (W42): mẫu khớp SĐT Zalo 0912345678 của khách trong build().
  phone: null,
  phoneMask: '091*****78',
  phoneLast3: '678',
  pancakeInsertedAt: new Date(NOW.getTime() - 864e5),
  firstSeenAt: NOW,
  deliveredAt: null,
  ...over,
});

/** Chỉ câu đếm lượt dò của mã (mọi SĐT vãng lai) ra 12; các câu đếm khác (lần thử trong ngày) vẫn 0. */
const probeCap = (tx: { externalClaimAttempt: { count: jest.Mock } }) =>
  tx.externalClaimAttempt.count.mockImplementation(async (a?: { where?: { userId?: unknown } }) => (typeof a?.where?.userId === 'object' ? 12 : 0));
const codeOf = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return ((e as HttpException).getResponse() as { code: string }).code;
  }
};

describe('ExternalClaimService.submit: sự kiện phễu ext_claim_submitted', () => {
  const evt = (tx: { analyticsEvent: { create: jest.Mock } }) => tx.analyticsEvent.create.mock.calls.map((c) => (c[0] as { data: Record<string, unknown> }).data);
  it('CLAIMED: ghi một sự kiện máy chủ kèm kênh, điểm, via', async () => {
    const { svc, tx } = build({ config: flagOn, order: order() });
    await svc.submit('u1', 'SPXVN0123456789', 'scan');
    expect(evt(tx)).toEqual([
      expect.objectContaining({ eventName: 'ext_claim_submitted', userId: 'u1', platform: 'system', props: { via: 'scan', result: 'CLAIMED', channel: 'shopee', points: 10_000 } }),
    ]);
  });
  it('SEARCHING và REVIEW', async () => {
    const a = build({ config: flagOn, order: null });
    await a.svc.submit('u1', 'SPXVN0123456789');
    expect(evt(a.tx)[0]).toMatchObject({ props: { result: 'SEARCHING' } });
    const b = build({ config: flagOn, order: order({ goodsValue: null }) });
    await b.svc.submit('u1', 'SPXVN0123456789', 'typed');
    expect(evt(b.tx)[0]).toMatchObject({ props: { via: 'typed', result: 'REVIEW' } });
  });
  it('từ chối nghiệp vụ vẫn ghi REJECT_<mã> (transaction vẫn commit)', async () => {
    const { svc, tx } = build({ config: flagOn, order: null, appOrder: true });
    await codeOf(svc.submit('u1', 'SPXVN0123456789'));
    expect(evt(tx)[0]).toMatchObject({ props: { result: 'REJECT_APP_ORDER' } });
  });
  it('mã sai dạng hoặc cờ tắt: không ghi gì', async () => {
    const { svc, tx } = build({ config: flagOn });
    await codeOf(svc.submit('u1', 'abc'));
    expect(tx.analyticsEvent.create).not.toHaveBeenCalled();
  });
  it('ghi lỗi thì cả transaction lỗi (không có ngoại lệ nuốt)', async () => {
    const { svc, tx } = build({ config: flagOn, order: order() });
    tx.analyticsEvent.create.mockRejectedValueOnce(new Error('boom'));
    await expect(svc.submit('u1', 'SPXVN0123456789')).rejects.toThrow('boom');
  });
});

describe('ExternalClaimService.submit', () => {
  it('cờ tắt: 404 DISABLED ngay, không chạm DB', async () => {
    const { svc, tx } = build();
    expect(await codeOf(svc.submit('u1', 'SPXVN0123456789'))).toBe('DISABLED');
    expect(tx.externalOrder.findFirst).not.toHaveBeenCalled();
  });
  it('mã sai dạng: 400 INVALID_CODE trước khi khoá', async () => {
    const { svc, calls } = build({ config: flagOn });
    expect(await codeOf(svc.submit('u1', 'abc'))).toBe('INVALID_CODE');
    expect(calls).toEqual([]);
  });
  it('khoá advisory theo khách lấy TRƯỚC mọi truy vấn luật; khoá mã đơn (chung với duyệt ảnh R52) rồi khoá dòng đơn trước khi đọc claim', async () => {
    const { svc, calls, tx } = build({ config: flagOn, order: order() });
    const res = await svc.submit('u1', ' spx-vn0123456789 ');
    expect(calls).toEqual(['lock', 'lock', 'lock', 'rowlock']);
    // Lần đọc đầu lấy SĐT để khoá (ngoài transaction); lần đọc thứ hai trong transaction phải sau cả hai khoá (SĐT rồi khách).
    expect(tx.user.findUnique.mock.invocationCallOrder[1]!).toBeGreaterThan(tx.$executeRaw.mock.invocationCallOrder[1]!);
    expect(res).toMatchObject({ status: 'CLAIMED', points: 10_000, channel: 'shopee', maskedCode: 'SPX*********789', expectedCreditAt: null });
    expect(tx.externalPointsClaim.createManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({ skipDuplicates: true, data: [expect.objectContaining({ userId: 'u1', state: 'PENDING', points: 10_000, countsForTier: false, claimedCode: 'SPXVN0123456789', multiplier: 1 })] }),
    );
  });
  it('không thấy đơn: tra Pancake ngoài transaction, rồi ghi attempt UNMATCHED và trả SEARCHING', async () => {
    const { svc, lookup, tx } = build({ config: flagOn, order: null });
    const res = await svc.submit('u1', 'SPXVN0123456789');
    expect(lookup.lookupAndIngest).toHaveBeenCalledWith('SPXVN0123456789', expect.any(Date));
    expect(res.status).toBe('SEARCHING');
    expect(tx.externalClaimAttempt.createMany).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true, data: [expect.objectContaining({ result: 'UNMATCHED', userId: 'u1' })] }));
  });
  it('mã trùng đơn trong Mini App: 409 APP_ORDER, và attempt được ghi (không tra Pancake vì đã có mã app)', async () => {
    const { svc, attemptCreate } = build({ config: flagOn, order: null, appOrder: true });
    expect(await codeOf(svc.submit('u1', 'SPXVN0123456789'))).toBe('APP_ORDER');
    expect(attemptCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ result: 'REJECTED_APP_ORDER' }) });
  });
  it('khách không có SĐT: 403 NOT_ELIGIBLE_USER và không ghi attempt', async () => {
    const { svc, attemptCreate } = build({ config: flagOn, order: order(), user: { id: 'u1', phone: null, zaloId: 'guest_x', isBlocked: false } });
    expect(await codeOf(svc.submit('u1', 'SPXVN0123456789'))).toBe('NOT_ELIGIBLE_USER');
    expect(attemptCreate).not.toHaveBeenCalled();
  });
  it('đơn thiếu tiền hàng: vào REVIEW, không báo PENDING cho khách', async () => {
    const { svc, notifications } = build({ config: flagOn, order: order({ goodsValue: null }) });
    const res = await svc.submit('u1', 'SPXVN0123456789');
    expect(res).toMatchObject({ status: 'REVIEW', points: null });
    expect(notifications.notify).not.toHaveBeenCalled();
  });
  it('sàn gửi tiền hàng 0 hoặc âm: chờ nhân viên, không hứa tự tính, không gửi tin kể cả khi cờ tin "đang kiểm tra" bật', async () => {
    const lastPayload = { items: [{ quantity: 1, variation_info: { retail_price: 100_000 } }], total_price: 100_000, total_price_after_sub_discount: -5_801 };
    const on = { ...flagOn, 'notify.review_notice_enabled': true };
    const { svc, tx, notifications } = build({ config: on, order: order({ goodsValue: null, lastPayload }) });
    const res = await svc.submit('u1', 'SPXVN0123456789');
    expect(res).toMatchObject({ status: 'REVIEW', points: null });
    expect(res).not.toHaveProperty('goodsPending');
    expect(tx.externalPointsClaim.createManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({ data: [expect.objectContaining({ state: 'REVIEW', points: 0, reviewReason: 'Sàn gửi tiền hàng bằng 0 hoặc âm, cần nhân viên kiểm' })] }),
    );
    expect(notifications.notify).not.toHaveBeenCalled();
    const missing = build({ config: on, order: order({ goodsValue: null }) });
    await missing.svc.submit('u1', 'SPXVN0123456789');
    expect(missing.notifications.notify).toHaveBeenCalledTimes(1);
  });
  it('W46: SĐT trên đơn lệch SĐT khách: 403 PHONE_CONFIRM_REQUIRED (thay PHONE_MISMATCH), ghi attempt REQUIRED, không tạo claim', async () => {
    const { svc, tx, attemptCreate } = build({ config: flagOn, order: order({ phoneMask: '098*****26' }) });
    let status = 0;
    try {
      await svc.submit('u1', 'SPXVN0123456789');
    } catch (e) {
      status = e instanceof HttpException ? e.getStatus() : -1;
    }
    expect(status).toBe(403);
    expect(attemptCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ result: 'REJECTED_PHONE_CONFIRM_REQUIRED', userId: 'u1', externalOrderId: 'x1' }) });
    expect(tx.externalPointsClaim.createManyAndReturn).not.toHaveBeenCalled();
  });
  it('W42/W46: lần lệch SĐT (cũ và mới) và lần nhập sai 4 số tính vào khoá 24h cùng lần không tìm thấy', async () => {
    const { svc, tx } = build({ config: flagOn, order: order() });
    await svc.submit('u1', 'SPXVN0123456789');
    expect(tx.externalClaimAttempt.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          result: {
            in: ['UNMATCHED', 'NOT_FOUND', 'REJECTED_PHONE_MISMATCH', 'REJECTED_NOT_ELIGIBLE_USER', 'REJECTED_PHONE_CONFIRM_REQUIRED', 'REJECTED_PHONE_CONFIRM_WRONG'],
          },
        }),
      }),
    );
  });
  it('W42: đơn chỉ có số đầy đủ khớp: PENDING; đơn không có SĐT nào: REVIEW', async () => {
    const full = build({ config: flagOn, order: order({ phone: '0912345678', phoneMask: null }) });
    expect(await full.svc.submit('u1', 'SPXVN0123456789')).toMatchObject({ status: 'CLAIMED' });
    const none = build({ config: flagOn, order: order({ phone: null, phoneMask: null }) });
    expect(await none.svc.submit('u1', 'SPXVN0123456789')).toMatchObject({ status: 'REVIEW' });
    expect(none.notifications.notify).not.toHaveBeenCalled();
  });
  it('W361b: câu trên màn khi REVIEW cùng chữ với tin REVIEW: nêu mã, không hứa điểm sẽ được cộng, không số ngày', async () => {
    const { svc } = build({ config: flagOn, order: order({ phone: null, phoneMask: null }) });
    const res = await svc.submit('u1', 'SPXVN0123456789');
    expect(res).toMatchObject({ status: 'REVIEW' });
    expect(res.message).toBe('Tubu Tree đã nhận mã SPX*********789. Đơn này cần nhân viên kiểm tra trước khi tích điểm, bạn không cần làm gì thêm. Khi có kết quả, Tubu Tree sẽ báo bạn trong ứng dụng 🌿');
    expect(res.message).not.toMatch(/sẽ được cộng|\d+ ngày|giờ/);
  });
  it('TB-55: REVIEW + cờ notify.review_notice_enabled bật: đúng một tin EXTERNAL_POINTS_REVIEW, khoá theo claim; cờ tắt thì không tin', async () => {
    const on = build({ config: { ...flagOn, 'notify.review_notice_enabled': true }, order: order({ phone: null, phoneMask: null }) });
    expect(await on.svc.submit('u1', 'SPXVN0123456789')).toMatchObject({ status: 'REVIEW' });
    expect(on.notifications.notify).toHaveBeenCalledTimes(1);
    expect(on.notifications.notify).toHaveBeenCalledWith('u1', 'EXTERNAL_POINTS_REVIEW', { code: 'SPX*********789' }, { dedupeKey: expect.stringMatching(/^ext-review:.+:\d+$/) });
    const off = build({ config: flagOn, order: order({ phone: null, phoneMask: null }) });
    await off.svc.submit('u1', 'SPXVN0123456789');
    expect(off.notifications.notify).not.toHaveBeenCalled();
    const asFalse = build({ config: { ...flagOn, 'notify.review_notice_enabled': 'true' }, order: order({ phone: null, phoneMask: null }) });
    await asFalse.svc.submit('u1', 'SPXVN0123456789');
    expect(asFalse.notifications.notify).not.toHaveBeenCalled();
  });
  it('TB-55: gửi tin REVIEW lỗi không làm hỏng lượt gửi mã; đơn PENDING vẫn chỉ gửi tin PENDING', async () => {
    const bad = build({ config: { ...flagOn, 'notify.review_notice_enabled': true }, order: order({ phone: null, phoneMask: null }) });
    bad.notifications.notify.mockRejectedValue(new Error('queue down'));
    expect(await bad.svc.submit('u1', 'SPXVN0123456789')).toMatchObject({ status: 'REVIEW' });
    expect(bad.notifications.notify).toHaveBeenCalledTimes(1);
    const cfgDown = build({ config: { ...flagOn, 'notify.review_notice_enabled': true }, order: order({ phone: null, phoneMask: null }) });
    const realGet = (cfgDown.svc as unknown as { config: { get: jest.Mock } }).config.get;
    (cfgDown.svc as unknown as { config: { get: jest.Mock } }).config.get = jest.fn(async (k: string, d: unknown) => {
      if (k === 'notify.review_notice_enabled') throw new Error('db');
      return realGet(k, d);
    });
    expect(await cfgDown.svc.submit('u1', 'SPXVN0123456789')).toMatchObject({ status: 'REVIEW' });
    expect(cfgDown.notifications.notify).not.toHaveBeenCalled();
    const pend = build({ config: { ...flagOn, 'notify.review_notice_enabled': true }, order: order() });
    await pend.svc.submit('u1', 'SPXVN0123456789');
    expect(pend.notifications.notify.mock.calls.map((c: unknown[]) => c[1])).toEqual(['EXTERNAL_POINTS_PENDING']);
  });
  it('thành công: gửi EXTERNAL_POINTS_PENDING với dedupeKey theo claim', async () => {
    const { svc, notifications } = build({ config: flagOn, order: order() });
    await svc.submit('u1', 'SPXVN0123456789');
    expect(notifications.notify).toHaveBeenCalledWith('u1', 'EXTERNAL_POINTS_PENDING', { points: '10.000', code: 'SPX*********789' }, { dedupeKey: expect.stringMatching(/^ext-pending:c1:\d+$/), card: { expectedDate: null } });
  });
  it('mã đã có claim (createMany trả rỗng): 409 ALREADY_CLAIMED và ghi attempt', async () => {
    const { svc, tx, attemptCreate } = build({ config: flagOn, order: order() });
    tx.externalPointsClaim.createManyAndReturn.mockResolvedValue([]);
    expect(await codeOf(svc.submit('u1', 'SPXVN0123456789'))).toBe('ALREADY_CLAIMED');
    expect(attemptCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ result: 'REJECTED_ALREADY_CLAIMED' }) });
  });
  const staff = { id: 'u1', phone: '0912345678', phoneVerifiedAt: NOW, zaloId: 'z1', isBlocked: false };
  it('nhân viên quét thử (r49): trả lượt thử, không tạo claim, không điểm, không báo khách', async () => {
    for (const role of ['STAFF', 'ADMIN']) {
      const { svc, tx, attemptCreate, notifications } = build({ config: flagOn, order: order(), user: { ...staff, role } });
      const res = await svc.submit('u1', 'SPXVN0123456789');
      expect(res).toMatchObject({ status: 'REVIEW', claimId: null, points: null, expectedCreditAt: null, test: true });
      expect(tx.externalPointsClaim.createManyAndReturn).not.toHaveBeenCalled();
      expect(attemptCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ result: 'STAFF_TEST', externalOrderId: 'x1', userId: 'u1' }) });
      expect(notifications.notify).not.toHaveBeenCalled();
    }
  });
  it('nhân viên quét mã X rồi khách thật quét mã X: khách được ghi nhận bình thường (mã không bị chiếm)', async () => {
    const adminRun = build({ config: flagOn, order: order(), user: { ...staff, id: 'a1', role: 'ADMIN' } });
    expect(await adminRun.svc.submit('a1', 'SPXVN0123456789')).toMatchObject({ test: true });
    expect(adminRun.tx.externalPointsClaim.createManyAndReturn).not.toHaveBeenCalled();
    // Cùng đơn, claim của nhân viên không tồn tại nên khách thật không gặp claim/ALREADY_CLAIMED.
    const customerRun = build({ config: flagOn, order: order() });
    const res = await customerRun.svc.submit('u1', 'SPXVN0123456789');
    expect(res).toMatchObject({ status: 'CLAIMED', claimId: 'c1' });
    expect(res.test).toBeUndefined();
    expect(customerRun.tx.externalPointsClaim.createManyAndReturn).toHaveBeenCalledTimes(1);
  });
  it('lượt thử của nhân viên không tính vào khoá 24h', () => {
    expect(LOCK_COUNTED_RESULTS as readonly string[]).not.toContain('STAFF_TEST');
  });
  it('ghi nhật ký CLAIM_CREATED cùng transaction với claim', async () => {
    const { svc, tx } = build({ config: flagOn, order: order() });
    await svc.submit('u1', 'SPXVN0123456789');
    expect(tx.externalClaimEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ claimId: 'c1', action: 'CLAIM_CREATED', actorId: 'u1', toState: 'PENDING', userIdAfter: 'u1' }) });
  });
  it('C5: đơn khác cùng mã đã có claim còn hiệu lực: 409 ALREADY_CLAIMED, không tạo claim', async () => {
    const { svc, tx } = build({ config: flagOn, order: order() });
    tx.externalPointsClaim.findMany.mockResolvedValue([{ externalOrder: { marketplaceOrderSn: null } }]);
    expect(await codeOf(svc.submit('u1', 'SPXVN0123456789'))).toBe('ALREADY_CLAIMED');
    expect(tx.externalPointsClaim.createManyAndReturn).not.toHaveBeenCalled();
    expect(tx.externalPointsClaim.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ state: { not: 'VOIDED' }, externalOrderId: { not: 'x1' } }) }),
    );
  });
  it('C5: đơn khác có order_sn khác (chung vận đơn) không chặn; cùng order_sn thì chặn', async () => {
    const a = build({ config: flagOn, order: order({ marketplaceOrderSn: 'SN1' }) });
    a.tx.externalPointsClaim.findMany.mockResolvedValue([{ externalOrder: { marketplaceOrderSn: 'SN2' } }]);
    expect((await a.svc.submit('u1', 'SPXVN0123456789')).status).toBe('CLAIMED');
    const b = build({ config: flagOn, order: order({ marketplaceOrderSn: 'SN1' }) });
    b.tx.externalPointsClaim.findMany.mockResolvedValue([{ externalOrder: { marketplaceOrderSn: 'SN1' } }]);
    expect(await codeOf(b.svc.submit('u1', 'SPXVN0123456789'))).toBe('ALREADY_CLAIMED');
  });
  it('C2: gửi lại mã của chính mình trả trạng thái hiện có, không ghi attempt, không tạo claim', async () => {
    const { svc, tx, attemptCreate } = build({ config: flagOn, order: order() });
    tx.externalPointsClaim.findUnique.mockResolvedValue({ id: 'c7', state: 'PENDING', claimedCode: 'SPXVN0123456789', decidedById: null, userId: 'u1' });
    const res = await svc.submit('u1', 'SPXVN0123456789');
    expect(res).toMatchObject({ status: 'CLAIMED', claimId: 'c7', points: 2_000 });
    expect(attemptCreate).not.toHaveBeenCalled();
    expect(tx.externalPointsClaim.createManyAndReturn).not.toHaveBeenCalled();
  });
  it('W361d: REVIEW không trả số điểm (máy khách không hiện "X Điểm Xanh đang chờ cộng" cho đơn có thể bị từ chối), cả lần gửi đầu lẫn gửi lại mã của chính mình', async () => {
    const first = build({ config: flagOn, order: order({ phone: null, phoneMask: null }) });
    expect(await first.svc.submit('u1', 'SPXVN0123456789')).toMatchObject({ status: 'REVIEW', points: null });
    const again = build({ config: flagOn, order: order() });
    again.tx.externalPointsClaim.findUnique.mockResolvedValue({ id: 'c7', state: 'REVIEW', claimedCode: 'SPXVN0123456789', decidedById: null, userId: 'u1' });
    expect(await again.svc.submit('u1', 'SPXVN0123456789')).toMatchObject({ status: 'REVIEW', claimId: 'c7', points: null });
  });
  it('C2: claim của người khác vẫn là ALREADY_CLAIMED', async () => {
    const { svc, tx } = build({ config: flagOn, order: order() });
    tx.externalPointsClaim.findUnique.mockResolvedValue({ id: 'c7', state: 'PENDING', claimedCode: 'X', decidedById: null, userId: 'u2' });
    expect(await codeOf(svc.submit('u1', 'SPXVN0123456789'))).toBe('ALREADY_CLAIMED');
  });
  it('C2: mã đang chờ ghép là của chính khách: SEARCHING, không ghi NOT_FOUND (không tính khoá 24h)', async () => {
    const { svc, tx, attemptCreate } = build({ config: flagOn, order: null });
    tx.externalClaimAttempt.createMany.mockResolvedValue({ count: 0 });
    tx.externalClaimAttempt.findFirst.mockResolvedValue({ userId: 'u1' });
    expect((await svc.submit('u1', 'SPXVN0123456789')).status).toBe('SEARCHING');
    expect(attemptCreate).not.toHaveBeenCalled();
  });
  it('C2: mã đang chờ của người khác: vẫn ghi NOT_FOUND', async () => {
    const { svc, tx, attemptCreate } = build({ config: flagOn, order: null });
    tx.externalClaimAttempt.createMany.mockResolvedValue({ count: 0 });
    tx.externalClaimAttempt.findFirst.mockResolvedValue({ userId: 'u2' });
    await svc.submit('u1', 'SPXVN0123456789');
    expect(attemptCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ result: 'NOT_FOUND' }) });
  });
});

describe('ExternalClaimService.rematchOne', () => {
  const rematch = (svc: ExternalClaimService) => (svc as unknown as { rematchOne: (id: string, cfg: unknown, now: Date) => Promise<string> }).rematchOne('a1', { ...cfgOn }, NOW);
  const cfgOn = { enabled: true, earnPct: 1, dailyAttempts: 10, dailyMax: 3, monthlyPointsCap: 200_000, maxAgeDays: 60, reviewAboveVnd: 2_000_000, pendingDays: 14, externalSince: null };
  it('W361b: claim huỷ rồi mở lại: tin của chu kỳ mới (chờ cộng hoặc REVIEW) có khoá theo chu kỳ, khác chu kỳ đầu (không bị nuốt)', async () => {
    const T1 = new Date(NOW.getTime() + 1000);
    const T2 = new Date(NOW.getTime() + 3 * 36e5);
    const timers = { doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'queueMicrotask', 'clearTimeout', 'clearInterval', 'clearImmediate'] as never };
    const keys: string[] = [];
    try {
      jest.useFakeTimers({ now: T1, ...timers });
      const first = build({ config: flagOn, order: order() });
      await first.svc.submit('u1', 'SPXVN0123456789');
      expect(first.tx.externalPointsClaim.createManyAndReturn).toHaveBeenCalledWith(expect.objectContaining({ data: [expect.objectContaining({ createdAt: T1 })] }));
      keys.push(((first.notifications.notify.mock.calls as unknown[][])[0]![3] as { dedupeKey: string }).dedupeKey);

      jest.setSystemTime(T2);
      const again = build({ config: { ...flagOn, 'notify.review_notice_enabled': true }, order: order() });
      again.tx.externalPointsClaim.findUnique.mockResolvedValue({ id: 'c1', state: 'VOIDED', claimedCode: null, decidedById: 'adm', userId: 'u1' });
      await again.svc.submit('u1', 'SPXVN0123456789');
      expect(again.tx.externalPointsClaim.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ createdAt: T2 }) }));
      keys.push(((again.notifications.notify.mock.calls as unknown[][])[0]![3] as { dedupeKey: string }).dedupeKey);
    } finally {
      jest.useRealTimers();
    }
    expect(keys).toEqual([`ext-pending:c1:${T1.getTime()}`, `ext-review:c1:${T2.getTime()}`]);
    expect(keys[0]).not.toBe(keys[1]);
  });
  it('C3: gặp ALREADY_CLAIMED với claim của chính khách: đóng lần thử, KHÔNG báo "chưa tìm thấy"', async () => {
    const { svc, tx, notifications } = build({ config: flagOn, order: order() });
    tx.externalClaimAttempt.findUnique.mockResolvedValue({ id: 'a1', userId: 'u1', code: 'SPXVN0123456789', result: 'UNMATCHED', externalOrderId: null, resolvedAt: null });
    tx.externalOrder.findFirst.mockResolvedValue({ id: 'x1' });
    tx.externalPointsClaim.findUnique.mockResolvedValue({ id: 'c7', state: 'VOIDED', claimedCode: 'X', decidedById: 'adm', userId: 'u1' });
    expect(await rematch(svc)).toBe('RESOLVED');
    expect(notifications.notify).not.toHaveBeenCalled();
  });
  it('claim của người khác: vẫn báo khách chưa tìm thấy', async () => {
    const { svc, tx, notifications } = build({ config: flagOn, order: order() });
    tx.externalClaimAttempt.findUnique.mockResolvedValue({ id: 'a1', userId: 'u1', code: 'SPXVN0123456789', result: 'UNMATCHED', externalOrderId: null, resolvedAt: null });
    tx.externalOrder.findFirst.mockResolvedValue({ id: 'x1' });
    tx.externalPointsClaim.findUnique.mockResolvedValue({ id: 'c7', state: 'PENDING', claimedCode: 'X', decidedById: null, userId: 'u2' });
    expect(await rematch(svc)).toBe('RESOLVED');
    expect(notifications.notify).toHaveBeenCalledWith('u1', 'EXTERNAL_POINTS_CLAIM_NOT_FOUND', expect.anything(), expect.anything());
  });

  describe('khe đua: lượt chờ của người khác biến mất giữa createMany và findFirst', () => {
    it('findFirst ra null: thử createMany lại một lần, ghi được thì SEARCHING và không ghi NOT_FOUND', async () => {
      const { svc, tx } = build({ config: flagOn });
      tx.externalClaimAttempt.createMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
      const res = await svc.submit('u1', 'SPXVN0123456789');
      expect(res.status).toBe('SEARCHING');
      expect(tx.externalClaimAttempt.createMany).toHaveBeenCalledTimes(2);
      expect(tx.externalClaimAttempt.create).not.toHaveBeenCalled();
    });

    it('thử lại vẫn không ghi được và không thấy ai đang chờ: ghi NOT_FOUND và trả CLAIMED_BY_OTHER', async () => {
      const { svc, tx, attemptCreate } = build({ config: flagOn });
      tx.externalClaimAttempt.createMany.mockResolvedValue({ count: 0 });
      const res = await svc.submit('u1', 'SPXVN0123456789');
      expect(res.status).toBe('CLAIMED_BY_OTHER');
      expect(tx.externalClaimAttempt.createMany).toHaveBeenCalledTimes(2);
      expect(attemptCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ result: 'NOT_FOUND' }) });
    });
  });

});

describe('ExternalClaimService.submit: SĐT liên hệ tự gõ trên Web, chưa xác minh qua Zalo (W45)', () => {
  const webUser = { id: 'u1', phone: '0912345678', phoneVerifiedAt: null, zaloId: 'z1', isBlocked: false, role: 'CUSTOMER' };
  const created = (tx: { externalPointsClaim: { createManyAndReturn: jest.Mock } }) =>
    (tx.externalPointsClaim.createManyAndReturn.mock.calls[0]?.[0] as { data: Record<string, unknown>[] } | undefined)?.data[0];

  it('W59: SĐT trên đơn khớp SĐT liên hệ: claim PENDING ngay (không REVIEW chờ CSKH); mức khớp ghi vào sổ claim', async () => {
    const { svc, tx } = build({ config: flagOn, order: order(), user: webUser });
    const res = await svc.submit('u1', 'SPXVN0123456789');
    expect(res).toMatchObject({ status: 'CLAIMED', points: 10_000 });
    expect(created(tx)).toMatchObject({ state: 'PENDING', reviewReason: null, userId: 'u1' });
    expect(tx.externalClaimEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'CLAIM_CREATED', note: 'SĐT tự nhập chỉ khớp 5/10 chữ số nhìn thấy trên đơn sàn' }),
    });
  });
  // W71 (chủ chốt 30/11): điểm đơn sàn là điểm của đơn đã mua, không phải quà khuyến mãi, nên tài khoản Email không cần SĐT đã xác minh như isRealUser.
  it('tài khoản Email có SĐT tự gõ: cùng đường với SĐT web chưa xác minh (khớp SĐT trên đơn thì PENDING); tài khoản Email không SĐT: 403 NOT_ELIGIBLE_USER', async () => {
    const emailUser = { ...webUser, zaloId: 'email_3f9a0c1d2e' };
    const { svc, tx } = build({ config: flagOn, order: order(), user: emailUser });
    expect(await svc.submit('u1', 'SPXVN0123456789')).toMatchObject({ status: 'CLAIMED', points: 10_000 });
    expect(created(tx)).toMatchObject({ state: 'PENDING', userId: 'u1' });

    const noPhone = build({ config: flagOn, order: order(), user: { ...emailUser, phone: null } });
    expect(await codeOf(noPhone.svc.submit('u1', 'SPXVN0123456789'))).toBe('NOT_ELIGIBLE_USER');
  });
  it('đơn không có SĐT nhưng khách đã có đơn app giao thành công: REVIEW', async () => {
    const { svc, tx } = build({ config: flagOn, order: order({ phoneMask: null, phoneLast3: null }), user: webUser, deliveredAppOrders: 1 });
    expect((await svc.submit('u1', 'SPXVN0123456789')).status).toBe('REVIEW');
    expect(tx.order.count).toHaveBeenCalledWith({ where: { userId: 'u1', status: 'DELIVERED' }, take: 1 });
    expect(String(created(tx)?.reviewReason)).toContain('chờ CSKH đối chiếu');
  });
  it('đơn không có SĐT, chưa có đơn app giao: 403 NOT_ELIGIBLE_USER và ghi lần thử (tính vào trần lần thử/ngày)', async () => {
    const { svc, tx, attemptCreate } = build({ config: flagOn, order: order({ phoneMask: null, phoneLast3: null }), user: webUser });
    expect(await codeOf(svc.submit('u1', 'SPXVN0123456789'))).toBe('NOT_ELIGIBLE_USER');
    expect(attemptCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ result: 'REJECTED_NOT_ELIGIBLE_USER', externalOrderId: 'x1' }) });
    expect(tx.externalPointsClaim.createManyAndReturn).not.toHaveBeenCalled();
    // 403 lộ ra mã có đơn (khác SEARCHING): tính vào khoá 24h để không dò mã hàng loạt.
    expect(LOCK_COUNTED_RESULTS).toContain('REJECTED_NOT_ELIGIBLE_USER');
  });
  it('SĐT trên đơn lệch: hỏi 4 số cuối SĐT người nhận như khách đã xác minh (W46)', async () => {
    const { svc, attemptCreate } = build({ config: flagOn, order: order({ phoneMask: '098*****11', phoneLast3: '011' }), user: webUser, deliveredAppOrders: 3 });
    expect(await codeOf(svc.submit('u1', 'SPXVN0123456789'))).toBe('PHONE_CONFIRM_REQUIRED');
    expect(attemptCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ result: 'REJECTED_PHONE_CONFIRM_REQUIRED' }) });
  });
  it('W59: SĐT lệch + nhập đủ 10 số đúng trên đơn lộ đủ số: claim PENDING, sổ claim ghi đã xác nhận 10 số (lúc cộng đọc lại)', async () => {
    const { svc, tx } = build({ config: flagOn, order: order({ phone: '0985550011', phoneMask: null, phoneLast3: '011' }), user: webUser });
    expect(await svc.submit('u1', 'SPXVN0123456789', 'scan', null, '0985550011')).toMatchObject({ status: 'CLAIMED' });
    expect(created(tx)).toMatchObject({ state: 'PENDING', reviewReason: null });
    expect(tx.externalClaimEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'CLAIM_CREATED', note: `${PHONE_CONFIRMED_NOTE} (nhập đủ 10 số)` }) });
  });
  it('W66: SĐT lệch + nhập đúng 4 số mà đơn chỉ lộ 2 số cuối (098*****11): claim REVIEW, sổ claim ghi đã xác nhận kèm lý do bằng chứng yếu', async () => {
    const { svc, tx, notifications } = build({ config: flagOn, order: order({ phoneMask: '098*****11', phoneLast3: '011' }), user: webUser });
    expect(await svc.submit('u1', 'SPXVN0123456789', 'scan', '5511')).toMatchObject({ status: 'REVIEW' });
    expect(created(tx)).toMatchObject({ state: 'REVIEW', reviewReason: PHONE_CONFIRM_WEAK_REVIEW_REASON });
    expect(tx.externalClaimEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'CLAIM_CREATED', toState: 'REVIEW', note: `${PHONE_CONFIRMED_NOTE}; ${PHONE_CONFIRM_WEAK_REVIEW_REASON}` }),
    });
    expect(notifications.notify).not.toHaveBeenCalled();
  });
  it('chưa thấy đơn: SEARCHING (ghi UNMATCHED để cron ghép lại)', async () => {
    const { svc, tx } = build({ config: flagOn, order: null, user: webUser });
    expect((await svc.submit('u1', 'SPXVN0123456789')).status).toBe('SEARCHING');
    expect(tx.externalClaimAttempt.createMany).toHaveBeenCalledWith(expect.objectContaining({ data: [expect.objectContaining({ result: 'UNMATCHED' })] }));
  });
  it('SĐT đã xác minh: không đếm đơn app, claim PENDING như cũ', async () => {
    const { svc, tx } = build({ config: flagOn, order: order() });
    expect((await svc.submit('u1', 'SPXVN0123456789')).status).toBe('CLAIMED');
    expect(tx.order.count).not.toHaveBeenCalled();
  });
});

describe('ExternalClaimService.submit: xác nhận 4 số cuối SĐT người nhận khi SĐT lệch (W46)', () => {
  /** Mock đếm lần nhập sai của đơn: `findMany` của lần thử trả `wrongTimes` khi hỏi đúng kết quả REJECTED_PHONE_CONFIRM_WRONG. */
  function withWrong(b: ReturnType<typeof build>, wrongTimes: Date[]) {
    b.tx.externalClaimAttempt.findMany.mockImplementation((async (args: { where: { result?: unknown } }) =>
      args.where.result === PHONE_CONFIRM_RESULTS.wrong ? wrongTimes.map((createdAt) => ({ createdAt })) : []) as never);
    return b;
  }
  const bodyOf = async (p: Promise<unknown>): Promise<{ status: number; body: Record<string, unknown> }> => {
    try {
      await p;
      return { status: 200, body: {} };
    } catch (e) {
      const h = e as HttpException;
      return { status: h.getStatus(), body: h.getResponse() as Record<string, unknown> };
    }
  };
  const created = (tx: { externalPointsClaim: { createManyAndReturn: jest.Mock } }) =>
    (tx.externalPointsClaim.createManyAndReturn.mock.calls[0]?.[0] as { data: Record<string, unknown>[] } | undefined)?.data[0];
  const events = (tx: { externalClaimEvent: { create: jest.Mock } }) => tx.externalClaimEvent.create.mock.calls.map((c) => (c[0] as { data: Record<string, unknown> }).data);
  const HOUR = 36e5;

  it('1. SĐT khớp: PENDING ngay, không hỏi 4 số, không đếm lần sai', async () => {
    const b = build({ config: flagOn, order: order() });
    expect(await b.svc.submit('u1', 'SPXVN0123456789', 'scan')).toMatchObject({ status: 'CLAIMED', points: 10_000 });
    expect(created(b.tx)).toMatchObject({ state: 'PENDING', reviewReason: null });
    expect(b.tx.externalClaimAttempt.findMany).not.toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ result: PHONE_CONFIRM_RESULTS.wrong }) }));
  });

  it('2. SĐT lệch, chưa nhập: 403 PHONE_CONFIRM_REQUIRED kèm sàn + 10 số + gợi ý đã che (R52: chỉ đầu số và 2 số cuối đơn có, không phoneLast3)', async () => {
    const b = build({ config: flagOn, order: order({ phoneMask: '0*26', phoneLast3: '326' }) });
    const r = await bodyOf(b.svc.submit('u1', 'SPXVN0123456789', 'scan'));
    expect(r.status).toBe(403);
    expect(r.body).toEqual({
      statusCode: 403,
      error: 'PHONE_CONFIRM_REQUIRED',
      code: 'PHONE_CONFIRM_REQUIRED',
      message: expect.any(String),
      channel: 'shopee',
      requiredDigits: 10,
      phoneHint: '0••• ••• •26',
    });
    expect(JSON.stringify(r.body)).not.toMatch(/326|\*/);
    expect(b.tx.externalPointsClaim.createManyAndReturn).not.toHaveBeenCalled();
  });

  it('3. Shopee 0*26 + 8326 (chỉ so được 2 số cuối): REVIEW (W66), sổ claim và lần thử ghi đã xác nhận, lượt REQUIRED cũ thôi tính khoá, không báo chờ cộng', async () => {
    const b = build({ config: flagOn, order: order({ phoneMask: '0*26', phoneLast3: null }) });
    const res = await b.svc.submit('u1', 'SPXVN0123456789', 'scan', '8326');
    expect(res).toMatchObject({ status: 'REVIEW', points: null });
    expect(created(b.tx)).toMatchObject({ state: 'REVIEW', reviewReason: PHONE_CONFIRM_WEAK_REVIEW_REASON });
    expect(events(b.tx)[0]).toMatchObject({ action: 'CLAIM_CREATED', toState: 'REVIEW', note: `${PHONE_CONFIRMED_NOTE}; ${PHONE_CONFIRM_WEAK_REVIEW_REASON}` });
    expect(b.attemptCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ result: 'MATCHED', note: PHONE_CONFIRMED_NOTE }) });
    expect(b.tx.externalClaimAttempt.updateMany).toHaveBeenCalledWith({
      where: { userId: 'u1', externalOrderId: 'x1', result: PHONE_CONFIRM_RESULTS.required },
      data: expect.objectContaining({ result: PHONE_CONFIRM_RESULTS.confirmed }),
    });
    expect(b.notifications.notify).not.toHaveBeenCalled();
    expect(b.tx.analyticsEvent.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ props: expect.objectContaining({ result: 'REVIEW', phoneConfirmed: true }) }) }));
  });

  it('3b. W66 ranh giới số chữ số khách tự chứng minh khi nhập 4 số (gợi ý đã lộ 2 số cuối): đuôi 3 số (******511) còn 1, số đầy đủ còn 2, đuôi 2 số và mẫu vị trí **26 còn 0: đều vào REVIEW', async () => {
    const cases: [string, Record<string, unknown>, string, 'PENDING' | 'REVIEW'][] = [
      ['đuôi 3 số', { phoneMask: '******511' }, '4511', 'REVIEW'],
      ['số đầy đủ', { channel: 'lazada', phone: '0985550011', phoneMask: null }, '0011', 'REVIEW'],
      ['đuôi 2 số', { phoneMask: '******26' }, '8326', 'REVIEW'],
      ['mẫu vị trí 0981****26 (chỉ 2 số nằm trong 4 số cuối)', { phoneMask: '0981****26' }, '1026', 'REVIEW'],
    ];
    for (const [label, over, last4, state] of cases) {
      const b = build({ config: flagOn, order: order(over) });
      await b.svc.submit('u1', 'SPXVN0123456789', 'scan', last4);
      expect([label, created(b.tx)?.state]).toEqual([label, state]);
    }
  });

  it('3c. W66 đơn số đầy đủ, SĐT tài khoản lệch: nhập đúng 4 số cuối → REVIEW (gợi ý đã lộ 2 số cuối, chỉ chứng minh 2 số); nhập đủ 10 số đúng → PENDING', async () => {
    const lazada = () => order({ channel: 'lazada', phone: '0985550011', phoneMask: null, phoneLast3: '011' });
    const last4 = build({ config: flagOn, order: lazada() });
    expect(await last4.svc.submit('u1', 'SPXVN0123456789', 'typed', '0011')).toMatchObject({ status: 'REVIEW', points: null });
    expect(created(last4.tx)).toMatchObject({ state: 'REVIEW', reviewReason: PHONE_CONFIRM_WEAK_REVIEW_REASON });
    expect(last4.notifications.notify).not.toHaveBeenCalled();

    const full = build({ config: flagOn, order: lazada() });
    expect(await full.svc.submit('u1', 'SPXVN0123456789', 'typed', null, '0985550011')).toMatchObject({ status: 'CLAIMED' });
    expect(created(full.tx)).toMatchObject({ state: 'PENDING', reviewReason: null });
  });

  it('4. Lazada số đầy đủ 0987654321: nhập đủ 10 số đúng → PENDING; 10 số sai → 403 PHONE_CONFIRM_WRONG còn 2 lượt', async () => {
    const lazada = () => order({ channel: 'lazada', phone: '0987654321', phoneMask: null, phoneLast3: '321' });
    const ok = build({ config: flagOn, order: lazada() });
    expect(await ok.svc.submit('u1', 'SPXVN0123456789', 'typed', null, '0987654321')).toMatchObject({ status: 'CLAIMED' });
    expect(created(ok.tx)).toMatchObject({ state: 'PENDING', reviewReason: null });

    const bad = build({ config: flagOn, order: lazada() });
    const r = await bodyOf(bad.svc.submit('u1', 'SPXVN0123456789', 'typed', null, '0912349921'));
    expect(r).toEqual({ status: 403, body: expect.objectContaining({ code: 'PHONE_CONFIRM_WRONG', channel: 'lazada', requiredDigits: 10, remainingAttempts: 2 }) });
    expect(JSON.stringify(r.body)).not.toMatch(/0987|4321|321/);
    expect(bad.attemptCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ result: PHONE_CONFIRM_RESULTS.wrong, externalOrderId: 'x1' }) });
    expect(bad.tx.externalClaimAttempt.updateMany).not.toHaveBeenCalled();
    expect(bad.tx.externalPointsClaim.createManyAndReturn).not.toHaveBeenCalled();
  });

  it('5. đã sai 2 lần: lần sai thứ 3 → 429 PHONE_CONFIRM_LOCKED (ghi là lần sai); có 3 lần sai thì lần thứ 4 nhập đúng vẫn LOCKED', async () => {
    const lazada = () => order({ channel: 'lazada', phone: '0987654321', phoneMask: null });
    const now = Date.now();
    const third = withWrong(build({ config: flagOn, order: lazada() }), [new Date(now - 2 * HOUR), new Date(now - HOUR)]);
    expect(await bodyOf(third.svc.submit('u1', 'SPXVN0123456789', 'typed', '1111'))).toEqual({
      status: 429,
      body: expect.objectContaining({ code: 'PHONE_CONFIRM_LOCKED', channel: 'lazada', remainingAttempts: 0 }),
    });
    expect(third.attemptCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ result: PHONE_CONFIRM_RESULTS.wrong }) });

    const fourth = withWrong(build({ config: flagOn, order: lazada() }), [new Date(now - 3 * HOUR), new Date(now - 2 * HOUR), new Date(now - HOUR)]);
    expect((await bodyOf(fourth.svc.submit('u1', 'SPXVN0123456789', 'typed', '4321'))).body).toMatchObject({ code: 'PHONE_CONFIRM_LOCKED' });
    expect(fourth.attemptCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ result: PHONE_CONFIRM_RESULTS.locked }) });
    expect(fourth.tx.externalClaimAttempt.updateMany).not.toHaveBeenCalled();
    expect(fourth.tx.externalPointsClaim.createManyAndReturn).not.toHaveBeenCalled();
  });

  it('5b. W66 đơn chỉ so được 2 số cuối: khoá 3 lần sai của đơn vẫn chặn lần nhập đúng; mới sai 2 lần thì nhập đúng vào REVIEW (không bao giờ PENDING)', async () => {
    const shopee = () => order({ phoneMask: '0*26', phoneLast3: null });
    const now = Date.now();
    const locked = withWrong(build({ config: flagOn, order: shopee() }), [new Date(now - 3 * HOUR), new Date(now - 2 * HOUR), new Date(now - HOUR)]);
    expect((await bodyOf(locked.svc.submit('u1', 'SPXVN0123456789', 'typed', '8326'))).body).toMatchObject({ code: 'PHONE_CONFIRM_LOCKED' });
    expect(locked.attemptCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ result: PHONE_CONFIRM_RESULTS.locked }) });
    expect(locked.tx.externalClaimAttempt.updateMany).not.toHaveBeenCalled();
    expect(locked.tx.externalPointsClaim.createManyAndReturn).not.toHaveBeenCalled();

    const twoWrong = withWrong(build({ config: flagOn, order: shopee() }), [new Date(now - 2 * HOUR), new Date(now - HOUR)]);
    expect(await twoWrong.svc.submit('u1', 'SPXVN0123456789', 'typed', '8326')).toMatchObject({ status: 'REVIEW' });
    expect(created(twoWrong.tx)).toMatchObject({ state: 'REVIEW', reviewReason: PHONE_CONFIRM_WEAK_REVIEW_REASON });

    const wrong = withWrong(build({ config: flagOn, order: shopee() }), []);
    expect(await bodyOf(wrong.svc.submit('u1', 'SPXVN0123456789', 'typed', '8399'))).toEqual({ status: 403, body: expect.objectContaining({ code: 'PHONE_CONFIRM_WRONG', remainingAttempts: 2 }) });
    expect(wrong.tx.externalPointsClaim.createManyAndReturn).not.toHaveBeenCalled();
  });

  it('5c. W66 khoá 24h của khách (5 lần không tìm thấy/lệch trong 24h) vẫn chặn lần nhập đúng 4 số trên đơn chỉ lộ 2 số cuối; 4 lần thì chưa khoá', async () => {
    const shopee = () => order({ phoneMask: '0*26', phoneLast3: null });
    const lockCounted = (times: Date[]) => (b: ReturnType<typeof build>) => {
      b.tx.externalClaimAttempt.findMany.mockImplementation((async (args: { where: { result?: unknown } }) =>
        typeof args.where.result === 'object' && args.where.result !== null && 'in' in args.where.result ? times.map((createdAt) => ({ createdAt })) : []) as never);
      return b;
    };
    const now = Date.now();
    const stamps = (n: number) => Array.from({ length: n }, (_, i) => new Date(now - (i + 1) * HOUR));

    const five = lockCounted(stamps(5))(build({ config: flagOn, order: shopee() }));
    expect(await codeOf(five.svc.submit('u1', 'SPXVN0123456789', 'typed', '8326'))).toBe('LOCKED');
    expect(five.tx.externalPointsClaim.createManyAndReturn).not.toHaveBeenCalled();
    expect(five.tx.externalClaimAttempt.updateMany).not.toHaveBeenCalled();

    const four = lockCounted(stamps(4))(build({ config: flagOn, order: shopee() }));
    expect(await four.svc.submit('u1', 'SPXVN0123456789', 'typed', '8326')).toMatchObject({ status: 'REVIEW' });
  });

  it('tài khoản đang khoá 24h: nhập đúng 4 số vẫn LOCKED, không lật lượt REQUIRED cũ (không thành máy dò 4 số)', async () => {
    const b = build({ config: flagOn, order: order({ channel: 'lazada', phone: '0987654321', phoneMask: null }) });
    const now = Date.now();
    b.tx.externalClaimAttempt.findMany.mockImplementation((async (args: { where: { result?: unknown } }) => {
      const r = args.where.result;
      return typeof r === 'object' && r !== null && 'in' in r ? [1, 2, 3, 4, 5].map((h) => ({ createdAt: new Date(now - h * HOUR) })) : [];
    }) as never);
    expect((await bodyOf(b.svc.submit('u1', 'SPXVN0123456789', 'typed', '4321'))).body).toMatchObject({ code: 'LOCKED' });
    expect(b.tx.externalClaimAttempt.updateMany).not.toHaveBeenCalled();
    expect(b.tx.externalPointsClaim.createManyAndReturn).not.toHaveBeenCalled();
  });

  it('nhập đúng 4 số mà đơn bị từ chối vì lý do khác (đơn đã huỷ): không lật lượt REQUIRED cũ', async () => {
    const b = build({ config: flagOn, order: order({ channel: 'lazada', phone: '0987654321', phoneMask: null, status: 'CANCELLED' }) });
    expect((await bodyOf(b.svc.submit('u1', 'SPXVN0123456789', 'typed', '4321'))).body).toMatchObject({ code: 'CLOSED' });
    expect(b.tx.externalClaimAttempt.updateMany).not.toHaveBeenCalled();
  });

  it('lần sai đếm theo đúng khách và đúng đơn, trong 48 giờ gần nhất', async () => {
    const b = build({ config: flagOn, order: order({ phoneMask: '0*26' }) });
    await bodyOf(b.svc.submit('u1', 'SPXVN0123456789', 'scan', '1111'));
    expect(b.tx.externalClaimAttempt.findMany).toHaveBeenCalledWith({
      where: { userId: 'u1', externalOrderId: 'x1', result: PHONE_CONFIRM_RESULTS.wrong, createdAt: { gte: expect.any(Date) } },
      select: { createdAt: true },
    });
  });

  it('cron ghép lại (không có khách trước màn hình) vẫn từ chối PHONE_MISMATCH, không hỏi 4 số', async () => {
    const b = build({ config: flagOn, order: order({ phoneMask: '0*26' }) });
    b.tx.externalClaimAttempt.findUnique.mockResolvedValue({ id: 'a1', userId: 'u1', code: 'SPXVN0123456789', result: 'UNMATCHED', resolvedAt: null, externalOrderId: null });
    const cfg = { enabled: true, earnPct: 1, dailyAttempts: 10, dailyMax: 3, monthlyPointsCap: 200_000, maxAgeDays: 60, reviewAboveVnd: 2_000_000, pendingDays: 14, externalSince: null };
    expect(await (b.svc as unknown as { rematchOne: (id: string, c: unknown, now: Date) => Promise<string> }).rematchOne('a1', cfg, NOW)).toBe('RESOLVED');
    expect(b.tx.externalClaimAttempt.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ result: 'REJECTED_PHONE_MISMATCH' }) }));
  });
});

describe('W59: quét đơn không tạo claim REVIEW rác khi SĐT nhận hàng chưa khớp (PO 28/11)', () => {
  const webUser = { id: 'u1', phone: '0912345678', phoneVerifiedAt: null, zaloId: null, isBlocked: false, role: 'CUSTOMER' };
  // Đơn mang SĐT người nhà: 098*****11 lệch cả số Zalo lẫn số web 0912345678 của khách; 4 số cuối đúng là "xx11" (đơn che chỉ còn đuôi 11).
  const relativeOrder = () => order({ phoneMask: '098*****11', phoneLast3: '011' });
  const messageOf = async (p: Promise<unknown>): Promise<string> => {
    try {
      await p;
      return 'OK';
    } catch (e) {
      return ((e as HttpException).getResponse() as { message: string }).message;
    }
  };

  it.each([
    ['SĐT Zalo', undefined],
    ['SĐT web chưa xác minh (kể cả đã có đơn app giao)', webUser],
  ])('(a) %s: bỏ qua bước 4 số hoặc nhập sai không tạo claim nào, chỉ ghi lần thử', async (_label, user) => {
    const skip = build({ config: flagOn, order: relativeOrder(), user, deliveredAppOrders: 2 });
    expect(await codeOf(skip.svc.submit('u1', 'SPXVN0123456789'))).toBe('PHONE_CONFIRM_REQUIRED');
    expect(skip.tx.externalPointsClaim.createManyAndReturn).not.toHaveBeenCalled();
    expect(skip.attemptCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ result: PHONE_CONFIRM_RESULTS.required }) });

    const wrong = build({ config: flagOn, order: relativeOrder(), user, deliveredAppOrders: 2 });
    expect(await codeOf(wrong.svc.submit('u1', 'SPXVN0123456789', 'scan', '0000'))).toBe('PHONE_CONFIRM_WRONG');
    expect(wrong.tx.externalPointsClaim.createManyAndReturn).not.toHaveBeenCalled();
    expect(wrong.attemptCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ result: PHONE_CONFIRM_RESULTS.wrong, externalOrderId: 'x1' }) });
  });
  it('(a) câu báo sai 4 số theo đúng lời PO, không lộ chữ số nào của đơn', async () => {
    const { svc } = build({ config: flagOn, order: relativeOrder() });
    const msg = await messageOf(svc.submit('u1', 'SPXVN0123456789', 'scan', '0000'));
    expect(msg).toBe('Số điện thoại nhận hàng chưa khớp — kiểm tra lại số trên phiếu giao hàng rồi thử lại.');
    expect(msg).not.toMatch(/11|098/);
  });
  it('(a) mã vẫn để trống sau lần sai: quay lại nhập đúng thì tích được ngay (PENDING khi đơn lộ đủ số và khách nhập đủ 10 số; REVIEW khi chỉ so được 2 số cuối, W66)', async () => {
    const full = build({ config: flagOn, order: order({ phone: '0985550011', phoneMask: null, phoneLast3: '011' }), user: webUser });
    expect(await codeOf(full.svc.submit('u1', 'SPXVN0123456789', 'scan', null, '0985550000'))).toBe('PHONE_CONFIRM_WRONG');
    expect(await full.svc.submit('u1', 'SPXVN0123456789', 'scan', null, '0985550011')).toMatchObject({ status: 'CLAIMED', claimId: 'c1' });
    expect(full.tx.externalPointsClaim.createManyAndReturn).toHaveBeenCalledTimes(1);

    const { svc, tx } = build({ config: flagOn, order: relativeOrder(), user: webUser });
    expect(await codeOf(svc.submit('u1', 'SPXVN0123456789', 'scan', '0000'))).toBe('PHONE_CONFIRM_WRONG');
    expect(await svc.submit('u1', 'SPXVN0123456789', 'scan', '5511')).toMatchObject({ status: 'REVIEW', claimId: 'c1' });
    expect(tx.externalPointsClaim.createManyAndReturn).toHaveBeenCalledTimes(1);
  });
  it('(b) đúng SĐT: tích một lần; người thứ hai (kể cả nhập đúng 4 số) và lần tranh cùng lúc đều ALREADY_CLAIMED', async () => {
    const first = build({ config: flagOn, order: order() });
    expect((await first.svc.submit('u1', 'SPXVN0123456789')).status).toBe('CLAIMED');

    const second = build({ config: flagOn, order: relativeOrder(), user: { ...webUser, id: 'u2' } });
    second.tx.externalPointsClaim.findUnique.mockResolvedValue({ id: 'c1', state: 'PENDING', claimedCode: 'SPXVN0123456789', decidedById: null, userId: 'u1' });
    expect(await codeOf(second.svc.submit('u2', 'SPXVN0123456789', 'scan', '5511'))).toBe('ALREADY_CLAIMED');
    expect(second.tx.externalPointsClaim.createManyAndReturn).not.toHaveBeenCalled();

    const race = build({ config: flagOn, order: order() });
    race.tx.externalPointsClaim.createManyAndReturn.mockResolvedValue([]);
    expect(await codeOf(race.svc.submit('u1', 'SPXVN0123456789'))).toBe('ALREADY_CLAIMED');
  });
  it('(d) đơn không có SĐT trên Pancake: vẫn vào REVIEW an toàn (khách Zalo; khách web đã có đơn app giao)', async () => {
    const noPhone = () => order({ phone: null, phoneMask: null, phoneLast3: null });
    const zalo = build({ config: flagOn, order: noPhone() });
    expect((await zalo.svc.submit('u1', 'SPXVN0123456789')).status).toBe('REVIEW');
    const web = build({ config: flagOn, order: noPhone(), user: webUser, deliveredAppOrders: 1 });
    expect((await web.svc.submit('u1', 'SPXVN0123456789')).status).toBe('REVIEW');
    expect(((web.tx.externalPointsClaim.createManyAndReturn as jest.Mock).mock.calls[0]?.[0] as { data: { state: string }[] }).data[0]).toMatchObject({ state: 'REVIEW' });
  });
});

describe('W59: nhập lại 4 số cuối từ dòng lịch sử (retryPhone)', () => {
  const CLAIM_CREATED_AT = new Date('2026-12-03T05:00:00.000Z');
  const reviewClaim = (over: Record<string, unknown> = {}) => ({
    id: 'c9',
    userId: 'u1',
    kind: 'SCAN',
    state: 'REVIEW',
    reviewReason: 'SĐT đăng ký trên Web chưa xác thực Zalo — chờ CSKH đối chiếu; SĐT tự nhập chỉ khớp 2/10 chữ số nhìn thấy trên đơn sàn',
    decidedById: null,
    points: 3_000,
    externalOrderId: 'x1',
    releaseAt: null,
    claimedCode: 'SPXVN0123456789',
    createdAt: CLAIM_CREATED_AT,
    ...over,
  });
  const setup = (claim: Record<string, unknown> | null, opts: { order?: Record<string, unknown> } = {}) => {
    const b = build({ config: flagOn, order: opts.order ?? order({ phoneMask: '098*****11', phoneLast3: '011' }) });
    b.tx.externalPointsClaim.findUnique.mockResolvedValue({ externalOrderId: 'x1' });
    (b.tx.$queryRaw as jest.Mock).mockResolvedValueOnce([]).mockResolvedValueOnce(claim ? [claim] : []);
    return b;
  };

  const fullPhoneOrder = () => order({ channel: 'lazada', phone: '0985550011', phoneMask: null, phoneLast3: '011' });
  /** Mock lần thử cho đường nhập lại: `wrong` = lần nhập sai cho đơn (khoá 3 lần), `counted` = lần tính vào khoá 24h của khách (5 lần). */
  const withAttempts = (b: ReturnType<typeof build>, a: { wrong?: Date[]; counted?: Date[] }) => {
    b.tx.externalClaimAttempt.findMany.mockImplementation((async (args: { where: { result?: unknown } }) => {
      const r = args.where.result;
      if (r === PHONE_CONFIRM_RESULTS.wrong) return (a.wrong ?? []).map((createdAt) => ({ createdAt }));
      if (typeof r === 'object' && r !== null && 'in' in r) return (a.counted ?? []).map((createdAt) => ({ createdAt }));
      return [];
    }) as never);
    return b;
  };
  const ago = (hours: number) => new Date(Date.now() - hours * 36e5);

  it('(c) claim REVIEW chỉ vì SĐT + đúng 10 số trên đơn lộ đủ số: sang PENDING, ghi sổ PHONE_CONFIRMED (lúc cộng đọc lại), báo chờ cộng', async () => {
    const { svc, tx, notifications } = setup(reviewClaim(), { order: fullPhoneOrder() });
    const res = await svc.retryPhone('u1', { claimId: 'c9' }, '0985550011');
    expect(res).toMatchObject({ status: 'CLAIMED', claimId: 'c9', points: 3_000 });
    expect(tx.externalPointsClaim.updateMany).toHaveBeenCalledWith({
      where: { id: 'c9', userId: 'u1', state: 'REVIEW', decidedById: null },
      data: { state: 'PENDING', reviewReason: null },
    });
    expect(tx.externalClaimEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ claimId: 'c9', action: 'PHONE_CONFIRMED', fromState: 'REVIEW', toState: 'PENDING', userIdAfter: 'u1', note: `${PHONE_CONFIRMED_NOTE} (nhập đủ 10 số)` }),
    });
    expect(notifications.notify).toHaveBeenCalledWith('u1', 'EXTERNAL_POINTS_PENDING', expect.anything(), { dedupeKey: `ext-pending:c9:${CLAIM_CREATED_AT.getTime()}`, card: { expectedDate: null } });
  });
  it('(c) sai 4 số: claim giữ nguyên, ghi một lần sai cho đơn (khoá 3 lần), 403 PHONE_CONFIRM_WRONG kèm lượt còn lại', async () => {
    const { svc, tx, attemptCreate } = setup(reviewClaim());
    let body: Record<string, unknown> = {};
    try {
      await svc.retryPhone('u1', { claimId: 'c9' }, '0000');
    } catch (e) {
      body = (e as HttpException).getResponse() as Record<string, unknown>;
    }
    expect(body).toMatchObject({ code: 'PHONE_CONFIRM_WRONG', remainingAttempts: 2, channel: 'shopee', requiredDigits: 10 });
    expect(tx.externalPointsClaim.updateMany).not.toHaveBeenCalled();
    expect(attemptCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 'u1', result: PHONE_CONFIRM_RESULTS.wrong, externalOrderId: 'x1' }) });
  });
  it('(c) W66 đơn chỉ so được 2 số cuối (098*****11) + đúng 4 số: claim ở LẠI REVIEW với lý do mới, ghi sổ REVIEW→REVIEW, không báo chờ cộng', async () => {
    const { svc, tx, notifications } = setup(reviewClaim());
    const res = await svc.retryPhone('u1', { claimId: 'c9' }, '5511');
    expect(res).toMatchObject({ status: 'REVIEW', claimId: 'c9', points: null });
    expect(tx.externalPointsClaim.updateMany).toHaveBeenCalledWith({
      where: { id: 'c9', userId: 'u1', state: 'REVIEW', decidedById: null },
      data: { reviewReason: PHONE_CONFIRM_WEAK_REVIEW_REASON },
    });
    expect(tx.externalClaimEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        claimId: 'c9',
        action: 'PHONE_CONFIRMED',
        fromState: 'REVIEW',
        toState: 'REVIEW',
        userIdAfter: 'u1',
        note: `${PHONE_CONFIRMED_NOTE}; ${PHONE_CONFIRM_WEAK_REVIEW_REASON}`,
      }),
    });
    expect(tx.externalClaimAttempt.updateMany).toHaveBeenCalledWith({
      where: { userId: 'u1', externalOrderId: 'x1', result: PHONE_CONFIRM_RESULTS.required },
      data: expect.objectContaining({ result: PHONE_CONFIRM_RESULTS.confirmed }),
    });
    expect(tx.analyticsEvent.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ props: expect.objectContaining({ via: 'history', result: 'REVIEW', phoneConfirmed: true }) }) }));
    expect(notifications.notify).not.toHaveBeenCalled();
  });
  it('(c) R61 E1: đơn chỉ so được 2 số cuối (Shopee ********11) + nhập đủ 10 số đúng: vẫn ở REVIEW với lý do xác nhận yếu 10 số', async () => {
    const { svc, tx, notifications } = setup(reviewClaim(), { order: order({ phone: null, phoneMask: '********11', phoneLast3: null }) });
    expect(await svc.retryPhone('u1', { claimId: 'c9' }, '0977000011')).toMatchObject({ status: 'REVIEW', claimId: 'c9', points: null });
    expect(tx.externalPointsClaim.updateMany).toHaveBeenCalledWith({
      where: { id: 'c9', userId: 'u1', state: 'REVIEW', decidedById: null },
      data: { reviewReason: PHONE_CONFIRM_WEAK_FULL_REVIEW_REASON },
    });
    expect(notifications.notify).not.toHaveBeenCalled();
  });
  it('(c) W66 chỉ áp khi SĐT tài khoản LỆCH đơn: claim cũ của SĐT web khớp mẫu che 2 số (091*****78) nhập đúng 4 số vẫn sang PENDING như W59', async () => {
    const { svc, tx } = setup(reviewClaim(), { order: order({ phoneMask: '091*****78', phoneLast3: '678' }) });
    expect(await svc.retryPhone('u1', { claimId: 'c9' }, '5578')).toMatchObject({ status: 'CLAIMED', claimId: 'c9' });
    expect(tx.externalPointsClaim.updateMany).toHaveBeenCalledWith({
      where: { id: 'c9', userId: 'u1', state: 'REVIEW', decidedById: null },
      data: { state: 'PENDING', reviewReason: null },
    });
  });
  it('(c) W66 claim tạo lúc SĐT lệch, sau đó tài khoản đổi sang SĐT trùng 2 số cuối của mẫu che (091*****78): nhập đúng 4 số vẫn ở REVIEW', async () => {
    const { svc, tx, notifications } = setup(reviewClaim({ reviewReason: PHONE_MISMATCH_REVIEW_REASON }), { order: order({ phoneMask: '091*****78', phoneLast3: '678' }) });
    expect(await svc.retryPhone('u1', { claimId: 'c9' }, '5578')).toMatchObject({ status: 'REVIEW', claimId: 'c9' });
    expect(tx.externalPointsClaim.updateMany).toHaveBeenCalledWith({
      where: { id: 'c9', userId: 'u1', state: 'REVIEW', decidedById: null },
      data: { reviewReason: PHONE_CONFIRM_WEAK_REVIEW_REASON },
    });
    expect(notifications.notify).not.toHaveBeenCalled();
  });
  it('(c) W66 claim tạo lúc SĐT lệch, đơn lộ đủ số: tài khoản đã đổi SĐT thì nhập đủ 10 số đúng vẫn sang PENDING (bằng chứng 6 số tự chứng minh)', async () => {
    const { svc } = setup(reviewClaim({ reviewReason: PHONE_MISMATCH_REVIEW_REASON }), { order: fullPhoneOrder() });
    expect(await svc.retryPhone('u1', { claimId: 'c9' }, '0985550011')).toMatchObject({ status: 'CLAIMED', claimId: 'c9' });
  });
  it('(c) W66 sau lần xác nhận yếu dòng lịch sử không còn mời nhập lại: lý do mới không phải "chỉ vì SĐT" nên nhập lại là 409 PHONE_RETRY_GONE', async () => {
    const { svc, tx } = setup(reviewClaim({ reviewReason: PHONE_CONFIRM_WEAK_REVIEW_REASON }));
    expect(await codeOf(svc.retryPhone('u1', { claimId: 'c9' }, '5511'))).toBe('PHONE_RETRY_GONE');
    expect(tx.externalPointsClaim.updateMany).not.toHaveBeenCalled();
  });
  it('(c) W66 đơn chỉ so được 2 số cuối: khoá 3 lần sai của đơn chặn cả lần đúng (LOCKED, không đổi claim); mới sai 2 lần thì lần đúng vẫn ở REVIEW', async () => {
    const locked = withAttempts(setup(reviewClaim()), { wrong: [ago(3), ago(2), ago(1)] });
    expect(await codeOf(locked.svc.retryPhone('u1', { claimId: 'c9' }, '5511'))).toBe('PHONE_CONFIRM_LOCKED');
    expect(locked.tx.externalPointsClaim.updateMany).not.toHaveBeenCalled();
    expect(locked.tx.externalClaimEvent.create).not.toHaveBeenCalled();
    expect(locked.attemptCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ result: PHONE_CONFIRM_RESULTS.locked, externalOrderId: 'x1' }) });

    const two = withAttempts(setup(reviewClaim()), { wrong: [ago(2), ago(1)] });
    expect(await two.svc.retryPhone('u1', { claimId: 'c9' }, '5511')).toMatchObject({ status: 'REVIEW', claimId: 'c9' });
    expect(two.tx.externalPointsClaim.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { reviewReason: PHONE_CONFIRM_WEAK_REVIEW_REASON } }));
  });
  it('(c) W66 khoá 24h của khách: 5 lần trong 24h → LOCKED dù nhập đúng; 4 lần thì chưa khoá', async () => {
    const stamps = (n: number) => Array.from({ length: n }, (_, i) => ago(i + 1));
    const five = withAttempts(setup(reviewClaim()), { counted: stamps(5) });
    expect(await codeOf(five.svc.retryPhone('u1', { claimId: 'c9' }, '5511'))).toBe('LOCKED');
    expect(five.tx.externalPointsClaim.updateMany).not.toHaveBeenCalled();
    expect(five.attemptCreate).not.toHaveBeenCalled();

    const four = withAttempts(setup(reviewClaim()), { counted: stamps(4) });
    expect(await four.svc.retryPhone('u1', { claimId: 'c9' }, '5511')).toMatchObject({ status: 'REVIEW' });
  });
  it.each([
    ['claim của người khác', { userId: 'u2' }],
    ['đã có người duyệt', { decidedById: 'staff1' }],
    ['không còn REVIEW', { state: 'PENDING' }],
    ['lý do khác SĐT (vượt ngưỡng)', { reviewReason: 'Giá trị đơn vượt ngưỡng tự duyệt' }],
    ['đơn không có SĐT để so', { reviewReason: 'SĐT đăng ký trên Web chưa xác thực Zalo — chờ CSKH đối chiếu; Đơn sàn không có thông tin SĐT để đối chiếu tự động' }],
  ])('(c) %s: 409 PHONE_RETRY_GONE, không đổi claim, không ghi lần thử', async (_label, over) => {
    const { svc, tx, attemptCreate } = setup(reviewClaim(over));
    expect(await codeOf(svc.retryPhone('u1', { claimId: 'c9' }, '5511'))).toBe('PHONE_RETRY_GONE');
    expect(tx.externalPointsClaim.updateMany).not.toHaveBeenCalled();
    expect(attemptCreate).not.toHaveBeenCalled();
  });
  it('(c) lượt dừng ở bước nhập SĐT (attemptId): chạy lại luồng gửi mã với mã đã lưu và 10 số khách nhập', async () => {
    const { svc, tx } = build({ config: flagOn, order: fullPhoneOrder() });
    tx.externalClaimAttempt.findFirst.mockResolvedValue({ code: 'SPXVN0123456789' });
    expect(await svc.retryPhone('u1', { attemptId: 'a1' }, '0985550011')).toMatchObject({ status: 'CLAIMED' });
    expect(tx.externalClaimAttempt.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ id: 'a1', userId: 'u1', result: { in: [PHONE_CONFIRM_RESULTS.required, PHONE_CONFIRM_RESULTS.wrong, PHONE_CONFIRM_RESULTS.locked] } }) }),
    );
    expect(tx.externalPointsClaim.createManyAndReturn).toHaveBeenCalledTimes(1);
  });
  it('(c) attemptId: sự kiện gửi mã ghi via "history" để phễu tách khỏi lượt quét/gõ', async () => {
    const { svc, tx } = build({ config: flagOn, order: order({ phoneMask: '098*****11', phoneLast3: '011' }) });
    tx.externalClaimAttempt.findFirst.mockResolvedValue({ code: 'SPXVN0123456789' });
    const submit = jest.spyOn(svc, 'submit');
    await svc.retryPhone('u1', { attemptId: 'a1' }, '5511');
    expect(submit).toHaveBeenCalledWith('u1', 'SPXVN0123456789', 'history', '5511');
  });
  it('(c) attemptId lạ, của người khác hoặc quá 7 ngày: 409 PHONE_RETRY_GONE', async () => {
    const { svc } = build({ config: flagOn });
    expect(await codeOf(svc.retryPhone('u1', { attemptId: 'zz' }, '5511'))).toBe('PHONE_RETRY_GONE');
  });
});

describe('W361d: listMine xếp ổn định khi nhiều claim cùng createdAt', () => {
  it('createdAt giảm rồi id giảm', async () => {
    const { svc, tx } = build({ config: flagOn });
    (tx.externalPointsClaim.findMany as jest.Mock).mockResolvedValue([]);
    (tx.externalClaimAttempt.findMany as jest.Mock).mockResolvedValue([]);
    await svc.listMine('u1', 1, 10, 'SCAN', new Date('2026-11-28T10:00:00Z'));
    const first = (tx.externalPointsClaim.findMany as jest.Mock).mock.calls.find((c) => c[0]?.where?.userId === 'u1');
    expect(first![0].orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
  });
});

describe('W361b-r14: listMine với claim REVIEW và claim quét không có mã vận đơn', () => {
  it('REVIEW không trả số điểm dù points > 0; mã che lấy claimedCode khi đơn chưa có mã vận đơn', async () => {
    const { svc, tx } = build({ config: flagOn });
    const now = new Date('2026-11-28T10:00:00Z');
    const row = (id: string, over: Record<string, unknown>) => ({
      id,
      kind: 'SCAN',
      state: 'REVIEW',
      points: 3_000,
      claimedCode: 'SPXVN0123456789',
      decidedById: null,
      reviewReason: 'Giá trị đơn vượt ngưỡng tự duyệt',
      creditedAt: null,
      holdUntil: null,
      createdAt: now,
      externalOrder: { channel: 'shopee', trackingCode: null, status: 'OPEN', deliveredAt: null, phone: null, phoneMask: null },
      ...over,
    });
    (tx.externalPointsClaim.findMany as jest.Mock).mockImplementation(async (args: { where: { userId?: string } }) =>
      args.where.userId ? [row('c1', {}), row('c2', { state: 'PENDING', reviewReason: null })] : [],
    );
    (tx.externalClaimAttempt.findMany as jest.Mock).mockResolvedValue([]);
    const res = await svc.listMine('u1', 1, 10, 'SCAN', now);
    const [review, pending] = res.data;
    expect(review!.points).toBeNull();
    expect(pending!.points).toBe(3_000);
    expect(review!.maskedCode).not.toBe('');
    expect(review!.maskedCode).toBe(maskClaimCode('SPXVN0123456789'));
  });
});

describe('W59: listMine trả dòng "cần nhập 4 số" cho lịch sử', () => {
  it('claim REVIEW chỉ vì SĐT có phoneRetry; lượt dừng ở bước 4 số thành needsPhone (một dòng mỗi đơn, bỏ đơn đã có người tích)', async () => {
    const { svc, tx } = build({ config: flagOn });
    const now = new Date('2026-11-28T10:00:00Z');
    const claimRow = (id: string, over: Record<string, unknown>) => ({
      id,
      kind: 'SCAN',
      state: 'REVIEW',
      points: 3_000,
      decidedById: null,
      reviewReason: 'SĐT đăng ký trên Web chưa xác thực Zalo — chờ CSKH đối chiếu',
      creditedAt: null,
      holdUntil: null,
      createdAt: now,
      externalOrder: { channel: 'shopee', trackingCode: 'SPXVN0123456789', status: 'OPEN', deliveredAt: null, phone: null, phoneMask: '******11' },
      ...over,
    });
    (tx.externalPointsClaim.findMany as jest.Mock).mockImplementation(async (args: { where: { userId?: string } }) =>
      args.where.userId
        ? [claimRow('c1', {}), claimRow('c2', { reviewReason: 'Giá trị đơn vượt ngưỡng tự duyệt' }), claimRow('c3', { state: 'PENDING', reviewReason: null })]
        : [{ externalOrderId: 'x2' }],
    );
    (tx.externalClaimAttempt.findMany as jest.Mock).mockImplementation(async (args: { where: { result: unknown } }) =>
      args.where.result === 'UNMATCHED'
        ? []
        : [
            { id: 'a3', code: 'SPXVN0000000003', externalOrderId: 'x1', createdAt: new Date('2026-11-28T09:00:00Z') },
            { id: 'a2', code: 'SPXVN0000000002', externalOrderId: 'x2', createdAt: new Date('2026-11-28T08:00:00Z') },
            { id: 'a1', code: 'SPXVN0000000003', externalOrderId: 'x1', createdAt: new Date('2026-11-28T07:00:00Z') },
          ],
    );
    tx.externalOrder.findMany.mockResolvedValue([
      { id: 'x1', channel: 'tiktok', status: 'OPEN' },
      { id: 'x2', channel: 'shopee', status: 'OPEN' },
    ]);
    const res = await svc.listMine('u1', 1, 10, 'SCAN', now);
    expect(res.data.map((d) => [d.id, d.phoneRetry ?? false])).toEqual([
      ['c1', true],
      ['c2', false],
      ['c3', false],
    ]);
    expect(res.needsPhone).toEqual([{ attemptId: 'a3', channel: 'tiktok', maskedCode: expect.any(String), createdAt: '2026-11-28T09:00:00.000Z' }]);
    expect(JSON.stringify(res)).not.toContain('******11');
  });
  it('lượt "cần 4 số" mà sau đó đã bị từ chối vĩnh viễn (quá hạn, mã đã có người tích ở dòng khác): không còn là dòng nhập lại', async () => {
    const { svc, tx } = build({ config: flagOn });
    const now = new Date('2026-11-28T10:00:00Z');
    tx.externalPointsClaim.findMany.mockResolvedValue([]);
    (tx.externalClaimAttempt.findMany as jest.Mock).mockImplementation(async (args: { where: { result: unknown } }) => {
      const inList = (args.where.result as { in?: string[] } | undefined)?.in ?? [];
      if (inList.includes('REJECTED_TOO_OLD')) {
        return [
          { externalOrderId: 'x1', createdAt: new Date('2026-11-28T09:30:00Z') },
          { externalOrderId: 'x2', createdAt: new Date('2026-11-28T07:00:00Z') },
        ];
      }
      if (inList.length === 0) return [];
      return [
        { id: 'a1', code: 'SPXVN0000000001', externalOrderId: 'x1', createdAt: new Date('2026-11-28T09:00:00Z') },
        { id: 'a2', code: 'SPXVN0000000002', externalOrderId: 'x2', createdAt: new Date('2026-11-28T08:00:00Z') },
      ];
    });
    tx.externalOrder.findMany.mockResolvedValue([
      { id: 'x1', channel: 'tiktok', status: 'OPEN' },
      { id: 'x2', channel: 'shopee', status: 'OPEN' },
    ]);
    const res = await svc.listMine('u1', 1, 10, 'SCAN', now);
    expect(res.needsPhone?.map((n) => n.attemptId)).toEqual(['a2']);
  });
  it('hợp đồng DTO khách (P-T2-425): reviewReason và voidReason chữ nội bộ không có trong JSON "Đơn ngoài app của bạn"', async () => {
    const { svc, tx } = build({ config: flagOn });
    const now = new Date('2026-11-28T10:00:00Z');
    const internal = 'NỘI BỘ 0900000000';
    (tx.externalPointsClaim.findMany as jest.Mock).mockImplementation(async (args: { where: { userId?: string } }) =>
      args.where.userId
        ? [
            {
              id: 'c1', kind: 'SCAN', state: 'REVERSED', points: 3_000, decidedById: 'admin1', reviewReason: internal, voidReason: internal,
              creditedAt: null, holdUntil: null, createdAt: now,
              externalOrder: { channel: 'shopee', trackingCode: 'SPXVN0123456789', status: 'OPEN', deliveredAt: null, phone: null, phoneMask: '******11' },
            },
          ]
        : [],
    );
    (tx.externalClaimAttempt.findMany as jest.Mock).mockResolvedValue([]);
    tx.externalOrder.findMany.mockResolvedValue([]);
    const res = await svc.listMine('u1', 1, 10, 'SCAN', now);
    expect(res.data).toHaveLength(1);
    expect(JSON.stringify(res)).not.toContain('NỘI BỘ');
    expect(JSON.stringify(res)).not.toContain('0900000000');
    expect(JSON.stringify(res)).not.toContain('reviewReason');
    expect(JSON.stringify(res)).not.toContain('voidReason');
  });
  it('trang 2 hay danh sách PHONE: không đọc needsPhone', async () => {
    const { svc, tx } = build({ config: flagOn });
    const res = await svc.listMine('u1', 2, 10, 'SCAN');
    expect(res.needsPhone).toEqual([]);
    expect(tx.externalClaimAttempt.findMany).not.toHaveBeenCalled();
  });
});

describe('submitGuest (r49): khách không đăng nhập gửi mã kèm SĐT', () => {
  it('SĐT gõ khớp đơn, chưa có thành viên: claim không chủ mang SĐT, lần thử ghi theo SĐT gõ, báo Zalo theo SĐT (không tin trong app)', async () => {
    const { svc, tx, attemptCreate, notifications } = build({ config: flagOn, order: order() });
    const res = await svc.submitGuest({ code: 'SPXVN0123456789', phone: '+84 912 345 678' });
    expect(res).toMatchObject({ status: 'CLAIMED', claimId: 'c1' });
    expect(tx.externalPointsClaim.createManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({ data: [expect.objectContaining({ userId: null, orderPhone: '0912345678', kind: 'SCAN', state: 'PENDING' })] }),
    );
    expect(attemptCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 'guest:0912345678', result: 'MATCHED' }) });
    expect(notifications.forwardPointsByPhone).toHaveBeenCalledWith('0912345678', 'EXTERNAL_POINTS_PENDING', expect.any(Object), expect.any(Object));
    expect(notifications.notify).not.toHaveBeenCalled();
  });
  it('có thành viên đã xác minh SĐT: claim gắn vào họ, báo trong app', async () => {
    const { svc, tx, notifications } = build({ config: flagOn, order: order(), guestOwner: 'm1' });
    await svc.submitGuest({ code: 'SPXVN0123456789', phone: '0912345678' });
    expect(tx.externalPointsClaim.createManyAndReturn).toHaveBeenCalledWith(expect.objectContaining({ data: [expect.objectContaining({ userId: 'm1', orderPhone: '0912345678' })] }));
    expect(notifications.notify).toHaveBeenCalledWith('m1', 'EXTERNAL_POINTS_PENDING', expect.any(Object), expect.any(Object));
    expect(notifications.forwardPointsByPhone).not.toHaveBeenCalled();
  });
  it('đổi SĐT liên tục để dò 4 số cuối: quá trần lượt dò của cả đơn thì bị khoá, không tạo claim', async () => {
    const { svc, tx } = build({ config: flagOn, order: order() });
    tx.externalClaimAttempt.count.mockResolvedValue(12);
    expect(await codeOf(svc.submitGuest({ code: 'SPXVN0123456789', phone: '0987654321' }))).toBe('PHONE_CONFIRM_LOCKED');
    expect(tx.externalPointsClaim.createManyAndReturn).not.toHaveBeenCalled();
  });
  it('R61 A5: mã đã quá trần lượt dò nhưng SĐT gõ trùng đúng SĐT đầy đủ trên đơn: vẫn tạo claim (người nhận thật không bị khoá oan)', async () => {
    const { svc, tx } = build({ config: flagOn, order: order({ phone: '0912345678', phoneMask: null }) });
    probeCap(tx);
    const res = await svc.submitGuest({ code: 'SPXVN0123456789', phone: '0912345678' });
    expect(res).toMatchObject({ status: 'CLAIMED' });
    expect(tx.externalPointsClaim.createManyAndReturn).toHaveBeenCalled();
  });
  it('R61 A5: quá trần, đơn có SĐT đầy đủ nhưng SĐT gõ khác: vẫn khoá', async () => {
    const { svc, tx } = build({ config: flagOn, order: order({ phone: '0912345678', phoneMask: null }) });
    probeCap(tx);
    expect(await codeOf(svc.submitGuest({ code: 'SPXVN0123456789', phone: '0987654321' }))).toBe('PHONE_CONFIRM_LOCKED');
    expect(tx.externalPointsClaim.createManyAndReturn).not.toHaveBeenCalled();
  });
  it('R61 A5: quá trần, đơn che số (khớp theo vài số nhìn thấy): SĐT gõ khớp mẫu vẫn khoá (trần chống dò giữ nguyên)', async () => {
    const { svc, tx } = build({ config: flagOn, order: order() });
    probeCap(tx);
    expect(await codeOf(svc.submitGuest({ code: 'SPXVN0123456789', phone: '0912345678' }))).toBe('PHONE_CONFIRM_LOCKED');
    expect(tx.externalPointsClaim.createManyAndReturn).not.toHaveBeenCalled();
  });
  it('R61 A5: quá trần, mã chưa có đơn: khoá như cũ', async () => {
    const { svc, tx } = build({ config: flagOn, order: null });
    probeCap(tx);
    expect(await codeOf(svc.submitGuest({ code: 'SPXVN0123456789', phone: '0912345678' }))).toBe('PHONE_CONFIRM_LOCKED');
  });
  it('SĐT gõ trùng SĐT tài khoản nhân viên/admin: quét thử, không tạo claim, không khoá mã', async () => {
    const { svc, tx, notifications, attemptCreate } = build({ config: flagOn, order: order(), guestStaff: true });
    const res = await svc.submitGuest({ code: 'SPXVN0123456789', phone: '0912345678' });
    expect(res).toMatchObject({ status: 'REVIEW', claimId: null, points: null });
    expect(attemptCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 'guest:0912345678', result: 'STAFF_TEST' }) });
    expect(tx.externalPointsClaim.createManyAndReturn).not.toHaveBeenCalled();
    expect(notifications.forwardPointsByPhone).not.toHaveBeenCalled();
  });
  it('R61 A4: lượt vãng lai mang SĐT nhân viên không lộ chữ "quét thử"; trả y như lượt tranh chấp (đơn vào hàng kiểm tra)', async () => {
    const staff = build({ config: flagOn, order: order(), guestStaff: true });
    const res = await staff.svc.submitGuest({ code: 'SPXVN0123456789', phone: '0912345678' });
    expect(res).not.toHaveProperty('test');
    expect(JSON.stringify(res)).not.toMatch(/thử|nhân viên Tubu Tree kiểm tra trước khi tích điểm\. Bạn không cần/);
    expect(res.message).toContain('Đơn này cần nhân viên kiểm tra trước khi tích điểm');
    expect(res).toMatchObject({ status: 'REVIEW', channel: 'shopee', claimId: null, points: null, expectedCreditAt: null });
  });
  it('R61 A4: khách đăng nhập là nhân viên vẫn thấy chữ quét thử', async () => {
    const { svc } = build({ config: flagOn, order: order(), user: { id: 'u1', phone: '0912345678', phoneVerifiedAt: NOW, zaloId: 'z1', isBlocked: false, role: 'STAFF' } });
    const res = await svc.submit('u1', 'SPXVN0123456789');
    expect(res).toMatchObject({ test: true });
    expect(res.message).toContain('quét thử');
  });
  it('SĐT gõ khác SĐT trên đơn: phải nhập 4 số cuối, chưa tạo claim', async () => {
    const { svc, tx } = build({ config: flagOn, order: order() });
    expect(await codeOf(svc.submitGuest({ code: 'SPXVN0123456789', phone: '0987654321' }))).toBe('PHONE_CONFIRM_REQUIRED');
    expect(tx.externalPointsClaim.createManyAndReturn).not.toHaveBeenCalled();
  });
  it('đơn sàn không có SĐT để đối chiếu: khách vãng lai không qua được (cần đăng nhập)', async () => {
    const { svc, tx } = build({ config: flagOn, order: order({ phoneMask: null, phoneLast3: null }) });
    expect(await codeOf(svc.submitGuest({ code: 'SPXVN0123456789', phone: '0912345678' }))).toBe('PHONE_CONFIRM_REQUIRED');
    expect(tx.externalPointsClaim.createManyAndReturn).not.toHaveBeenCalled();
  });
  it('mã không có thật trả y như đơn lệch SĐT: hỏi 4 số cuối, nhập rồi vẫn "chưa khớp", không lộ sàn hay số lượt còn lại', async () => {
    const real = build({ config: flagOn, order: order() });
    const fake = build({ config: flagOn, order: null });
    const body = async (b: typeof real) => {
      const e = (await b.svc.submitGuest({ code: 'SPXVN0123456789', phone: '0987654321' }).catch((x: unknown) => x)) as { getResponse: () => Record<string, unknown> };
      return e.getResponse();
    };
    expect(await body(fake)).toEqual(await body(real));
    expect(await body(fake)).toMatchObject({ code: 'PHONE_CONFIRM_REQUIRED', channel: null });
    const withLast4 = (b: typeof real) => b.svc.submitGuest({ code: 'SPXVN0123456789', phone: '0987654321', recipientPhoneLast4: '0000' });
    expect(await codeOf(withLast4(fake))).toBe('PHONE_CONFIRM_WRONG');
    expect(await codeOf(withLast4(build({ config: flagOn, order: order() })))).toBe('PHONE_CONFIRM_WRONG');
  });
  it('R55/E4: đơn thật và mã giả cùng khuôn 10 số, không gợi ý số đuôi; nhập đủ 10 số (recipientPhone) rồi vẫn "chưa khớp"', async () => {
    const real = build({ config: flagOn, order: order() });
    const fake = build({ config: flagOn, order: null });
    const body = async (b: typeof real, extra: Record<string, unknown> = {}) => {
      const e = (await b.svc.submitGuest({ code: 'SPXVN0123456789', phone: '0987654321', ...extra }).catch((x: unknown) => x)) as { getResponse: () => Record<string, unknown> };
      return e.getResponse();
    };
    expect(await body(fake)).toEqual(await body(real));
    expect(await body(real)).toMatchObject({ code: 'PHONE_CONFIRM_REQUIRED', requiredDigits: 10, phoneHint: null, channel: null });
    const withFull = (b: typeof real) => b.svc.submitGuest({ code: 'SPXVN0123456789', phone: '0987654321', recipientPhone: '0900000000' });
    expect(await codeOf(withFull(fake))).toBe('PHONE_CONFIRM_WRONG');
    expect(await codeOf(withFull(build({ config: flagOn, order: order() })))).toBe('PHONE_CONFIRM_WRONG');
  });
  it('hạn mức chung tra Pancake cho khách vãng lai: hết thì không gọi Pancake nữa nhưng vẫn trả lời như thường', async () => {
    const { svc, tx, lookup } = build({ config: flagOn, order: null });
    (tx.externalClaimAttempt.count as jest.Mock).mockResolvedValue(120);
    await svc.submitGuest({ code: 'SPXVN0123456789', phone: '0912345678' }).catch(() => undefined);
    expect(lookup.lookupAndIngest).not.toHaveBeenCalled();
  });
  it('SĐT sai định dạng: 400 trước khi đụng DB; mã sai: INVALID_CODE; cờ tắt: DISABLED', async () => {
    const a = build({ config: flagOn, order: order() });
    await expect(a.svc.submitGuest({ code: 'SPXVN0123456789', phone: '12345' })).rejects.toMatchObject({ status: 400 });
    expect(a.tx.externalClaimAttempt.create).not.toHaveBeenCalled();
    expect(await codeOf(a.svc.submitGuest({ code: '!!', phone: '0912345678' }))).toBe('INVALID_CODE');
    expect(await codeOf(build({ order: order() }).svc.submitGuest({ code: 'SPXVN0123456789', phone: '0912345678' }))).toBe('DISABLED');
  });
});

describe('R52 (chủ chốt 12/12): nhập đủ 10 số SĐT người nhận, tranh chấp đơn Shopee', () => {
  const created = (tx: { externalPointsClaim: { createManyAndReturn: jest.Mock } }) =>
    (tx.externalPointsClaim.createManyAndReturn.mock.calls[0]?.[0] as { data: Record<string, unknown>[] } | undefined)?.data[0];
  const bodyOf = async (p: Promise<unknown>): Promise<Record<string, unknown>> => {
    try {
      await p;
      return {};
    } catch (e) {
      return (e as HttpException).getResponse() as Record<string, unknown>;
    }
  };
  // Đơn Shopee chỉ hiện 2 số cuối, lệch SĐT tài khoản 0912345678.
  const shopee2 = () => order({ phone: null, phoneMask: '********11', phoneLast3: null });

  it('SĐT lệch: lỗi PHONE_CONFIRM_REQUIRED đòi 10 số kèm gợi ý đã che (chỉ 2 số cuối), không lộ số đầy đủ', async () => {
    const { svc } = build({ config: flagOn, order: order({ phone: '0985550011', phoneMask: null, phoneLast3: '011' }) });
    const body = await bodyOf(svc.submit('u1', 'SPXVN0123456789'));
    expect(body).toMatchObject({ code: 'PHONE_CONFIRM_REQUIRED', requiredDigits: 10, phoneHint: '09•• ••• •11' });
    expect(JSON.stringify(body)).not.toContain('0985550011');
  });
  it('R61 E1: nhập đủ 10 số khớp đơn Shopee 2 số cuối: REVIEW "xác nhận yếu", không tự cộng', async () => {
    const { svc, tx } = build({ config: flagOn, order: shopee2() });
    expect(await svc.submit('u1', 'SPXVN0123456789', 'scan', null, '0977000011')).toMatchObject({ status: 'REVIEW' });
    expect(created(tx)).toMatchObject({ state: 'REVIEW', reviewReason: PHONE_CONFIRM_WEAK_FULL_REVIEW_REASON });
  });
  it('nhập đủ 10 số khớp đơn có số đầy đủ: PENDING tự cộng, sổ claim ghi đã xác nhận (nhập đủ 10 số)', async () => {
    const { svc, tx } = build({ config: flagOn, order: order({ phone: '0985550011', phoneMask: null, phoneLast3: '011' }) });
    expect(await svc.submit('u1', 'SPXVN0123456789', 'scan', null, '0985550011')).toMatchObject({ status: 'CLAIMED' });
    expect(created(tx)).toMatchObject({ state: 'PENDING', reviewReason: null });
    expect(tx.externalClaimEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'CLAIM_CREATED', note: `${PHONE_CONFIRMED_NOTE} (nhập đủ 10 số)` }) });
  });
  it('nhập sai lần 3: claim REVIEW chờ CSKH (không khoá trắng)', async () => {
    const { svc, tx } = build({ config: flagOn, order: shopee2() });
    const t = Date.now();
    tx.externalClaimAttempt.findMany.mockImplementation((async (a: { where: { result?: unknown } }) =>
      a.where.result === PHONE_CONFIRM_RESULTS.wrong ? [{ createdAt: new Date(t - 2 * 36e5) }, { createdAt: new Date(t - 36e5) }] : []) as never);
    expect(await svc.submit('u1', 'SPXVN0123456789', 'scan', null, '0977000022')).toMatchObject({ status: 'REVIEW' });
    expect(created(tx)).toMatchObject({ state: 'REVIEW', reviewReason: PHONE_CONFIRM_FAILED_REVIEW_REASON });
  });
  it('người thứ hai qua bước SĐT cho đơn Shopee đã có claim: không báo "đã có người tích", claim cũ vào REVIEW, ghi lượt CONTESTED', async () => {
    const { svc, tx, attemptCreate } = build({ config: flagOn, order: shopee2() });
    tx.externalPointsClaim.findUnique.mockResolvedValue({ id: 'c7', state: 'PENDING', claimedCode: 'SPXVN0123456789', decidedById: null, userId: 'u2', orderPhone: null, reviewReason: null });
    tx.externalPointsClaim.findUniqueOrThrow.mockResolvedValue({ state: 'PENDING', reviewReason: null, userId: 'u2' } as never);
    const res = await svc.submit('u1', 'SPXVN0123456789', 'scan', null, '0977000011');
    expect(res).toMatchObject({ status: 'REVIEW', claimId: null, points: null });
    expect(res.message).not.toMatch(/đã có người|đã được tích/i);
    expect(tx.externalPointsClaim.update).toHaveBeenCalledWith({ where: { id: 'c7' }, data: { reviewReason: CONTEST_REVIEW_REASON, state: 'REVIEW' } });
    expect(tx.externalClaimEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ claimId: 'c7', action: 'CONTESTED', fromState: 'PENDING', toState: 'REVIEW' }) });
    expect(attemptCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 'u1', result: CONTESTED_RESULT, externalOrderId: 'x1' }) });
    expect(tx.externalPointsClaim.createManyAndReturn).not.toHaveBeenCalled();
  });
  it('R68: SĐT tài khoản tự khớp đơn Shopee chỉ hiện 2 số cuối: claim REVIEW "khớp tự động nhưng chỉ 2 số", không tự cộng', async () => {
    const { svc, tx } = build({ config: flagOn, order: order({ phone: null, phoneMask: '********78', phoneLast3: null }) });
    expect(await svc.submit('u1', 'SPXVN0123456789')).toMatchObject({ status: 'REVIEW' });
    expect(created(tx)).toMatchObject({ state: 'REVIEW', reviewReason: PHONE_MATCH_WEAK_REVIEW_REASON });
  });
  it('R68: người thứ hai cũng khớp 2 số với đơn đã có claim REVIEW (khớp yếu): CONTEST, claim giữ REVIEW kèm lý do tranh chấp, không tạo claim thứ hai', async () => {
    const { svc, tx, attemptCreate } = build({ config: flagOn, order: order({ phone: null, phoneMask: '********78', phoneLast3: null }) });
    tx.externalPointsClaim.findUnique.mockResolvedValue({ id: 'c7', state: 'REVIEW', claimedCode: 'SPXVN0123456789', decidedById: null, userId: 'u2', orderPhone: null, reviewReason: PHONE_MATCH_WEAK_REVIEW_REASON });
    tx.externalPointsClaim.findUniqueOrThrow.mockResolvedValue({ state: 'REVIEW', reviewReason: PHONE_MATCH_WEAK_REVIEW_REASON, userId: 'u2' } as never);
    const res = await svc.submit('u1', 'SPXVN0123456789');
    expect(res).toMatchObject({ status: 'REVIEW', claimId: null, points: null });
    expect(tx.externalPointsClaim.update).toHaveBeenCalledWith({ where: { id: 'c7' }, data: { reviewReason: `${CONTEST_REVIEW_REASON}; ${PHONE_MATCH_WEAK_REVIEW_REASON}` } });
    expect(tx.externalClaimEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ claimId: 'c7', action: 'CONTESTED', fromState: 'REVIEW', toState: 'REVIEW' }) });
    expect(attemptCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 'u1', result: CONTESTED_RESULT, externalOrderId: 'x1' }) });
    expect(tx.externalPointsClaim.createManyAndReturn).not.toHaveBeenCalled();
  });
  it('claim đã cộng bị tranh chấp: giữ CREDITED, gắn lý do (vào mục Cần xử lý), không đổi trạng thái', async () => {
    const { svc, tx } = build({ config: flagOn, order: shopee2() });
    tx.externalPointsClaim.findUnique.mockResolvedValue({ id: 'c7', state: 'CREDITED', claimedCode: 'SPXVN0123456789', decidedById: null, userId: 'u2', orderPhone: null, reviewReason: null });
    tx.externalPointsClaim.findUniqueOrThrow.mockResolvedValue({ state: 'CREDITED', reviewReason: null, userId: 'u2' } as never);
    expect(await svc.submit('u1', 'SPXVN0123456789', 'scan', null, '0977000011')).toMatchObject({ status: 'REVIEW' });
    expect(tx.externalPointsClaim.update).toHaveBeenCalledWith({ where: { id: 'c7' }, data: { reviewReason: CONTEST_REVIEW_REASON } });
  });
  it('người thứ hai đã có lượt tranh chấp mở: không ghi thêm', async () => {
    const { svc, tx, attemptCreate } = build({ config: flagOn, order: shopee2() });
    tx.externalPointsClaim.findUnique.mockResolvedValue({ id: 'c7', state: 'REVIEW', claimedCode: 'X', decidedById: null, userId: 'u2', orderPhone: null, reviewReason: CONTEST_REVIEW_REASON });
    tx.externalPointsClaim.findUniqueOrThrow.mockResolvedValue({ state: 'REVIEW', reviewReason: CONTEST_REVIEW_REASON, userId: 'u2' } as never);
    tx.externalClaimAttempt.findFirst.mockImplementation((async (a: { where: { result?: unknown } }) => (a.where.result === CONTESTED_RESULT ? { id: 'a1' } : null)) as never);
    expect(await svc.submit('u1', 'SPXVN0123456789', 'scan', null, '0977000011')).toMatchObject({ status: 'REVIEW' });
    expect(attemptCreate).not.toHaveBeenCalledWith({ data: expect.objectContaining({ result: CONTESTED_RESULT }) });
    expect(tx.externalPointsClaim.update).not.toHaveBeenCalled();
  });
  it('đơn lộ đủ số (không tranh chấp được): người thứ hai vẫn ALREADY_CLAIMED', async () => {
    const { svc, tx } = build({ config: flagOn, order: order() });
    tx.externalPointsClaim.findUnique.mockResolvedValue({ id: 'c7', state: 'PENDING', claimedCode: 'X', decidedById: null, userId: 'u2', orderPhone: null, reviewReason: null });
    expect(await codeOf(svc.submit('u1', 'SPXVN0123456789'))).toBe('ALREADY_CLAIMED');
  });
});
