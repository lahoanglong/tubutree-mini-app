import { BadRequestException, HttpException } from '@nestjs/common';
import { CONTEST_REVIEW_REASON, CONTESTED_RESULT } from './external-claim.rules';

const reverseCreditedClaimTx = jest.fn();
const applyPointsDelta = jest.fn();
jest.mock('./external-claim-status', () => ({
  ...jest.requireActual('./external-claim-status'),
  lockOrderThenClaim: jest.fn(async () => true),
  reverseCreditedClaimTx: (...a: unknown[]) => reverseCreditedClaimTx(...a),
}));
jest.mock('../loyalty/points-ledger', () => ({
  ...jest.requireActual('../loyalty/points-ledger'),
  applyPointsDelta: (...a: unknown[]) => applyPointsDelta(...a),
}));

import { ExternalClaimsAdminService } from './external-claims-admin.service';

const NOW = new Date('2026-12-12T03:00:00.000Z');

function build(claim: Record<string, unknown>, attempt: Record<string, unknown> | null) {
  const attemptUpdate = jest.fn(async () => ({ count: 1 }));
  const attemptCreate = jest.fn(async () => ({}));
  const claimUpdate = jest.fn(async () => ({}));
  const eventCreate = jest.fn(async () => ({}));
  const userEventCreate = jest.fn(async () => ({}));
  const db = {
    userAdminEvent: { create: userEventCreate },
    $queryRaw: jest.fn(async () => []),
    $executeRaw: jest.fn(async () => 1),
    user: {
      findUnique: jest.fn(async (a: { where: { id: string } }) => ({ id: a.where.id, mergedIntoId: null, phone: null })),
      findFirst: jest.fn(async () => null as unknown),
    },
    externalClaimAttempt: { findUnique: jest.fn(async () => attempt), updateMany: attemptUpdate, create: attemptCreate },
    externalClaimEvent: { create: eventCreate, findFirst: jest.fn(async () => null as unknown) },
    externalPointsClaim: {
      findUnique: jest.fn(async () => ({ userId: claim.userId, externalOrderId: claim.externalOrderId, kind: 'SCAN' })),
      findUniqueOrThrow: jest.fn(async () => ({ ...claim, externalOrder: { pancakeOrderId: 'P1', trackingCode: 'SPXVN0123456789' } })),
      update: claimUpdate,
      aggregate: jest.fn(async () => ({ _sum: { points: 0 } })),
    },
  };
  const prisma = { ...db, $transaction: jest.fn(async (fn: (t: typeof db) => unknown) => fn(db)) };
  const config = { get: jest.fn(async (_k: string, d: unknown) => d) };
  const notifications = { notify: jest.fn(async () => undefined), forwardPointsByPhone: jest.fn(async () => undefined) };
  const svc = new ExternalClaimsAdminService(prisma as never, config as never, notifications as never, {} as never);
  const approve = jest.spyOn(svc, 'approve').mockResolvedValue({ id: 'c1', state: 'PENDING' } as never);
  return { svc, db, attemptUpdate, attemptCreate, claimUpdate, eventCreate, userEventCreate, notifications, approve };
}

const claim = (over: Record<string, unknown> = {}) => ({
  id: 'c1',
  userId: 'u-old',
  orderPhone: null,
  state: 'REVIEW',
  points: 2_000,
  reviewReason: CONTEST_REVIEW_REASON,
  claimedCode: 'SPXVN0123456789',
  externalOrderId: 'x1',
  createdAt: NOW,
  ...over,
});
const contest = (over: Record<string, unknown> = {}) => ({ id: 'a1', userId: 'u-new', code: 'SPXVN0123456789', result: CONTESTED_RESULT, resolvedAt: null, externalOrderId: 'x1', ...over });
const ADMIN = { id: 'admin1', role: 'ADMIN' };
const CSKH = { id: 'staff1', role: 'STAFF' };

const errOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (e) {
    return e as HttpException;
  }
};

beforeEach(() => {
  reverseCreditedClaimTx.mockReset();
  applyPointsDelta.mockReset();
});

