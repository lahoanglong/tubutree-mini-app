import { ExternalClaimsAdminService } from './external-claims-admin.service';
import { VOID_NOTICE_DETAIL, VOID_NOTICE_REASONS, voidNoticeDetail } from './external-claim-status';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { UsersService } from '../users/users.service';

/**
 * C-T4-LEAK-REST: ba chỗ chữ nhân viên/admin có thể lọt ra khách. (a) tin EXTERNAL_POINTS_VOIDED, (b) cột đọc của loyalty, (c) phản hồi yêu cầu xoá tài khoản.
 * Chữ nội bộ dùng chung: INTERNAL.
 */
const INTERNAL = 'NỘI BỘ 0900000000';

describe('(a) tin EXTERNAL_POINTS_VOIDED khi admin huỷ claim chưa cộng', () => {
  function setup() {
    const claim = {
      id: 'c1', userId: 'u1', state: 'PENDING', kind: 'SCAN', createdAt: new Date('2026-11-28T10:00:00Z'), externalOrder: { trackingCode: 'TRK-123456' },
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      externalPointsClaim: {
        findUnique: jest.fn().mockResolvedValue({ externalOrderId: 'o1' }),
        findUniqueOrThrow: jest.fn().mockResolvedValue(claim),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      externalClaimEvent: { create: jest.fn().mockResolvedValue({}) },
      user: { findUnique: jest.fn().mockResolvedValue({ mergedIntoId: null }) },
    };
    const prisma = {
      externalPointsClaim: { findUnique: jest.fn().mockResolvedValue({ userId: 'u1' }) },
      user: { findUnique: jest.fn().mockResolvedValue({ mergedIntoId: null }) },
      $transaction: jest.fn(async (fn: (t: unknown) => unknown) => fn(tx)),
    };
    const notify = jest.fn().mockResolvedValue(undefined);
    const svc = new ExternalClaimsAdminService(prisma as never, {} as never, { notify } as never, {} as never);
    return { svc, notify, tx };
  }

  it.each([false, true])('huỷ (reopen=%s) với lý do admin gõ: tin gửi khách mang chữ cố định, KHÔNG có lý do; voidReason vẫn lưu cho admin', async (reopen) => {
    const { svc, notify, tx } = setup();
    await svc.voidClaim('c1', 'admin1', INTERNAL, reopen);
    const call = notify.mock.calls.find((c) => c[1] === 'EXTERNAL_POINTS_VOIDED')!;
    expect(call[2].detail).toBe(VOID_NOTICE_DETAIL);
    expect(JSON.stringify(call)).not.toMatch(/NỘI BỘ|0900000000/);
    expect(JSON.stringify(tx.externalPointsClaim.updateMany.mock.calls[0]![0].data.voidReason)).toContain('NỘI BỘ');
  });

  it('chữ chung không lặp ý với câu mẫu "không được tích"', () => {
    expect(VOID_NOTICE_DETAIL).toBe('đơn chưa đủ điều kiện tích điểm');
    expect(VOID_NOTICE_DETAIL).not.toMatch(/không được cộng/);
  });

  it('lý do chọn từ danh sách: khoá hợp lệ ra đúng chữ của danh sách, khoá lạ hoặc không chọn thì rơi về câu chung (không bao giờ ra chữ gõ tay)', () => {
    expect(voidNoticeDetail('ORDER_CANCELLED')).toBe(VOID_NOTICE_REASONS.ORDER_CANCELLED);
    expect(voidNoticeDetail(undefined)).toBe(VOID_NOTICE_DETAIL);
    expect(voidNoticeDetail('NỘI BỘ không có trong danh sách' as never)).toBe(VOID_NOTICE_DETAIL);
  });

  it('huỷ kèm lý do chọn từ danh sách: tin mang chữ của danh sách, không mang lý do gõ tay', async () => {
    const { svc, notify } = setup();
    await svc.voidClaim('c1', 'admin1', INTERNAL, false, 'NOT_DELIVERED');
    const call = notify.mock.calls.find((c) => c[1] === 'EXTERNAL_POINTS_VOIDED')!;
    expect(call[2].detail).toBe(VOID_NOTICE_REASONS.NOT_DELIVERED);
    expect(JSON.stringify(call)).not.toMatch(/NỘI BỘ|0900000000/);
  });
});

describe('(b) loyalty: cột đọc cho xét hạng chỉ là số/mã, không cột chữ ghi chú/lý do nội bộ', () => {
  const make = () => {
    const findClaims = jest.fn().mockResolvedValue([]);
    const findReturns = jest.fn().mockResolvedValue([]);
    const prisma = { externalPointsClaim: { findMany: findClaims }, returnRequest: { findMany: findReturns } };
    return { svc: new LoyaltyService(prisma as never, {} as never) as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>, findClaims, findReturns };
  };

  it('chatSpending12m chỉ chọn creditedGoodsValue', async () => {
    const { svc, findClaims } = make();
    await svc.chatSpending12m!('u1', new Date());
    expect(findClaims.mock.calls[0]![0].select).toEqual({ creditedGoodsValue: true });
  });

  it('partialReturnsByOrder chỉ chọn số tiền/điểm và mã đơn, KHÔNG adminNote/reason', async () => {
    const { svc, findReturns } = make();
    await svc.partialReturnsByOrder!('u1', new Date());
    const select = findReturns.mock.calls[0]![0].select as Record<string, boolean>;
    expect(Object.keys(select).sort()).toEqual(['orderId', 'pointsReversed', 'refundAmount', 'shippingRefund']);
    expect(select).not.toHaveProperty('adminNote');
    expect(select).not.toHaveProperty('reason');
  });
});

describe('(c) yêu cầu xoá tài khoản: phản hồi cho khách không mang ghi chú admin', () => {
  it('đã có yêu cầu (adminNote nội bộ trên dòng) → phản hồi chỉ có alreadyRequested, createdAt, câu cố định', async () => {
    const existing = { id: 'req0', createdAt: new Date('2026-09-01T00:00:00Z'), status: 'PENDING', adminNote: INTERNAL, reason: INTERNAL };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ walletBalance: 0 }]),
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', walletBalance: 0 }) },
      accountDeletionRequest: { findFirst: jest.fn().mockResolvedValue(existing), update: jest.fn(), create: jest.fn() },
    };
    const prisma = { $transaction: jest.fn(async (fn: (t: unknown) => unknown) => fn(tx)), ...tx };
    const svc = new UsersService(prisma as never, { notify: jest.fn() } as never);
    const res = await svc.requestAccountDeletion('u1');
    expect(Object.keys(res).sort()).toEqual(['alreadyRequested', 'createdAt', 'message']);
    expect(JSON.stringify(res)).not.toMatch(/NỘI BỘ|0900000000/);
  });

  it('yêu cầu MỚI (findFirst null) → phản hồi cũng chỉ có alreadyRequested, createdAt, câu cố định; không mang lý do/ghi chú/SĐT của dòng vừa tạo', async () => {
    const request = { id: 'req1', createdAt: new Date('2026-12-07T00:00:00Z'), status: 'PENDING', adminNote: INTERNAL, reason: INTERNAL };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ walletBalance: 0 }]),
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', fullName: 'NỘI BỘ', phone: '0900000000', walletBalance: 0 }) },
      accountDeletionRequest: { findFirst: jest.fn().mockResolvedValue(null), update: jest.fn(), create: jest.fn().mockResolvedValue(request) },
    };
    const prisma = { $transaction: jest.fn(async (fn: (t: unknown) => unknown) => fn(tx)), ...tx };
    const svc = new UsersService(prisma as never, { notify: jest.fn() } as never);
    const res = await svc.requestAccountDeletion('u1', 'lý do khách');
    expect(tx.accountDeletionRequest.create).toHaveBeenCalledTimes(1);
    expect(Object.keys(res).sort()).toEqual(['alreadyRequested', 'createdAt', 'message']);
    expect(res.alreadyRequested).toBe(false);
    expect(JSON.stringify(res)).not.toMatch(/NỘI BỘ|0900000000/);
  });
});
