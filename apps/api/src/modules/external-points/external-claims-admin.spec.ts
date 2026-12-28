import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { hmacPhone } from '../../common/crypto/phone-hmac';
import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { STAFF_PERMISSIONS_KEY } from '../../common/staff-permissions';
import {
  AttachAttemptDto,
  ClaimReasonDto,
  ExternalClaimListQueryDto,
  ExternalClaimsAdminController,
} from './external-claims-admin.controller';
import { ExternalClaimsController, SubmitExternalClaimDto } from './external-claims.controller';
import { displayOrderPhoneMask, ExternalClaimsAdminService, publicSubjectId } from './external-claims-admin.service';
import { closedCreditedWhere, isWeakConfirmReview, partialRefundWhere, weakConfirmReviewWhere } from './external-points-attention';
import { PHONE_CONFIRM_WEAK_FULL_REVIEW_REASON, PHONE_CONFIRM_WEAK_MARK, PHONE_CONFIRM_WEAK_REVIEW_REASON, PHONE_MISMATCH_REVIEW_REASON } from './external-claim.rules';

const proto = ExternalClaimsAdminController.prototype as unknown as Record<string, object>;
const perms = (handler: string): string[] =>
  (Reflect.getMetadata(STAFF_PERMISSIONS_KEY, proto[handler]!) as string[] | undefined) ??
  (Reflect.getMetadata(STAFF_PERMISSIONS_KEY, ExternalClaimsAdminController) as string[]);

describe('ExternalClaimsAdminController: phân quyền', () => {
  it('lớp chỉ ADMIN, mặc định nhóm CSKH', () => {
    expect(Reflect.getMetadata(ROLES_KEY, ExternalClaimsAdminController)).toEqual(['ADMIN']);
    expect(Reflect.getMetadata(PATH_METADATA, ExternalClaimsAdminController)).toBe('admin/external-claims');
    expect(Reflect.getMetadata(STAFF_PERMISSIONS_KEY, ExternalClaimsAdminController)).toEqual(['CSKH']);
  });
  it('KE_TOAN chỉ đọc: có ở mọi GET và không có ở bất kỳ POST nào', () => {
    for (const name of Object.getOwnPropertyNames(ExternalClaimsAdminController.prototype).filter((n) => n !== 'constructor')) {
      const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, proto[name]!) as number];
      expect({ name, hasKeToan: perms(name).includes('KE_TOAN') }).toEqual({ name, hasKeToan: method === 'GET' });
    }
  });
  it('CSKH duyệt, huỷ, huỷ và mở lại mã, gắn và từ chối lần gửi mã', () => {
    for (const name of ['approve', 'void', 'voidAndReopen', 'attach', 'rejectAttempt']) expect(perms(name)).toEqual(['CSKH']);
  });
  it('chỉ ADMIN đảo điểm đã cộng: @AllowStaff() rỗng ở handler ghi đè nhóm CSKH của lớp', () => {
    expect(perms('reverse')).toEqual([]);
    expect(perms('keepPoints')).toEqual([]);
  });
});