describe('R52: ExternalClaimsAdminService.transfer (chuyển điểm sang người nhận đúng)', () => {
  it('claim chưa cộng: đổi người nhận, đóng lượt tranh chấp, người cũ thành lượt tranh chấp mới, ghi TRANSFER rồi duyệt', async () => {
    const b = build(claim(), contest());
    const res = await b.svc.transfer('c1', 'a1', CSKH, NOW);
    expect(res).toMatchObject({ id: 'c1', state: 'PENDING' });
    expect(b.attemptUpdate).toHaveBeenCalledWith({ where: { id: 'a1', result: CONTESTED_RESULT, resolvedAt: null }, data: expect.objectContaining({ result: 'CONTEST_TRANSFERRED', resolvedById: 'staff1' }) });
    expect(b.attemptCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 'u-old', result: CONTESTED_RESULT, externalOrderId: 'x1' }) });
    expect(b.claimUpdate).toHaveBeenCalledWith({ where: { id: 'c1' }, data: expect.objectContaining({ state: 'REVIEW', userId: 'u-new', decidedById: null }) });
    expect(b.eventCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ claimId: 'c1', action: 'TRANSFER', userIdBefore: 'u-old', userIdAfter: 'u-new', actorId: 'staff1' }) });
    expect(b.approve).toHaveBeenCalledWith('c1', 'staff1', NOW, undefined, expect.anything());
    expect(b.notifications.notify).toHaveBeenCalledWith('u-old', 'EXTERNAL_POINTS_VOIDED', expect.anything(), expect.anything());
    expect(applyPointsDelta).not.toHaveBeenCalled();
  });
  it('duyệt sau chuyển bị chặn (trần tháng, tự duyệt...): vẫn chuyển, claim ở REVIEW kèm lý do', async () => {
    const b = build(claim(), contest());
    b.approve.mockRejectedValue(new BadRequestException('Vượt trần điểm tháng'));
    expect(await b.svc.transfer('c1', 'a1', CSKH, NOW)).toMatchObject({ state: 'REVIEW', message: expect.stringContaining('Vượt trần điểm tháng') });
  });
  it('claim đã cộng: CSKH không chuyển được (chỉ ADMIN), không thu hồi gì', async () => {
    const b = build(claim({ state: 'CREDITED' }), contest());
    const e = await errOf(b.svc.transfer('c1', 'a1', CSKH, NOW));
    expect(e?.getStatus()).toBe(403);
    expect(reverseCreditedClaimTx).not.toHaveBeenCalled();
  });
  it('claim đã cộng + ADMIN: thu hồi điểm người trước, cộng đủ điểm người mới với lý do riêng, có nhật ký và tin báo hai bên', async () => {
    const b = build(claim({ state: 'CREDITED' }), contest());
    reverseCreditedClaimTx.mockResolvedValue({ claimId: 'c1', reversedPoints: 2_000 });
    applyPointsDelta.mockResolvedValue({ applied: true, entryId: 'pt9' });
    const res = await b.svc.transfer('c1', 'a1', ADMIN, NOW);
    expect(res).toMatchObject({ state: 'CREDITED', reversedPoints: 2_000 });
    expect(res.lossPoints).toBeUndefined();
    expect(b.userEventCreate).not.toHaveBeenCalled();
    expect(b.eventCreate).not.toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'TRANSFER_LOSS' }) });
    expect(reverseCreditedClaimTx).toHaveBeenCalledWith(expect.anything(), 'c1', expect.objectContaining({ actorId: 'admin1' }));
    expect(applyPointsDelta).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ userId: 'u-new', delta: 2_000, lot: 'MARKETPLACE', reason: 'MARKETPLACE_ORDER:P1:chuyen-a1', refType: 'EXTERNAL_ORDER', refId: 'c1' }),
    );
    expect(b.claimUpdate).toHaveBeenCalledWith({ where: { id: 'c1' }, data: expect.objectContaining({ state: 'CREDITED', userId: 'u-new', pointsTxId: 'pt9', reviewReason: null }) });
    expect(b.eventCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'TRANSFER', fromState: 'CREDITED', toState: 'CREDITED' }) });
    expect(b.notifications.notify).toHaveBeenCalledWith('u-old', 'EXTERNAL_POINTS_VOIDED', expect.anything(), expect.anything());
    expect(b.notifications.notify).toHaveBeenCalledWith('u-new', 'EXTERNAL_POINTS_CREDITED', expect.anything(), expect.anything());
  });
  it('người nhận còn 500 điểm trong trần tháng: cộng, ghi claim, nhật ký và báo đúng 500', async () => {
    const b = build(claim({ state: 'CREDITED' }), contest());
    b.db.externalPointsClaim.aggregate.mockResolvedValue({ _sum: { points: 199_500 } });
    reverseCreditedClaimTx.mockResolvedValue({ claimId: 'c1', reversedPoints: 2_000 });
    applyPointsDelta.mockResolvedValue({ applied: true, entryId: 'pt9' });
    const res = await b.svc.transfer('c1', 'a1', ADMIN, NOW);
    expect(res.lossPoints).toBeUndefined();
    expect(res.message).toContain('Đã chuyển 500 điểm');
    expect(applyPointsDelta).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ userId: 'u-new', delta: 500 }));
    expect(b.claimUpdate).toHaveBeenCalledWith({ where: { id: 'c1' }, data: expect.objectContaining({ state: 'CREDITED', points: 500 }) });
    expect(b.eventCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'TRANSFER', note: expect.stringContaining('Chốt theo trần tháng: 500 thay vì 2000 điểm') }) });
    expect(b.notifications.notify).toHaveBeenCalledWith('u-new', 'EXTERNAL_POINTS_CREDITED', expect.objectContaining({ points: '500' }), expect.anything());
  });
  it('người nhận đã hết trần tháng: 409 MONTHLY_CAP, không thu hồi, không cộng', async () => {
    const b = build(claim({ state: 'CREDITED' }), contest());
    b.db.externalPointsClaim.aggregate.mockResolvedValue({ _sum: { points: 200_000 } });
    const e = await errOf(b.svc.transfer('c1', 'a1', ADMIN, NOW));
    expect(e?.getStatus()).toBe(409);
    expect(e?.getResponse()).toMatchObject({ code: 'MONTHLY_CAP' });
    expect(reverseCreditedClaimTx).not.toHaveBeenCalled();
    expect(applyPointsDelta).not.toHaveBeenCalled();
  });
  it('lượt vãng lai của SĐT đã có tài khoản: đếm trần theo tài khoản đó, chỉ cộng phần còn lại', async () => {
    const b = build(claim({ state: 'CREDITED' }), contest({ userId: 'guest:0900000011' }));
    b.db.user.findFirst.mockResolvedValue({ id: 'u-g' });
    b.db.externalPointsClaim.aggregate.mockResolvedValue({ _sum: { points: 199_500 } });
    reverseCreditedClaimTx.mockResolvedValue({ claimId: 'c1', reversedPoints: 2_000 });
    applyPointsDelta.mockResolvedValue({ applied: true, entryId: 'pt9' });
    await b.svc.transfer('c1', 'a1', ADMIN, NOW);
    expect(JSON.stringify(b.db.externalPointsClaim.aggregate.mock.calls)).toContain('"userId":"u-g"');
    expect(applyPointsDelta).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ userId: 'u-g', delta: 500 }));
    expect(b.claimUpdate).toHaveBeenCalledWith({ where: { id: 'c1' }, data: expect.objectContaining({ userId: 'u-g', points: 500 }) });
  });
  it('người giữ và người nhận đã gộp thành một tài khoản: điểm đã cộng không bị cắt', async () => {
    const b = build(claim({ state: 'CREDITED', userId: 'u-new' }), contest());
    b.db.externalPointsClaim.aggregate.mockResolvedValue({ _sum: { points: 200_000 } });
    reverseCreditedClaimTx.mockResolvedValue({ claimId: 'c1', reversedPoints: 2_000 });
    applyPointsDelta.mockResolvedValue({ applied: true, entryId: 'pt9' });
    await b.svc.transfer('c1', 'a1', ADMIN, NOW);
    expect(applyPointsDelta).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ delta: 2_000 }));
  });
  it('R61 E2: người trước đã dùng bớt điểm, chưa xác nhận: 409 TRANSFER_LOSS_CONFIRM kèm số thất thoát, không cộng người mới', async () => {
    const b = build(claim({ state: 'CREDITED' }), contest());
    reverseCreditedClaimTx.mockResolvedValue({ claimId: 'c1', reversedPoints: 1_500 });
    const e = await errOf(b.svc.transfer('c1', 'a1', ADMIN, NOW));
    expect(e?.getStatus()).toBe(409);
    expect(e?.getResponse()).toMatchObject({ code: 'TRANSFER_LOSS_CONFIRM', lossPoints: 500, reversedPoints: 1_500, points: 2_000 });
    expect(applyPointsDelta).not.toHaveBeenCalled();
    expect(b.claimUpdate).not.toHaveBeenCalled();
    expect(b.userEventCreate).not.toHaveBeenCalled();
    expect(b.notifications.notify).not.toHaveBeenCalled();
  });
  it('R61 E2: ADMIN xác nhận lần hai: chuyển, ghi TRANSFER_LOSS ở claim, đánh dấu POINTS_TRANSFER_LOSS ở tài khoản người trước', async () => {
    const b = build(claim({ state: 'CREDITED' }), contest());
    reverseCreditedClaimTx.mockResolvedValue({ claimId: 'c1', reversedPoints: 1_500 });
    applyPointsDelta.mockResolvedValue({ applied: true, entryId: 'pt9' });
    const res = await b.svc.transfer('c1', 'a1', ADMIN, NOW, { confirmLoss: true });
    expect(res).toMatchObject({ state: 'CREDITED', reversedPoints: 1_500, lossPoints: 500, message: expect.stringContaining('Thất thoát 500 điểm') });
    expect(applyPointsDelta).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ userId: 'u-new', delta: 2_000 }));
    expect(b.eventCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ claimId: 'c1', action: 'TRANSFER_LOSS', actorId: 'admin1', userIdBefore: 'u-old', note: expect.stringContaining('500') }) });
    expect(b.userEventCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 'u-old', kind: 'POINTS_TRANSFER_LOSS', fromValue: '2000', toValue: '1500', actorId: 'admin1' }),
    });
    const reason = (b.userEventCreate.mock.calls[0] as unknown as [{ data: { reason: string } }])[0].data.reason;
    expect(reason).not.toContain('SPXVN0123456789');
  });
  it('người trước đã dùng 1.000, người nhận chỉ còn 1.500 trong trần: thất thoát 500, không phải 1.000', async () => {
    const b = build(claim({ state: 'CREDITED' }), contest());
    b.db.externalPointsClaim.aggregate.mockResolvedValue({ _sum: { points: 198_500 } });
    reverseCreditedClaimTx.mockResolvedValue({ claimId: 'c1', reversedPoints: 1_000 });
    applyPointsDelta.mockResolvedValue({ applied: true, entryId: 'pt9' });
    const e = await errOf(b.svc.transfer('c1', 'a1', ADMIN, NOW));
    expect(e?.getResponse()).toMatchObject({ code: 'TRANSFER_LOSS_CONFIRM', lossPoints: 500, reversedPoints: 1_000, points: 2_000 });
    expect(e?.message).toContain('Người trước đã dùng 1.000 điểm');
    expect(e?.message).toContain('Tubu Tree mất 500 điểm');
    const res = await b.svc.transfer('c1', 'a1', ADMIN, NOW, { confirmLoss: true });
    expect(res).toMatchObject({ lossPoints: 500, message: expect.stringContaining('Thất thoát 500 điểm') });
    expect(b.eventCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'TRANSFER_LOSS', note: expect.stringContaining('Thất thoát 500 điểm') }) });
    expect(b.userEventCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 'u-old', fromValue: '2000', toValue: '1000', reason: expect.stringContaining('đã dùng 1000 điểm không thu hồi được') }),
    });
  });
  it('phần thu hồi đủ bù phần cộng cho người nhận bị cắt trần: không thất thoát, không đòi xác nhận, vẫn đánh dấu người trước', async () => {
    const b = build(claim({ state: 'CREDITED' }), contest());
    b.db.externalPointsClaim.aggregate.mockResolvedValue({ _sum: { points: 199_500 } });
    reverseCreditedClaimTx.mockResolvedValue({ claimId: 'c1', reversedPoints: 1_500 });
    applyPointsDelta.mockResolvedValue({ applied: true, entryId: 'pt9' });
    const res = await b.svc.transfer('c1', 'a1', ADMIN, NOW);
    expect(res).toMatchObject({ state: 'CREDITED', reversedPoints: 1_500 });
    expect(res.lossPoints).toBeUndefined();
    expect(res.message).not.toContain('Thất thoát');
    expect(res.message).toContain('Đã đánh dấu tài khoản người trước');
    expect(b.eventCreate).not.toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'TRANSFER_LOSS' }) });
    expect(b.userEventCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 'u-old', kind: 'POINTS_TRANSFER_LOSS', fromValue: '2000', toValue: '1500' }) });
  });
  it('claim đã cộng: người mới là khách chưa có tài khoản thì từ chối (không cộng điểm vào hư không)', async () => {
    const b = build(claim({ state: 'CREDITED' }), contest({ userId: 'guest:0977000011' }));
    const e = await errOf(b.svc.transfer('c1', 'a1', ADMIN, NOW));
    expect(e?.getStatus()).toBe(400);
    expect(reverseCreditedClaimTx).not.toHaveBeenCalled();
  });
  it('lượt đã xử lý hoặc không phải lượt tranh chấp: 409', async () => {
    for (const a of [contest({ resolvedAt: NOW }), contest({ result: 'UNMATCHED' }), null]) {
      const e = await errOf(build(claim(), a).svc.transfer('c1', 'a1', CSKH, NOW));
      expect(e?.getStatus()).toBe(409);
    }
  });
  it('lượt tranh chấp của đơn khác: 404', async () => {
    const e = await errOf(build(claim(), contest({ externalOrderId: 'x2' })).svc.transfer('c1', 'a1', CSKH, NOW));
    expect(e?.getStatus()).toBe(404);
  });
  it('nhân viên không chuyển claim sang chính mình', async () => {
    const e = await errOf(build(claim(), contest({ userId: 'staff1' })).svc.transfer('c1', 'a1', CSKH, NOW));
    expect(e?.getStatus()).toBe(403);
  });
});