describe('DTO', () => {
  it('lý do huỷ bắt buộc, không rỗng, tối đa 300', () => {
    expect(validateSync(plainToInstance(ClaimReasonDto, { reason: ' khách nhập nhầm ' }))).toHaveLength(0);
    expect(validateSync(plainToInstance(ClaimReasonDto, {})).length).toBeGreaterThan(0);
    expect(validateSync(plainToInstance(ClaimReasonDto, { reason: '   ' })).length).toBeGreaterThan(0);
    expect(validateSync(plainToInstance(ClaimReasonDto, { reason: 'x'.repeat(301) })).length).toBeGreaterThan(0);
  });
  it('gắn lần gửi mã cần pancakeOrderId', () => {
    expect(validateSync(plainToInstance(AttachAttemptDto, { pancakeOrderId: '910001' }))).toHaveLength(0);
    expect(validateSync(plainToInstance(AttachAttemptDto, {})).length).toBeGreaterThan(0);
  });
  it('bộ lọc danh sách từ chối trạng thái lạ', () => {
    expect(validateSync(plainToInstance(ExternalClaimListQueryDto, { state: 'REVIEW', q: 'SPX', page: '2' }))).toHaveLength(0);
    expect(validateSync(plainToInstance(ExternalClaimListQueryDto, { state: 'PAID' })).length).toBeGreaterThan(0);
  });
  it('lọc việc cần chú ý nhận thêm partial_refund và weak_confirm (W68), từ chối giá trị lạ', () => {
    for (const attention of ['closed_credited', 'stale', 'partial_refund', 'weak_confirm']) {
      expect(validateSync(plainToInstance(ExternalClaimListQueryDto, { attention }))).toHaveLength(0);
    }
    expect(validateSync(plainToInstance(ExternalClaimListQueryDto, { attention: 'all' })).length).toBeGreaterThan(0);
  });
  it('mã khách gửi: bắt buộc, cắt khoảng trắng, tối đa 100 ký tự', () => {
    expect(validateSync(plainToInstance(SubmitExternalClaimDto, { code: ' spx123456789 ' }))).toHaveLength(0);
    expect(validateSync(plainToInstance(SubmitExternalClaimDto, {})).length).toBeGreaterThan(0);
    expect(validateSync(plainToInstance(SubmitExternalClaimDto, { code: 'x'.repeat(101) })).length).toBeGreaterThan(0);
  });
});

describe('ExternalClaimsController (khách)', () => {
  it('đường dẫn me/external-points, không có @Roles ở lớp (mọi người dùng đã đăng nhập)', () => {
    expect(Reflect.getMetadata(PATH_METADATA, ExternalClaimsController)).toBe('me/external-points');
    expect(Reflect.getMetadata(ROLES_KEY, ExternalClaimsController)).toBeUndefined();
  });
});

describe('ExternalClaimsAdminService.list: lọc việc cần chú ý khớp điều kiện đếm của thẻ Hôm nay', () => {
  const mk = () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);
    const prisma = { externalPointsClaim: { findMany, count }, user: { findMany: jest.fn().mockResolvedValue([]) }, order: { groupBy: jest.fn().mockResolvedValue([]) } };
    const config = { get: jest.fn().mockResolvedValue(undefined), getMany: jest.fn().mockResolvedValue({}) };
    const svc = new ExternalClaimsAdminService(prisma as never, config as never, {} as never, {} as never);
    return { svc, findMany, count };
  };

  it('partial_refund = claim đã cộng mà đơn hoàn một phần (cờ reviewReason), cùng where với bộ đếm', async () => {
    const { svc, findMany, count } = mk();
    await svc.list({ page: 1, limit: 20, attention: 'partial_refund' });
    expect(findMany.mock.calls[0][0].where).toEqual({ AND: [partialRefundWhere] });
    expect(count).toHaveBeenCalledWith({ where: { AND: [partialRefundWhere] } });
    expect(partialRefundWhere).toMatchObject({ state: 'CREDITED', reviewReason: { not: null } });
  });

  it('closed_credited vẫn dùng where đã đóng', async () => {
    const { svc, findMany } = mk();
    await svc.list({ page: 1, limit: 20, attention: 'closed_credited' });
    expect(findMany.mock.calls[0][0].where).toEqual({ AND: [closedCreditedWhere] });
  });

  it('weak_confirm (W68) = claim đang REVIEW có câu lý do "xác nhận yếu" của luật W66, kể cả khi ghép với lý do khác', async () => {
    const { svc, findMany, count } = mk();
    await svc.list({ page: 1, limit: 20, attention: 'weak_confirm' });
    expect(findMany.mock.calls[0][0].where).toEqual({ AND: [weakConfirmReviewWhere] });
    expect(count).toHaveBeenCalledWith({ where: { AND: [weakConfirmReviewWhere] } });
    expect(weakConfirmReviewWhere).toEqual({ state: 'REVIEW', reviewReason: { contains: PHONE_CONFIRM_WEAK_MARK } });
  });
});

describe('isWeakConfirmReview: cùng điều kiện với weakConfirmReviewWhere', () => {
  it.each([
    ['REVIEW', PHONE_CONFIRM_WEAK_REVIEW_REASON, true],
    ['REVIEW', `${PHONE_CONFIRM_WEAK_REVIEW_REASON}; Giá trị đơn vượt ngưỡng tự duyệt`, true],
    ['REVIEW', PHONE_CONFIRM_WEAK_FULL_REVIEW_REASON, true],
    ['REVIEW', PHONE_MISMATCH_REVIEW_REASON, false],
    ['REVIEW', null, false],
    // Đã duyệt (PENDING) hay đã huỷ thì không còn là hàng chờ của CSKH, dù lý do còn lưu.
    ['PENDING', PHONE_CONFIRM_WEAK_REVIEW_REASON, false],
    ['VOIDED', PHONE_CONFIRM_WEAK_REVIEW_REASON, false],
  ] as const)('%s + %p → %p', (state, reviewReason, expected) => {
    expect(isWeakConfirmReview({ state, reviewReason })).toBe(expected);
  });
});

describe('ExternalClaimsAdminService.list: chỉ đọc cột màn hình cần (L3-20)', () => {
  const claimRow = {
    id: 'c1', externalOrderId: 'o1', userId: null, kind: 'SCAN', state: 'REVIEW', points: 10, holdUntil: null, reviewReason: null, voidReason: null,
    decidedById: null, creditedAt: null, createdAt: new Date('2026-11-01T00:00:00Z'),
    externalOrder: { id: 'o1', pancakeOrderId: 'P1', channel: 'shopee', source: 'MARKETPLACE', trackingCode: 'SPX123456', phone: null, goodsValue: 100000, status: 'OPEN', deliveredAt: null },
  };
  const mk = () => {
    const findMany = jest.fn().mockResolvedValue([claimRow]);
    const findUnique = jest.fn().mockResolvedValue(claimRow);
    const prisma = {
      externalPointsClaim: { findMany, count: jest.fn().mockResolvedValue(1), findUnique, groupBy: jest.fn().mockResolvedValue([]) },
      externalClaimEvent: { findMany: jest.fn().mockResolvedValue([]) },
      externalClaimAttempt: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      order: { groupBy: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    const config = { get: jest.fn().mockResolvedValue(undefined), getMany: jest.fn().mockResolvedValue({}) };
    return { svc: new ExternalClaimsAdminService(prisma as never, config as never, {} as never, {} as never), findMany, findUnique };
  };
  const heavy = ['lastPayload', 'trackingCodes', 'sourceKey', 'marketplaceOrderSn', 'pancakeStatus', 'phoneLast3', 'claimedCode', 'orderPhone', 'creatorRef', 'ratePct', 'multiplier'];

  it('danh sách dùng select (không include cả bản ghi) và không kéo lastPayload của đơn ngoài', async () => {
    const { svc, findMany } = mk();
    await svc.list({ page: 1, limit: 20 });
    const args = findMany.mock.calls[0]![0];
    expect(args.include).toBeUndefined();
    expect(args.select).toBeDefined();
    expect(args.select.externalOrder.select).toBeDefined();
    const flat = JSON.stringify(args.select);
    for (const col of heavy) expect(flat).not.toContain(`"${col}"`);
    expect(args.select.externalOrder.select).toMatchObject({ id: true, pancakeOrderId: true, channel: true, source: true, trackingCode: true, phone: true, phoneMask: true, goodsValue: true, status: true, deliveredAt: true });
  });

  it('W361d: danh sách xếp createdAt giảm rồi id giảm (nhiều claim cùng createdAt sau lượt ghép lại không lệch trang)', async () => {
    const { svc, findMany } = mk();
    await svc.list({ page: 1, limit: 20 });
    expect(findMany.mock.calls[0]![0].orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
  });

  it('chi tiết một claim cũng dùng cùng select; dòng trả về giữ nguyên các trường', async () => {
    const { svc, findUnique } = mk();
    const out = await svc.detail('c1');
    expect(findUnique.mock.calls[0]![0].include).toBeUndefined();
    expect(JSON.stringify(findUnique.mock.calls[0]![0].select)).not.toContain('lastPayload');
    expect(out).toMatchObject({ id: 'c1', externalOrderId: 'o1', pancakeOrderId: 'P1', maskedCode: expect.any(String), points: 10, state: 'REVIEW', kind: 'SCAN' });
  });
});

describe('ExternalClaimsAdminService: SĐT che của sàn và kết luận khớp (W42)', () => {
  const mkRow = (over: { userId?: string | null; kind?: 'SCAN' | 'PHONE'; phone?: string | null; phoneMask?: string | null }) => ({
    id: 'c1', externalOrderId: 'o1', userId: over.userId === undefined ? 'u1' : over.userId, kind: over.kind ?? 'SCAN', state: 'REVIEW', points: 10, holdUntil: null,
    reviewReason: null, voidReason: null, decidedById: null, creditedAt: null, createdAt: new Date('2026-11-01T00:00:00Z'),
    externalOrder: { id: 'o1', pancakeOrderId: 'P1', channel: 'shopee', source: 'MARKETPLACE', trackingCode: 'SPX123456', phone: over.phone ?? null, phoneMask: over.phoneMask ?? null, goodsValue: 100000, status: 'OPEN', deliveredAt: null },
  });
  const detailOf = async (row: ReturnType<typeof mkRow>, userPhone: string | null) => {
    const prisma = {
      externalPointsClaim: { findUnique: jest.fn().mockResolvedValue(row), groupBy: jest.fn().mockResolvedValue([]) },
      externalClaimEvent: { findMany: jest.fn().mockResolvedValue([]) },
      externalClaimAttempt: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findMany: jest.fn().mockResolvedValue(row.userId ? [{ id: row.userId, fullName: 'Lan', phone: userPhone, phoneVerifiedAt: null, createdAt: new Date('2026-01-01T00:00:00Z') }] : []) },
      order: { groupBy: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    const config = { get: jest.fn().mockResolvedValue(undefined), getMany: jest.fn().mockResolvedValue({}) };
    return new ExternalClaimsAdminService(prisma as never, config as never, {} as never, {} as never).detail('c1');
  };

  it('chỉ có mẫu che của sàn: hiện mẫu đó (che lại phần giữa), so khớp theo mẫu', async () => {
    expect(await detailOf(mkRow({ phoneMask: '098*****26' }), '0981234526')).toMatchObject({ orderPhoneMasked: '098*****26', phoneMatch: 'MATCH' });
    expect(await detailOf(mkRow({ phoneMask: '098*****26' }), '0981234527')).toMatchObject({ phoneMatch: 'MISMATCH' });
    expect(await detailOf(mkRow({ phoneMask: '09812345**' }), '0981234526')).toMatchObject({ orderPhoneMasked: '098****5**', phoneMatch: 'NO_DATA' });
  });

  it('claim PHONE hay chưa có khách: không có kết luận', async () => {
    expect(await detailOf(mkRow({ kind: 'PHONE', phone: '0981234526' }), '0981234526')).toMatchObject({ phoneMatch: null });
    expect(await detailOf(mkRow({ userId: null, phoneMask: '098*****26' }), null)).toMatchObject({ phoneMatch: null });
  });
});

describe('ExternalClaimsAdminService: tín hiệu duyệt claim SCAN (W45)', () => {
  const NOW_ROW = new Date('2026-11-20T00:00:00Z');
  const mkRow = (over: { id?: string; userId?: string | null; kind?: 'SCAN' | 'PHONE'; state?: string; orderId?: string; reviewReason?: string | null; orderStatus?: string }) => ({
    id: over.id ?? 'c1', externalOrderId: over.orderId ?? 'o1', userId: over.userId === undefined ? 'u1' : over.userId, kind: over.kind ?? 'SCAN', state: over.state ?? 'REVIEW',
    points: 10, holdUntil: null, reviewReason: over.reviewReason === undefined ? 'Đơn sàn không có thông tin SĐT để đối chiếu tự động' : over.reviewReason, voidReason: null,
    decidedById: null, creditedAt: null, createdAt: NOW_ROW,
    externalOrder: { id: over.orderId ?? 'o1', pancakeOrderId: 'P1', channel: 'lazada', source: 'MARKETPLACE', trackingCode: 'LZ123456789', phone: null, phoneMask: '***', goodsValue: 250000, status: over.orderStatus ?? 'DELIVERED', deliveredAt: null },
  });
  const mk = (rows: ReturnType<typeof mkRow>[], recipient: unknown = null) => {
    const claimGroupBy = jest.fn().mockResolvedValue([{ userId: 'u1', _count: { _all: 3 } }]);
    const queryRaw = jest.fn().mockResolvedValue(rows.map((r) => ({ id: r.externalOrder.id, items: [{ quantity: 2, variation_info: { retail_price: 125000 } }], recipient })));
    const prisma = {
      externalPointsClaim: { findMany: jest.fn().mockResolvedValue(rows), count: jest.fn().mockResolvedValue(rows.length), groupBy: claimGroupBy },
      user: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'u1', fullName: 'Lan', phone: '0981234526', phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'), createdAt: new Date('2026-01-01T00:00:00Z') },
        ]),
      },
      order: { groupBy: jest.fn().mockResolvedValue([{ userId: 'u1', _count: { _all: 4 } }]) },
      $queryRaw: queryRaw,
    };
    const config = { get: jest.fn().mockResolvedValue(undefined), getMany: jest.fn().mockResolvedValue({}) };
    return { svc: new ExternalClaimsAdminService(prisma as never, config as never, {} as never, {} as never), claimGroupBy, queryRaw, prisma };
  };

  it('dòng SCAN có thành viên: mốc xác minh, ngày tạo, đơn app đã giao, claim đơn sàn khác đã cộng, giỏ hàng tóm tắt, kết luận tên', async () => {
    const { svc, claimGroupBy, queryRaw } = mk([mkRow({})]);
    const out = await svc.list({ page: 1, limit: 20 });
    expect(out.data[0]).toMatchObject({
      memberPhoneVerifiedAt: '2026-11-01T00:00:00.000Z',
      memberPhoneStale: false,
      memberCreatedAt: '2026-01-01T00:00:00.000Z',
      memberDeliveredAppOrders: 4,
      memberCreditedMarketplaceClaims: 3,
      itemSummary: '2 sản phẩm: 2 × 125.000đ',
      recipientNameMatch: 'NO_DATA',
    });
    expect(claimGroupBy.mock.calls[0]![0]).toMatchObject({ by: ['userId'], where: { userId: { in: ['u1'] }, kind: 'SCAN', state: 'CREDITED' } });
    // Chỉ hai phần nhỏ của payload, đọc bằng toán tử JSON trong DB; không kéo cả lastPayload.
    const sql = (queryRaw.mock.calls[0]![0] as TemplateStringsArray).join('?');
    expect(sql).toContain(`"lastPayload"->'items'`);
    expect(sql).toContain('"lastPayload"->(?::text)');
    expect(queryRaw.mock.calls[0]).toContain('tubu_recipient');
  });

  it('claim đang xem đã cộng và còn đứng thì không tự đếm chính nó; đã cộng mà đơn huỷ hay vướng cờ thì vốn không nằm trong số đếm', async () => {
    const { svc } = mk([mkRow({ state: 'CREDITED', reviewReason: null })]);
    expect((await svc.list({ page: 1, limit: 20 })).data[0]!.memberCreditedMarketplaceClaims).toBe(2);
    const cancelled = mk([mkRow({ state: 'CREDITED', reviewReason: null, orderStatus: 'CANCELLED' })]);
    expect((await cancelled.svc.list({ page: 1, limit: 20 })).data[0]!.memberCreditedMarketplaceClaims).toBe(3);
    const flagged = mk([mkRow({ state: 'CREDITED', reviewReason: 'Đơn hoàn một phần' })]);
    expect((await flagged.svc.list({ page: 1, limit: 20 })).data[0]!.memberCreditedMarketplaceClaims).toBe(3);
  });

  it('đếm claim đơn sàn đã cộng chỉ lấy claim còn đứng; đơn app chỉ đếm đơn tự đặt', async () => {
    const { svc, prisma } = mk([mkRow({})]);
    await svc.list({ page: 1, limit: 20 });
    expect(prisma.externalPointsClaim.groupBy.mock.calls[0]![0].where).toMatchObject({
      kind: 'SCAN', state: 'CREDITED', reviewReason: null, externalOrder: { status: { notIn: ['CANCELLED', 'RETURNED', 'DELETED'] } },
    });
    expect(prisma.order.groupBy.mock.calls[0]![0].where).toMatchObject({ status: 'DELIVERED', type: 'RETAIL', placedForCustomer: false });
  });

  it('W68: dòng REVIEW vì xác nhận yếu có cờ weakPhoneConfirm (huy hiệu "Xác nhận yếu"); lý do khác hay đã duyệt thì không', async () => {
    const weak = mk([mkRow({ reviewReason: PHONE_CONFIRM_WEAK_REVIEW_REASON })]);
    expect((await weak.svc.list({ page: 1, limit: 20 })).data[0]!.weakPhoneConfirm).toBe(true);
    const noPhone = mk([mkRow({})]);
    expect((await noPhone.svc.list({ page: 1, limit: 20 })).data[0]!.weakPhoneConfirm).toBe(false);
    const approved = mk([mkRow({ state: 'PENDING', reviewReason: null })]);
    expect((await approved.svc.list({ page: 1, limit: 20 })).data[0]!.weakPhoneConfirm).toBe(false);
  });

  it('mã chờ duyệt 0 điểm: báo "đủ điểm tháng này" chỉ khi các mã khác đã dùng hết trần; mã có sẵn điểm hay đã duyệt thì không xét', async () => {
    const flagOf = async (row: Partial<ReturnType<typeof mkRow>>, used: number) => {
      const t = mk([{ ...mkRow({}), ...row }]);
      const aggregate = jest.fn().mockResolvedValue({ _sum: { points: used } });
      Object.assign(t.prisma.externalPointsClaim, { aggregate });
      return { full: (await t.svc.list({ page: 1, limit: 20 })).data[0]!.monthCapFull, aggregate };
    };
    const full = await flagOf({ points: 0 }, 200_000);
    expect(full.full).toBe(true);
    expect(JSON.stringify(full.aggregate.mock.calls[0]![0].where)).toContain('HELD_NO_MEMBER');
    expect((await flagOf({ points: 0 }, 199_999)).full).toBe(false);
    const waitingGoods = { points: 0, externalOrder: { ...mkRow({}).externalOrder, goodsValue: null as never } };
    for (const row of [waitingGoods, { points: 10 }, { points: 0, state: 'VOIDED' }, { points: 0, kind: 'PHONE' as const }]) {
      const r = await flagOf(row, 200_000);
      expect(r.full).toBe(false);
      expect(r.aggregate).not.toHaveBeenCalled();
    }
  });

  it('SCAN chưa có thành viên: không có tín hiệu thành viên, vẫn có giỏ hàng', async () => {
    const { svc, claimGroupBy } = mk([mkRow({ userId: null })]);
    const row = (await svc.list({ page: 1, limit: 20 })).data[0]!;
    expect(row).toMatchObject({ memberCreditedMarketplaceClaims: null, recipientNameMatch: null, memberDeliveredAppOrders: null, itemSummary: '2 sản phẩm: 2 × 125.000đ' });
    expect(claimGroupBy).not.toHaveBeenCalled();
  });

  it('danh sách chỉ có claim PHONE: không đọc thêm gì cho SCAN, trường SCAN là null', async () => {
    const { svc, claimGroupBy, queryRaw } = mk([mkRow({ kind: 'PHONE' })]);
    const row = (await svc.list({ page: 1, limit: 20 })).data[0]!;
    expect(row).toMatchObject({ memberCreditedMarketplaceClaims: null, itemSummary: null, recipientNameMatch: null, memberDeliveredAppOrders: 4 });
    expect(claimGroupBy).not.toHaveBeenCalled();
    expect(queryRaw).not.toHaveBeenCalled();
  });
});

describe('displayOrderPhoneMask', () => {
  it('lộ tối đa 3 ký tự đầu và 3 ký tự cuối; ký tự che giữ nguyên; rỗng → null', () => {
    expect(displayOrderPhoneMask('098*****26')).toBe('098*****26');
    expect(displayOrderPhoneMask('09812345**')).toBe('098****5**');
    expect(displayOrderPhoneMask(' 098 •••• 526 ')).toBe('098••••526');
    expect(displayOrderPhoneMask('')).toBeNull();
    expect(displayOrderPhoneMask(null)).toBeNull();
  });
});

describe('ExternalClaimsAdminService.listAttempts: người khác cùng mã bị từ chối vì SĐT lệch (W42)', () => {
  it('lượt REJECTED_PHONE_MISMATCH của người khác hiện kèm kết quả để CSKH thấy trước khi gắn', async () => {
    const now = new Date('2026-11-27T00:00:00Z');
    const row = { id: 'a1', userId: 'u1', code: 'SPX123456789', result: 'UNMATCHED', externalOrderId: 'o1', note: null, createdAt: new Date('2026-11-20T00:00:00Z') };
    const other = { code: 'SPX123456789', userId: 'u2', createdAt: new Date('2026-11-21T00:00:00Z'), result: 'REJECTED_PHONE_MISMATCH' };
    const attemptFindMany = jest.fn().mockResolvedValueOnce([row]).mockResolvedValueOnce([other]);
    const prisma = {
      externalClaimAttempt: { findMany: attemptFindMany, count: jest.fn().mockResolvedValue(1) },
      user: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'u1', fullName: 'Lan', phone: '0981234526', phoneVerifiedAt: null, createdAt: now },
          { id: 'u2', fullName: 'Minh', phone: '0911222333', phoneVerifiedAt: null, createdAt: now },
        ]),
      },
      order: { groupBy: jest.fn().mockResolvedValue([]) },
    };
    const svc = new ExternalClaimsAdminService(prisma as never, {} as never, {} as never, {} as never);
    const out = await svc.listAttempts(1, 20, now);
    expect(attemptFindMany.mock.calls[1]![0].where.result).toEqual({
      in: ['UNMATCHED', 'NOT_FOUND', 'REJECTED_PHONE_MISMATCH', 'REJECTED_NOT_ELIGIBLE_USER', 'REJECTED_PHONE_CONFIRM_REQUIRED', 'REJECTED_PHONE_CONFIRM_WRONG'],
    });
    expect(out.data[0]!.otherSubmitters).toEqual([
      { userId: 'u2', userName: 'Minh', userPhoneMasked: '091****333', createdAt: '2026-11-21T00:00:00.000Z', result: 'REJECTED_PHONE_MISMATCH' },
    ]);
  });
});