describe('R52: ExternalClaimsAdminService.dismissContest', () => {
  it('đóng lượt tranh chấp, không đụng claim', async () => {
    const b = build(claim(), contest());
    expect(await b.svc.dismissContest('a1', 'staff1', NOW)).toEqual({ id: 'a1' });
    expect(b.attemptUpdate).toHaveBeenCalledWith({ where: { id: 'a1', result: CONTESTED_RESULT, resolvedAt: null }, data: expect.objectContaining({ result: 'CONTEST_DISMISSED' }) });
    expect(b.claimUpdate).not.toHaveBeenCalled();
  });
  it('đã xử lý: 409', async () => {
    const b = build(claim(), contest());
    b.attemptUpdate.mockResolvedValue({ count: 0 });
    expect((await errOf(b.svc.dismissContest('a1', 'staff1', NOW)))?.getStatus()).toBe(409);
  });
  it('R61 E5: lượt vãng lai mang SĐT của chính nhân viên (mọi cách ghi số): 403, không đóng lượt', async () => {
    for (const staffPhone of ['0912345678', '+84912345678']) {
      const b = build(claim(), contest({ userId: 'guest:0912345678' }));
      (b.db.user.findUnique as jest.Mock).mockImplementation(async (a: { where: { id: string } }) => ({ id: a.where.id, mergedIntoId: null, phone: staffPhone }));
      expect((await errOf(b.svc.dismissContest('a1', 'staff1', NOW)))?.getStatus()).toBe(403);
      expect(b.attemptUpdate).not.toHaveBeenCalled();
    }
  });
  it('R61 E5: lượt vãng lai của SĐT khác: nhân viên đóng được', async () => {
    const b = build(claim(), contest({ userId: 'guest:0987654321' }));
    (b.db.user.findUnique as jest.Mock).mockImplementation(async (a: { where: { id: string } }) => ({ id: a.where.id, mergedIntoId: null, phone: '0912345678' }));
    expect(await b.svc.dismissContest('a1', 'staff1', NOW)).toEqual({ id: 'a1' });
  });
  it('lượt của chính tài khoản nhân viên: 403', async () => {
    const b = build(claim(), contest({ userId: 'staff1' }));
    expect((await errOf(b.svc.dismissContest('a1', 'staff1', NOW)))?.getStatus()).toBe(403);
  });
});