describe('R61 L2: publicSubjectId (id khách vãng lai trả cho admin)', () => {
  const phone = '0912345678';
  it('thành viên giữ nguyên id; vãng lai ra guest#<12 hex>, không chứa SĐT', () => {
    expect(publicSubjectId('user-1', 'k')).toBe('user-1');
    const id = publicSubjectId(`guest:${phone}`, 'k');
    expect(id).toMatch(/^guest#[0-9a-f]{12}$/);
    expect(id).not.toContain(phone);
  });
  it('ổn định với cùng khoá (giữa các lần gọi, các tiến trình), đổi theo khoá máy chủ', () => {
    expect(publicSubjectId(`guest:${phone}`, 'k')).toBe(publicSubjectId(`guest:${phone}`, 'k'));
    expect(publicSubjectId(`guest:${phone}`, 'k')).not.toBe(publicSubjectId(`guest:${phone}`, 'k2'));
    expect(publicSubjectId(`guest:${phone}`, 'k')).not.toBe(publicSubjectId('guest:0912345679', 'k'));
  });
  it('không phải sha256 trần của SĐT (dò ngược được), không trùng mã hmacPhone lưu trong DB', () => {
    const id = publicSubjectId(`guest:${phone}`, 'k').slice('guest#'.length);
    expect(id).not.toBe(createHash('sha256').update(phone).digest('hex').slice(0, 12));
    expect(id).not.toBe(hmacPhone(phone, 'k')!.slice(0, 12));
  });
  it('mặc định dùng bí mật máy chủ từ biến môi trường (không ngẫu nhiên theo tiến trình)', () => {
    const prev = process.env.PHONE_HMAC_SECRET;
    process.env.PHONE_HMAC_SECRET = 'r68-test-secret';
    try {
      expect(publicSubjectId(`guest:${phone}`)).toBe(publicSubjectId(`guest:${phone}`, 'r68-test-secret'));
    } finally {
      if (prev === undefined) delete process.env.PHONE_HMAC_SECRET;
      else process.env.PHONE_HMAC_SECRET = prev;
    }
  });
});
