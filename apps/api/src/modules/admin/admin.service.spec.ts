jest.mock('../affiliate/ctv-milestone-revoke', () => ({ revokeLostCtvMilestones: jest.fn().mockResolvedValue([]) }));
import { revokeLostCtvMilestones } from '../affiliate/ctv-milestone-revoke';
import { BadRequestException, ConflictException, ForbiddenException, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { AdminService } from './admin.service';
import { OrderReversalService } from '../orders/order-reversal.service';
import { OrderStatusService } from '../orders/order-status.service';
import type { PrismaService } from '../../prisma/prisma.service';
import {
  CONSIGNMENT_PENDING_LINK_WHERE,
  PANCAKE_CODE_CHANGED,
  PANCAKE_TAKEOVER_CHANGED,
  PANCAKE_TAKEOVER_UNCONFIRMED,
} from '../merchant/merchant-pancake-link';
import {
  MERCHANT_PRODUCT_ALREADY_REVIEWED,
  MERCHANT_PRODUCT_CONTENT_CHANGED,
  MERCHANT_PRODUCT_EDIT_STALE,
} from '../merchant/merchant-product-review';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { LoyaltyService } from '../loyalty/loyalty.service';
import type { AffiliateService } from '../affiliate/affiliate.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { FlashSaleService } from '../flash-sale/flash-sale.service';
import type { CouponsService } from '../coupons/coupons.service';
import type { RbacService } from '../staff/rbac/rbac.service';
import type { GomdonOrderService } from '../integrations/gomdon/gomdon-order.service';
import type { GomdonClient } from '../integrations/gomdon/gomdon.client';
import type { MerchantFulfilmentService } from '../merchant/merchant-fulfilment.service';

// Sổ cái thật (khoá dòng + wallet_transactions) chạy trên Postgres ở
// test/integration-race/wallet-ledger*.race-spec.ts. Ở đây thay bằng đúng tác động số dư của nó
// (increment walletBalance trên tx) để các mock tx sẵn có vẫn đo được tiền vào ví.
jest.mock('../wallet/wallet-ledger.service', () => ({
  applyWalletDelta: jest.fn(
    async (tx: { user: { update: (a: unknown) => Promise<unknown> } }, input: { userId: string; delta: number }) => {
      await tx.user.update({ where: { id: input.userId }, data: { walletBalance: { increment: input.delta } } });
      return { applied: true, balanceAfter: 0, entryId: 'wtx' };
    },
  ),
}));

// Đọc khoá cấu hình trả mặc định (TTL thanh toán của danh sách đơn); spec cần giá trị khác tự truyền deps.config.
const config = { get: jest.fn((_key: string, fallback?: unknown) => Promise.resolve(fallback)) } as unknown as SystemConfigService;
const loyalty = {
  creditOrderPoints: jest.fn().mockResolvedValue(undefined),
  reverseOrderPoints: jest.fn().mockResolvedValue(undefined),
} as unknown as LoyaltyService;
const affiliate = {
  lockCommissionsForOrder: jest.fn().mockResolvedValue(undefined),
  grantReferralReward: jest.fn().mockResolvedValue(undefined),
  reverseCommissionsForOrder: jest.fn().mockResolvedValue(undefined),
} as unknown as AffiliateService;
const notify = jest.fn().mockResolvedValue(undefined);
const notifications = { notify, notifySafe: notify } as unknown as NotificationsService;
const flash = { restore: jest.fn().mockResolvedValue(undefined) } as unknown as FlashSaleService;
const coupons = { release: jest.fn().mockResolvedValue(undefined) } as unknown as CouponsService;
const rbac = { revokeGrantsAbove: jest.fn().mockResolvedValue(0) } as unknown as RbacService;
// AdminService không còn tự viết khối restock/refund — ủy quyền cho OrderReversalService
// (reviewReturn) và OrderStatusService (updateOrderStatus). Dựng instance THẬT (không mock)
// của cả hai để test vẫn xác minh được hành vi thật qua các spy ở tầng tx bên dưới.
const defaultGomdonOrder = {
  retryPush: jest.fn(),
  cancelWaybill: jest.fn(),
  isRecyclingEnabled: jest.fn().mockResolvedValue(false),
} as unknown as GomdonOrderService;
const defaultGomdonClient = { getConfig: jest.fn() } as unknown as GomdonClient;
const fulfilment = {
  settlementConfig: jest.fn().mockResolvedValue({}),
  clearPartnerOnRoleLoss: jest.fn().mockResolvedValue(undefined),
};
const mkAdmin = (
  prisma: PrismaService,
  deps: { gomdonOrder?: GomdonOrderService; gomdonClient?: GomdonClient; config?: SystemConfigService } = {},
) => {
  const reversal = new OrderReversalService(flash, coupons);
  const orderStatus = new OrderStatusService(prisma, loyalty, affiliate, notifications, reversal);
  return new AdminService(
    prisma,
    deps.config ?? config,
    loyalty,
    affiliate,
    notifications,
    reversal,
    orderStatus,
    rbac,
    deps.gomdonOrder ?? defaultGomdonOrder,
    deps.gomdonClient ?? defaultGomdonClient,
    fulfilment as unknown as MerchantFulfilmentService,
  );
};

function makePrisma(over: Record<string, unknown> = {}) {
  const base = {
    dealerApplication: {
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    dealerTier: { findUnique: jest.fn().mockResolvedValue({ id: 't1' }) },
    commission: { findFirst: jest.fn().mockResolvedValue(null) },
    storefront: { findFirst: jest.fn().mockResolvedValue(null) },
    user: { findUnique: jest.fn(), update: jest.fn(), count: jest.fn().mockResolvedValue(3), findMany: jest.fn().mockResolvedValue([]) },
    returnRequest: { findUnique: jest.fn(), update: jest.fn().mockResolvedValue({}) },
    order: { findUniqueOrThrow: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    orderStatusHistory: { findMany: jest.fn().mockResolvedValue([]) },
    userAdminEvent: { create: jest.fn().mockResolvedValue({}) },
    flashSaleItem: { findMany: jest.fn().mockResolvedValue([]) },
    $executeRaw: jest.fn().mockResolvedValue(0),
    // Liên kết "Tubu giao hộ" đọc lại gian hàng (FOR SHARE) để từ chối gian hàng không còn là đối tác.
    $queryRaw: jest.fn().mockResolvedValue([{ type: 'MERCHANT', isPartner: true, title: 'Gian hàng IT' }]),
  };
  const prisma: Record<string, unknown> = { ...base, ...over };
  // Mảng thao tác (ghi kèm sổ user_admin_events) và callback (setUserRole khoá danh sách admin) chạy thật trên mock.
  prisma.$transaction ??= jest.fn((arg: unknown) =>
    Array.isArray(arg) ? Promise.all(arg) : (arg as (tx: unknown) => Promise<unknown>)(prisma),
  );
  return prisma as unknown as PrismaService;
}

/** $transaction interactive (callback) cho reviewDealerApplication approve path. */
function makeApproveTx(opts: {
  dealerAppUpdateMany?: jest.Mock;
  userUpdate?: jest.Mock;
  applicantRole?: string;
  applicantMetadata?: unknown;
  otherActiveAdmins?: number;
}) {
  const dealerAppUpdateMany = opts.dealerAppUpdateMany ?? jest.fn().mockResolvedValue({ count: 1 });
  const userUpdate = opts.userUpdate ?? jest.fn().mockResolvedValue({});
  const executeRaw = jest.fn().mockResolvedValue(0);
  const queryRaw = jest
    .fn()
    .mockResolvedValueOnce([])
    .mockResolvedValue([{ role: opts.applicantRole ?? 'CUSTOMER', isBlocked: false, metadata: opts.applicantMetadata ?? null }]);
  const storefrontUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
  const userCount = jest.fn().mockResolvedValue(opts.otherActiveAdmins ?? 1);
  const $transaction = jest.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
    cb({
      $executeRaw: executeRaw,
      $queryRaw: queryRaw,
      dealerApplication: { updateMany: dealerAppUpdateMany },
      storefront: { updateMany: storefrontUpdateMany, findFirst: jest.fn().mockResolvedValue(null) },
      commission: { findFirst: jest.fn().mockResolvedValue(null) },
      userAdminEvent: { create: jest.fn().mockResolvedValue({}) },
      user: {
        update: userUpdate,
        findUnique: jest.fn().mockResolvedValue({ role: opts.applicantRole ?? 'CUSTOMER' }),
        count: userCount,
      },
    }),
  );
  return { $transaction, dealerAppUpdateMany, userUpdate, executeRaw, queryRaw, userCount, storefrontUpdateMany };
}

describe('AdminService.reviewDealerApplication', () => {
  // SELLER-12: người đăng ký nhận kết quả, kèm lý do khi bị từ chối.
  it('duyệt → báo DEALER_APPLICATION_APPROVED kèm tên bậc; từ chối → báo kèm lý do', async () => {
    (notifications.notify as jest.Mock).mockClear();
    const { $transaction } = makeApproveTx({});
    const prisma = makePrisma({
      dealerApplication: {
        findUnique: jest.fn().mockResolvedValue({ id: 'd1', status: 'PENDING', userId: 'u1' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      dealerTier: { findUnique: jest.fn().mockResolvedValue({ id: 't1', name: 'Bạc' }) },
      user: { findUnique: jest.fn().mockResolvedValue({ metadata: null }) },
      $transaction,
    });
    await mkAdmin(prisma).reviewDealerApplication('admin1', 'd1', true, 't1');
    expect(notifications.notify).toHaveBeenCalledWith('u1', 'DEALER_APPLICATION_APPROVED', expect.objectContaining({ tier: 'Bạc' }));

    await mkAdmin(prisma).reviewDealerApplication('admin1', 'd1', false, undefined, 'Thiếu ảnh CCCD');
    expect(notifications.notify).toHaveBeenCalledWith('u1', 'DEALER_APPLICATION_REJECTED', expect.objectContaining({ reason: 'Thiếu ảnh CCCD' }));
  });

  it('không đọc/trả cột ảnh: cả lần đọc đầu và kết quả cuối đều có select', async () => {
    const findUnique = jest.fn().mockResolvedValue({ id: 'd1', status: 'PENDING', userId: 'u1' });
    const { $transaction } = makeApproveTx({});
    const prisma = makePrisma({
      dealerApplication: { findUnique, updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      dealerTier: { findUnique: jest.fn().mockResolvedValue({ id: 't1', name: 'Bạc' }) },
      user: { findUnique: jest.fn().mockResolvedValue({ metadata: null }) },
      $transaction,
    });
    await mkAdmin(prisma).reviewDealerApplication('admin1', 'd1', true, 't1');
    const dealerCalls = findUnique.mock.calls.filter(([a]) => a.where.id === 'd1');
    expect(dealerCalls.length).toBeGreaterThanOrEqual(2);
    for (const [arg] of dealerCalls) {
      expect(arg.select).toBeDefined();
      for (const col of ['cccdFrontUrl', 'cccdBackUrl', 'storeFrontUrl']) expect(arg.select[col]).toBeUndefined();
    }
  });

  it('đơn không tồn tại → NotFound', async () => {
    const prisma = makePrisma({ dealerApplication: { findUnique: jest.fn().mockResolvedValue(null) } });
    await expect(mkAdmin(prisma).reviewDealerApplication('a1', 'x', true, 't1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('đơn không PENDING → BadRequest', async () => {
    const prisma = makePrisma({
      dealerApplication: { findUnique: jest.fn().mockResolvedValue({ id: 'd1', status: 'APPROVED' }) },
    });
    await expect(mkAdmin(prisma).reviewDealerApplication('a1', 'd1', true, 't1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('duyệt nhưng thiếu tierId → BadRequest', async () => {
    const prisma = makePrisma({
      dealerApplication: { findUnique: jest.fn().mockResolvedValue({ id: 'd1', status: 'PENDING', userId: 'u1' }) },
    });
    await expect(mkAdmin(prisma).reviewDealerApplication('a1', 'd1', true)).rejects.toThrow(
      'bậc đại lý',
    );
  });

  it('duyệt với tier không tồn tại → BadRequest', async () => {
    const prisma = makePrisma({
      dealerApplication: { findUnique: jest.fn().mockResolvedValue({ id: 'd1', status: 'PENDING', userId: 'u1' }) },
      dealerTier: { findUnique: jest.fn().mockResolvedValue(null) },
    });
    await expect(
      mkAdmin(prisma).reviewDealerApplication('a1', 'd1', true, 'bad'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('duyệt hợp lệ → MERGE metadata, KHÔNG xoá segments/onboardedAt (regression)', async () => {
    const { $transaction, dealerAppUpdateMany, userUpdate, storefrontUpdateMany } = makeApproveTx({
      applicantMetadata: { segments: ['mom_baby'], onboardedAt: '2026-01-01' },
    });
    const prisma = makePrisma({
      dealerApplication: {
        findUnique: jest.fn().mockResolvedValue({ id: 'd1', status: 'PENDING', userId: 'u1' }),
      },
      dealerTier: { findUnique: jest.fn().mockResolvedValue({ id: 't1' }) },
      $transaction,
    });
    await mkAdmin(prisma).reviewDealerApplication('admin1', 'd1', true, 't1');
    // Guard atomic status='PENDING' TRONG transaction (chống race 2 admin duyệt cùng đơn).
    expect(dealerAppUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'd1', status: 'PENDING' }, data: expect.objectContaining({ status: 'APPROVED' }) }),
    );
    const meta = (userUpdate.mock.calls[0][0] as { data: { metadata: Record<string, unknown>; role: string } }).data;
    expect(meta.role).toBe('DEALER');
    expect(meta).not.toHaveProperty('affiliateRevokedAt');
    expect(meta.metadata).toEqual({ segments: ['mom_baby'], onboardedAt: '2026-01-01', dealerTierId: 't1' });
    // Gian hàng sẵn có (mọi loại trừ BRAND) được đánh dấu đối tác trong cùng transaction, không đổi loại.
    expect(storefrontUpdateMany).toHaveBeenCalledWith({ where: { ownerUserId: 'u1', type: { not: 'BRAND' } }, data: { isPartner: true } });
  });

  // R4-ADMIN-6: duyệt đổi vai trò người nộp sang DEALER — người nộp là admin thì đây là một lần hạ quyền admin.
  it('người nộp là admin cuối cùng còn hoạt động → từ chối, không duyệt, không đổi vai trò', async () => {
    const { $transaction, dealerAppUpdateMany, userUpdate, executeRaw } = makeApproveTx({ applicantRole: 'ADMIN', otherActiveAdmins: 0 });
    const prisma = makePrisma({
      dealerApplication: { findUnique: jest.fn().mockResolvedValue({ id: 'd1', status: 'PENDING', userId: 'u1' }) },
      user: { findUnique: jest.fn().mockResolvedValue({ metadata: null }) },
      $transaction,
    });
    await expect(mkAdmin(prisma).reviewDealerApplication('admin1', 'd1', true, 't1')).rejects.toThrow(/quản trị viên cuối cùng/);
    expect(executeRaw).toHaveBeenCalled();
    expect(dealerAppUpdateMany).not.toHaveBeenCalled();
    expect(userUpdate).not.toHaveBeenCalled();
  });

  it('admin tự duyệt hồ sơ đại lý của chính mình → từ chối (tự hạ quyền)', async () => {
    const { $transaction, userUpdate } = makeApproveTx({ applicantRole: 'ADMIN', otherActiveAdmins: 3 });
    const prisma = makePrisma({
      dealerApplication: { findUnique: jest.fn().mockResolvedValue({ id: 'd1', status: 'PENDING', userId: 'admin1' }) },
      user: { findUnique: jest.fn().mockResolvedValue({ metadata: null }) },
      $transaction,
    });
    await expect(mkAdmin(prisma).reviewDealerApplication('admin1', 'd1', true, 't1')).rejects.toThrow(/chính mình/);
    expect(userUpdate).not.toHaveBeenCalled();
  });

  // QTAPI-02: applyGrants (mỗi lần cấp token) chỉ nâng role, nên grant STAFF/ADMIN còn hiệu lực sẽ kéo người vừa duyệt đại lý về lại.
  it('duyệt người đang là STAFF có nhóm việc → thu hồi grant cao hơn DEALER và gỡ staffPermissions trong cùng transaction', async () => {
    const { $transaction, userUpdate, queryRaw } = makeApproveTx({ applicantRole: 'STAFF' });
    queryRaw.mockReset().mockResolvedValueOnce([]).mockResolvedValue([
      { role: 'STAFF', isBlocked: false, metadata: null, phone: '0900000240', staffPermissions: ['CSKH', 'KHO'] },
    ]);
    const prisma = makePrisma({
      dealerApplication: { findUnique: jest.fn().mockResolvedValue({ id: 'd1', status: 'PENDING', userId: 'u1' }) },
      $transaction,
    });
    (rbac.revokeGrantsAbove as jest.Mock).mockClear();
    await mkAdmin(prisma).reviewDealerApplication('admin1', 'd1', true, 't1');
    expect(rbac.revokeGrantsAbove).toHaveBeenCalledWith('0900000240', 'DEALER');
    expect((userUpdate.mock.calls[0][0] as { data: { staffPermissions?: string[] } }).data.staffPermissions).toEqual([]);
  });

  it('duyệt người đang là ADMIN (còn admin khác) → thu hồi grant cao hơn DEALER', async () => {
    const { $transaction, queryRaw } = makeApproveTx({ applicantRole: 'ADMIN', otherActiveAdmins: 2 });
    queryRaw.mockReset().mockResolvedValueOnce([]).mockResolvedValue([
      { role: 'ADMIN', isBlocked: false, metadata: null, phone: '0900000241', staffPermissions: [] },
    ]);
    const prisma = makePrisma({
      dealerApplication: { findUnique: jest.fn().mockResolvedValue({ id: 'd1', status: 'PENDING', userId: 'u1' }) },
      $transaction,
    });
    (rbac.revokeGrantsAbove as jest.Mock).mockClear();
    await mkAdmin(prisma).reviewDealerApplication('admin1', 'd1', true, 't1');
    expect(rbac.revokeGrantsAbove).toHaveBeenCalledWith('0900000241', 'DEALER');
  });

  it('từ chối hồ sơ → không đụng RoleGrant', async () => {
    const prisma = makePrisma({
      dealerApplication: { findUnique: jest.fn().mockResolvedValue({ id: 'd1', status: 'PENDING', userId: 'u1' }), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    });
    (rbac.revokeGrantsAbove as jest.Mock).mockClear();
    await mkAdmin(prisma).reviewDealerApplication('admin1', 'd1', false, undefined, 'thiếu giấy tờ');
    expect(rbac.revokeGrantsAbove).not.toHaveBeenCalled();
  });

  it('metadata null → vẫn set dealerTierId', async () => {
    const { $transaction, userUpdate } = makeApproveTx({});
    const prisma = makePrisma({
      dealerApplication: {
        findUnique: jest.fn().mockResolvedValue({ id: 'd1', status: 'PENDING', userId: 'u1' }),
      },
      user: { findUnique: jest.fn().mockResolvedValue({ metadata: null }) },
      $transaction,
    });
    await mkAdmin(prisma).reviewDealerApplication('admin1', 'd1', true, 't1');
    expect((userUpdate.mock.calls[0][0] as { data: { metadata: unknown } }).data.metadata).toEqual({ dealerTierId: 't1' });
  });

  it('race 2 admin duyệt cùng đơn → bên thua (updateMany count=0) throw, KHÔNG đổi role user', async () => {
    const { $transaction, userUpdate } = makeApproveTx({
      dealerAppUpdateMany: jest.fn().mockResolvedValue({ count: 0 }),
    });
    const prisma = makePrisma({
      dealerApplication: {
        findUnique: jest.fn().mockResolvedValue({ id: 'd1', status: 'PENDING', userId: 'u1' }),
      },
      user: { findUnique: jest.fn().mockResolvedValue({ metadata: null }) },
      $transaction,
    });
    await expect(mkAdmin(prisma).reviewDealerApplication('admin2', 'd1', true, 't1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(userUpdate).not.toHaveBeenCalled();
  });

  it('từ chối → REJECTED + lý do, không động vào user', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const userUpdate = jest.fn();
    const prisma = makePrisma({
      dealerApplication: {
        findUnique: jest.fn().mockResolvedValue({ id: 'd1', status: 'PENDING', userId: 'u1' }),
        updateMany,
      },
      user: { findUnique: jest.fn(), update: userUpdate },
    });
    await mkAdmin(prisma).reviewDealerApplication('admin1', 'd1', false, undefined, 'thiếu giấy tờ');
    expect(updateMany.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        where: { id: 'd1', status: 'PENDING' },
        data: expect.objectContaining({ status: 'REJECTED', rejectionReason: 'thiếu giấy tờ' }),
      }),
    );
    expect(userUpdate).not.toHaveBeenCalled();
  });

  it('từ chối race (updateMany count=0) → BadRequest', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const prisma = makePrisma({
      dealerApplication: {
        findUnique: jest.fn().mockResolvedValue({ id: 'd1', status: 'PENDING', userId: 'u1' }),
        updateMany,
      },
    });
    await expect(mkAdmin(prisma).reviewDealerApplication('admin2', 'd1', false)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

describe('AdminService.importDealerPrices (import bảng giá đại lý theo bậc)', () => {
  function importPrisma(over: Record<string, unknown> = {}) {
    const base: Record<string, unknown> = {
      dealerTier: { findUnique: jest.fn().mockResolvedValue({ id: 't1', name: 'Bạc' }) },
      variation: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'v1', sku: 'SKU-1', name: '500ml', retailPrice: 200_000, dealerPrices: { t0: 99000 }, product: { name: 'Nước rửa chén' } },
        ]),
        update: jest.fn().mockResolvedValue({}),
      },
      dealerPriceHistory: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
      $queryRaw: jest.fn().mockResolvedValue([]),
      ...over,
    };
    base.$transaction = jest.fn(async (fn: (tx: unknown) => unknown) => fn(base));
    return base as unknown as PrismaService;
  }
  const m = (prisma: PrismaService) => prisma as unknown as Record<string, Record<string, jest.Mock>> & { $queryRaw: jest.Mock };
  // Trần chiết khấu đại lý (dealer.max_discount_pct, phân số): sàn giá sỉ = giá lẻ × (1 − trần), không dưới 10%.
  const dealerConfig = (maxDiscount?: unknown) =>
    ({ get: jest.fn(async (key: string, fb: unknown) => (key === 'dealer.max_discount_pct' && maxDiscount !== undefined ? maxDiscount : fb)) }) as unknown as SystemConfigService;
  const mkDealer = (prisma: PrismaService, maxDiscount?: unknown) => mkAdmin(prisma, { config: dealerConfig(maxDiscount) });

  it('bậc đại lý không tồn tại → BadRequest', async () => {
    const prisma = importPrisma({ dealerTier: { findUnique: jest.fn().mockResolvedValue(null) } });
    await expect(mkDealer(prisma).importDealerPrices('admin1', 'bad', { csv: 'SKU-1,100000' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each(['185.000', '185,000', '185000', '185 000', '185.000đ'])(
    'giá kiểu Việt Nam "%s" → ghi 185.000đ (MERGE vào dealerPrices[tierId]) + lịch sử old→new, khoá dòng trước khi đọc',
    async (price) => {
      const prisma = importPrisma();
      const r = await mkDealer(prisma).importDealerPrices('admin1', 't1', { csv: `sku;giá\nSKU-1;${price}` });
      expect(r).toEqual({ tierId: 't1', updated: 1, unchanged: 0, notFound: [], skipped: 0 });
      const upd = m(prisma).variation!.update!.mock.calls[0][0];
      expect(upd).toEqual({ where: { id: 'v1' }, data: { dealerPrices: { t0: 99000, t1: 185_000 } } });
      expect(m(prisma).dealerPriceHistory!.createMany!.mock.calls[0][0].data).toEqual([
        { variationId: 'v1', sku: 'SKU-1', tierId: 't1', oldPrice: null, newPrice: 185_000, changedBy: 'admin1' },
      ]);
      expect(m(prisma).$queryRaw.mock.calls[0][0].join('?')).toContain('ORDER BY "id" FOR NO KEY UPDATE');
    },
  );

  it('CSV tách bằng dấu phẩy mà giá "240,000" (Excel tách thành 3 ô) → 240.000đ, không phải 240đ', async () => {
    const prisma = importPrisma({
      variation: {
        findMany: jest.fn().mockResolvedValue([{ id: 'v1', sku: 'SKU-1', name: '1L', retailPrice: 300_000, dealerPrices: null, product: { name: 'Nước giặt' } }]),
        update: jest.fn().mockResolvedValue({}),
      },
    });
    await mkDealer(prisma).importDealerPrices('admin1', 't1', { csv: 'SKU-1,240,000' });
    expect(m(prisma).variation!.update!.mock.calls[0][0].data.dealerPrices.t1).toBe(240_000);
  });

  it.each([
    ['giá mơ hồ 185.5', 'SKU-1,185.5'],
    ['giá có phần lẻ 185.000,00', 'SKU-1;185.000,00'],
    ['ngoài khoảng: 185 (gõ thiếu số 0)', 'SKU-1,185'],
    ['ngoài khoảng: cao hơn giá lẻ', 'SKU-1,250000'],
    ['SKU lặp', 'SKU-1,180000\nSKU-1,180000'],
  ])('%s → 400, không ghi dòng nào', async (_l, csv) => {
    const prisma = importPrisma();
    await expect(mkDealer(prisma).importDealerPrices('admin1', 't1', { csv })).rejects.toThrow('Chưa ghi dòng nào');
    expect(m(prisma).variation!.update).not.toHaveBeenCalled();
    expect(m(prisma).dealerPriceHistory!.createMany).not.toHaveBeenCalled();
  });

  it('giá lẻ 200.000, trần chiết khấu 45%: "25.000" (gõ thay cho 125.000) → 400 kèm lý do sàn; 110.000 ghi được; trần 95% thì sàn 10%', async () => {
    const prisma = importPrisma();
    await expect(mkDealer(prisma).previewDealerPrices('t1', { csv: 'SKU-1,25.000' })).resolves.toMatchObject({
      canApply: false,
      rows: [{ status: 'OUT_OF_RANGE', message: expect.stringContaining('thấp hơn sàn 110.000đ') }],
    });
    await expect(mkDealer(prisma, 0.45).importDealerPrices('admin1', 't1', { csv: 'SKU-1,25.000' })).rejects.toThrow('Chưa ghi dòng nào');
    await expect(mkDealer(prisma, 0.45).importDealerPrices('admin1', 't1', { csv: 'SKU-1,109.999' })).rejects.toThrow('Chưa ghi dòng nào');
    expect(m(prisma).variation!.update).not.toHaveBeenCalled();
    expect((await mkDealer(prisma, 0.45).importDealerPrices('admin1', 't1', { csv: 'SKU-1,110.000' })).updated).toBe(1);
    expect((await mkDealer(importPrisma(), 0.95).importDealerPrices('admin1', 't1', { csv: 'SKU-1,20.000' })).updated).toBe(1);
  });

  it('dòng hợp lệ + 1 dòng lỗi → không ghi cả dòng hợp lệ', async () => {
    const prisma = importPrisma({
      variation: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'v1', sku: 'SKU-1', name: 'A', retailPrice: 200_000, dealerPrices: null, product: { name: 'A' } },
          { id: 'v2', sku: 'SKU-2', name: 'B', retailPrice: 100_000, dealerPrices: null, product: { name: 'B' } },
        ]),
        update: jest.fn(),
      },
    });
    await expect(mkDealer(prisma).importDealerPrices('admin1', 't1', { csv: 'SKU-1,180.000\nSKU-2,1.25' })).rejects.toBeInstanceOf(BadRequestException);
    expect(m(prisma).variation!.update).not.toHaveBeenCalled();
  });

  it('SKU không tồn tại bỏ qua và đếm vào skipped; giá không đổi cũng vào skipped', async () => {
    const prisma = importPrisma({
      variation: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'v1', sku: 'SKU-1', name: 'A', retailPrice: 200_000, dealerPrices: { t1: 150000 }, product: { name: 'A' } },
          { id: 'v2', sku: 'SKU-2', name: 'B', retailPrice: 200_000, dealerPrices: { t1: 150000 }, product: { name: 'B' } },
        ]),
        update: jest.fn(),
      },
    });
    const r = await mkDealer(prisma).importDealerPrices('admin1', 't1', { csv: 'SKU-1,150000\nSKU-2,160000\nSKU-X,100000' });
    expect(r).toEqual({ tierId: 't1', updated: 1, unchanged: 1, notFound: ['SKU-X'], skipped: 2 });
    expect(m(prisma).variation!.update).toHaveBeenCalledTimes(1);
  });

  it('chỉ có dòng không đổi → 400 "Không có giá nào cần đổi"', async () => {
    const prisma = importPrisma({
      variation: {
        findMany: jest.fn().mockResolvedValue([{ id: 'v1', sku: 'SKU-1', name: 'A', retailPrice: 200_000, dealerPrices: { t1: 150000 }, product: { name: 'A' } }]),
        update: jest.fn(),
      },
    });
    await expect(mkDealer(prisma).importDealerPrices('admin1', 't1', { csv: 'SKU-1,150.000' })).rejects.toThrow('Không có giá nào cần đổi');
  });

  it('rows JSON (API cũ) đi chung đường kiểm: giá lẻ/âm là lỗi, không ghi', async () => {
    const prisma = importPrisma();
    await expect(mkDealer(prisma).importDealerPrices('admin1', 't1', { rows: [{ sku: 'SKU-1', price: 185.5 }] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(mkDealer(prisma).importDealerPrices('admin1', 't1', { rows: [{ sku: '', price: 100000 }] })).rejects.toBeInstanceOf(BadRequestException);
    expect(m(prisma).variation!.update).not.toHaveBeenCalled();
    const ok = await mkDealer(prisma).importDealerPrices('admin1', 't1', { rows: [{ sku: 'SKU-1', price: 180_000 }] });
    expect(ok.updated).toBe(1);
  });

  it('xem trước: phân loại từng dòng, không ghi, không trả id nội bộ', async () => {
    const prisma = importPrisma();
    const p = await mkDealer(prisma).previewDealerPrices('t1', { csv: 'SKU-1,185.000\nSKU-X,1\nSKU-1,1' });
    expect(p.rows.map((r) => [r.line, r.status])).toEqual([
      [1, 'DUPLICATE'],
      [2, 'NOT_FOUND'],
      [3, 'DUPLICATE'],
    ]);
    const p2 = await mkDealer(prisma).previewDealerPrices('t1', { csv: 'SKU-1,185.000' });
    expect(p2.rows[0]).toMatchObject({ status: 'OK', price: 185_000, currentPrice: null, retailPrice: 200_000, productName: 'Nước rửa chén' });
    expect(p2.rows[0]).not.toHaveProperty('variationId');
    expect(p2.canApply).toBe(true);
    expect(m(prisma).variation!.update).not.toHaveBeenCalled();
    expect(m(prisma).$queryRaw).not.toHaveBeenCalled();
  });
});

describe('AdminService.setStaffPermissions', () => {
  const staffUser = (role: string, staffPermissions: string[] = []) => makePrisma({
    user: { findUnique: jest.fn().mockResolvedValue({ role, staffPermissions }), update: jest.fn() },
    userAdminEvent: { create: jest.fn() },
    $transaction: jest.fn().mockResolvedValue([]),
  });

  it('không gán nhóm việc cho quản trị: chủ luôn có đủ quyền, không có gì để gán', async () => {
    const prisma = staffUser('ADMIN');
    await expect(mkAdmin(prisma).setStaffPermissions('admin1', 'u-admin', ['KHO'])).rejects.toBeInstanceOf(BadRequestException);
    expect((prisma as unknown as { $transaction: jest.Mock }).$transaction).not.toHaveBeenCalled();
  });

  it('từ chối tên nhóm lạ trước khi chạm vào dữ liệu', async () => {
    const prisma = staffUser('STAFF');
    await expect(mkAdmin(prisma).setStaffPermissions('admin1', 'u1', ['KHO', 'ROOT'])).rejects.toThrow('Nhóm việc không hợp lệ: ROOT.');
    expect((prisma as unknown as { user: { findUnique: jest.Mock } }).user.findUnique).not.toHaveBeenCalled();
  });

  it('nhân viên được gán nhóm hợp lệ, bỏ trùng và giữ thứ tự chuẩn', async () => {
    const prisma = staffUser('STAFF');
    await expect(mkAdmin(prisma).setStaffPermissions('admin1', 'u1', ['KE_TOAN', 'CSKH', 'CSKH'])).resolves.toMatchObject({
      staffPermissions: ['CSKH', 'KE_TOAN'],
      changed: true,
    });
  });
});

describe('AdminService.setStaffPermissions — lý do (L1-08)', () => {
  it('ghi lý do admin vào dòng STAFF_PERMISSIONS', async () => {
    const create = jest.fn().mockResolvedValue({});
    const tx = { user: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) }, userAdminEvent: { create } };
    const prisma = makePrisma({
      user: { findUnique: jest.fn().mockResolvedValue({ role: 'STAFF', staffPermissions: [] }) },
      $transaction: jest.fn((cb: (t: unknown) => unknown) => cb(tx)),
    });
    await mkAdmin(prisma).setStaffPermissions('admin1', 'u1', ['KHO'], 'Chuyển sang kho');
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ kind: 'STAFF_PERMISSIONS', reason: 'Chuyển sang kho', actorId: 'admin1' }) });
  });
});

describe('AdminService.setUserRole', () => {
  it('SĐT không tồn tại → NotFound (không tự tạo user như script SSH cũ)', async () => {
    const prisma = makePrisma({ user: { findUnique: jest.fn().mockResolvedValue(null), update: jest.fn() } });
    await expect(mkAdmin(prisma).setUserRole('admin1', '0900000000', 'ADMIN')).rejects.toBeInstanceOf(NotFoundException);
    expect((prisma as unknown as { user: { update: jest.Mock } }).user.update).not.toHaveBeenCalled();
  });

  it.each(['STAFF', 'ADMIN', 'DEALER', 'AFFILIATE'] as const)('W319c: tài khoản chỉ-OTP (zaloId null, đã xác minh) không được đặt thành %s qua setUserRole', async (role) => {
    const update = jest.fn();
    const prisma = makePrisma({
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'otp', phone: '0900000240', role: 'CUSTOMER', zaloId: null, phoneVerifiedAt: new Date() }), update },
      dealerTier: { findUnique: jest.fn().mockResolvedValue({ id: 't1' }) },
    });
    await expect(mkAdmin(prisma).setUserRole('admin1', '0900000240', role, role === 'DEALER' ? 't1' : undefined)).rejects.toThrow(/chỉ đăng nhập bằng mã SMS/);
    expect(update).not.toHaveBeenCalled();
  });

  it('P0-2: SĐT chỉ mới tự gõ trên Web (phoneVerifiedAt === null) → BadRequest, KHÔNG nâng quyền kẻ chiếm SĐT', async () => {
    const update = jest.fn();
    const prisma = makePrisma({
      user: {
        findUnique: jest.fn().mockResolvedValue({ id: 'squatter', phone: '0900000240', role: 'CUSTOMER', phoneVerifiedAt: null }),
        update,
      },
    });
    await expect(mkAdmin(prisma).setUserRole('admin1', '0900000240', 'STAFF')).rejects.toThrow(/chưa được xác minh trên Mini App Zalo/);
    expect(update).not.toHaveBeenCalled();
  });

  // R4-ADMIN-10: admin dán SĐT từ Zalo (+84…/84…, có khoảng trắng) — User.phone lưu 0xxxxxxxxx nên tra đúng chuỗi gõ
  // vào báo nhầm "chưa mở Mini App".
  it.each(['+84900000240', '84900000240', '0900 000 240', ' +84 900.000.240 '])(
    'SĐT dạng %p → tra theo dạng lưu 0900000240 và thu hồi grant theo đúng SĐT đó',
    async (typed) => {
      const findUnique = jest.fn().mockResolvedValue({ id: 'u1', phone: '0900000240', role: 'ADMIN' });
      const update = jest.fn().mockResolvedValue({ id: 'u1', phone: '0900000240', role: 'STAFF', fullName: 'X' });
      const prisma = makePrisma({ user: { findUnique, update, count: jest.fn().mockResolvedValue(1) } });
      (rbac.revokeGrantsAbove as jest.Mock).mockClear();
      await mkAdmin(prisma).setUserRole('admin1', typed, 'STAFF');
      expect(findUnique).toHaveBeenCalledWith({ where: { phone: '0900000240' } });
      expect(rbac.revokeGrantsAbove).toHaveBeenCalledWith('0900000240', 'STAFF', expect.anything());
    },
  );

  // W9-02: SĐT chỉ có ký tự vô hình hoặc không có chữ số trước đây lọt xuống tra DB với chuỗi rỗng và báo "có SĐT  (cần mở…)".
  it.each(['', '   ', '\u200b\u200b\u200b', 'abc', '12'])('SĐT %p không phải số điện thoại → 400 tiếng Việt, không tra DB', async (typed) => {
    const findUnique = jest.fn();
    const prisma = makePrisma({ user: { findUnique, update: jest.fn() } });
    const run = mkAdmin(prisma).setUserRole('admin1', typed, 'STAFF');
    await expect(run).rejects.toBeInstanceOf(BadRequestException);
    await expect(run).rejects.toThrow(/^Số điện thoại không hợp lệ/);
    expect(findUnique).not.toHaveBeenCalled();
  });

  // Ký tự vô hình ở GIỮA số (dán từ Zalo/Word) không phải lỗi của admin: bỏ chúng rồi mới chuẩn hoá, không báo "SĐT không hợp lệ".
  it.each(['0900\u2060000240', '0900000\u200b240', '\ufeff0900 000\u00ad 240'])('SĐT %p có ký tự vô hình giữa số → tra theo 0900000240', async (typed) => {
    const findUnique = jest.fn().mockResolvedValue({ id: 'u1', phone: '0900000240', role: 'ADMIN' });
    const update = jest.fn().mockResolvedValue({ id: 'u1', phone: '0900000240', role: 'STAFF', fullName: 'X' });
    const prisma = makePrisma({ user: { findUnique, update, count: jest.fn().mockResolvedValue(1) } });
    (rbac.revokeGrantsAbove as jest.Mock).mockClear();
    await mkAdmin(prisma).setUserRole('admin1', typed, 'STAFF');
    expect(findUnique).toHaveBeenCalledWith({ where: { phone: '0900000240' } });
    expect(rbac.revokeGrantsAbove).toHaveBeenCalledWith('0900000240', 'STAFF', expect.anything());
  });

  it.each(['0912345678 Lan', '12'])('SĐT %p lẫn chữ hoặc quá ngắn → 400 tiếng Việt, không tra DB', async (typed) => {
    const findUnique = jest.fn();
    const prisma = makePrisma({ user: { findUnique, update: jest.fn() } });
    await expect(mkAdmin(prisma).setUserRole('admin1', typed, 'STAFF')).rejects.toThrow(/^Số điện thoại không hợp lệ/);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('không thấy user → thông báo kèm SĐT đã chuẩn hoá để admin đối chiếu', async () => {
    const prisma = makePrisma({ user: { findUnique: jest.fn().mockResolvedValue(null), update: jest.fn() } });
    await expect(mkAdmin(prisma).setUserRole('admin1', '+84944555666', 'STAFF')).rejects.toThrow(
      'Không tìm thấy người dùng có SĐT 0944555666',
    );
  });

  it('cấp role: update đúng user + trả previousRole (audit ai đổi)', async () => {
    const update = jest.fn().mockResolvedValue({ id: 'u1', phone: '0900000240', role: 'ADMIN', fullName: 'X' });
    const prisma = makePrisma({
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1', phone: '0900000240', role: 'CUSTOMER' }), update },
    });
    const out = await mkAdmin(prisma).setUserRole('admin1', ' 0900000240 ', 'ADMIN');
    expect(update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { role: 'ADMIN' },
      select: { id: true, phone: true, fullName: true, role: true },
    });
    expect(out.previousRole).toBe('CUSTOMER');
    expect(out.role).toBe('ADMIN');
  });

  // P0-3 (docs/2026-09-08-review-progress.md): hạ role qua đường này trước đây KHÔNG đụng
  // RoleGrant — applyGrants (chỉ nâng, gọi mỗi lần refresh token) đọc thấy grant ADMIN còn
  // hiệu lực rồi tự phục hồi ngay sau khi admin vừa thu hồi quyền. Phải gọi revokeGrantsAbove.
  it('hạ role → gọi rbac.revokeGrantsAbove(phone, role mới) để chặn applyGrants tự phục hồi', async () => {
    const update = jest.fn().mockResolvedValue({ id: 'u1', phone: '0900000240', role: 'CUSTOMER', fullName: 'X' });
    const prisma = makePrisma({
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1', phone: '0900000240', role: 'ADMIN' }), update, count: jest.fn().mockResolvedValue(3) },
    });
    await mkAdmin(prisma).setUserRole('admin1', '0900000240', 'CUSTOMER');
    expect(rbac.revokeGrantsAbove).toHaveBeenCalledWith('0900000240', 'CUSTOMER', expect.anything());
  });

  describe('gian hàng đối tác của chủ khi đổi vai trò (luật B)', () => {
    const withRole = (role: string) =>
      makePrisma({
        user: {
          findUnique: jest.fn().mockResolvedValue({ id: 'u1', phone: '0900000240', role }),
          update: jest.fn().mockResolvedValue({ id: 'u1', phone: '0900000240', role: 'X', fullName: 'X' }),
          count: jest.fn().mockResolvedValue(3),
        },
      });

    it('STAFF chủ gian hàng đối tác (MERCHANT, không hoa hồng) → CUSTOMER: dấu tính SAU khi gian hàng đã thành CTV', async () => {
      const prisma = withRole('STAFF');
      let converted = false;
      fulfilment.clearPartnerOnRoleLoss.mockImplementationOnce(async () => {
        converted = true;
      });
      (prisma as unknown as { storefront: { findFirst: jest.Mock } }).storefront.findFirst.mockImplementation(async () => (converted ? { id: 's1' } : null));
      await mkAdmin(prisma).setUserRole('admin1', '0900000240', 'CUSTOMER');
      expect(((prisma.user.update as jest.Mock).mock.calls[0][0].data as { affiliateRevokedAt?: Date }).affiliateRevokedAt).toBeInstanceOf(Date);
    });

    it('STAFF còn hoa hồng → CUSTOMER: đặt dấu thu hồi; CUSTOMER → AFFILIATE: xoá dấu', async () => {
      const toCustomer = withRole('STAFF');
      (toCustomer as unknown as { commission: { findFirst: jest.Mock } }).commission.findFirst.mockResolvedValue({ id: 'c1' });
      await mkAdmin(toCustomer).setUserRole('admin1', '0900000240', 'CUSTOMER');
      const set = (toCustomer.user.update as jest.Mock).mock.calls[0][0].data as { affiliateRevokedAt?: Date | null };
      expect(set.affiliateRevokedAt).toBeInstanceOf(Date);
      const back = withRole('CUSTOMER');
      await mkAdmin(back).setUserRole('admin1', '0900000240', 'AFFILIATE');
      expect(((back.user.update as jest.Mock).mock.calls[0][0].data as { affiliateRevokedAt?: Date | null }).affiliateRevokedAt).toBeNull();
    });

    it.each([
      ['DEALER', 'CUSTOMER', true],
      ['DEALER', 'AFFILIATE', true],
      ['STAFF', 'CUSTOMER', true],
      ['ADMIN', 'AFFILIATE', true],
      ['DEALER', 'STAFF', false],
      ['DEALER', 'ADMIN', false],
      ['STAFF', 'DEALER', false],
      ['CUSTOMER', 'AFFILIATE', true],
      ['CUSTOMER', 'CUSTOMER', true],
      ['AFFILIATE', 'CUSTOMER', true],
    ])('%s → %s: xử lý gian hàng = %s', async (from, to, expected) => {
      fulfilment.clearPartnerOnRoleLoss.mockClear();
      await mkAdmin(withRole(from)).setUserRole('admin1', '0900000240', to as 'CUSTOMER', to === 'DEALER' ? 't1' : undefined);
      expect(fulfilment.clearPartnerOnRoleLoss.mock.calls.length > 0).toBe(expected);
    });

    it.each([
      ['DEALER', 'CUSTOMER', false],
      ['STAFF', 'AFFILIATE', false],
      ['CUSTOMER', 'AFFILIATE', true],
      ['AFFILIATE', 'CUSTOMER', true],
    ])('%s → %s: giữ gian hàng có cờ admin bật tay (spareAdminToggled=%s)', async (from, to, spareAdminToggled) => {
      fulfilment.clearPartnerOnRoleLoss.mockClear();
      await mkAdmin(withRole(from)).setUserRole('admin1', '0900000240', to as 'CUSTOMER');
      expect(fulfilment.clearPartnerOnRoleLoss.mock.calls[0]?.[5]).toEqual({ spareAdminToggled });
    });

    it('deadlock trong transaction đổi vai trò → 503', async () => {
      const prisma = makePrisma({ $transaction: jest.fn().mockRejectedValue(new Error('deadlock detected (40P01)')) });
      await expect(mkAdmin(prisma).setUserRole('admin1', '0900000240', 'CUSTOMER')).rejects.toBeInstanceOf(ServiceUnavailableException);
    });
  });

  // Một cú chạm nhầm không được phép khoá cả tổ chức ra ngoài: khôi phục chỉ còn cách vào
  // thẳng DB bằng SQL.
  it('admin tự hạ quyền CHÍNH MÌNH → từ chối, không đụng tới role', async () => {
    const update = jest.fn();
    const prisma = makePrisma({
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'admin1', phone: '0900000240', role: 'ADMIN' }), update, count: jest.fn().mockResolvedValue(5) },
    });
    await expect(mkAdmin(prisma).setUserRole('admin1', '0900000240', 'CUSTOMER')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('admin tự đổi role chính mình THÀNH ADMIN (không hạ) → vẫn cho qua', async () => {
    const update = jest.fn().mockResolvedValue({ id: 'admin1', phone: '0900000240', role: 'ADMIN', fullName: 'X' });
    const prisma = makePrisma({
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'admin1', phone: '0900000240', role: 'ADMIN' }), update, count: jest.fn().mockResolvedValue(1) },
    });
    await expect(mkAdmin(prisma).setUserRole('admin1', '0900000240', 'ADMIN')).resolves.toMatchObject({ ok: true });
  });

  it('hạ ADMIN CUỐI CÙNG → từ chối (không còn ai cấp lại quyền cho ai)', async () => {
    const update = jest.fn();
    const count = jest.fn().mockResolvedValue(0);
    const prisma = makePrisma({
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'u2', phone: '0900000240', role: 'ADMIN' }), update, count },
    });
    await expect(mkAdmin(prisma).setUserRole('admin1', '0900000240', 'STAFF')).rejects.toThrow(/quản trị viên cuối cùng/);
    expect(update).not.toHaveBeenCalled();
    // Admin bị khoá không tính: không vào được trang quản trị để cấp lại quyền cho ai.
    expect(count).toHaveBeenCalledWith({ where: { role: 'ADMIN', isBlocked: false, id: { not: 'u2' } } });
  });

  it('hạ một ADMIN khi còn admin khác → cho qua', async () => {
    const update = jest.fn().mockResolvedValue({ id: 'u2', phone: '0900000240', role: 'STAFF', fullName: 'X' });
    const prisma = makePrisma({
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'u2', phone: '0900000240', role: 'ADMIN' }), update, count: jest.fn().mockResolvedValue(1) },
    });
    await expect(mkAdmin(prisma).setUserRole('admin1', '0900000240', 'STAFF')).resolves.toMatchObject({ ok: true });
  });

  // R4-ADMIN-6: đếm admin rồi mới ghi, không khoá → hai admin cuối cùng hạ nhau cùng lúc đều qua.
  it('đọc vai trò và đếm admin SAU khoá advisory chung, trong cùng transaction với lần ghi', async () => {
    const order: string[] = [];
    const update = jest.fn(async () => {
      order.push('update');
      return { id: 'u2', phone: '0900000240', role: 'STAFF', fullName: 'X' };
    });
    const prisma = makePrisma({
      $executeRaw: jest.fn(async () => {
        order.push('lock');
        return 0;
      }),
      user: {
        findUnique: jest.fn(async () => {
          order.push('read');
          return { id: 'u2', phone: '0900000240', role: 'ADMIN' };
        }),
        update,
        count: jest.fn(async () => {
          order.push('count');
          return 1;
        }),
      },
    });
    await mkAdmin(prisma).setUserRole('admin1', '0900000240', 'STAFF');
    expect(order).toEqual(['lock', 'read', 'count', 'update']);
  });

  it('L1-02: thu hồi grant chạy trong cùng giao dịch, sau khoá danh sách admin, bằng đúng tx đó', async () => {
    const order: string[] = [];
    const prisma = makePrisma({
      $executeRaw: jest.fn(async () => {
        order.push('lock');
        return 0;
      }),
      user: {
        findUnique: jest.fn(async () => ({ id: 'u1', phone: '0900000240', role: 'ADMIN' })),
        update: jest.fn(async () => {
          order.push('update');
          return { id: 'u1', phone: '0900000240', role: 'CUSTOMER', fullName: 'X' };
        }),
        count: jest.fn().mockResolvedValue(3),
      },
    });
    (rbac.revokeGrantsAbove as jest.Mock).mockClear().mockImplementationOnce(async (_p: string, _r: string, db: unknown) => {
      order.push(db === prisma ? 'revoke-in-tx' : 'revoke-outside');
      return 1;
    });
    await mkAdmin(prisma).setUserRole('admin1', '0900000240', 'CUSTOMER');
    expect(order[0]).toBe('lock');
    expect(order).toContain('revoke-in-tx');
    expect(order).not.toContain('revoke-outside');
    expect(order.indexOf('revoke-in-tx')).toBeGreaterThan(order.indexOf('lock'));
  });

  it('L1-02: thu hồi grant lỗi → ném lỗi và role không đổi (giao dịch rollback), không nuốt', async () => {
    const update = jest.fn().mockResolvedValue({ id: 'u1', phone: '0900000240', role: 'CUSTOMER', fullName: 'X' });
    const prisma = makePrisma({
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1', phone: '0900000240', role: 'ADMIN' }), update, count: jest.fn().mockResolvedValue(3) },
    });
    (rbac.revokeGrantsAbove as jest.Mock).mockRejectedValueOnce(new Error('db down'));
    await expect(mkAdmin(prisma).setUserRole('admin1', '0900000240', 'CUSTOMER')).rejects.toThrow('db down');
    expect(update).not.toHaveBeenCalled();
  });

  // C-008 (A5N-03, Q-07): cấp DEALER thẳng qua đây trước đây không gán bậc → dealerContext trả tier null
  // và luồng CREDIT bỏ qua hạn mức công nợ. Gán DEALER bắt buộc kèm bậc tồn tại, ghi metadata.dealerTierId.
  describe('gán DEALER bắt buộc chọn bậc (C-008)', () => {
    const customer = { id: 'u1', phone: '0900000240', role: 'CUSTOMER', metadata: { onboardedAt: '2026-09-01', segments: ['home'] } };

    it('thiếu tierId → 400, không đổi role', async () => {
      const update = jest.fn();
      const prisma = makePrisma({ user: { findUnique: jest.fn().mockResolvedValue(customer), update } });
      await expect(mkAdmin(prisma).setUserRole('admin1', '0900000240', 'DEALER')).rejects.toThrow(/bậc đại lý/);
      await expect(mkAdmin(prisma).setUserRole('admin1', '0900000240', 'DEALER', '   ')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(update).not.toHaveBeenCalled();
    });

    it('tierId không tồn tại → 400, không đổi role', async () => {
      const update = jest.fn();
      const prisma = makePrisma({
        user: { findUnique: jest.fn().mockResolvedValue(customer), update },
        dealerTier: { findUnique: jest.fn().mockResolvedValue(null) },
      });
      await expect(mkAdmin(prisma).setUserRole('admin1', '0900000240', 'DEALER', 'ghost')).rejects.toThrow(
        /không tồn tại/,
      );
      expect(update).not.toHaveBeenCalled();
    });

    it('tierId hợp lệ → role DEALER + metadata.dealerTierId, giữ nguyên metadata cũ', async () => {
      const update = jest.fn().mockResolvedValue({ id: 'u1', phone: '0900000240', role: 'DEALER', fullName: 'X' });
      const tierFind = jest.fn().mockResolvedValue({ id: 'dealer_l3' });
      const prisma = makePrisma({
        user: { findUnique: jest.fn().mockResolvedValue(customer), update },
        dealerTier: { findUnique: tierFind },
        $queryRaw: jest.fn().mockResolvedValue([{ metadata: customer.metadata }]),
      });
      const out = await mkAdmin(prisma).setUserRole('admin1', '0900000240', 'DEALER', ' dealer_l3 ');
      expect(tierFind).toHaveBeenCalledWith({ where: { id: 'dealer_l3' } });
      expect(update).toHaveBeenCalledWith({
        where: { id: 'u1' },
        data: {
          role: 'DEALER',
          affiliateRevokedAt: null,
          metadata: { onboardedAt: '2026-09-01', segments: ['home'], dealerTierId: 'dealer_l3' },
        },
        select: { id: true, phone: true, fullName: true, role: true },
      });
      expect(out).toMatchObject({ ok: true, role: 'DEALER', previousRole: 'CUSTOMER', dealerTierId: 'dealer_l3' });
    });

    it('role khác DEALER: tierId bị bỏ qua, metadata không đụng', async () => {
      const update = jest.fn().mockResolvedValue({ id: 'u1', phone: '0900000240', role: 'AFFILIATE', fullName: 'X' });
      const tierFind = jest.fn();
      const prisma = makePrisma({
        user: { findUnique: jest.fn().mockResolvedValue(customer), update },
        dealerTier: { findUnique: tierFind },
      });
      await mkAdmin(prisma).setUserRole('admin1', '0900000240', 'AFFILIATE', 'dealer_l3');
      expect(tierFind).not.toHaveBeenCalled();
      expect(update).toHaveBeenCalledWith(expect.objectContaining({ data: { role: 'AFFILIATE', affiliateRevokedAt: null } }));
    });
  });
});

// Hạn mã cố định 31/12/2026 07:00 (giờ VN) qua rồi thì createCoupon báo "đã qua" trước mọi kiểm khác: ghim giờ, chỉ giả Date.
const pinCouponClock = () =>
  jest.useFakeTimers({
    now: new Date('2026-11-15T03:00:00.000Z'),
    doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
  });

// Việc 9 (audit round 2): createCoupon() trước đây KHÔNG ghi scopeMeta → coupon scope TIER/
// USER_GROUP tạo ra fail-closed ở MỌI user (isCouponEligible luôn false), KHÔNG AI DÙNG ĐƯỢC.
// DTO (RequiredScopeMeta) đã bắt buộc đúng field trước khi tới service — test này chỉ xác nhận
// service GHI ĐÚNG scopeMeta vào prisma.coupon.create.
describe('AdminService.createCoupon — ghi scopeMeta (Việc 9)', () => {
  const couponBase = {
    code: 'SALE10',
    type: 'PERCENT' as const,
    value: 10,
    startAt: '2026-01-01T00:00:00.000Z',
    endAt: '2026-12-31T00:00:00.000Z',
  };
  beforeEach(pinCouponClock);
  afterEach(() => jest.useRealTimers());

  it('scope=TIER + scopeMeta.tierId → ghi scopeMeta vào coupon.create', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'c1' });
    const prisma = makePrisma({ coupon: { create }, membershipTier: { findUnique: jest.fn().mockResolvedValue({ id: 'GOLD' }) } });
    await mkAdmin(prisma).createCoupon({ ...couponBase, scope: 'TIER', scopeMeta: { tierId: 'GOLD' } });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ scope: 'TIER', scopeMeta: { tierId: 'GOLD' } }) }),
    );
  });

  it('scope=USER_GROUP + scopeMeta.userId → ghi scopeMeta vào coupon.create', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'c2' });
    const prisma = makePrisma({ coupon: { create }, user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1' }) } });
    await mkAdmin(prisma).createCoupon({ ...couponBase, scope: 'USER_GROUP', scopeMeta: { userId: 'u1' } });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ scope: 'USER_GROUP', scopeMeta: { userId: 'u1' } }) }),
    );
  });

  it('scope=PUBLIC, không truyền scopeMeta → coupon.create nhận scopeMeta=undefined (không lỗi)', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'c3' });
    const prisma = makePrisma({ coupon: { create } });
    await mkAdmin(prisma).createCoupon({ ...couponBase, scope: 'PUBLIC' });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ scope: 'PUBLIC', scopeMeta: undefined }) }),
    );
  });
});

describe('AdminService.createCoupon/updateCoupon: listed + title (kho mã P14)', () => {
  const base = {
    code: 'THU10',
    type: 'PERCENT' as const,
    value: 10,
    maxDiscount: 30_000,
    startAt: '2026-01-01T00:00:00.000Z',
    endAt: '2099-12-31T00:00:00.000Z',
  };

  it('tạo mã CLAIM listed: ghi listed và tên đã cắt khoảng trắng', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'c1' });
    await mkAdmin(makePrisma({ coupon: { create } })).createCoupon({ ...base, scope: 'CLAIM', usageLimit: 100, listed: true, title: '  Mừng bạn mới  ' });
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ listed: true, title: 'Mừng bạn mới' }) });
  });

  it('tạo mã không nói gì về listed: listed=false, title=null', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'c1' });
    await mkAdmin(makePrisma({ coupon: { create } })).createCoupon({ ...base, scope: 'PUBLIC' });
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ listed: false, title: null }) });
  });

  it('tạo mã PUBLIC mà bật listed: 400, không ghi', async () => {
    const create = jest.fn();
    await expect(mkAdmin(makePrisma({ coupon: { create } })).createCoupon({ ...base, scope: 'PUBLIC', listed: true })).rejects.toThrow(/nhận qua thẻ/);
    expect(create).not.toHaveBeenCalled();
  });

  const row = (over: Record<string, unknown>) => ({ id: 'c1', code: 'THU10', scope: 'CLAIM', batch: null, usageLimit: 100, startAt: new Date('2026-01-01'), endAt: new Date('2099-12-31'), ...over });

  it('sửa: bật listed trên mã thuộc lô thẻ in → 400, không gọi update', async () => {
    const update = jest.fn();
    const prisma = makePrisma({ coupon: { findUnique: jest.fn().mockResolvedValue(row({ batch: 'LOT-1' })), update } });
    await expect(mkAdmin(prisma).updateCoupon('c1', { listed: true })).rejects.toThrow(/lô thẻ/);
    expect(update).not.toHaveBeenCalled();
  });

  it('sửa: bật listed + đặt tên trên mã CLAIM chung → ghi cả hai; title null xoá tên', async () => {
    const update = jest.fn().mockResolvedValue({ id: 'c1' });
    const prisma = makePrisma({ coupon: { findUnique: jest.fn().mockResolvedValue(row({})), update } });
    await mkAdmin(prisma).updateCoupon('c1', { listed: true, title: 'Mừng bạn mới' });
    expect(update).toHaveBeenLastCalledWith({ where: { id: 'c1' }, data: { listed: true, title: 'Mừng bạn mới' } });
    await mkAdmin(prisma).updateCoupon('c1', { title: null });
    expect(update).toHaveBeenLastCalledWith({ where: { id: 'c1' }, data: { title: null } });
  });

  it('sửa: tắt listed của mã lô thẻ in vẫn được (gỡ khỏi kho)', async () => {
    const update = jest.fn().mockResolvedValue({ id: 'c1' });
    const prisma = makePrisma({ coupon: { findUnique: jest.fn().mockResolvedValue(row({ batch: 'LOT-1' })), update } });
    await mkAdmin(prisma).updateCoupon('c1', { listed: false });
    expect(update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { listed: false } });
  });
});

describe('AdminService.createCoupon — chặn giá trị gõ nhầm (ADMINOPS-8 vòng 2)', () => {
  const base = { code: 'SALE10', type: 'PERCENT' as const, value: 10, startAt: '2026-01-01T00:00:00.000Z', endAt: '2099-12-31T00:00:00.000Z', scope: 'PUBLIC' as const };
  const run = (over: Record<string, unknown>) => {
    const create = jest.fn().mockResolvedValue({ id: 'c1' });
    return { create, p: mkAdmin(makePrisma({ coupon: { create } })).createCoupon({ ...base, ...over } as never) };
  };

  it('giảm 0% / 0đ → 400 (mã hiện "Đang chạy" mà không giảm gì)', async () => {
    for (const over of [{ value: 0 }, { type: 'AMOUNT', value: 0 }]) {
      const { create, p } = run(over);
      await expect(p).rejects.toThrow('Mức giảm phải lớn hơn 0');
      expect(create).not.toHaveBeenCalled();
    }
  });

  it('mã freeship giá trị 0 vẫn hợp lệ', async () => {
    const { create, p } = run({ type: 'FREESHIP', value: 0 });
    await p;
    expect(create).toHaveBeenCalled();
  });

  it('ngày kết thúc đã qua → 400', async () => {
    const { p } = run({ startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-02-01T00:00:00.000Z' });
    await expect(p).rejects.toThrow('Ngày hết hạn đã qua — mã tạo ra sẽ không dùng được. Chọn ngày hết hạn từ hôm nay trở đi.');
  });

  // R4-ADMIN-11: mã trỏ tới hạng / người dùng không có thật thì không ai dùng được (isCouponEligible so đúng id) mà
  // admin vẫn thấy "Đã tạo voucher".
  it('scope=TIER với hạng không tồn tại → 400, không tạo', async () => {
    const create = jest.fn();
    const findTier = jest.fn().mockResolvedValue(null);
    const p = mkAdmin(makePrisma({ coupon: { create }, membershipTier: { findUnique: findTier } })).createCoupon({
      ...base,
      scope: 'TIER',
      scopeMeta: { tierId: 'nope' },
    });
    await expect(p).rejects.toThrow('Hạng thành viên "nope" không tồn tại');
    expect(findTier).toHaveBeenCalledWith({ where: { id: 'nope' }, select: { id: true } });
    expect(create).not.toHaveBeenCalled();
  });

  it('scope=USER_GROUP với người dùng không tồn tại → 400, không tạo', async () => {
    const create = jest.fn();
    const p = mkAdmin(makePrisma({ coupon: { create }, user: { findUnique: jest.fn().mockResolvedValue(null) } })).createCoupon({
      ...base,
      scope: 'USER_GROUP',
      scopeMeta: { userId: 'nope' },
    });
    await expect(p).rejects.toThrow('Không tìm thấy người dùng "nope"');
    expect(create).not.toHaveBeenCalled();
  });

  // R4-ADMIN-11: AMOUNT 200.000đ cho đơn tối thiểu 50.000đ — đơn ở mức tối thiểu được giảm hết tiền hàng.
  it('mã giảm tiền không nhỏ hơn đơn tối thiểu → 400; nhỏ hơn, hoặc không đặt đơn tối thiểu, thì được', async () => {
    await expect(run({ type: 'AMOUNT', value: 200_000, minOrder: 50_000 }).p).rejects.toThrow('nhỏ hơn đơn tối thiểu');
    await expect(run({ type: 'AMOUNT', value: 50_000, minOrder: 50_000 }).p).rejects.toThrow('nhỏ hơn đơn tối thiểu');
    for (const over of [
      { type: 'AMOUNT', value: 20_000, minOrder: 99_000 },
      { type: 'AMOUNT', value: 20_000 },
      { type: 'AMOUNT', value: 20_000, minOrder: 0 },
      { type: 'PERCENT', value: 10, minOrder: 5 },
    ]) {
      const ok = run(over);
      await ok.p;
      expect(ok.create).toHaveBeenCalled();
    }
  });

  it('giảm từ 50% mà không đặt Giảm tối đa → 400; có Giảm tối đa thì được', async () => {
    await expect(run({ value: 100 }).p).rejects.toThrow('Giảm tối đa');
    const ok = run({ value: 100, maxDiscount: 50_000 });
    await ok.p;
    expect(ok.create).toHaveBeenCalled();
  });

  // Mã chung in trên thẻ bị đăng lên nhóm mạng xã hội: không có tổng lượt thì số lượt nhận và tiền giảm không có trần.
  it('scope=CLAIM thiếu Tổng lượt nhận hoặc < 1 → 400, không tạo; có tổng lượt thì được', async () => {
    for (const over of [{ scope: 'CLAIM' }, { scope: 'CLAIM', usageLimit: null }, { scope: 'CLAIM', usageLimit: 0 }]) {
      const { create, p } = run(over);
      await expect(p).rejects.toThrow('Tổng lượt nhận');
      expect(create).not.toHaveBeenCalled();
    }
    const ok = run({ scope: 'CLAIM', usageLimit: 300 });
    await ok.p;
    expect(ok.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ scope: 'CLAIM', usageLimit: 300 }) }));
  });
});

describe('AdminService coupons — xem, sửa, tắt mã (ADMINOPS-8)', () => {
  const couponBase = {
    code: 'SALE10',
    type: 'PERCENT' as const,
    value: 10,
    startAt: '2026-01-01T00:00:00.000Z',
    endAt: '2026-12-31T00:00:00.000Z',
    scope: 'PUBLIC' as const,
  };
  beforeEach(pinCouponClock);
  afterEach(() => jest.useRealTimers());

  it('createCoupon: ngày kết thúc trước/bằng ngày bắt đầu → 400, không ghi', async () => {
    const create = jest.fn();
    const prisma = makePrisma({ coupon: { create } });
    await expect(
      mkAdmin(prisma).createCoupon({ ...couponBase, startAt: '2026-12-31T00:00:00.000Z', endAt: '2026-01-01T00:00:00.000Z' }),
    ).rejects.toThrow('Ngày kết thúc phải sau ngày bắt đầu.');
    expect(create).not.toHaveBeenCalled();
  });

  it('createCoupon: ngày bắt đầu đã tới mà ngày kết thúc đã qua (form để trống Bắt đầu) → nói "đã qua", không nói "sau ngày bắt đầu"', async () => {
    const create = jest.fn();
    const prisma = makePrisma({ coupon: { create } });
    const now = Date.now();
    await expect(
      mkAdmin(prisma).createCoupon({ ...couponBase, startAt: new Date(now).toISOString(), endAt: new Date(now - 10 * 864e5).toISOString() }),
    ).rejects.toThrow('Ngày hết hạn đã qua — mã tạo ra sẽ không dùng được. Chọn ngày hết hạn từ hôm nay trở đi.');
    expect(create).not.toHaveBeenCalled();
  });

  it('createCoupon: trùng mã (P2002) → 409 "Mã ... đã tồn tại"', async () => {
    const { Prisma } = jest.requireActual('@prisma/client');
    const create = jest.fn().mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 't' }));
    const prisma = makePrisma({ coupon: { create } });
    await expect(mkAdmin(prisma).createCoupon(couponBase)).rejects.toThrow('Mã SALE10 đã tồn tại.');
  });

  it('listCoupons: trả mã kèm số lượt đã dùng (đếm redemption), lọc theo từ khoá đã chuẩn hoá', async () => {
    const findMany = jest.fn().mockResolvedValue([{ id: 'c1', code: 'SALE10', isActive: true }]);
    const count = jest.fn().mockResolvedValue(1);
    const groupBy = jest.fn().mockResolvedValue([{ couponId: 'c1', _count: { _all: 7 } }]);
    const prisma = makePrisma({ coupon: { findMany, count }, couponRedemption: { groupBy } });
    const out = await mkAdmin(prisma).listCoupons({ page: 1, limit: 20, q: ' sale ' });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ code: { contains: 'SALE' } }) }));
    expect(out.data[0]).toMatchObject({ code: 'SALE10', redeemedCount: 7 });
    expect(out.meta.total).toBe(1);
  });

  it('listCoupons: kèm hiệu quả tiền của từng mã (số đơn, GMV, tiền giảm, giá trị đơn trung bình); mã chưa có đơn thì 0', async () => {
    const findMany = jest.fn().mockResolvedValue([{ id: 'c1', code: 'SALE10', isActive: true }, { id: 'c2', code: 'NEW5', isActive: true }]);
    const $queryRaw = jest.fn().mockResolvedValue([{ id: 'c1', orders: 4n, gmv: 1_000_000n, discount: 80_000n }]);
    const prisma = makePrisma({ coupon: { findMany, count: jest.fn().mockResolvedValue(2) }, couponRedemption: { groupBy: jest.fn().mockResolvedValue([]) }, $queryRaw });
    const out = await mkAdmin(prisma).listCoupons({ page: 1, limit: 20, q: 'SALE' });
    expect($queryRaw).toHaveBeenCalledTimes(1);
    expect((($queryRaw.mock.calls[0][1] as { values: unknown[] }).values)).toEqual(['c1', 'c2']);
    expect(out.data[0]).toMatchObject({ code: 'SALE10', ordersCount: 4, gmv: 1_000_000, discountCost: 80_000, avgOrderValue: 250_000 });
    expect(out.data[1]).toMatchObject({ code: 'NEW5', ordersCount: 0, gmv: 0, discountCost: 0, avgOrderValue: 0 });
  });

  it('listCoupons: trang rỗng không chạy truy vấn hiệu quả', async () => {
    const $queryRaw = jest.fn();
    const prisma = makePrisma({ coupon: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) }, couponRedemption: { groupBy: jest.fn() }, $queryRaw });
    await mkAdmin(prisma).listCoupons({ page: 1, limit: 20, q: 'KHONGCO' });
    expect($queryRaw).not.toHaveBeenCalled();
  });

  it('D2-03: tạo mã ẩn (CLAIM) chỉ khách mới → ghi đúng scope và cờ; mặc định cờ tắt', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'c1' });
    const prisma = makePrisma({ coupon: { create } });
    await mkAdmin(prisma).createCoupon({
      ...couponBase,
      endAt: '2099-12-31T00:00:00.000Z',
      code: 'SHOPEE',
      scope: 'CLAIM',
      usageLimit: 300,
      newCustomerOnly: true,
    });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ scope: 'CLAIM', newCustomerOnly: true }) }));
    await mkAdmin(prisma).createCoupon({ ...couponBase, endAt: '2099-12-31T00:00:00.000Z' });
    expect(create).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ newCustomerOnly: false }) }));
  });

  const rawSql = (q: unknown) => (q as { sql: string }).sql.replace(/\s+/g, ' ');

  it('D2-03: danh sách mặc định ẩn mã thuộc lô thẻ và voucher cá nhân (một truy vấn thô lấy cả trang lẫn tổng); tìm theo mã thì vẫn thấy lô', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const $queryRaw = jest.fn().mockResolvedValue([]);
    const prisma = makePrisma({ coupon: { findMany, count: jest.fn().mockResolvedValue(0) }, couponRedemption: { groupBy: jest.fn() }, $queryRaw });
    await mkAdmin(prisma).listCoupons({ page: 1, limit: 20 });
    expect($queryRaw).toHaveBeenCalledTimes(1);
    expect(rawSql($queryRaw.mock.calls[0][0])).toContain(`"scope" <> 'USER_GROUP' AND "batch" IS NULL`);
    expect(findMany).not.toHaveBeenCalled();
    await mkAdmin(prisma).listCoupons({ page: 1, limit: 20, q: 'SHOPEE-AB' });
    expect(findMany.mock.calls[0][0].where.batch).toBeUndefined();
    expect($queryRaw).toHaveBeenCalledTimes(1);
  });

  it('listCoupons mặc định: giữ thứ tự startAt giảm dần của truy vấn thô, tổng lấy từ COUNT OVER, lọc trạng thái nằm trong SQL', async () => {
    const rows = [{ id: 'c2', code: 'B', scope: 'PUBLIC' }, { id: 'c1', code: 'A', scope: 'PUBLIC' }];
    const findMany = jest.fn().mockResolvedValue([rows[1], rows[0]]);
    const $queryRaw = jest.fn().mockResolvedValue([{ id: 'c2', total: 7 }, { id: 'c1', total: 7 }]);
    const prisma = makePrisma({ coupon: { findMany }, couponRedemption: { groupBy: jest.fn().mockResolvedValue([]) }, $queryRaw });
    const out = await mkAdmin(prisma).listCoupons({ page: 1, limit: 20, status: 'expired' });
    expect(out.data.map((c) => c.id)).toEqual(['c2', 'c1']);
    expect(out.meta.total).toBe(7);
    expect(rawSql($queryRaw.mock.calls[0][0])).toContain('"endAt" <');
    expect(findMany).toHaveBeenCalledWith({ where: { id: { in: ['c2', 'c1'] } } });
  });

  it('W13: lọc "Đang chạy" chỉ lấy mã đã tới ngày bắt đầu, "Sắp diễn ra" lấy mã còn bật chưa tới ngày bắt đầu (truy vấn theo mã và truy vấn thô)', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const $queryRaw = jest.fn().mockResolvedValue([]);
    const prisma = makePrisma({ coupon: { findMany, count: jest.fn().mockResolvedValue(0) }, couponRedemption: { groupBy: jest.fn() }, $queryRaw });
    await mkAdmin(prisma).listCoupons({ page: 1, limit: 20, q: 'SALE', status: 'active' });
    expect(findMany.mock.calls[0][0].where).toMatchObject({ isActive: true, startAt: { lte: expect.any(Date) }, endAt: { gte: expect.any(Date) } });
    await mkAdmin(prisma).listCoupons({ page: 1, limit: 20, q: 'SALE', status: 'upcoming' });
    expect(findMany.mock.calls[1][0].where).toMatchObject({ isActive: true, startAt: { gt: expect.any(Date) } });
    expect(findMany.mock.calls[1][0].where.endAt).toBeUndefined();
    await mkAdmin(prisma).listCoupons({ page: 1, limit: 20, status: 'active' });
    expect(rawSql($queryRaw.mock.calls[0][0])).toContain('"isActive" AND "startAt" <=');
    expect(rawSql($queryRaw.mock.calls[0][0])).toContain('"endAt" >=');
    await mkAdmin(prisma).listCoupons({ page: 1, limit: 20, status: 'upcoming' });
    expect(rawSql($queryRaw.mock.calls[1][0])).toContain('"isActive" AND "startAt" >');
  });

  it('W13: lọc "Đã hết hạn" chỉ lấy mã còn bật (mã tắt đã nằm ở "Đã tắt"), cả truy vấn theo mã lẫn truy vấn thô', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const $queryRaw = jest.fn().mockResolvedValue([]);
    const prisma = makePrisma({ coupon: { findMany, count: jest.fn().mockResolvedValue(0) }, couponRedemption: { groupBy: jest.fn() }, $queryRaw });
    await mkAdmin(prisma).listCoupons({ page: 1, limit: 20, q: 'SALE', status: 'expired' });
    expect(findMany.mock.calls[0][0].where).toMatchObject({ isActive: true, endAt: { lt: expect.any(Date) } });
    await mkAdmin(prisma).listCoupons({ page: 1, limit: 20, status: 'expired' });
    expect(rawSql($queryRaw.mock.calls[0][0])).toContain('AND "isActive" AND "endAt" <');
  });

  it('listCoupons mặc định: trang vượt cuối danh sách → đếm riêng để tổng vẫn đúng', async () => {
    const $queryRaw = jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ n: 5 }]);
    const findMany = jest.fn();
    const prisma = makePrisma({ coupon: { findMany }, couponRedemption: { groupBy: jest.fn() }, $queryRaw });
    const out = await mkAdmin(prisma).listCoupons({ page: 9, limit: 20 });
    expect(out.data).toEqual([]);
    expect(out.meta.total).toBe(5);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('listCoupons: nhân viên chỉ thấy mã lô do chính mình tạo (cả khi tìm theo từ khoá); ADMIN không bị lọc', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);
    const prisma = makePrisma({ coupon: { findMany, count }, couponRedemption: { groupBy: jest.fn() } });
    const staff = { id: 's1', staff: true };
    const own = { OR: [{ batch: null }, { createdById: 's1' }] };
    await mkAdmin(prisma).listCoupons({ page: 1, limit: 20, q: 'SHOPEE11-' }, staff);
    expect(findMany.mock.calls[0][0].where).toMatchObject({ code: { contains: 'SHOPEE11-' }, ...own });
    expect(findMany.mock.calls[0][0].where.batch).toBeUndefined();
    expect(count.mock.calls[0][0].where).toMatchObject(own);
    await mkAdmin(prisma).listCoupons({ page: 1, limit: 20 }, staff);
    expect(findMany.mock.calls[1][0].where).toMatchObject({ batch: null, ...own });
    await mkAdmin(prisma).listCoupons({ page: 1, limit: 20, q: 'SHOPEE11-' }, { id: 'a1', staff: false });
    expect(findMany.mock.calls[2][0].where.OR).toBeUndefined();
    expect(findMany.mock.calls[2][0].where.batch).toBeUndefined();
  });

  it('D2-03: mã CLAIM trả kèm số khách đã nhận (đếm coupon_claims); mã khác không đếm', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { id: 'c1', code: 'SHOPEE', scope: 'CLAIM', isActive: true },
      { id: 'c2', code: 'SALE10', scope: 'PUBLIC', isActive: true },
    ]);
    const claimGroupBy = jest.fn().mockResolvedValue([{ couponId: 'c1', _count: { _all: 4 } }]);
    const prisma = makePrisma({
      coupon: { findMany },
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'c1', total: 2 }, { id: 'c2', total: 2 }]),
      couponRedemption: { groupBy: jest.fn().mockResolvedValue([{ couponId: 'c1', _count: { _all: 2 } }]) },
      couponClaim: { groupBy: claimGroupBy },
    });
    const out = await mkAdmin(prisma).listCoupons({ page: 1, limit: 20 });
    expect(claimGroupBy).toHaveBeenCalledWith({ by: ['couponId'], where: { couponId: { in: ['c1'] } }, _count: { _all: true } });
    expect(out.data[0]).toMatchObject({ code: 'SHOPEE', redeemedCount: 2, claimedCount: 4 });
    expect(out.data[1]).toMatchObject({ code: 'SALE10', redeemedCount: 0, claimedCount: null });
  });

  it('updateCoupon: tắt mã (isActive=false) ghi đúng trường', async () => {
    const findUnique = jest.fn().mockResolvedValue({ id: 'c1', code: 'SALE10', startAt: new Date('2026-01-01'), endAt: new Date('2026-12-31'), usedCount: 0 });
    const update = jest.fn().mockResolvedValue({ id: 'c1', isActive: false });
    const prisma = makePrisma({ coupon: { findUnique, update }, couponRedemption: { count: jest.fn().mockResolvedValue(3) } });
    await mkAdmin(prisma).updateCoupon('c1', { isActive: false });
    expect(update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { isActive: false } });
  });

  it('updateCoupon: đặt trần chạy trong transaction có hạn chờ khoá, thua tranh khoá thì 503', async () => {
    const findUnique = jest.fn().mockResolvedValue({ id: 'c1', code: 'SALE10', scope: 'PUBLIC', startAt: new Date('2026-01-01'), endAt: new Date('2026-12-31'), usedCount: 0 });
    const update = jest.fn().mockResolvedValue({ id: 'c1' });
    const prisma = makePrisma({ coupon: { findUnique, update }, couponRedemption: { count: jest.fn().mockResolvedValue(0) } });
    await mkAdmin(prisma).updateCoupon('c1', { usageLimit: 10 });
    const tx = prisma.$transaction as jest.Mock;
    expect(tx.mock.calls[0]![1]).toEqual({ maxWait: 15_000, timeout: 60_000 });
    tx.mockRejectedValueOnce(Object.assign(new Error('canceling statement due to lock timeout 55P03'), {}));
    await expect(mkAdmin(prisma).updateCoupon('c1', { usageLimit: 10 })).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('updateCoupon: endAt trước startAt → 400; usageLimit nhỏ hơn số lượt đã dùng → 400', async () => {
    const findUnique = jest.fn().mockResolvedValue({ id: 'c1', code: 'SALE10', startAt: new Date('2026-06-01'), endAt: new Date('2026-12-31'), usedCount: 5 });
    const update = jest.fn();
    const prisma = makePrisma({ coupon: { findUnique, update }, couponRedemption: { count: jest.fn().mockResolvedValue(5) } });
    await expect(mkAdmin(prisma).updateCoupon('c1', { endAt: '2026-05-01T00:00:00.000Z' })).rejects.toThrow('Ngày kết thúc phải sau ngày bắt đầu.');
    await expect(mkAdmin(prisma).updateCoupon('c1', { usageLimit: 3 })).rejects.toThrow('đã được dùng 5 lượt');
    expect(update).not.toHaveBeenCalled();
  });

  it('updateCoupon: mã CLAIM (mã chung hoặc mã thuộc lô thẻ) không được bỏ Tổng lượt nhận hay đặt < 1 → 400; mã công khai thì bỏ được', async () => {
    const update = jest.fn().mockResolvedValue({ id: 'c1' });
    const row = (over: Record<string, unknown>) => ({
      id: 'c1',
      code: 'SHOPEE',
      startAt: new Date('2026-01-01'),
      endAt: new Date('2099-12-31'),
      usageLimit: 300,
      batch: null,
      ...over,
    });
    for (const over of [{ scope: 'CLAIM' }, { scope: 'CLAIM', batch: 'SHOPEE11', usageLimit: 1 }, { scope: 'PUBLIC', batch: 'SHOPEE11' }]) {
      const prisma = makePrisma({
        coupon: { findUnique: jest.fn().mockResolvedValue(row(over)), update },
        couponRedemption: { count: jest.fn().mockResolvedValue(0) },
      });
      await expect(mkAdmin(prisma).updateCoupon('c1', { usageLimit: null })).rejects.toThrow('Tổng lượt nhận');
      await expect(mkAdmin(prisma).updateCoupon('c1', { usageLimit: 0 })).rejects.toThrow('Tổng lượt nhận');
    }
    expect(update).not.toHaveBeenCalled();
    const prisma = makePrisma({ coupon: { findUnique: jest.fn().mockResolvedValue(row({ scope: 'PUBLIC' })), update } });
    await mkAdmin(prisma).updateCoupon('c1', { usageLimit: null });
    expect(update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { usageLimit: null } });
  });

  it('updateCoupon: đổi Tổng lượt → khoá dòng mã, đếm lại redemption và ghi usedCount = số đếm cùng lúc với usageLimit (QTAPI-01)', async () => {
    const findUnique = jest.fn().mockResolvedValue({ id: 'c1', code: 'SALE10', startAt: new Date('2026-01-01'), endAt: new Date('2099-12-31'), usageLimit: null, usedCount: 0 });
    const update = jest.fn().mockResolvedValue({ id: 'c1' });
    const $queryRaw = jest.fn().mockResolvedValue([{ id: 'c1' }]);
    const prisma = makePrisma({ coupon: { findUnique, update }, couponRedemption: { count: jest.fn().mockResolvedValue(7) }, $queryRaw });
    await mkAdmin(prisma).updateCoupon('c1', { usageLimit: 7 });
    expect($queryRaw).toHaveBeenCalledTimes(1);
    expect(($queryRaw.mock.calls[0] as unknown[])[0]).toEqual(expect.arrayContaining([expect.stringMatching(/FOR UPDATE/)]));
    expect(update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { usageLimit: 7, usedCount: 7 } });
  });

  it('updateCoupon: endAt đã qua → 400 gợi ý tắt mã (QTUI-03)', async () => {
    const findUnique = jest.fn().mockResolvedValue({ id: 'c1', code: 'SALE10', startAt: new Date('2020-01-01'), endAt: new Date('2099-12-31'), usedCount: 0 });
    const update = jest.fn();
    const prisma = makePrisma({ coupon: { findUnique, update } });
    await expect(mkAdmin(prisma).updateCoupon('c1', { endAt: '2021-01-01T00:00:00.000Z' })).rejects.toThrow(/tắt mã/);
    expect(update).not.toHaveBeenCalled();
  });

  it('updateCoupon: mã không tồn tại → 404', async () => {
    const prisma = makePrisma({ coupon: { findUnique: jest.fn().mockResolvedValue(null) } });
    await expect(mkAdmin(prisma).updateCoupon('nope', { isActive: false })).rejects.toThrow('Không tìm thấy mã giảm giá.');
  });
});

describe('AdminService.getDashboardStats (D9-06: một lượt quét bảng orders)', () => {
  const sqlText = (q: unknown): string => {
    const asSql = q as { sql?: string; strings?: readonly string[] };
    return asSql.sql ?? (Array.isArray(q) ? (q as string[]).join('?') : (asSql.strings ?? []).join('?'));
  };

  it('các số đếm theo trạng thái và ba tổng tiền đến từ MỘT truy vấn trên orders, không còn count/aggregate lẻ', async () => {
    const orderKpi = {
      total_orders: 15, pending_orders: 3, shipping_orders: 2, delivered_orders: 6, cancelled_orders: 2, returned_orders: 1,
      collected: 1500000n, gmv: 2200000n, cod_pending: 190000n,
    };
    const $queryRaw = jest.fn(async (q: unknown) => {
      const text = sqlText(q);
      if (text.includes('dealer_credit_ledgers')) return [{ outstanding: 40000n }];
      if (text.includes('return_requests')) return [{ all_refunds: 300000n, on_collected: 200000n }];
      return [orderKpi];
    });
    const order = {
      count: jest.fn(),
      aggregate: jest.fn(),
      findMany: jest.fn().mockResolvedValue([{ id: 'o1', code: 'TB1', total: 100000, status: 'DELIVERED', paymentMethod: 'COD', createdAt: new Date() }]),
    };
    const prisma = makePrisma({
      $queryRaw,
      order,
      returnRequest: { count: jest.fn().mockResolvedValue(2) },
      user: { count: jest.fn().mockResolvedValue(50) },
      product: { count: jest.fn().mockResolvedValue(20) },
      plantedTree: { count: jest.fn().mockResolvedValue(8) },
    });

    const stats = await mkAdmin(prisma).getDashboardStats();

    expect(order.count).not.toHaveBeenCalled();
    expect(order.aggregate).not.toHaveBeenCalled();
    expect($queryRaw.mock.calls.filter(([q]) => /FROM orders o\b(?![\s\S]*return_requests)/.test(sqlText(q)) && !sqlText(q).includes('return_requests'))).toHaveLength(1);
    const kpiSql = sqlText($queryRaw.mock.calls.map(([q]) => q).find((q) => sqlText(q).includes('cod_pending')));
    expect(kpiSql).toMatch(/FILTER \(WHERE o\."paymentMethod" = 'COD'.*fulfiller <> 'MERCHANT'\) AS cod_pending/);
    expect(stats).toMatchObject({
      totalOrders: 15, pendingOrders: 3, shippingOrders: 2, deliveredOrders: 6, cancelledOrders: 2, returnedOrders: 1,
      totalRevenue: 1500000 - 200000, gmv: 2200000, codPendingValue: 190000, returnRefundTotal: 300000, dealerDebtOutstanding: 40000,
      pendingReturns: 2, totalUsers: 50, totalProducts: 20, plantedTreesCount: 8,
    });
  });
});

describe('AdminService.getDashboardStats — cache số đếm người dùng 60 giây (L3-09)', () => {
  it('hai lượt liên tiếp: bảng users chỉ bị đếm một lần (hai count Prisma + một câu SQL khách vãng lai)', async () => {
    const userCount = jest.fn().mockResolvedValue(10);
    const prisma = makePrisma({
      $queryRaw: jest.fn(async () => [{}]),
      order: { findMany: jest.fn().mockResolvedValue([]) },
      returnRequest: { count: jest.fn().mockResolvedValue(0) },
      user: { count: userCount },
      product: { count: jest.fn().mockResolvedValue(1) },
      plantedTree: { count: jest.fn().mockResolvedValue(1) },
    });
    const admin = mkAdmin(prisma);
    await admin.getDashboardStats();
    await admin.getDashboardStats();
    expect(userCount).toHaveBeenCalledTimes(2);
    const guestQueries = (prisma.$queryRaw as jest.Mock).mock.calls.filter(([q]) => Array.isArray(q) && (q as string[]).join('?').includes("LIKE 'guest_%'"));
    expect(guestQueries).toHaveLength(1);
  });
});

// updateOrderStatus giờ ủy quyền toàn bộ cho OrderStatusService (assertTransition + atomic
// flip qua $transaction interactive) — cần mock $transaction thật sự GỌI callback với 1 tx
// giả lập order.updateMany, khác với `makePrisma` mặc định (chỉ resolve [] không gọi callback).
function makeStatusPrisma(order: Record<string, unknown>, finalOrder: Record<string, unknown>, flipCount = 1) {
  // flipCount=0 mô phỏng thua race (mọi câu ghi đều trượt). flipCount=1: updateMany chỉ count=1 khi
  // `where` khớp dòng trong DB — guard hoàn tiền PAID→REFUNDED không được "thắng" với đơn UNPAID.
  const row: Record<string, unknown> = { ...order };
  const txUpdateMany = jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
    if (flipCount === 0 || !Object.entries(where).every(([k, v]) => row[k] === v)) return { count: 0 };
    Object.assign(row, data);
    return { count: 1 };
  });
  const $transaction = jest.fn((cb: (tx: unknown) => Promise<unknown>) => cb({ order: { updateMany: txUpdateMany, findUniqueOrThrow: jest.fn().mockResolvedValue({ userId: order.userId }) }, orderStatusHistory: { create: jest.fn().mockResolvedValue({}) } }));
  const prisma = {
    order: {
      findFirst: jest.fn().mockResolvedValue(order),
      findUniqueOrThrow: jest.fn().mockResolvedValue(finalOrder),
    },
    $transaction,
  } as unknown as PrismaService;
  return { prisma, txUpdateMany };
}

const ADMIN_ACTOR = { id: 'admin-1', role: 'ADMIN' };

describe('AdminService.updateOrderStatus', () => {
  // C-024: admin từng đẩy được đơn chuyển khoản chưa ai trả lên DELIVERED → cộng điểm + chốt hoa hồng.
  it.each(['SHIPPING', 'DELIVERED'] as const)(
    'đơn BANK_TRANSFER chưa PAID → %s bị từ chối 400, không cộng điểm/hoa hồng',
    async (to) => {
      const order = {
        id: 'o9', code: 'TB-109', userId: 'u9', status: 'CONFIRMED', total: 250000, note: null, items: [],
        paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID', fulfiller: 'TUBU', pancakeOrderId: 'pk9',
      };
      const { prisma, txUpdateMany } = makeStatusPrisma(order, order);
      (prisma as unknown as { dealerCreditLedger: unknown }).dealerCreditLedger = { findFirst: jest.fn().mockResolvedValue(null) };

      const err = await mkAdmin(prisma).updateOrderStatus(ADMIN_ACTOR, 'o9', to).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect((err as Error).message).toContain('Đã nhận tiền');
      expect(txUpdateMany).not.toHaveBeenCalled();
      expect(loyalty.creditOrderPoints).not.toHaveBeenCalledWith('o9');
      expect(affiliate.lockCommissionsForOrder).not.toHaveBeenCalledWith('o9');
    },
  );

  it('chuyển DELIVERED → credit điểm và lock hoa hồng', async () => {
    const order = { id: 'o1', code: 'TB-100', userId: 'u1', status: 'SHIPPING', total: 200000, note: null, items: [], fulfiller: 'TUBU', pancakeOrderId: 'pk1' };
    const { prisma } = makeStatusPrisma(order, { ...order, status: 'DELIVERED' });

    const res = await mkAdmin(prisma).updateOrderStatus(ADMIN_ACTOR, 'o1', 'DELIVERED', 'Giao thành công');
    expect(res.status).toBe('DELIVERED');
    expect(loyalty.creditOrderPoints).toHaveBeenCalledWith('o1');
    expect(affiliate.lockCommissionsForOrder).toHaveBeenCalledWith('o1');
  });

  it('chuyển CANCELLED → reverse điểm và reverse hoa hồng (kèm reversal restock — items rỗng)', async () => {
    const order = { id: 'o2', code: 'TB-101', userId: 'u2', status: 'CONFIRMED', total: 300000, note: null, items: [], paymentMethod: 'COD', paymentStatus: 'UNPAID' };
    const { prisma } = makeStatusPrisma(order, { ...order, status: 'CANCELLED' });

    const res = await mkAdmin(prisma).updateOrderStatus(ADMIN_ACTOR, 'o2', 'CANCELLED', 'Khách đổi ý');
    expect(res.status).toBe('CANCELLED');
    expect(loyalty.reverseOrderPoints).toHaveBeenCalledWith('o2');
    expect(affiliate.reverseCommissionsForOrder).toHaveBeenCalledWith('o2');
  });

  describe('thua race (L5-B01): bấm Huỷ cùng lúc Kế toán bấm "Đã nhận tiền"', () => {
    const pending = {
      id: 'o5', code: 'TB-105', userId: 'u5', status: 'PENDING_PAYMENT', total: 200000, note: null, items: [],
      paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID', fulfiller: 'TUBU', pancakeOrderId: null,
    };
    const paid = { ...pending, status: 'CONFIRMED', paymentStatus: 'PAID' };

    it('đơn đã sang Đã xác nhận + PAID → 409 nói rõ trạng thái mới, không đảo điểm/hoa hồng', async () => {
      const { prisma } = makeStatusPrisma(pending, { ...paid, pancakeAttention: null }, 0);
      const err = await mkAdmin(prisma).updateOrderStatus(ADMIN_ACTOR, 'o5', 'CANCELLED', 'Khách đổi ý').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect((err as Error).message).toBe('Đơn vừa chuyển sang «Đã xác nhận» trong lúc bạn thao tác nên chưa đổi được. Tải lại đơn rồi thử lại.');
      expect(loyalty.reverseOrderPoints).not.toHaveBeenCalledWith('o5');
      expect(affiliate.reverseCommissionsForOrder).not.toHaveBeenCalledWith('o5');
    });

    it('Pancake đã huỷ nên đơn có cờ → câu báo thêm "Cần xử lý Pancake"', async () => {
      const { prisma } = makeStatusPrisma(pending, { ...paid, pancakeAttention: 'Pancake đã huỷ nhưng đơn Tubu còn hiệu lực' }, 0);
      const err = await mkAdmin(prisma).updateOrderStatus(ADMIN_ACTOR, 'o5', 'CANCELLED').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect((err as Error).message).toContain('Đơn đã vào Cần xử lý Pancake.');
    });

    it('người khác đã huỷ trước (đơn đã ở đúng trạng thái đích) → trả đơn, không báo lỗi', async () => {
      const { prisma } = makeStatusPrisma(pending, { ...pending, status: 'CANCELLED' }, 0);
      await expect(mkAdmin(prisma).updateOrderStatus(ADMIN_ACTOR, 'o5', 'CANCELLED')).resolves.toMatchObject({ status: 'CANCELLED' });
    });

    it('thua race mà trạng thái chưa đổi (đổi thanh toán/vận chuyển chen vào) → 409 không nói "chuyển sang"', async () => {
      const { prisma } = makeStatusPrisma(pending, { ...pending, paymentStatus: 'PAID' }, 0);
      const err = await mkAdmin(prisma).updateOrderStatus(ADMIN_ACTOR, 'o5', 'CANCELLED').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect((err as Error).message).toBe('Đơn vừa thay đổi thanh toán hoặc vận chuyển trong lúc bạn thao tác nên chưa đổi được. Tải lại đơn rồi thử lại.');
    });

    it('cờ Pancake có từ trước lần bấm → không nói lần bấm này đưa đơn vào Cần xử lý', async () => {
      const flagged = { ...pending, pancakeAttention: 'Lệch tổng tiền' };
      const { prisma } = makeStatusPrisma(flagged, { ...paid, pancakeAttention: 'Lệch tổng tiền' }, 0);
      const err = await mkAdmin(prisma).updateOrderStatus(ADMIN_ACTOR, 'o5', 'CANCELLED').catch((e: unknown) => e);
      expect((err as Error).message).not.toContain('Cần xử lý Pancake');
    });

    it('thắng lần lật mà webhook đã đẩy đơn đi tiếp trước lúc đọc lại → vẫn thành công, không 409', async () => {
      const cod = { ...pending, status: 'CONFIRMED', paymentMethod: 'COD', pancakeOrderId: 'pk5' };
      const { prisma } = makeStatusPrisma(cod, { ...cod, status: 'SHIPPING' });
      await expect(mkAdmin(prisma).updateOrderStatus(ADMIN_ACTOR, 'o5', 'PACKED')).resolves.toMatchObject({ status: 'SHIPPING' });
    });

    it('đóng gói thua lần huỷ khác → 409 «Đã huỷ», không có câu Pancake vì đích không phải huỷ', async () => {
      const cod = { ...pending, status: 'CONFIRMED', paymentMethod: 'COD' };
      const { prisma } = makeStatusPrisma(cod, { ...cod, status: 'CANCELLED', pancakeAttention: 'x' }, 0);
      const err = await mkAdmin(prisma).updateOrderStatus(ADMIN_ACTOR, 'o5', 'PACKED').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect((err as Error).message).toBe('Đơn vừa chuyển sang «Đã huỷ» trong lúc bạn thao tác nên chưa đổi được. Tải lại đơn rồi thử lại.');
    });
  });

  it('chuyển DELIVERED → CONFIRMED (regression) → BadRequest, không chạy side-effect', async () => {
    const order = { id: 'o3', code: 'TB-102', userId: 'u3', status: 'DELIVERED', total: 100000, note: null, items: [] };
    const { prisma } = makeStatusPrisma(order, order);

    await expect(mkAdmin(prisma).updateOrderStatus(ADMIN_ACTOR, 'o3', 'CONFIRMED')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(loyalty.reverseOrderPoints).not.toHaveBeenCalledWith('o3');
    expect(loyalty.creditOrderPoints).not.toHaveBeenCalledWith('o3');
  });

  describe('theo nhóm việc và Pancake (R2-ADMINOPS-2)', () => {
    const cod = {
      id: 'o7', code: 'TB-107', userId: 'u7', status: 'CONFIRMED', total: 200000, note: null, items: [],
      paymentMethod: 'COD', paymentStatus: 'UNPAID', fulfiller: 'TUBU', pancakeOrderId: 'pk7',
    };
    it.each([
      [['CSKH'], 'DELIVERED'],
      [['CSKH'], 'PACKED'],
      [['KHO'], 'CANCELLED'],
      [['KHO'], 'DELIVERED'],
      [['CSKH', 'KHO'], 'SHIPPING'],
    ] as const)('STAFF %j → %s bị 403, không lật trạng thái', async (perms, to) => {
      const { prisma, txUpdateMany } = makeStatusPrisma(cod, cod);
      const err = await mkAdmin(prisma)
        .updateOrderStatus({ id: 'staff-1', role: 'STAFF', staffPermissions: [...perms] }, 'o7', to)
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ForbiddenException);
      expect(txUpdateMany).not.toHaveBeenCalled();
    });

    it('CSKH huỷ được, KHO đóng gói được', async () => {
      const { prisma } = makeStatusPrisma(cod, { ...cod, status: 'CANCELLED' });
      await expect(
        mkAdmin(prisma).updateOrderStatus({ id: 's1', role: 'STAFF', staffPermissions: ['CSKH'] }, 'o7', 'CANCELLED'),
      ).resolves.toMatchObject({ status: 'CANCELLED' });
      const k = makeStatusPrisma(cod, { ...cod, status: 'PACKED' });
      await expect(
        mkAdmin(k.prisma).updateOrderStatus({ id: 's2', role: 'STAFF', staffPermissions: ['KHO'] }, 'o7', 'PACKED'),
      ).resolves.toMatchObject({ status: 'PACKED' });
    });

    it('ADMIN đánh dấu Đã giao tay cho đơn Tubu chưa lên Pancake → 400, không cộng điểm/hoa hồng', async () => {
      const order = { ...cod, id: 'o8', pancakeOrderId: null };
      const { prisma, txUpdateMany } = makeStatusPrisma(order, order);
      const err = await mkAdmin(prisma).updateOrderStatus(ADMIN_ACTOR, 'o8', 'DELIVERED').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect((err as Error).message).toContain('chưa lên Pancake');
      expect(txUpdateMany).not.toHaveBeenCalled();
      expect(loyalty.creditOrderPoints).not.toHaveBeenCalledWith('o8');
    });
  });

  it('đơn không tồn tại → throw NotFoundException', async () => {
    const prisma = makePrisma({
      order: { findFirst: jest.fn().mockResolvedValue(null) },
    });
    await expect(mkAdmin(prisma).updateOrderStatus(ADMIN_ACTOR, 'non-existent', 'CANCELLED')).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('AdminService.listOrders — lần tự đẩy Pancake kế tiếp (hi)', () => {
  it('đơn đẩy lỗi mang pancakeErrorKind và pancakeNextRetryAt; đơn đã lên Pancake thì null', async () => {
    const failed = { id: 'o1', code: 'TUBU1', type: 'RETAIL', status: 'CONFIRMED', createdAt: new Date(), pancakeOrderId: null, pancakePushStatus: 'FAILED', pancakeErrorKind: 'TRANSIENT', pancakePushAttempts: 2, pancakeLastAttemptAt: new Date(), items: [] };
    const synced = { ...failed, id: 'o2', code: 'TUBU2', pancakeOrderId: 'pk1', pancakePushStatus: 'SYNCED', pancakeErrorKind: null };
    const prisma = makePrisma({
      order: { findMany: jest.fn().mockResolvedValue([failed, synced]), count: jest.fn().mockResolvedValue(2) },
      $transaction: jest.fn().mockImplementation((arr) => Promise.all(arr)),
    });
    const res = (await mkAdmin({ ...prisma, $queryRaw: jest.fn().mockResolvedValue([]) } as unknown as PrismaService).listOrders(1, 20)) as unknown as {
      data: { code: string; pancakeErrorKind: string | null; pancakeNextRetryAt: string | null }[];
    };
    const [a, b] = res.data;
    expect(a).toMatchObject({ code: 'TUBU1', pancakeErrorKind: 'TRANSIENT' });
    expect(new Date(a!.pancakeNextRetryAt!).getTime()).toBeGreaterThan(Date.now() - 1);
    expect(b!.pancakeNextRetryAt).toBeNull();
  });
});

describe('AdminService.listOrders — "Đẩy lại Pancake" có nhận đơn không (một vị từ với retryPushByAdmin)', () => {
  const row = { id: 'o1', code: 'TUBU1', type: 'RETAIL', fulfiller: 'TUBU', status: 'CONFIRMED', paymentMethod: 'COD', paymentStatus: 'UNPAID', createdAt: new Date(), pancakeOrderId: null, pancakePushStatus: 'STALE', pancakePushAttempts: 0, pancakeLastAttemptAt: null, items: [{ id: 'i1', backorderedQty: 0 }] };
  const list = async (rows: unknown[]) => {
    const prisma = makePrisma({
      order: { findMany: jest.fn().mockResolvedValue(rows), count: jest.fn().mockResolvedValue(rows.length) },
      dealerCreditLedger: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn().mockImplementation((arr) => Promise.all(arr)),
    });
    const res = (await mkAdmin({ ...prisma, $queryRaw: jest.fn().mockResolvedValue([]) } as unknown as PrismaService).listOrders(1, 20)) as unknown as {
      data: { code: string; pancakeRetry: string | null; pancakeRetryWaitingFor: string | null }[];
    };
    return res.data;
  };

  it('NOW / WAIT (kèm việc đang chờ) / NEVER theo cổng đẩy; đơn đã lên Pancake thì null', async () => {
    const data = await list([
      row,
      { ...row, id: 'o2', code: 'TUBU2', status: 'DELIVERED' },
      { ...row, id: 'o3', code: 'TUBU3', type: 'DEALER', items: [{ id: 'i1', backorderedQty: 3 }] },
      { ...row, id: 'o4', code: 'TUBU4', hasRecyclingPickup: true, gomdonStatus: 'CREATING' },
      { ...row, id: 'o5', code: 'TUBU5', pancakeOrderId: 'pk-1', pancakePushStatus: 'SYNCED' },
    ]);
    expect(data.map((o) => [o.code, o.pancakeRetry, o.pancakeRetryWaitingFor])).toEqual([
      ['TUBU1', 'NOW', null],
      ['TUBU2', 'NEVER', null],
      ['TUBU3', 'WAIT', 'đủ hàng đặt trước'],
      ['TUBU4', 'WAIT', 'vận đơn Gomdon'],
      ['TUBU5', null, null],
    ]);
  });
});

describe('AdminService.listOrders with search', () => {
  it('tìm kiếm theo mã đơn hoặc SĐT truyền OR filter vào Prisma', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);
    const prisma = makePrisma({
      order: { findMany, count },
      $transaction: jest.fn().mockImplementation((arr) => Promise.all(arr)),
    });

    await mkAdmin({ ...prisma, $queryRaw: jest.fn().mockResolvedValue([]) } as unknown as PrismaService).listOrders(
      1,
      20,
      undefined,
      '0901234567',
    );
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: expect.arrayContaining([
            expect.objectContaining({ code: { contains: '0901234567', mode: 'insensitive' } }),
          ]),
        }),
      }),
    );
  });

  // C-027: lọc theo quan hệ `user` sinh LEFT JOIN users + OR xuyên hai bảng → Postgres phải quét cả bảng
  // orders. Tra trước id khách khớp SĐT/tên (index trigram trên users) rồi lọc orders.userId IN (...)
  // để mọi nhánh OR đều đi được index.
  it('tìm ≥ 3 ký tự: tra trước khách khớp SĐT/tên rồi lọc userId IN, không lọc theo quan hệ user', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);
    const userFindMany = jest.fn().mockResolvedValue([{ id: 'u1' }, { id: 'u2' }]);
    const prisma = makePrisma({
      order: { findMany, count },
      user: { findMany: userFindMany },
      $transaction: jest.fn().mockImplementation((arr) => Promise.all(arr)),
    });

    await mkAdmin(prisma).listOrders(1, 20, undefined, ' 0901 ');
    expect(userFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { phone: { contains: '0901' } },
            { fullName: { contains: '0901', mode: 'insensitive' } },
            { fullNameSearch: { contains: '0901' } },
          ],
        },
        select: { id: true },
      }),
    );
    const where = findMany.mock.calls[0][0].where;
    expect(where).toEqual({
      OR: [
        { code: { contains: '0901', mode: 'insensitive' } },
        { gomdonPartnerCode: { contains: '0901', mode: 'insensitive' } },
        { shippingCode: { contains: '0901', mode: 'insensitive' } },
        { pancakeOrderId: '0901' },
        { recipientSearch: { contains: '0901' } },
        { userId: { in: ['u1', 'u2'] } },
      ],
    });
    expect(count.mock.calls[0][0].where).toEqual(where);
  });

  it('không khách nào khớp → chỉ còn nhánh mã đơn / mã Gomdon', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = makePrisma({
      order: { findMany, count: jest.fn().mockResolvedValue(0) },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn().mockImplementation((arr) => Promise.all(arr)),
    });
    await mkAdmin(prisma).listOrders(1, 20, undefined, 'TB-123');
    expect(findMany.mock.calls[0][0].where).toEqual({
      OR: [
        { code: { contains: 'TB-123', mode: 'insensitive' } },
        { gomdonPartnerCode: { contains: 'TB-123', mode: 'insensitive' } },
        { shippingCode: { contains: 'TB-123', mode: 'insensitive' } },
        { pancakeOrderId: 'TB-123' },
        { recipientSearch: { contains: 'tb-123' } },
      ],
    });
  });

  // R4-ADMIN-5: Prisma `contains` dựng LIKE không escape — "%" hay "_" khớp mọi đơn và CSV xuất cả bảng.
  it('% _ \\ trong chuỗi tìm được escape ở mọi nhánh LIKE (đơn, tên/SĐT khách, tên người nhận); mã Pancake so nguyên văn', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const userFindMany = jest.fn().mockResolvedValue([]);
    const prisma = makePrisma({
      order: { findMany, count: jest.fn().mockResolvedValue(0) },
      user: { findMany: userFindMany },
      $transaction: jest.fn().mockImplementation((arr) => Promise.all(arr)),
    });
    const raw = String.raw`A%_\b`;
    const esc = String.raw`A\%\_\\b`;
    await mkAdmin(prisma).listOrders(1, 20, undefined, raw);
    expect(userFindMany.mock.calls[0][0].where.OR).toEqual([
      { phone: { contains: esc } },
      { fullName: { contains: esc, mode: 'insensitive' } },
      { fullNameSearch: { contains: esc.toLowerCase() } },
    ]);
    expect(findMany.mock.calls[0][0].where).toEqual({
      OR: [
        { code: { contains: esc, mode: 'insensitive' } },
        { gomdonPartnerCode: { contains: esc, mode: 'insensitive' } },
        { shippingCode: { contains: esc, mode: 'insensitive' } },
        { pancakeOrderId: raw },
        { recipientSearch: { contains: esc.toLowerCase() } },
      ],
    });
  });

  // R4-ADMIN-4: Sức khoẻ hệ thống và Pancake POS hiện mã đơn Pancake dạng "#900033"; admin dán nguyên vào ô tìm.
  it('bỏ "#" đứng trước chuỗi tìm (mã Pancake / mã đơn chép kèm #)', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = makePrisma({
      order: { findMany, count: jest.fn().mockResolvedValue(0) },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn().mockImplementation((arr) => Promise.all(arr)),
    });
    await mkAdmin({ ...prisma, $queryRaw: jest.fn().mockResolvedValue([]) } as unknown as PrismaService).listOrders(
      1,
      20,
      undefined,
      ' # 900033 ',
    );
    const or = findMany.mock.calls[0][0].where.OR;
    expect(or).toEqual(expect.arrayContaining([{ pancakeOrderId: '900033' }, { code: { contains: '900033', mode: 'insensitive' } }]));
  });

  // R4-ADMIN-4: SĐT người nhận chép từ Excel mất số 0 đầu ("911222333") vẫn tra được index SĐT người nhận.
  it('SĐT người nhận thiếu số 0 đầu → tra trước theo đủ dạng 0… / +84… / 84…', async () => {
    const $queryRaw = jest.fn().mockResolvedValue([{ id: 'o9' }]);
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = makePrisma({
      order: { findMany, count: jest.fn().mockResolvedValue(0) },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn().mockImplementation((arr) => Promise.all(arr)),
    });
    await mkAdmin({ ...prisma, $queryRaw } as unknown as PrismaService).listOrders(1, 20, undefined, '911222333');
    expect($queryRaw.mock.calls[0]).toContainEqual(['0911222333', '+84911222333', '84911222333']);
    expect(findMany.mock.calls[0][0].where.OR).toEqual(expect.arrayContaining([{ id: { in: ['o9'] } }]));
  });

  it('quá nhiều khách khớp (tìm quá chung) → giữ lọc theo quan hệ user để không cắt bớt kết quả', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const many = Array.from({ length: 1001 }, (_, i) => ({ id: `u${i}` }));
    const prisma = makePrisma({
      order: { findMany, count: jest.fn().mockResolvedValue(0) },
      user: { findMany: jest.fn().mockResolvedValue(many) },
      $transaction: jest.fn().mockImplementation((arr) => Promise.all(arr)),
    });
    await mkAdmin(prisma).listOrders(1, 20, undefined, 'Nguyễn');
    expect(findMany.mock.calls[0][0].where.OR).toEqual(
      expect.arrayContaining([
        { user: { phone: { contains: 'Nguyễn' } } },
        { user: { fullName: { contains: 'Nguyễn', mode: 'insensitive' } } },
      ]),
    );
  });

  it('chuỗi tìm < 3 ký tự (trigram không dùng được) → không tra trước, giữ lọc theo quan hệ user', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const userFindMany = jest.fn();
    const prisma = makePrisma({
      order: { findMany, count: jest.fn().mockResolvedValue(0) },
      user: { findMany: userFindMany },
      $transaction: jest.fn().mockImplementation((arr) => Promise.all(arr)),
    });
    await mkAdmin(prisma).listOrders(1, 20, undefined, '09');
    expect(userFindMany).not.toHaveBeenCalled();
    expect(findMany.mock.calls[0][0].where.OR).toEqual(
      expect.arrayContaining([{ user: { phone: { contains: '09' } } }]),
    );
  });
});

// C-024 yêu cầu 3: web admin dựng nút trạng thái + nút "Đã nhận tiền" từ API thay vì tự đoán.
describe('AdminService.listOrders — allowedTransitions + canConfirmPayment (C-024)', () => {
  const row = (o: Record<string, unknown>) => ({
    id: String(o.code),
    type: 'RETAIL',
    fulfiller: 'TUBU',
    pancakeOrderId: `pk-${String(o.code)}`,
    paymentMethod: 'BANK_TRANSFER',
    paymentStatus: 'UNPAID',
    createdAt: new Date('2026-11-19T01:00:00Z'),
    items: [],
    user: null,
    ...o,
  });
  const list = async (
    items: Record<string, unknown>[],
    debits: { refId: string }[] = [],
    viewer?: { role: string; staffPermissions?: string[] },
    lateRefunds: { orderId: string }[] = [],
  ) => {
    const prisma = makePrisma({
      order: { findMany: jest.fn().mockResolvedValue(items.map(row)), count: jest.fn().mockResolvedValue(items.length) },
      dealerCreditLedger: { findMany: jest.fn().mockResolvedValue(debits) },
      orderCustomerRefund: { findMany: jest.fn().mockResolvedValue(lateRefunds) },
      $transaction: jest.fn().mockImplementation((arr) => Promise.all(arr)),
    });
    const res = (await mkAdmin(prisma).listOrders(
      1, 20, undefined, undefined, undefined, undefined, undefined, undefined, undefined, viewer,
    )) as unknown as {
      data: { code: string; allowedTransitions: string[]; canConfirmPayment: boolean; canRecordLatePayment: boolean }[];
    };
    return Object.fromEntries(res.data.map((o) => [o.code, o])) as Record<
      string,
      { allowedTransitions: string[]; canConfirmPayment: boolean; canRecordLatePayment: boolean }
    >;
  };

  it('nút theo người xem: CSKH chỉ Huỷ, KHO chỉ Đóng gói; đơn Tubu chưa lên Pancake không có Giao vận/Đã giao (R2-ADMINOPS-2)', async () => {
    const orders = [
      { code: 'C', status: 'CONFIRMED', paymentMethod: 'COD' },
      { code: 'N', status: 'CONFIRMED', paymentMethod: 'COD', pancakeOrderId: null },
    ];
    const cskh = await list(orders, [], { role: 'STAFF', staffPermissions: ['CSKH'] });
    expect(cskh.C!.allowedTransitions).toEqual(['CANCELLED']);
    const kho = await list(orders, [], { role: 'STAFF', staffPermissions: ['KHO'] });
    expect(kho.C!.allowedTransitions).toEqual(['PACKED']);
    const admin = await list(orders, [], { role: 'ADMIN' });
    expect(admin.C!.allowedTransitions).toEqual(['PACKED', 'SHIPPING', 'DELIVERED', 'CANCELLED']);
    expect(admin.N!.allowedTransitions).toEqual(['PACKED', 'CANCELLED']);
  });

  it('Kế toán (B18): thấy đơn nhưng không nút trạng thái nào, có nút Đã nhận tiền, SĐT che còn 3 số cuối; ADMIN/CSKH thấy đủ', async () => {
    const orders = [
      {
        code: 'K',
        status: 'PENDING_PAYMENT',
        user: { id: 'u1', phone: '0912345678', fullName: 'Khách A' },
        shippingAddress: { recipient: 'B', phone: '0987654321', address: 'Hà Nội' },
        note: 'gọi 0912 345 678 trước, CK FT26270123456789 số tiền 12.500.000đ',
        endCustomerKey: '0933444555',
        recyclingNote: 'liên hệ 0944 555 666',
      },
    ];
    const kt = await list(orders, [], { role: 'STAFF', staffPermissions: ['KE_TOAN'] });
    expect(kt.K).toMatchObject({
      allowedTransitions: [],
      canConfirmPayment: true,
      user: { phone: '*******678', fullName: 'Khách A' },
      shippingAddress: { phone: '*******321', recipient: 'B', address: 'Hà Nội' },
    });
    const ktRow = kt.K as unknown as { note: string; endCustomerKey: string; recyclingNote: string };
    expect(ktRow.note).not.toContain('0912');
    expect(ktRow.note).toContain('FT26270123456789');
    expect(ktRow.note).toContain('12.500.000đ');
    expect(ktRow.endCustomerKey).toBe('*******555');
    expect(ktRow.recyclingNote).not.toContain('0944');
    for (const viewer of [{ role: 'ADMIN' }, { role: 'STAFF', staffPermissions: ['CSKH'] }]) {
      const full = await list(orders, [], viewer);
      expect(full.K).toMatchObject({ user: { phone: '0912345678' }, shippingAddress: { phone: '0987654321' }, endCustomerKey: '0933444555' });
    }
  });

  it('ghi chú nội bộ CSKH (w51-01): kèm tên người lưu; Kế toán thấy SĐT trong ghi chú bị che; đơn không có ghi chú trả null', async () => {
    const at = new Date('2026-11-28T14:00:00.000Z');
    const items = [
      { code: 'S', status: 'CONFIRMED', paymentMethod: 'COD', staffNote: { note: 'Gọi 0912345678 trước khi giao', updatedAt: at, updatedById: 'cskh-1' } },
      { code: 'E', status: 'CONFIRMED', paymentMethod: 'COD', staffNote: null },
    ];
    const run = async (viewer: { role: string; staffPermissions?: string[] }) => {
      const prisma = makePrisma({
        order: { findMany: jest.fn().mockResolvedValue(items.map(row)), count: jest.fn().mockResolvedValue(items.length) },
        dealerCreditLedger: { findMany: jest.fn().mockResolvedValue([]) },
        orderCustomerRefund: { findMany: jest.fn().mockResolvedValue([]) },
        user: { findMany: jest.fn().mockResolvedValue([{ id: 'cskh-1', fullName: 'Lan CSKH' }]) },
        $transaction: jest.fn().mockImplementation((arr) => Promise.all(arr)),
      });
      const res = (await mkAdmin(prisma).listOrders(1, 20, undefined, undefined, undefined, undefined, undefined, undefined, undefined, viewer)) as unknown as {
        data: { code: string; staffNote: unknown }[];
      };
      return Object.fromEntries(res.data.map((o) => [o.code, o.staffNote]));
    };
    const admin = await run({ role: 'ADMIN' });
    expect(admin.S).toEqual({ note: 'Gọi 0912345678 trước khi giao', updatedAt: at.toISOString(), updatedById: 'cskh-1', updatedByName: 'Lan CSKH' });
    expect(admin.E).toBeNull();
    const kt = await run({ role: 'STAFF', staffPermissions: ['KE_TOAN'] });
    expect(kt.S).toMatchObject({ note: 'Gọi *******678 trước khi giao', updatedByName: 'Lan CSKH' });
  });

  it('trả deliveredEffectsAt để màn admin biết đơn DELIVERED nào chưa xong việc sau giao (nút chạy lại)', async () => {
    const done = new Date('2026-10-02T00:00:00.000Z');
    const by = (await list([
      { code: 'D1', status: 'DELIVERED', paymentMethod: 'COD', deliveredEffectsAt: null },
      { code: 'D2', status: 'DELIVERED', paymentMethod: 'COD', deliveredEffectsAt: done },
    ])) as unknown as Record<string, { deliveredEffectsAt: Date | null }>;
    expect(by.D1).toHaveProperty('deliveredEffectsAt', null);
    expect(by.D2!.deliveredEffectsAt).toEqual(done);
  });

  it('chuyển khoản lẻ chưa trả: không có SHIPPING/DELIVERED, có nút Đã nhận tiền', async () => {
    const by = await list([{ code: 'A', status: 'PENDING_PAYMENT' }, { code: 'B', status: 'PACKED' }]);
    expect(by.A).toMatchObject({ allowedTransitions: ['CANCELLED'], canConfirmPayment: true });
    expect(by.B).toMatchObject({ allowedTransitions: ['CANCELLED'], canConfirmPayment: true });
  });

  it('đã PAID / COD / ZaloPay / đơn huỷ → không có nút Đã nhận tiền; DELIVERED chỉ còn RETURNED', async () => {
    const by = await list([
      { code: 'P', status: 'CONFIRMED', paymentStatus: 'PAID' },
      { code: 'C', status: 'CONFIRMED', paymentMethod: 'COD' },
      { code: 'Z', status: 'PENDING_PAYMENT', paymentMethod: 'ZALOPAY' },
      { code: 'X', status: 'CANCELLED' },
      { code: 'D', status: 'DELIVERED', paymentStatus: 'PAID' },
    ]);
    expect(by.P).toMatchObject({ allowedTransitions: ['PACKED', 'SHIPPING', 'DELIVERED', 'CANCELLED'], canConfirmPayment: false });
    expect(by.C).toMatchObject({ allowedTransitions: ['PACKED', 'SHIPPING', 'DELIVERED', 'CANCELLED'], canConfirmPayment: false });
    expect(by.Z).toMatchObject({ canConfirmPayment: false });
    expect(by.Z?.allowedTransitions).not.toContain('DELIVERED');
    expect(by.X).toMatchObject({ allowedTransitions: [], canConfirmPayment: false });
    expect(by.D).toMatchObject({ allowedTransitions: ['RETURNED'], canConfirmPayment: false });
  });

  it('nút "Ghi nhận tiền về muộn" tắt khi đơn đã có khoản tiền về muộn (webhook hay admin khác đã ghi) — R2-ADMINOPS-3', async () => {
    const orders = [
      { code: 'X1', status: 'CANCELLED' },
      { code: 'X2', status: 'CANCELLED' },
    ];
    const by = await list(orders, [], undefined, [{ orderId: 'X2' }]);
    expect(by.X1).toMatchObject({ canRecordLatePayment: true });
    expect(by.X2).toMatchObject({ canRecordLatePayment: false });
  });

  it('đơn đại lý: công nợ giao được; trả trước chưa trả bị khoá giao; nút xác nhận đại lý ở panel riêng', async () => {
    const by = await list(
      [
        { code: 'DC', id: 'dc', type: 'DEALER', status: 'CONFIRMED' },
        { code: 'DP', id: 'dp', type: 'DEALER', status: 'PENDING_PAYMENT' },
      ],
      [{ refId: 'dc' }],
    );
    expect(by.DC?.allowedTransitions).toContain('DELIVERED');
    expect(by.DP?.allowedTransitions).not.toContain('SHIPPING');
    expect(by.DC?.canConfirmPayment).toBe(false);
    expect(by.DP?.canConfirmPayment).toBe(false);
  });
});

describe('AdminService.listPendingMerchantProducts & reviewMerchantProduct', () => {
  /** Dòng ảnh do truy vấn thô trả: chỉ mã băm của base64, không có chính ảnh. */
  const imgRow = (id: string, over: Record<string, unknown> = {}) => ({ id, thumb: null, images: [], draftThumb: null, draftImages: null, ...over });

  function pendingPrisma(rows: unknown[], imageRows: unknown[] = rows.map((r) => imgRow((r as { id: string }).id)), links: { variations?: unknown[]; stores?: unknown[] } = {}) {
    const findMany = jest.fn().mockResolvedValue(rows);
    const count = jest.fn().mockResolvedValue(rows.length);
    const queryRaw = jest.fn().mockResolvedValue(imageRows);
    const variationFindMany = jest.fn().mockResolvedValue(links.variations ?? []);
    const variationFindUnique = jest.fn();
    const storefrontFindMany = jest.fn().mockResolvedValue(links.stores ?? []);
    const storefrontFindUnique = jest.fn();
    const prisma = makePrisma({
      product: { findMany, count },
      variation: { findMany: variationFindMany, findUnique: variationFindUnique },
      storefront: { findMany: storefrontFindMany, findUnique: storefrontFindUnique },
      $queryRaw: queryRaw,
      $transaction: jest.fn((arr) => Promise.all(arr)),
    });
    const queries = () => findMany.mock.calls.length + count.mock.calls.length + queryRaw.mock.calls.length + variationFindMany.mock.calls.length + storefrontFindMany.mock.calls.length + variationFindUnique.mock.calls.length + storefrontFindUnique.mock.calls.length;
    return { prisma, findMany, queryRaw, variationFindMany, variationFindUnique, storefrontFindMany, storefrontFindUnique, queries };
  }

  it('limit=100 (web cũ) bị kẹp còn 50 dòng, meta phản ánh trần thật', async () => {
    const { prisma, findMany } = pendingPrisma([{ id: 'p1', name: 'A', approvalStatus: 'PENDING_REVIEW', editDraft: null }]);
    const res = await mkAdmin(prisma).listPendingMerchantProducts(2, 100);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 50, take: 50 }));
    expect(JSON.stringify(res)).toContain('"limit":50');
  });

  it('listPendingMerchantProducts lấy sản phẩm chờ duyệt và sản phẩm đang bán có bản sửa chờ duyệt, có phân trang thật', async () => {
    const { prisma, findMany } = pendingPrisma([{ id: 'p1', name: 'Nước giặt sinh học', approvalStatus: 'PENDING_REVIEW', editDraft: null }]);
    const res = await mkAdmin(prisma).listPendingMerchantProducts(1, 20);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { OR: [{ approvalStatus: 'PENDING_REVIEW' }, { editDraft: { isNot: null } }] },
        skip: 0,
        take: 20,
      }),
    );
    expect(res.data).toHaveLength(1);
    expect(res.meta).toMatchObject({ page: 1, limit: 20, total: 1 });
  });

  it('R3-MERCHANT-4: dòng có bản sửa hiện nội dung MỚI để admin duyệt, kèm nội dung đang bán để đối chiếu', async () => {
    const updatedAt = new Date();
    const live = { id: 'p1', name: 'Nến thơm', description: 'Mô tả cũ', shortDesc: 'cũ', approvalStatus: 'APPROVED', pancakeLinkCode: null };
    const editDraft = { name: 'Nến thơm sả', description: 'Mô tả mới', shortDesc: 'mới', updatedAt };
    const { prisma } = pendingPrisma(
      [{ ...live, editDraft }, { id: 'p2', name: 'Mới', approvalStatus: 'PENDING_REVIEW', editDraft: null }],
      [imgRow('p1', { thumb: 'a.jpg', images: ['a.jpg'], draftThumb: 'b.jpg', draftImages: ['b.jpg'] }), imgRow('p2')],
    );
    const res = await mkAdmin(prisma).listPendingMerchantProducts(1, 20);
    const [edit, fresh] = res.data as unknown as Record<string, unknown>[];
    expect(edit).toMatchObject({
      id: 'p1', name: 'Nến thơm sả', description: 'Mô tả mới', thumbnail: 'b.jpg', images: ['b.jpg'], isEdit: true,
      live: { name: 'Nến thơm', description: 'Mô tả cũ', shortDesc: 'cũ', thumbnail: 'a.jpg' },
    });
    expect(edit).not.toHaveProperty('editDraft');
    expect((edit as { editVersion: string }).editVersion).toBe(updatedAt.toISOString());
    expect(fresh).toMatchObject({ id: 'p2', name: 'Mới', isEdit: false, live: null, editVersion: null });
  });

  describe('L3-02: payload nhẹ và số truy vấn cố định', () => {
    const product = (i: number, over: Record<string, unknown> = {}) => ({
      id: `p${i}`, name: `SP ${i}`, approvalStatus: 'PENDING_REVIEW', storefrontId: 'sf1', pancakeLinkCode: null, editDraft: null, ...over,
    });

    it('findMany dùng select, không lấy cột ảnh; ảnh lấy bằng một truy vấn thô cho cả trang', async () => {
      const { prisma, findMany, queryRaw } = pendingPrisma([product(1), product(2)]);
      await mkAdmin(prisma).listPendingMerchantProducts(1, 20);
      const arg = findMany.mock.calls[0]![0] as { include?: unknown; select: Record<string, unknown> };
      expect(arg.include).toBeUndefined();
      expect(arg.select).not.toHaveProperty('images');
      expect(arg.select).not.toHaveProperty('thumbnail');
      expect(arg.select.editDraft).toMatchObject({ select: expect.not.objectContaining({ images: true, thumbnail: true }) });
      expect(queryRaw).toHaveBeenCalledTimes(1);
    });

    it('ảnh base64 đi ra thành đường dẫn admin theo mã băm, ảnh https và đường dẫn công khai giữ nguyên, không có data:image', async () => {
      const { prisma } = pendingPrisma(
        [product(1), product(2, { editDraft: { name: 'n', description: 'd', shortDesc: null, updatedAt: new Date() } })],
        [
          imgRow('p1', { thumb: 'data:0123456789', images: ['data:0123456789', 'https://cdn/x.jpg'] }),
          imgRow('p2', { thumb: '/public-image/product/p2/0?v=aaaaaaaaaaaaaaaa', images: [], draftThumb: 'data:abcdef0123', draftImages: ['data:abcdef0123'] }),
        ],
      );
      const res = await mkAdmin(prisma).listPendingMerchantProducts(1, 20);
      const [a, b] = res.data as unknown as { thumbnail: string; images: string[]; live: { thumbnail: string } | null }[];
      expect(a!.thumbnail).toBe('/admin/merchant-products/p1/images/product/thumb?v=0123456789');
      expect(a!.images).toEqual(['/admin/merchant-products/p1/images/product/0?v=0123456789', 'https://cdn/x.jpg']);
      expect(b!.thumbnail).toBe('/admin/merchant-products/p2/images/draft/thumb?v=abcdef0123');
      expect(b!.images).toEqual(['/admin/merchant-products/p2/images/draft/0?v=abcdef0123']);
      expect(b!.live!.thumbnail).toBe('/public-image/product/p2/0?v=aaaaaaaaaaaaaaaa');
      expect(JSON.stringify(res)).not.toContain('data:image');
    });

    it('số truy vấn không tăng theo số dòng, kể cả khi mọi dòng đều có mã Pancake', async () => {
      const run = async (n: number) => {
        const rows = Array.from({ length: n }, (_, i) => product(i, { pancakeLinkCode: `PK-${i}` }));
        const h = pendingPrisma(rows);
        await mkAdmin(h.prisma).listPendingMerchantProducts(1, 50);
        expect(h.variationFindUnique).not.toHaveBeenCalled();
        expect(h.storefrontFindUnique).not.toHaveBeenCalled();
        return h.queries();
      };
      const few = await run(2);
      const many = await run(40);
      expect(many).toBe(few);
      expect(many).toBeLessThanOrEqual(5);
    });

    it('liên kết Pancake của cả trang gom thành một truy vấn biến thể và một truy vấn gian hàng', async () => {
      const variation = (code: string, productId: string) => ({
        pancakeId: code, name: `BT ${code}`, stock: 5, retailPrice: 100, salePrice: null, isActive: true,
        product: {
          id: productId, name: 'Gốc', slug: 'goc', brand: 'B', brandId: 'b1', brandRef: null, isActive: true, approvalStatus: 'APPROVED', soldApp: 3, soldExternal: 2,
          reviewCount: 1, storefrontId: null, storefront: null, _count: { variations: 2 },
        },
      });
      const { prisma, variationFindMany, storefrontFindMany } = pendingPrisma(
        [product(1, { pancakeLinkCode: ' PK-1 ' }), product(2, { pancakeLinkCode: 'PK-2' }), product(3)],
        undefined,
        { variations: [variation('PK-1', 'p1'), variation('PK-2', 'origin')], stores: [{ id: 'sf1', brandId: 'b1' }] },
      );
      const res = await mkAdmin(prisma).listPendingMerchantProducts(1, 20);
      expect(variationFindMany).toHaveBeenCalledTimes(1);
      expect(variationFindMany.mock.calls[0]![0].where).toEqual({ pancakeId: { in: ['PK-1', 'PK-2'] } });
      expect(storefrontFindMany).toHaveBeenCalledTimes(1);
      const [a, b, c] = res.data as unknown as { pancakeLink: { state: string; brandMatchesStore: boolean; origin: { id: string } | null } | null }[];
      expect(a!.pancakeLink).toMatchObject({ state: 'LINKED', origin: null, brandMatchesStore: true });
      expect(b!.pancakeLink).toMatchObject({ state: 'TAKEOVER', origin: { id: 'origin' }, brandMatchesStore: true });
      expect(c!.pancakeLink).toBeNull();
    });

    it('mã không có biến thể nào → UNAVAILABLE', async () => {
      const { prisma } = pendingPrisma([product(1, { pancakeLinkCode: 'PK-X' })]);
      const res = await mkAdmin(prisma).listPendingMerchantProducts(1, 20);
      expect((res.data[0] as unknown as { pancakeLink: unknown }).pancakeLink).toMatchObject({ code: 'PK-X', state: 'UNAVAILABLE', variation: null });
    });
  });

  describe('L3-02: ảnh của sản phẩm chờ duyệt qua route admin', () => {
    const PNG = 'data:image/png;base64,iVBORw0KGgo=';
    it.each([['product', 'thumb'], ['product', 2], ['draft', 'thumb'], ['draft', 0]] as const)('nguồn %s, ô %s → byte ảnh', async (source, slot) => {
      const queryRaw = jest.fn().mockResolvedValue([{ image: PNG }]);
      const out = await mkAdmin(makePrisma({ $queryRaw: queryRaw })).merchantProductImage('p1', source, slot);
      expect(out.mime).toBe('image/png');
      expect(queryRaw).toHaveBeenCalledTimes(1);
    });
    it('không có dòng hoặc không phải raster → 404', async () => {
      await expect(mkAdmin(makePrisma({ $queryRaw: jest.fn().mockResolvedValue([]) })).merchantProductImage('p1', 'product', 0)).rejects.toThrow('Không tìm thấy ảnh.');
      await expect(
        mkAdmin(makePrisma({ $queryRaw: jest.fn().mockResolvedValue([{ image: 'data:image/svg+xml;base64,PHN2Zz4=' }]) })).merchantProductImage('p1', 'draft', 'thumb'),
      ).rejects.toThrow('Không tìm thấy ảnh.');
    });
  });

  describe('R3-MERCHANT-4: duyệt hoặc từ chối bản sửa của sản phẩm đang bán', () => {
    const updatedAt = new Date('2026-10-14T03:00:00Z');
    const draft = { id: 'd1', productId: 'p1', name: 'Nến thơm sả', description: 'Mô tả mới', shortDesc: 'mới', images: ['b.jpg'], thumbnail: 'b.jpg', updatedAt };
    const product = { id: 'p1', name: 'Nến thơm', approvalStatus: 'APPROVED', storefront: { ownerUserId: 'owner-1' }, editDraft: draft };
    const invalidateRegistry = jest.fn();
    const mkReviewer = (prisma: PrismaService) => {
      const svc = mkAdmin(prisma) as unknown as { imageResize: unknown };
      svc.imageResize = { invalidateRegistry };
      return svc as unknown as ReturnType<typeof mkAdmin>;
    };

    function setup(over: { taken?: number } = {}) {
      invalidateRegistry.mockClear();
      (notifications.notify as jest.Mock).mockClear();
      const productUpdate = jest.fn().mockResolvedValue({});
      const productUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
      const draftDeleteMany = jest.fn().mockResolvedValue({ count: over.taken ?? 1 });
      const prisma = makePrisma({
        product: {
          findUnique: jest.fn().mockResolvedValue(product),
          findUniqueOrThrow: jest.fn().mockResolvedValue({ ...product, approvalStatus: 'APPROVED' }),
          update: productUpdate,
          updateMany: productUpdateMany,
        },
        productEditDraft: { deleteMany: draftDeleteMany },
        variation: { findFirst: jest.fn() },
        merchantPancakeLink: { findFirst: jest.fn() },
      });
      (prisma as unknown as { $transaction: jest.Mock }).$transaction = jest.fn((cb: (tx: unknown) => unknown) => cb(prisma));
      return { prisma, productUpdate, productUpdateMany, draftDeleteMany };
    }

    it('duyệt → nội dung mới ghi đè sản phẩm, bản chờ bị xoá, sản phẩm vẫn APPROVED và không đụng liên kết Pancake', async () => {
      const { prisma, productUpdate, productUpdateMany, draftDeleteMany } = setup();
      await mkReviewer(prisma).reviewMerchantProduct('admin-1', 'p1', true, undefined, false, updatedAt.toISOString());
      expect(invalidateRegistry).toHaveBeenCalledTimes(1);
      expect(draftDeleteMany).toHaveBeenCalledWith({ where: { id: 'd1', updatedAt } });
      expect(productUpdate).toHaveBeenCalledWith({
        where: { id: 'p1' },
        data: { name: 'Nến thơm sả', description: 'Mô tả mới', shortDesc: 'mới', images: ['b.jpg'], thumbnail: 'b.jpg', rejectReason: null },
      });
      expect(productUpdateMany).not.toHaveBeenCalled();
      expect(notifications.notify).toHaveBeenCalledWith('owner-1', 'MERCHANT_PRODUCT_EDIT_APPROVED', expect.objectContaining({ product_name: 'Nến thơm sả' }));
    });

    it('duyệt bản sửa có ảnh đầu base64: thumbnail ghi đường dẫn tới ảnh đầu, không chép lại cả ảnh; ảnh https giữ nguyên', async () => {
      const DATA = `data:image/png;base64,${Buffer.alloc(300, 1).toString('base64')}`;
      const { prisma, productUpdate } = setup();
      (prisma.product.findUnique as jest.Mock).mockResolvedValue({ ...product, editDraft: { ...draft, images: [DATA, 'https://x/y.jpg'], thumbnail: DATA } });
      await mkReviewer(prisma).reviewMerchantProduct('admin-1', 'p1', true, undefined, false, updatedAt.toISOString());
      const data = productUpdate.mock.calls[0][0].data;
      expect(data.images[0]).toBe(DATA);
      expect(data.thumbnail).toMatch(/^\/public-image\/product\/p1\/0\?v=[0-9a-f]{16}$/);
    });

    it('từ chối → nội dung đang bán giữ nguyên, bản chờ bị xoá, lý do lưu ở rejectReason, đối tác được báo', async () => {
      const { prisma, productUpdate, productUpdateMany } = setup();
      await mkReviewer(prisma).reviewMerchantProduct('admin-1', 'p1', false, 'Ảnh vi phạm bản quyền', false, updatedAt.toISOString());
      expect(invalidateRegistry).not.toHaveBeenCalled();
      expect(productUpdate).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { rejectReason: 'Ảnh vi phạm bản quyền' } });
      expect(productUpdateMany).not.toHaveBeenCalled();
      expect(notifications.notify).toHaveBeenCalledWith(
        'owner-1',
        'MERCHANT_PRODUCT_EDIT_REJECTED',
        expect.objectContaining({ product_name: 'Nến thơm', reason: 'Ảnh vi phạm bản quyền' }),
      );
    });

    it('bản chờ vừa được admin khác xử lý hoặc đối tác vừa sửa tiếp (xoá có điều kiện trượt) → 409 MERCHANT_PRODUCT_EDIT_STALE, không ghi gì', async () => {
      const { prisma, productUpdate } = setup({ taken: 0 });
      await expect(
        mkAdmin(prisma).reviewMerchantProduct('admin-2', 'p1', true, undefined, false, updatedAt.toISOString()),
      ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: MERCHANT_PRODUCT_EDIT_STALE }) });
      expect(productUpdate).not.toHaveBeenCalled();
    });

    it('bấm trên dòng đã cũ: bản chờ đã đổi (đối tác sửa tiếp) hoặc không còn → 409, không đụng sản phẩm, không rơi sang đường duyệt cả sản phẩm', async () => {
      const { prisma, productUpdate, productUpdateMany, draftDeleteMany } = setup();
      const stale = new Date('2026-10-14T02:00:00Z').toISOString();
      await expect(mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true, undefined, false, stale)).rejects.toBeInstanceOf(ConflictException);
      await expect(mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', false, 'x', false, stale)).rejects.toBeInstanceOf(ConflictException);
      expect(draftDeleteMany).not.toHaveBeenCalled();
      expect(productUpdate).not.toHaveBeenCalled();
      expect(productUpdateMany).not.toHaveBeenCalled();
      expect(notifications.notify).not.toHaveBeenCalled();
    });

    it('dòng mang phiên bản bản sửa nhưng sản phẩm không còn bản chờ → 409, KHÔNG từ chối cả sản phẩm đang bán', async () => {
      const { prisma, productUpdate, productUpdateMany } = setup();
      (prisma.product.findUnique as jest.Mock).mockResolvedValue({ ...product, editDraft: null });
      await expect(
        mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', false, 'x', false, updatedAt.toISOString()),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(productUpdateMany).not.toHaveBeenCalled();
      expect(productUpdate).not.toHaveBeenCalled();
      expect(notifications.notify).not.toHaveBeenCalled();
    });

    it('dòng không mang phiên bản (không phải bản sửa) mà sản phẩm đã APPROVED → CAS chỉ nhận PENDING_REVIEW nên 409 đã xử lý, không đổi trạng thái hay gỡ liên kết', async () => {
      const { prisma, productUpdate, productUpdateMany } = setup();
      productUpdateMany.mockImplementation(async ({ where }: { where: { approvalStatus: string } }) => ({
        count: where.approvalStatus === 'PENDING_REVIEW' ? 0 : 1,
      }));
      (prisma.product.findUnique as jest.Mock).mockResolvedValue({ ...product, editDraft: null });
      await expect(mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', false, 'x')).rejects.toMatchObject({
        status: 409,
        response: expect.objectContaining({ code: MERCHANT_PRODUCT_ALREADY_REVIEWED }),
      });
      await expect(mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true)).rejects.toBeInstanceOf(ConflictException);
      expect(productUpdateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'p1', approvalStatus: 'PENDING_REVIEW' } }));
      expect(productUpdate).not.toHaveBeenCalled();
      expect(notifications.notify).not.toHaveBeenCalled();
    });

    it('duyệt ghi approvedAt (lần đầu được duyệt bán), từ chối xoá approvedAt', async () => {
      const { prisma, productUpdateMany } = setup();
      (prisma.product.findUnique as jest.Mock).mockResolvedValue({ ...product, editDraft: null });
      await mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true).catch(() => undefined);
      await mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', false, 'x').catch(() => undefined);
      const datas = productUpdateMany.mock.calls.map((c) => c[0].data);
      expect(datas[0]).toMatchObject({ approvalStatus: 'APPROVED', approvedAt: expect.any(Date) });
      expect(datas[1]).toMatchObject({ approvalStatus: 'REJECTED' });
      expect(datas[1]).toMatchObject({ approvedAt: null });
    });

    it('dòng không mang phiên bản mà sản phẩm có bản chờ (client cũ) → 409, không duyệt/từ chối cả sản phẩm', async () => {
      const { prisma, productUpdate, productUpdateMany, draftDeleteMany } = setup();
      productUpdateMany.mockResolvedValue({ count: 0 });
      await expect(mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', false, 'x')).rejects.toBeInstanceOf(ConflictException);
      expect(draftDeleteMany).not.toHaveBeenCalled();
      expect(productUpdate).not.toHaveBeenCalled();
    });
  });

  it('reviewMerchantProduct duyệt APPROVED', async () => {
    const product = { id: 'p1', name: 'Nước giặt', approvalStatus: 'PENDING_REVIEW', thumbnail: null, images: [] };
    const prisma = makePrisma({
      product: {
        findUnique: jest.fn().mockResolvedValue(product),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ ...product, approvalStatus: 'APPROVED' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    });
    (prisma as unknown as { $transaction: jest.Mock }).$transaction = jest.fn((cb: (tx: unknown) => unknown) => cb(prisma));
    const res = await mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true);
    expect(res.approvalStatus).toBe('APPROVED');
  });

  describe('W418b: duyệt món chạy lại luật giá Giờ vàng cho suất đang hoặc sắp mở', () => {
    const flashItem = (flashPrice: number, retailPrice: number, salePrice: number | null = null) => ({
      id: 'fi1', flashPrice, variation: { retailPrice, salePrice }, flashSale: { title: 'Giờ vàng 12h' },
    });
    const setup = (items: unknown[], cfg = config) => {
      const product = { id: 'p1', name: 'Nước giặt', approvalStatus: 'PENDING_REVIEW', thumbnail: null, images: [] };
      const findMany = jest.fn().mockResolvedValue(items);
      const prisma = makePrisma({
        product: {
          findUnique: jest.fn().mockResolvedValue(product),
          findUniqueOrThrow: jest.fn().mockResolvedValue({ ...product, approvalStatus: 'APPROVED' }),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        flashSaleItem: { findMany },
      });
      (prisma as unknown as { $transaction: jest.Mock }).$transaction = jest.fn((cb: (tx: unknown) => unknown) => cb(prisma));
      return { svc: mkAdmin(prisma, { config: cfg }), findMany };
    };

    it('suất mở hoặc sắp mở vẫn hợp lệ → duyệt được, truy vấn chỉ đợt chưa kết thúc của món này', async () => {
      const { svc, findMany } = setup([flashItem(80_000, 100_000)]);
      await expect(svc.reviewMerchantProduct('admin-1', 'p1', true)).resolves.toMatchObject({ approvalStatus: 'APPROVED' });
      const where = findMany.mock.calls[0]![0].where;
      expect(where.variation).toEqual({ productId: 'p1' });
      expect(where.flashSale.endAt.gt).toBeInstanceOf(Date);
    });
    it('giá Giờ vàng không còn rẻ hơn giá đang bán → 400 nêu tên đợt, món không được duyệt', async () => {
      const { svc } = setup([flashItem(100_000, 100_000)]);
      await expect(svc.reviewMerchantProduct('admin-1', 'p1', true)).rejects.toThrow(/Giờ vàng 12h/);
    });
    it('mức giảm ngoài khung cấu hình → 400', async () => {
      const cfg = { get: jest.fn(async (k: string, fb?: unknown) => (k === 'flashsale.min_discount_pct' ? 0.1 : fb)) } as unknown as SystemConfigService;
      const { svc } = setup([flashItem(95_000, 100_000)], cfg);
      await expect(svc.reviewMerchantProduct('admin-1', 'p1', true)).rejects.toBeInstanceOf(BadRequestException);
    });
    it('từ chối món không chạy luật này (không đọc suất Giờ vàng)', async () => {
      const { svc, findMany } = setup([flashItem(100_000, 100_000)]);
      await svc.reviewMerchantProduct('admin-1', 'p1', false, 'x').catch(() => undefined);
      expect(findMany).not.toHaveBeenCalled();
    });
  });

  describe('duyệt lần đầu sản phẩm đối tác: thumbnail data URL thành đường dẫn khi ảnh bắt đầu được phát (D3)', () => {
    const DATA = `data:image/png;base64,${Buffer.alloc(300, 1).toString('base64')}`;
    const SVG = 'data:image/svg+xml;base64,PHN2Zy8+';
    const run = async (row: { thumbnail: string | null; images: string[] }, approve = true) => {
      const product = { id: 'p1', name: 'Nước giặt', approvalStatus: 'PENDING_REVIEW', storefront: { ownerUserId: 'owner-1' } };
      const update = jest.fn().mockResolvedValue({});
      const prisma = makePrisma({
        product: {
          findUnique: jest.fn().mockResolvedValue(product),
          findUniqueOrThrow: jest.fn().mockResolvedValue({ ...product, ...row }),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          update,
        },
        merchantPancakeLink: { findFirst: jest.fn().mockResolvedValue(null) },
      });
      (prisma as unknown as { $transaction: jest.Mock }).$transaction = jest.fn((cb: (tx: unknown) => unknown) => cb(prisma));
      await mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', approve, approve ? undefined : 'x');
      return update;
    };

    it('thumbnail trùng ảnh đầu base64: ghi đường dẫn tới ảnh đầu', async () => {
      const update = await run({ thumbnail: DATA, images: [DATA] });
      expect(update).toHaveBeenCalledTimes(1);
      expect(update.mock.calls[0]![0]).toMatchObject({ where: { id: 'p1' } });
      expect(update.mock.calls[0]![0].data.thumbnail).toMatch(/^\/public-image\/product\/p1\/0\?v=[0-9a-f]{16}$/);
    });

    it('thumbnail https, rỗng hay SVG: không ghi gì thêm', async () => {
      expect(await run({ thumbnail: 'https://cdn/x.jpg', images: ['https://cdn/x.jpg'] })).not.toHaveBeenCalled();
      expect(await run({ thumbnail: null, images: [DATA] })).not.toHaveBeenCalled();
      expect(await run({ thumbnail: SVG, images: [SVG] })).not.toHaveBeenCalled();
    });

    it('từ chối: thumbnail data URL hay https giữ nguyên (ảnh vẫn chưa phát)', async () => {
      expect(await run({ thumbnail: DATA, images: [DATA] }, false)).not.toHaveBeenCalled();
      expect(await run({ thumbnail: 'https://cdn/x.jpg', images: [DATA] }, false)).not.toHaveBeenCalled();
    });

    it('từ chối: thumbnail đường dẫn (ghi lúc còn công khai) trở về data URL của ảnh đầu, trong cùng giao dịch', async () => {
      const ref = '/public-image/product/p1/0?v=0123456789abcdef';
      const update = await run({ thumbnail: ref, images: [DATA] }, false);
      expect(update).toHaveBeenCalledTimes(1);
      expect(update).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { thumbnail: DATA } });
    });

    it('từ chối: thumbnail base64 khác ảnh đầu giữ nguyên', async () => {
      const OTHER = `data:image/png;base64,${Buffer.alloc(300, 2).toString('base64')}`;
      expect(await run({ thumbnail: OTHER, images: [DATA] }, false)).not.toHaveBeenCalled();
    });
  });

  it('D4: duyệt sản phẩm "Tubu giao hộ" → chuyển biến thể Pancake trong cùng transaction, báo đối tác', async () => {
    (notifications.notify as jest.Mock).mockClear();
    const product = {
      id: 'p1',
      name: 'Mật ong',
      approvalStatus: 'PENDING_REVIEW',
      thumbnail: null,
      images: [],
      storefrontId: 'sf-a',
      pancakeLinkCode: 'PK-1',
      storefront: { ownerUserId: 'owner-1' },
    };
    const variationUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = makePrisma({
      product: {
        findUnique: jest.fn().mockResolvedValue(product),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ ...product, approvalStatus: 'APPROVED' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
      },
      variation: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'var-pk', pancakeId: 'PK-1', name: 'V', retailPrice: 1, salePrice: null, stock: 1, product: { id: 'shell', name: 'S' },
        }),
        updateMany: variationUpdateMany,
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        count: jest.fn().mockResolvedValue(1),
      },
      merchantPancakeLink: { create: jest.fn().mockResolvedValue({}) },
    });
    (prisma as unknown as { $transaction: jest.Mock }).$transaction = jest.fn((cb: (tx: unknown) => unknown) => cb(prisma));
    await mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true, undefined, false, undefined, { pancakeCode: 'PK-1' });
    expect(variationUpdateMany).toHaveBeenCalledWith({ where: { id: 'var-pk', productId: 'shell' }, data: { productId: 'p1', affiliateRate: null } });
    // R4-PARTNER-6: CAS gồm cả mã đang xin liên kết, đối tác đổi mã giữa lúc admin xem và bấm thì duyệt trượt.
    const casWhere = (prisma.product.updateMany as jest.Mock).mock.calls[0][0].where;
    expect(casWhere).toEqual({ id: 'p1', approvalStatus: 'PENDING_REVIEW', pancakeLinkCode: product.pancakeLinkCode });
    expect(notifications.notify).toHaveBeenCalledWith('owner-1', 'MERCHANT_PRODUCT_APPROVED', expect.objectContaining({ product_name: 'Mật ong' }));
  });

  describe('mã Pancake admin đã xem trên màn duyệt (gửi thì phải khớp, bỏ trống thì duyệt theo mã đang có và ghi cảnh báo)', () => {
    const shellRow = (onSale: boolean) => ({
      id: 'var-pk',
      pancakeId: 'PK-B',
      name: 'V',
      retailPrice: 100_000,
      salePrice: null,
      stock: 5,
      product: { id: 'tubu-x', name: 'Mật ong Tubu', storefrontId: null, isActive: onSale, approvalStatus: 'APPROVED' },
    });

    function setup(read: { approvalStatus?: string; pancakeLinkCode: string | null }, casCount = 1, now = read, variation: unknown = null) {
      const product = { id: 'p1', name: 'Mật ong', storefrontId: 'sf-a', storefront: { ownerUserId: 'owner-1' }, approvalStatus: 'PENDING_REVIEW', thumbnail: null, images: [], ...read };
      const updateMany = jest.fn().mockResolvedValue({ count: casCount });
      const findUnique = jest.fn().mockResolvedValueOnce(product).mockResolvedValueOnce({ approvalStatus: 'PENDING_REVIEW', ...now });
      const prisma = makePrisma({
        product: { findUnique, findUniqueOrThrow: jest.fn().mockResolvedValue(product), updateMany, update: jest.fn() },
        variation: {
          findFirst: jest.fn().mockResolvedValue(variation),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
          count: jest.fn().mockResolvedValue(1),
        },
        merchantPancakeLink: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'link-1' }) },
      });
      (prisma as unknown as { $transaction: jest.Mock }).$transaction = jest.fn((cb: (tx: unknown) => unknown) => cb(prisma));
      return {
        prisma,
        updateMany,
        variationUpdateMany: prisma.variation.updateMany as jest.Mock,
        linkCreate: prisma.merchantPancakeLink.create as jest.Mock,
      };
    }

    let warn: jest.SpyInstance;
    const unsentWarnings = () => warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('không gửi'));
    beforeEach(() => {
      warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    });
    afterEach(() => warn.mockRestore());

    it('gửi mã đã xem khác mã hiện tại (đối tác vừa đổi) → 409 PANCAKE_CODE_CHANGED, không lật trạng thái, không chuyển biến thể', async () => {
      const { prisma, updateMany, variationUpdateMany } = setup({ pancakeLinkCode: 'PK-B' });
      const res = mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true, undefined, true, undefined, { pancakeCode: 'PK-A', takeoverProductId: 'tubu-x' });
      await expect(res).rejects.toBeInstanceOf(ConflictException);
      await expect(res).rejects.toMatchObject({
        response: expect.objectContaining({ code: PANCAKE_CODE_CHANGED, message: expect.stringContaining('Hãy xem lại') }),
      });
      expect(updateMany).not.toHaveBeenCalled();
      expect(variationUpdateMany).not.toHaveBeenCalled();
    });

    it('gửi chuỗi rỗng ("dòng không có mã") mà đối tác đã thêm mã sau đó → 409, không duyệt mã admin chưa xem', async () => {
      const { prisma, updateMany } = setup({ pancakeLinkCode: 'PK-B' });
      await expect(
        mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true, undefined, false, undefined, { pancakeCode: '  ' }),
      ).rejects.toMatchObject({ response: expect.objectContaining({ code: PANCAKE_CODE_CHANGED }) });
      expect(updateMany).not.toHaveBeenCalled();
    });

    it('gửi đúng mã đang có → duyệt, liên kết đúng mã đó, không ghi cảnh báo thiếu mã', async () => {
      const { prisma, updateMany, variationUpdateMany } = setup({ pancakeLinkCode: 'PK-B' }, 1, { pancakeLinkCode: 'PK-B' }, shellRow(false));
      const res = await mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true, undefined, false, undefined, { pancakeCode: ' PK-B ' });
      expect(res).toMatchObject({ id: 'p1' });
      expect(updateMany.mock.calls[0][0].where).toEqual({ id: 'p1', approvalStatus: 'PENDING_REVIEW', pancakeLinkCode: 'PK-B' });
      expect(variationUpdateMany).toHaveBeenCalledWith({ where: { id: 'var-pk', productId: 'tubu-x' }, data: { productId: 'p1', affiliateRate: null } });
      expect(unsentWarnings()).toEqual([]);
    });

    it.each([
      ['không gửi trường mã', {}],
      ['gửi mã null', { pancakeCode: null }],
    ])('%s mà sản phẩm có mã → duyệt theo mã đang có, ghi cảnh báo nêu admin, liên kết và mã', async (_label, seen) => {
      const { prisma, updateMany, variationUpdateMany, linkCreate } = setup({ pancakeLinkCode: 'PK-B' }, 1, { pancakeLinkCode: 'PK-B' }, shellRow(false));
      await expect(mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true, undefined, false, undefined, seen)).resolves.toMatchObject({ id: 'p1' });
      expect(updateMany.mock.calls[0][0].where).toEqual({ id: 'p1', approvalStatus: 'PENDING_REVIEW', pancakeLinkCode: 'PK-B' });
      expect(variationUpdateMany).toHaveBeenCalledWith({ where: { id: 'var-pk', productId: 'tubu-x' }, data: { productId: 'p1', affiliateRate: null } });
      expect(linkCreate).toHaveBeenCalledTimes(1);
      const msgs = unsentWarnings();
      expect(msgs).toHaveLength(1);
      expect(msgs[0]).toContain('admin-1');
      expect(msgs[0]).toContain('link-1');
      expect(msgs[0]).toContain('PK-B');
    });

    it('bỏ trống mã mà sản phẩm không có mã → duyệt như trước, không cảnh báo', async () => {
      const { prisma, updateMany } = setup({ pancakeLinkCode: null });
      await expect(mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true)).resolves.toMatchObject({ id: 'p1' });
      expect(updateMany).toHaveBeenCalledTimes(1);
      expect(unsentWarnings()).toEqual([]);
    });

    it('bỏ trống mã vẫn bị chặn nếu đối tác đổi mã giữa lúc đọc và lúc lật trạng thái (CAS trượt) → 409', async () => {
      const { prisma, updateMany, variationUpdateMany } = setup({ pancakeLinkCode: 'PK-A' }, 0, { pancakeLinkCode: 'PK-B' });
      await expect(mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true, undefined, false)).rejects.toMatchObject({
        response: expect.objectContaining({ code: PANCAKE_CODE_CHANGED }),
      });
      expect(updateMany.mock.calls[0][0].where).toEqual({ id: 'p1', approvalStatus: 'PENDING_REVIEW', pancakeLinkCode: 'PK-A' });
      expect(variationUpdateMany).not.toHaveBeenCalled();
      expect(unsentWarnings()).toEqual([]);
    });

    it('đối tác đổi mã giữa lúc đọc và lúc lật trạng thái (CAS trượt, sản phẩm vẫn chờ duyệt) → 409 PANCAKE_CODE_CHANGED', async () => {
      const { prisma, updateMany } = setup({ pancakeLinkCode: 'PK-A' }, 0, { pancakeLinkCode: 'PK-B' });
      await expect(
        mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true, undefined, true, undefined, { pancakeCode: 'PK-A', takeoverProductId: 'tubu-x' }),
      ).rejects.toMatchObject({ response: expect.objectContaining({ code: PANCAKE_CODE_CHANGED }) });
      expect(updateMany.mock.calls[0][0].where).toEqual({ id: 'p1', approvalStatus: 'PENDING_REVIEW', pancakeLinkCode: 'PK-A' });
    });

    describe('chuyển sản phẩm Tubu đang bán (cần tích xác nhận)', () => {
      it('xác nhận mà không gửi sản phẩm đã xem → chuyển sản phẩm hiện đang giữ mã, cảnh báo nêu sản phẩm bị chuyển', async () => {
        const { prisma, variationUpdateMany } = setup({ pancakeLinkCode: 'PK-B' }, 1, { pancakeLinkCode: 'PK-B' }, shellRow(true));
        await mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true, undefined, true, undefined, { pancakeCode: 'PK-B' });
        expect(variationUpdateMany).toHaveBeenCalledWith({ where: { id: 'var-pk', productId: 'tubu-x' }, data: { productId: 'p1', affiliateRate: null } });
        const msgs = unsentWarnings();
        expect(msgs).toHaveLength(1);
        expect(msgs[0]).toContain('admin-1');
        expect(msgs[0]).toContain('link-1');
        expect(msgs[0]).toContain('PK-B');
        expect(msgs[0]).toContain('tubu-x');
      });

      it('bỏ trống cả mã lẫn sản phẩm đã xem (vẫn tích xác nhận) → duyệt và chỉ ghi một cảnh báo', async () => {
        const { prisma, variationUpdateMany, linkCreate } = setup({ pancakeLinkCode: 'PK-B' }, 1, { pancakeLinkCode: 'PK-B' }, shellRow(true));
        await mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true, undefined, true);
        expect(variationUpdateMany).toHaveBeenCalledTimes(1);
        expect(linkCreate.mock.calls[0][0].data).toMatchObject({ takeover: true, originProductId: 'tubu-x', linkedBy: 'admin-1' });
        expect(unsentWarnings()).toHaveLength(1);
      });

      it('gửi đúng sản phẩm đã xem → chuyển, không cảnh báo thiếu', async () => {
        const { prisma, variationUpdateMany } = setup({ pancakeLinkCode: 'PK-B' }, 1, { pancakeLinkCode: 'PK-B' }, shellRow(true));
        await mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true, undefined, true, undefined, { pancakeCode: 'PK-B', takeoverProductId: 'tubu-x' });
        expect(variationUpdateMany).toHaveBeenCalledTimes(1);
        expect(unsentWarnings()).toEqual([]);
      });

      it('gửi sản phẩm đã xem khác sản phẩm đang giữ mã → 409 PANCAKE_TAKEOVER_CHANGED, không chuyển gì', async () => {
        const { prisma, variationUpdateMany, linkCreate } = setup({ pancakeLinkCode: 'PK-B' }, 1, { pancakeLinkCode: 'PK-B' }, shellRow(true));
        await expect(
          mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true, undefined, true, undefined, { pancakeCode: 'PK-B', takeoverProductId: 'tubu-other' }),
        ).rejects.toMatchObject({ response: expect.objectContaining({ code: PANCAKE_TAKEOVER_CHANGED }) });
        expect(variationUpdateMany).not.toHaveBeenCalled();
        expect(linkCreate).not.toHaveBeenCalled();
      });

      it('chưa tích xác nhận chuyển thì bỏ trống trường nào cũng không chuyển được → 409 PANCAKE_TAKEOVER_UNCONFIRMED', async () => {
        const { prisma, variationUpdateMany } = setup({ pancakeLinkCode: 'PK-B' }, 1, { pancakeLinkCode: 'PK-B' }, shellRow(true));
        await expect(mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true)).rejects.toMatchObject({
          response: expect.objectContaining({ code: PANCAKE_TAKEOVER_UNCONFIRMED }),
        });
        expect(variationUpdateMany).not.toHaveBeenCalled();
      });
    });

    it('từ chối kèm mã đã xem khác mã hiện tại → 409; từ chối không kèm mã vẫn được, không cảnh báo', async () => {
      const stale = setup({ pancakeLinkCode: 'PK-B' });
      await expect(
        mkAdmin(stale.prisma).reviewMerchantProduct('admin-1', 'p1', false, 'x', false, undefined, { pancakeCode: 'PK-A' }),
      ).rejects.toMatchObject({ response: expect.objectContaining({ code: PANCAKE_CODE_CHANGED }) });
      const plain = setup({ pancakeLinkCode: 'PK-B' });
      await mkAdmin(plain.prisma).reviewMerchantProduct('admin-1', 'p1', false, 'x');
      expect(plain.updateMany).toHaveBeenCalledTimes(1);
      expect(unsentWarnings()).toEqual([]);
    });
  });

  it('reviewMerchantProduct từ chối REJECTED kèm lý do', async () => {
    const product = { id: 'p1', name: 'Kem chống nắng', approvalStatus: 'PENDING_REVIEW' };
    const prisma = makePrisma({
      product: {
        findUnique: jest.fn().mockResolvedValue(product),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ ...product, thumbnail: null, images: [], approvalStatus: 'REJECTED', rejectReason: 'Chưa đủ chứng nhận' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      merchantPancakeLink: { findFirst: jest.fn().mockResolvedValue(null) },
    });
    (prisma as unknown as { $transaction: jest.Mock }).$transaction = jest.fn((cb: (tx: unknown) => unknown) => cb(prisma));
    const res = await mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', false, 'Chưa đủ chứng nhận');
    expect(res.approvalStatus).toBe('REJECTED');
    expect(res.rejectReason).toBe('Chưa đủ chứng nhận');
  });

  /**
   * Hai admin cùng mở danh sách chờ duyệt: A bấm Duyệt, B bấm Từ chối hai giây sau. Không có CAS
   * thì B ghi đè kết quả của A mà A không hề biết, và không có bản ghi nào cho biết ai làm gì.
   */
  it('sản phẩm vừa được người khác xử lý (CAS count 0) → 409 thay vì lặng lẽ ghi đè', async () => {
    const product = { id: 'p1', name: 'Nước giặt', approvalStatus: 'PENDING_REVIEW' };
    const prisma = makePrisma({
      product: {
        findUnique: jest.fn().mockResolvedValue(product),
        findUniqueOrThrow: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    });
    (prisma as unknown as { $transaction: jest.Mock }).$transaction = jest.fn((cb: (tx: unknown) => unknown) => cb(prisma));
    await expect(mkAdmin(prisma).reviewMerchantProduct('admin-2', 'p1', false)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});

describe('AdminService.reviewMerchantProduct — dòng chờ duyệt lần đầu đúng như admin đã xem (R5-PARTNER-1/4/5)', () => {
  const loadedAt = new Date('2026-10-14T03:00:00.000Z');
  const editedAt = new Date('2026-10-14T03:05:00.000Z');
  const shellRow = (onSale: boolean) => ({
    id: 'var-pk',
    pancakeId: 'PK-B',
    name: 'V',
    retailPrice: 100_000,
    salePrice: null,
    stock: 5,
    product: { id: 'tubu-x', name: 'Mật ong Tubu', storefrontId: null, isActive: onSale, approvalStatus: 'APPROVED' },
  });

  function setup(
    read: { approvalStatus?: string; pancakeLinkCode?: string | null; updatedAt?: Date } = {},
    opts: { casCount?: number; now?: { approvalStatus?: string; pancakeLinkCode?: string | null; updatedAt?: Date }; variation?: unknown } = {},
  ) {
    (notifications.notify as jest.Mock).mockClear();
    const product = {
      id: 'p1',
      name: 'Khăn tre',
      storefrontId: 'sf-a',
      storefront: { ownerUserId: 'owner-1' },
      thumbnail: null,
      images: [],
      approvalStatus: 'PENDING_REVIEW',
      pancakeLinkCode: null,
      updatedAt: loadedAt,
      ...read,
    };
    const updateMany = jest.fn().mockResolvedValue({ count: opts.casCount ?? 1 });
    const findUnique = jest.fn().mockResolvedValueOnce(product).mockResolvedValueOnce({ ...product, ...opts.now });
    const prisma = makePrisma({
      product: { findUnique, findUniqueOrThrow: jest.fn().mockResolvedValue({ ...product, approvalStatus: 'APPROVED' }), updateMany, update: jest.fn() },
      variation: {
        findFirst: jest.fn().mockResolvedValue(opts.variation ?? null),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        count: jest.fn().mockResolvedValue(1),
      },
      merchantPancakeLink: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'link-1' }) },
    });
    (prisma as unknown as { $transaction: jest.Mock }).$transaction = jest.fn((cb: (tx: unknown) => unknown) => cb(prisma));
    return { prisma, updateMany, variationUpdateMany: prisma.variation.updateMany as jest.Mock };
  }

  let warn: jest.SpyInstance;
  const versionWarnings = () => warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('expectedUpdatedAt'));
  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  describe('R5-PARTNER-1: phiên bản nội dung admin đã xem (expectedUpdatedAt)', () => {
    it('gửi đúng phiên bản → duyệt, CAS có thêm updatedAt nên đối tác sửa chen giữa thì trượt', async () => {
      const { prisma, updateMany } = setup();
      await expect(
        mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true, undefined, false, undefined, { updatedAt: loadedAt.toISOString() }),
      ).resolves.toMatchObject({ id: 'p1' });
      expect(updateMany.mock.calls[0][0].where).toEqual({ id: 'p1', approvalStatus: 'PENDING_REVIEW', pancakeLinkCode: null, updatedAt: loadedAt });
      expect(versionWarnings()).toEqual([]);
    });

    it('đối tác sửa tên/mô tả/ảnh sau khi admin tải danh sách (gửi phiên bản cũ) → 409 MERCHANT_PRODUCT_CONTENT_CHANGED, không duyệt, không báo đối tác', async () => {
      const { prisma, updateMany } = setup({ updatedAt: editedAt });
      const res = mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true, undefined, false, undefined, { updatedAt: loadedAt.toISOString() });
      await expect(res).rejects.toBeInstanceOf(ConflictException);
      await expect(res).rejects.toMatchObject({
        response: expect.objectContaining({ code: MERCHANT_PRODUCT_CONTENT_CHANGED, message: expect.stringContaining('xem lại') }),
      });
      expect(updateMany).not.toHaveBeenCalled();
      expect(notifications.notify).not.toHaveBeenCalled();
    });

    it('đối tác sửa chen giữa lúc đọc và lúc lật trạng thái (CAS trượt, vẫn chờ duyệt) → 409 MERCHANT_PRODUCT_CONTENT_CHANGED', async () => {
      const { prisma, updateMany } = setup({}, { casCount: 0, now: { updatedAt: editedAt } });
      await expect(
        mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true, undefined, false, undefined, { updatedAt: loadedAt.toISOString() }),
      ).rejects.toMatchObject({ response: expect.objectContaining({ code: MERCHANT_PRODUCT_CONTENT_CHANGED }) });
      expect(updateMany).toHaveBeenCalledTimes(1);
      expect(notifications.notify).not.toHaveBeenCalled();
    });

    it('từ chối trên dòng đã cũ cũng bị chặn: lý do từ chối viết cho nội dung admin đã xem, không phải nội dung mới', async () => {
      const { prisma, updateMany } = setup({ updatedAt: editedAt });
      await expect(
        mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', false, 'Ảnh vi phạm', false, undefined, { updatedAt: loadedAt.toISOString() }),
      ).rejects.toMatchObject({ response: expect.objectContaining({ code: MERCHANT_PRODUCT_CONTENT_CHANGED }) });
      expect(updateMany).not.toHaveBeenCalled();
    });

    it('bỏ trống phiên bản (client khác màn duyệt) → duyệt như trước, CAS không có updatedAt, ghi cảnh báo nêu admin và sản phẩm', async () => {
      const { prisma, updateMany } = setup();
      await expect(mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true)).resolves.toMatchObject({ id: 'p1' });
      expect(updateMany.mock.calls[0][0].where).toEqual({ id: 'p1', approvalStatus: 'PENDING_REVIEW', pancakeLinkCode: null });
      const msgs = versionWarnings();
      expect(msgs).toHaveLength(1);
      expect(msgs[0]).toContain('admin-1');
      expect(msgs[0]).toContain('p1');
    });

    it.each([['null', null], ['chuỗi rỗng', ''], ['toàn khoảng trắng', '   ']])('phiên bản %s coi như không gửi: duyệt và ghi cảnh báo', async (_l, value) => {
      const { prisma, updateMany } = setup();
      await mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true, undefined, false, undefined, { updatedAt: value });
      expect(updateMany.mock.calls[0][0].where).not.toHaveProperty('updatedAt');
      expect(versionWarnings()).toHaveLength(1);
    });

    it('từ chối không kèm phiên bản không ghi cảnh báo (chỉ duyệt xuất bản mới làm nội dung lên sàn)', async () => {
      const { prisma } = setup();
      await mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', false, 'x');
      expect(versionWarnings()).toEqual([]);
    });

    it('phiên bản không phải ngày giờ hợp lệ → 400, không chạm DB', async () => {
      const { prisma, updateMany } = setup();
      await expect(
        mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true, undefined, false, undefined, { updatedAt: 'hôm qua' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(updateMany).not.toHaveBeenCalled();
    });

    it('đối tác vừa đổi cả mã Pancake lẫn nội dung → báo mã đổi (cụ thể hơn), không phải nội dung', async () => {
      const { prisma } = setup({ pancakeLinkCode: 'PK-NEW', updatedAt: editedAt });
      await expect(
        mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true, undefined, false, undefined, { pancakeCode: '', updatedAt: loadedAt.toISOString() }),
      ).rejects.toMatchObject({ response: expect.objectContaining({ code: PANCAKE_CODE_CHANGED }) });
    });
  });

  describe('R5-PARTNER-4: admin thứ hai bấm trên sản phẩm đã được xử lý', () => {
    it.each([
      ['APPROVED', 'duyệt'],
      ['REJECTED', 'từ chối'],
    ])('sản phẩm đã %s bởi admin khác (CAS trượt) → 409 MERCHANT_PRODUCT_ALREADY_REVIEWED, không phải 400 và không nói chuyện đổi mã Pancake', async (status, verb) => {
      for (const approve of [true, false]) {
        const { prisma } = setup({}, { casCount: 0, now: { approvalStatus: status } });
        const res = mkAdmin(prisma).reviewMerchantProduct('admin-2', 'p1', approve, approve ? undefined : 'x', false, undefined, {
          pancakeCode: '',
          updatedAt: loadedAt.toISOString(),
        });
        await expect(res).rejects.toBeInstanceOf(ConflictException);
        await expect(res).rejects.toMatchObject({
          response: expect.objectContaining({ code: MERCHANT_PRODUCT_ALREADY_REVIEWED, message: expect.stringContaining(verb) }),
        });
        await expect(res).rejects.not.toMatchObject({ response: expect.objectContaining({ message: expect.stringContaining('mã Pancake') }) });
      }
      expect(notifications.notify).not.toHaveBeenCalled();
    });

    it('đã xử lý và đối tác cũng vừa sửa: xử lý của admin khác nói trước', async () => {
      const { prisma } = setup({}, { casCount: 0, now: { approvalStatus: 'APPROVED', updatedAt: editedAt } });
      await expect(
        mkAdmin(prisma).reviewMerchantProduct('admin-2', 'p1', true, undefined, false, undefined, { pancakeCode: '', updatedAt: loadedAt.toISOString() }),
      ).rejects.toMatchObject({ response: expect.objectContaining({ code: MERCHANT_PRODUCT_ALREADY_REVIEWED }) });
    });

    it('sản phẩm đã bị xoá giữa chừng → 409 đã xử lý (không rơi ra 500)', async () => {
      const { prisma } = setup({}, { casCount: 0 });
      (prisma.product.findUnique as jest.Mock)
        .mockReset()
        .mockResolvedValueOnce({ id: 'p1', name: 'x', approvalStatus: 'PENDING_REVIEW', pancakeLinkCode: null, updatedAt: loadedAt, storefront: null })
        .mockResolvedValueOnce(null);
      await expect(mkAdmin(prisma).reviewMerchantProduct('admin-2', 'p1', true)).rejects.toMatchObject({
        response: expect.objectContaining({ code: MERCHANT_PRODUCT_ALREADY_REVIEWED }),
      });
    });
  });

  describe('R5-PARTNER-5: expectedTakeoverProductId rỗng coi như không gửi', () => {
    const takeoverWarnings = () => warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('không gửi') && m.includes('tubu-x'));

    it.each([['chuỗi rỗng', ''], ['toàn khoảng trắng', '   ']])('%s + đã tích xác nhận → chuyển sản phẩm đang giữ mã (không 409 PANCAKE_TAKEOVER_CHANGED), ghi cảnh báo như khi bỏ trống', async (_l, value) => {
      const { prisma, variationUpdateMany } = setup({ pancakeLinkCode: 'PK-B' }, { now: { pancakeLinkCode: 'PK-B' }, variation: shellRow(true) });
      await expect(
        mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true, undefined, true, undefined, { pancakeCode: 'PK-B', takeoverProductId: value, updatedAt: loadedAt.toISOString() }),
      ).resolves.toMatchObject({ id: 'p1' });
      expect(variationUpdateMany).toHaveBeenCalledWith({ where: { id: 'var-pk', productId: 'tubu-x' }, data: { productId: 'p1', affiliateRate: null } });
      expect(takeoverWarnings()).toHaveLength(1);
    });

    it('chuỗi rỗng mà chưa tích xác nhận chuyển → vẫn 409 PANCAKE_TAKEOVER_UNCONFIRMED, không chuyển gì', async () => {
      const { prisma, variationUpdateMany } = setup({ pancakeLinkCode: 'PK-B' }, { now: { pancakeLinkCode: 'PK-B' }, variation: shellRow(true) });
      await expect(
        mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true, undefined, false, undefined, { pancakeCode: 'PK-B', takeoverProductId: '' }),
      ).rejects.toMatchObject({ response: expect.objectContaining({ code: PANCAKE_TAKEOVER_UNCONFIRMED }) });
      expect(variationUpdateMany).not.toHaveBeenCalled();
    });

    it('gửi sản phẩm khác (không rỗng) vẫn là 409 PANCAKE_TAKEOVER_CHANGED', async () => {
      const { prisma, variationUpdateMany } = setup({ pancakeLinkCode: 'PK-B' }, { now: { pancakeLinkCode: 'PK-B' }, variation: shellRow(true) });
      await expect(
        mkAdmin(prisma).reviewMerchantProduct('admin-1', 'p1', true, undefined, true, undefined, { pancakeCode: 'PK-B', takeoverProductId: 'tubu-other' }),
      ).rejects.toMatchObject({ response: expect.objectContaining({ code: PANCAKE_TAKEOVER_CHANGED }) });
      expect(variationUpdateMany).not.toHaveBeenCalled();
    });
  });

  describe('bản sửa của sản phẩm đang bán (editVersion): xử lý rồi hoặc đối tác sửa tiếp cũng là 409 để màn admin tải lại', () => {
    it('bản chờ không còn → 409 MERCHANT_PRODUCT_EDIT_STALE', async () => {
      const prisma = makePrisma({
        product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1', name: 'x', approvalStatus: 'APPROVED', storefront: null, editDraft: null }) },
      });
      await expect(
        mkAdmin(prisma).reviewMerchantProduct('admin-2', 'p1', true, undefined, false, loadedAt.toISOString()),
      ).rejects.toMatchObject({ response: expect.objectContaining({ code: MERCHANT_PRODUCT_EDIT_STALE }), status: 409 });
    });
  });
});

describe('AdminService.listLinkedMerchantProducts — lọc liên kết ký gửi chờ xác nhận (R4-ADMIN-7)', () => {
  const linkedPrisma = () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);
    const prisma = makePrisma({
      merchantPancakeLink: { findMany, count },
      $transaction: jest.fn((arr) => Promise.all(arr)),
    });
    return { prisma, findMany, count };
  };

  it('không lọc: mọi liên kết còn hiệu lực', async () => {
    const { prisma, findMany, count } = linkedPrisma();
    await mkAdmin(prisma).listLinkedMerchantProducts(1, 20);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { unlinkedAt: null } }));
    expect(count).toHaveBeenCalledWith({ where: { unlinkedAt: null } });
  });

  it('consignment=PENDING: đúng điều kiện số "Việc cần xử lý" đếm', async () => {
    const { prisma, findMany, count } = linkedPrisma();
    await mkAdmin(prisma).listLinkedMerchantProducts(1, 20, 'PENDING');
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: CONSIGNMENT_PENDING_LINK_WHERE }));
    expect(count).toHaveBeenCalledWith({ where: CONSIGNMENT_PENDING_LINK_WHERE });
  });
});

/**
 * Portal web render `r.order?.code`, `r.user?.fullName`, tổng đơn và phương thức thanh toán,
 * nhưng ReturnRequest chỉ lưu orderId/userId dạng chuỗi (schema không khai quan hệ) nên truy vấn
 * cũ không trả gì. Admin chỉ thấy một dãy cuid và chữ "Khách hàng", rồi bấm Duyệt để hoàn nguyên
 * tổng đơn về ví mà KHÔNG nhìn thấy số tiền mình đang hoàn.
 */
/** Hàng đợi chờ duyệt (PENDING / REQUESTED) cần xem CŨ NHẤT trước — web gửi order=asc. */
describe('AdminService.forfeitRevokedCommissions', () => {
  function forfeitPrisma(opts: { rows?: { id: string; amount: number; approvedAt?: Date | null }[]; user?: { affiliateRevokedAt: Date | null } | null; updateCount?: number }) {
    const rows = opts.rows ?? [{ id: 'c1', amount: 60_000 }, { id: 'c2', amount: 40_000 }];
    const queries: string[] = [];
    const updateMany = jest.fn().mockResolvedValue({ count: opts.updateCount ?? rows.length });
    const eventCreate = jest.fn().mockResolvedValue({});
    const tx = {
      $queryRaw: jest.fn(async (strings: TemplateStringsArray) => {
        const text = strings.join('?');
        queries.push(text.includes('"commissions"') ? 'commissions' : text.includes('"users"') ? 'users' : 'other');
        if (text.includes('"commissions"')) return rows;
        return opts.user === undefined ? [{ affiliateRevokedAt: new Date('2026-10-01T00:00:00Z') }] : opts.user ? [opts.user] : [];
      }),
      commission: { updateMany },
      userAdminEvent: { create: eventCreate },
    };
    const prisma = makePrisma({ $transaction: jest.fn((cb: (t: unknown) => Promise<unknown>) => cb(tx)) });
    return { prisma, queries, updateMany, eventCreate };
  }

  it('thu hồi mốc thưởng tháng của CTV cho mỗi tháng có hoa hồng bị huỷ (một lần mỗi tháng), cùng giao dịch', async () => {
    const revoke = revokeLostCtvMilestones as jest.Mock;
    revoke.mockClear();
    const oct = new Date('2026-10-05T03:00:00Z');
    const t = forfeitPrisma({ rows: [{ id: 'c1', amount: 1, approvedAt: oct }, { id: 'c2', amount: 2, approvedAt: new Date('2026-10-20T03:00:00Z') }, { id: 'c3', amount: 3, approvedAt: new Date('2026-09-20T03:00:00Z') }, { id: 'c4', amount: 4, approvedAt: null }] });
    await mkAdmin(t.prisma).forfeitRevokedCommissions('admin1', 'u1', 'Quyết định của quản lý');
    expect(revoke).toHaveBeenCalledTimes(2);
    expect(revoke.mock.calls.map((c) => c[1])).toEqual(['u1', 'u1']);
    expect(t.updateMany.mock.invocationCallOrder[0]).toBeLessThan(revoke.mock.invocationCallOrder[0]!);
  });

  it('khoá hoa hồng trước rồi tới dòng người dùng (cùng thứ tự với requestPayout), huỷ mọi khoản, ghi COMMISSION_FORFEIT kèm lý do', async () => {
    const t = forfeitPrisma({});
    const out = await mkAdmin(t.prisma).forfeitRevokedCommissions('admin1', 'u1', '  Đã thu hồi quyền, huỷ theo quyết định  ');
    expect(out).toEqual({ cancelled: 2, amount: 100_000 });
    expect(t.queries).toEqual(['commissions', 'users']);
    expect(t.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['c1', 'c2'] }, status: 'APPROVED', payoutBatchId: null }, data: { status: 'REJECTED' } });
    expect(t.eventCreate.mock.calls[0][0].data).toMatchObject({
      userId: 'u1',
      kind: 'COMMISSION_FORFEIT',
      fromValue: '100000',
      toValue: '0',
      actorId: 'admin1',
    });
    expect(t.eventCreate.mock.calls[0][0].data.reason).toContain('Đã thu hồi quyền, huỷ theo quyết định');
  });

  it('người không có dấu thu hồi → 409, không đụng hoa hồng', async () => {
    const t = forfeitPrisma({ user: { affiliateRevokedAt: null } });
    await expect(mkAdmin(t.prisma).forfeitRevokedCommissions('admin1', 'u1', 'lý do hợp lệ')).rejects.toBeInstanceOf(ConflictException);
    expect(t.updateMany).not.toHaveBeenCalled();
    expect(t.eventCreate).not.toHaveBeenCalled();
  });

  it('không còn hoa hồng chờ rút (bên kia thắng trước) → 409; người không tồn tại → 404', async () => {
    await expect(mkAdmin(forfeitPrisma({ rows: [] }).prisma).forfeitRevokedCommissions('admin1', 'u1', 'lý do hợp lệ')).rejects.toBeInstanceOf(ConflictException);
    await expect(mkAdmin(forfeitPrisma({ user: null }).prisma).forfeitRevokedCommissions('admin1', 'u1', 'lý do hợp lệ')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('lý do trống hoặc dưới 3 ký tự → 400 trước khi mở giao dịch', async () => {
    const t = forfeitPrisma({});
    await expect(mkAdmin(t.prisma).forfeitRevokedCommissions('admin1', 'u1', '  a ')).rejects.toBeInstanceOf(BadRequestException);
    expect(t.prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('AdminService.getUserDetail — dấu thu hồi CTV', () => {
  it.each([[new Date('2026-10-01T00:00:00Z')], [null]])('trả affiliateRevokedAt %p và đọc nó từ DB', async (mark) => {
    const userFindUnique = jest.fn().mockResolvedValue({ id: 'u1', phone: null, affiliateRevokedAt: mark });
    const aggregate = { aggregate: jest.fn().mockResolvedValue({ _count: { _all: 2 }, _sum: { amount: 100_000 } }) };
    const prisma = makePrisma({
      user: { findUnique: userFindUnique, findMany: jest.fn().mockResolvedValue([]) },
      order: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0), findFirst: jest.fn().mockResolvedValue(null) },
      walletTransaction: { findMany: jest.fn().mockResolvedValue([]) },
      pointsTransaction: { findMany: jest.fn().mockResolvedValue([]) },
      userAdminEvent: { findMany: jest.fn().mockResolvedValue([]) },
      roleGrant: { findMany: jest.fn().mockResolvedValue([]) },
      commission: aggregate,
    });
    const out = await mkAdmin(prisma).getUserDetail('u1');
    expect(userFindUnique.mock.calls[0][0].select.affiliateRevokedAt).toBe(true);
    expect(out.user.affiliateRevokedAt).toEqual(mark);
    expect(out.forfeitableCommission).toEqual(mark ? { count: 2, amount: 100_000 } : null);
    expect(aggregate.aggregate).toHaveBeenCalledTimes(mark ? 1 : 0);
  });
});

describe('AdminService.getUserDetail — SĐT khách vãng lai', () => {
  function setup(phone: string | null, guestPhone: string | null) {
    const findFirst = jest.fn().mockResolvedValue(guestPhone ? { guestPhone } : null);
    const prisma = makePrisma({
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1', phone, affiliateRevokedAt: null }), findMany: jest.fn().mockResolvedValue([]) },
      order: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(1), findFirst },
      walletTransaction: { findMany: jest.fn().mockResolvedValue([]) },
      pointsTransaction: { findMany: jest.fn().mockResolvedValue([]) },
      userAdminEvent: { findMany: jest.fn().mockResolvedValue([]) },
      roleGrant: { findMany: jest.fn().mockResolvedValue([]) },
    });
    return { svc: mkAdmin(prisma), findFirst };
  }

  it('hồ sơ trống số: lấy số của đơn mới nhất có số; người xem không được thấy đủ số thì chỉ còn 3 số cuối', async () => {
    const { svc, findFirst } = setup(null, '0900000123');
    expect((await svc.getUserDetail('u1', 'a1', { fullPhones: true })).user).toMatchObject({ phone: null, guestPhone: '0900000123' });
    expect(findFirst).toHaveBeenCalledWith({ where: { userId: 'u1', guestPhone: { not: null } }, orderBy: { createdAt: 'desc' }, select: { guestPhone: true } });
    expect((await svc.getUserDetail('u1', 'a1')).user.guestPhone).toBe('*******123');
  });

  it('hồ sơ đã có số: không đọc thêm đơn; không đơn nào có số thì null', async () => {
    const own = setup('0911111111', '0900000123');
    expect((await own.svc.getUserDetail('u1', 'a1', { fullPhones: true })).user.guestPhone).toBeNull();
    expect(own.findFirst).not.toHaveBeenCalled();
    expect((await setup(null, null).svc.getUserDetail('u1', 'a1', { fullPhones: true })).user.guestPhone).toBeNull();
  });
});

describe('AdminService.getUserDetail — lịch sử vai trò và khoá', () => {
  const at = (n: number) => new Date(Date.UTC(2026, 10, 1, 0, n));
  const ev = (id: string, kind: string, n: number, actorId: string | null = null) => ({ id, kind, actorId, createdAt: at(n) });
  function setup(common: unknown[], sessions: unknown[]) {
    const findMany = jest.fn().mockImplementation(({ where }: { where: { kind: unknown } }) => {
      if (where.kind === 'SESSIONS_REVOKED') return Promise.resolve(sessions);
      if (where.kind === 'STOREFRONT_PARTNER') return Promise.resolve([]);
      return Promise.resolve(common);
    });
    const prisma = makePrisma({
      user: {
        findUnique: jest.fn().mockResolvedValue({ id: 'u1', phone: null, affiliateRevokedAt: null }),
        findMany: jest.fn().mockResolvedValue([{ id: 'a1', fullName: 'Admin', phone: null }]),
      },
      order: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0), findFirst: jest.fn().mockResolvedValue(null) },
      walletTransaction: { findMany: jest.fn().mockResolvedValue([]) },
      pointsTransaction: { findMany: jest.fn().mockResolvedValue([]) },
      userAdminEvent: { findMany },
      roleGrant: { findMany: jest.fn().mockResolvedValue([]) },
    });
    return { prisma, findMany };
  }

  it('dòng cắt phiên lấy riêng 20 dòng: 100 dòng mới nhất không đẩy mất BLOCK / AFFILIATE_REVOKE cũ, blockHistory gộp sắp giảm dần', async () => {
    const sessions = Array.from({ length: 20 }, (_, i) => ev(`s${i}`, 'SESSIONS_REVOKED', 100 - i, 'a1'));
    const common = [ev('b1', 'BLOCK', 5, 'a1'), ev('r1', 'AFFILIATE_REVOKE', 4), ev('u1e', 'UNBLOCK', 2)];
    const { prisma, findMany } = setup(common, sessions);
    const out = await mkAdmin(prisma).getUserDetail('u1');
    const commonWhere = findMany.mock.calls.map((c) => c[0]).find((a) => typeof a.where.kind === 'object' && 'in' in a.where.kind);
    expect(commonWhere.where.kind.in).not.toContain('SESSIONS_REVOKED');
    expect(commonWhere.take).toBe(100);
    const sessCall = findMany.mock.calls.map((c) => c[0]).find((a) => a.where.kind === 'SESSIONS_REVOKED');
    expect(sessCall).toMatchObject({ where: { userId: 'u1', kind: 'SESSIONS_REVOKED' }, orderBy: { createdAt: 'desc' }, take: 20 });
    expect(out.blockHistory.map((e) => e.id)).toEqual([...sessions.map((e) => e.id), 'b1', 'u1e']);
    expect(out.roleHistory.map((e) => e.id)).toEqual(['r1']);
    expect(out.blockHistory[0]!.actorName).toBe('Admin');
  });

  it('COMMISSION_FORFEIT vào roleHistory, WALLET_FORFEIT vào blockHistory', async () => {
    const common = [ev('cf', 'COMMISSION_FORFEIT', 9), ev('wf', 'WALLET_FORFEIT', 8), ev('ro', 'ROLE', 7), ev('sp', 'STAFF_PERMISSIONS', 6)];
    const { prisma, findMany } = setup(common, []);
    const out = await mkAdmin(prisma).getUserDetail('u1');
    const kinds = findMany.mock.calls.map((c) => c[0].where.kind).find((k) => typeof k === 'object').in;
    expect(kinds).toEqual(expect.arrayContaining(['COMMISSION_FORFEIT', 'WALLET_FORFEIT']));
    expect(out.roleHistory.map((e) => e.id)).toEqual(['cf', 'ro', 'sp']);
    expect(out.blockHistory.map((e) => e.id)).toEqual(['wf']);
  });
});

describe('AdminService.recordExport — nhật ký xuất CSV (L1-07)', () => {
  it('ghi người xuất, route, bộ lọc đã bỏ giá trị rỗng, số dòng', async () => {
    const create = jest.fn().mockResolvedValue({});
    const prisma = makePrisma({ adminExportLog: { create } });
    await mkAdmin(prisma).recordExport('a1', 'orders/export', { kind: 'ctv', payment: '', from: undefined, to: null, search: '0901' }, 12);
    expect(create).toHaveBeenCalledWith({
      data: { actorId: 'a1', route: 'orders/export', filters: { kind: 'ctv', search: '0901' }, rowCount: 12 },
    });
  });

  it('lỗi DB khi ghi nhật ký không ném ra ngoài (file đã gửi xong)', async () => {
    const prisma = makePrisma({ adminExportLog: { create: jest.fn().mockRejectedValue(new Error('db')) } });
    await expect(mkAdmin(prisma).recordExport('a1', 'users/export', {}, 0)).resolves.toBeUndefined();
  });

  it('getUserDetail: withExports → 20 lần xuất gần nhất của người đó; mặc định không đọc bảng', async () => {
    const exportsFind = jest.fn().mockResolvedValue([{ id: 'x1', route: 'exports/tax', filters: {}, rowCount: 3, createdAt: new Date() }]);
    const mk = () =>
      makePrisma({
        user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1', phone: null, affiliateRevokedAt: null }), findMany: jest.fn().mockResolvedValue([]) },
        order: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0), findFirst: jest.fn().mockResolvedValue(null) },
        walletTransaction: { findMany: jest.fn().mockResolvedValue([]) },
        pointsTransaction: { findMany: jest.fn().mockResolvedValue([]) },
        userAdminEvent: { findMany: jest.fn().mockResolvedValue([]) },
        roleGrant: { findMany: jest.fn().mockResolvedValue([]) },
        adminExportLog: { findMany: exportsFind },
      });
    const without = await mkAdmin(mk()).getUserDetail('u1');
    expect(exportsFind).not.toHaveBeenCalled();
    expect(without.recentExports).toBeNull();
    const withIt = await mkAdmin(mk()).getUserDetail('u1', undefined, { withExports: true });
    expect(exportsFind).toHaveBeenCalledWith(expect.objectContaining({ where: { actorId: 'u1' }, take: 20, orderBy: { createdAt: 'desc' } }));
    expect(withIt.recentExports).toHaveLength(1);
  });
});

describe('AdminService.getUserDetail — hạn của lời mời quyền', () => {
  it('select grant có expiresAt để drawer báo "đã hết hạn"', async () => {
    const grantFind = jest.fn().mockResolvedValue([]);
    const prisma = makePrisma({
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1', phone: '0900000001', affiliateRevokedAt: null }), findMany: jest.fn().mockResolvedValue([]) },
      order: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0), findFirst: jest.fn().mockResolvedValue(null) },
      walletTransaction: { findMany: jest.fn().mockResolvedValue([]) },
      pointsTransaction: { findMany: jest.fn().mockResolvedValue([]) },
      userAdminEvent: { findMany: jest.fn().mockResolvedValue([]) },
      roleGrant: { findMany: grantFind },
    });
    await mkAdmin(prisma).getUserDetail('u1');
    expect(grantFind).toHaveBeenCalledWith(expect.objectContaining({ select: expect.objectContaining({ expiresAt: true, revokedAt: true }) }));
  });
});

describe('AdminService.listDealerApplications — thứ tự createdAt theo tham số order', () => {
  function daPrisma() {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = makePrisma({
      dealerApplication: { findMany, count: jest.fn().mockResolvedValue(0) },
      $transaction: jest.fn((arr) => Promise.all(arr)),
    });
    return { prisma, findMany };
  }

  it('select không chứa cột ảnh; kết quả có cờ có/không ảnh, không lộ nội dung ảnh', async () => {
    const findMany = jest.fn().mockResolvedValue([{ id: 'a1', businessName: 'A' }, { id: 'a2', businessName: 'B' }]);
    const prisma = makePrisma({
      dealerApplication: { findMany, count: jest.fn().mockResolvedValue(2) },
      $transaction: jest.fn((arr) => Promise.all(arr)),
      $queryRaw: jest.fn().mockResolvedValue([
        { id: 'a1', hasCccdFront: true, hasCccdBack: false, hasStoreFront: false },
        { id: 'a2', hasCccdFront: true, hasCccdBack: true, hasStoreFront: true },
      ]),
    });
    const out = await mkAdmin(prisma).listDealerApplications(undefined, 1, 20);
    const select = findMany.mock.calls[0][0].select;
    expect(select).toBeDefined();
    expect(Object.keys(select)).not.toEqual(expect.arrayContaining(['cccdFrontUrl']));
    for (const col of ['cccdFrontUrl', 'cccdBackUrl', 'storeFrontUrl']) expect(select[col]).toBeUndefined();
    expect(out.data).toEqual([
      { id: 'a1', businessName: 'A', hasCccdFront: true, hasCccdBack: false, hasStoreFront: false, applicantAffiliateRevoked: false },
      { id: 'a2', businessName: 'B', hasCccdFront: true, hasCccdBack: true, hasStoreFront: true, applicantAffiliateRevoked: false },
    ]);
  });

  it('applicantAffiliateRevoked: true chỉ cho người nộp hồ sơ có dấu thu hồi CTV', async () => {
    const userFindMany = jest.fn().mockResolvedValue([{ id: 'u1', affiliateRevokedAt: new Date('2026-10-01T00:00:00Z') }]);
    const prisma = makePrisma({
      dealerApplication: { findMany: jest.fn().mockResolvedValue([{ id: 'a1', userId: 'u1' }, { id: 'a2', userId: 'u2' }]), count: jest.fn().mockResolvedValue(2) },
      $transaction: jest.fn((arr) => Promise.all(arr)),
      $queryRaw: jest.fn().mockResolvedValue([]),
      user: { findMany: userFindMany },
    });
    const out = await mkAdmin(prisma).listDealerApplications(undefined, 1, 20);
    expect(out.data.map((a) => [a.id, a.applicantAffiliateRevoked])).toEqual([['a1', true], ['a2', false]]);
    expect(userFindMany.mock.calls[0][0].where).toEqual({ id: { in: ['u1', 'u2'] }, affiliateRevokedAt: { not: null } });
  });

  describe('dealerApplicationImage', () => {
    const svc = (value: string | null | undefined) =>
      mkAdmin(makePrisma({ dealerApplication: { findUnique: jest.fn().mockResolvedValue(value === undefined ? null : { cccdFrontUrl: value }) } }));
    const jpeg = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString('base64')}`;
    it('base64 raster → byte + mime', async () => {
      const r = await svc(jpeg).dealerApplicationImage('a1', 'cccdFront');
      expect(r).toMatchObject({ kind: 'data', mime: 'image/jpeg' });
      expect((r as { data: Buffer }).data.equals(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe(true);
    });
    it('URL Cloudinary → trả URL', async () => {
      const url = 'https://res.cloudinary.com/tubu/image/upload/v1/a.jpg';
      expect(await svc(url).dealerApplicationImage('a1', 'cccdFront')).toEqual({ kind: 'url', url });
    });
    it.each([['javascript:alert(1)'], ['data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='], ['https://evil.example/a.jpg'], [null]])(
      'giá trị cũ không hợp lệ %p → 404',
      async (v) => {
        await expect(svc(v).dealerApplicationImage('a1', 'cccdFront')).rejects.toThrow(NotFoundException);
      },
    );
    it('hồ sơ không có → 404; tên trường lạ → 404', async () => {
      await expect(svc(undefined).dealerApplicationImage('x', 'cccdFront')).rejects.toThrow(NotFoundException);
      await expect(svc(jpeg).dealerApplicationImage('a1', 'password' as never)).rejects.toThrow(NotFoundException);
    });
  });

  it('order=asc → orderBy createdAt asc; bỏ trống → desc như cũ', async () => {
    const c = daPrisma();
    await mkAdmin(c.prisma).listDealerApplications('PENDING', 1, 20, 'asc');
    expect(c.findMany.mock.calls[0][0].orderBy).toEqual({ createdAt: 'asc' });
    const d = daPrisma();
    await mkAdmin(d.prisma).listDealerApplications(undefined, 1, 20);
    expect(d.findMany.mock.calls[0][0].orderBy).toEqual({ createdAt: 'desc' });
  });
});

/**
 * C-024 / Q-06: đơn chuyển khoản lẻ (khách hoặc CTV lên đơn hộ) trước đây không có cách nào ghi nhận
 * "đã nhận tiền" ngoài webhook Pancake — webhook không tới là đơn kẹt PENDING_PAYMENT mãi.
 */
describe('AdminService.orderStatusHistory — che SĐT theo người xem (B18)', () => {
  const svcFor = () =>
    mkAdmin(
      makePrisma({
        order: { findFirst: jest.fn().mockResolvedValue({ id: 'o1', code: 'TB-1' }) },
        orderStatusHistory: {
          findMany: jest.fn().mockResolvedValue([{ id: 'h1', actorId: 's1', note: 'gọi 0912 345 678 · Mã GD FT26270123456789', toStatus: 'CONFIRMED' }]),
        },
        user: { findMany: jest.fn().mockResolvedValue([{ id: 's1', fullName: 'NV', phone: '0901234567' }]) },
      }),
    );

  it('Kế toán: SĐT trong ghi chú và của người thao tác bị che; ADMIN/CSKH thấy nguyên', async () => {
    const kt = await svcFor().orderStatusHistory('TB-1', { role: 'STAFF', staffPermissions: ['KE_TOAN'] });
    expect(kt.history[0]!.note).not.toContain('0912');
    expect(kt.history[0]!.note).toContain('FT26270123456789');
    expect(kt.history[0]!.actor).toMatchObject({ phone: '*******567' });
    for (const viewer of [undefined, { role: 'STAFF', staffPermissions: ['CSKH'] }]) {
      const full = await svcFor().orderStatusHistory('TB-1', viewer);
      expect(full.history[0]!.note).toBe('gọi 0912 345 678 · Mã GD FT26270123456789');
      expect(full.history[0]!.actor).toMatchObject({ phone: '0901234567' });
    }
  });
});

describe('AdminService.confirmOrderPayment', () => {
  function make(order: Record<string, unknown> | null, outcome = 'PAID') {
    const prisma = makePrisma({
      order: {
        findFirst: jest.fn().mockResolvedValue(order),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ ...order, paymentStatus: 'PAID', status: 'CONFIRMED' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      orderCustomerRefund: { createMany: jest.fn().mockResolvedValue({ count: 1 }), findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
      orderStatusHistory: { findMany: jest.fn().mockResolvedValue([]) },
      dealerCreditLedger: { findMany: jest.fn().mockResolvedValue([]) },
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn().mockResolvedValue([]),
    });
    (prisma as unknown as { $transaction: jest.Mock }).$transaction = jest.fn((cb: (tx: unknown) => unknown) => cb(prisma));
    const orderStatus = {
      markPaid: jest.fn().mockResolvedValue({ outcome, order: outcome === 'CLOSED' ? order : { ...order, paymentStatus: 'PAID' } }),
    } as unknown as OrderStatusService;
    const svc = new AdminService(
      prisma,
      config,
      loyalty,
      affiliate,
      notifications,
      new OrderReversalService(flash, coupons),
      orderStatus,
      rbac,
      defaultGomdonOrder,
      defaultGomdonClient,
    );
    return { svc, prisma, orderStatus: orderStatus as unknown as { markPaid: jest.Mock } };
  }
  const bankOrder = (over: Record<string, unknown> = {}) => ({
    id: 'o1',
    code: 'TB-1',
    type: 'RETAIL',
    status: 'PENDING_PAYMENT',
    paymentMethod: 'BANK_TRANSFER',
    paymentStatus: 'UNPAID',
    total: 350000,
    ...over,
  });

  it('đơn lẻ chuyển khoản → gọi hàm PAID dùng chung với actor ADMIN + mã GD vào ghi chú lịch sử', async () => {
    const { svc, orderStatus } = make(bankOrder());
    const res = await svc.confirmOrderPayment('admin-1', 'TB-1', { bankRef: ' FT999 ', note: 'khớp sao kê' });
    expect(orderStatus.markPaid).toHaveBeenCalledWith('o1', {
      actorType: 'ADMIN',
      actorId: 'admin-1',
      note: 'Admin xác nhận · Mã GD FT999 · khớp sao kê',
      bankRef: 'FT999',
    });
    expect(res).toMatchObject({ ok: true, alreadyPaid: false });
    expect(res.order).toMatchObject({ id: 'o1', paymentStatus: 'PAID' });
  });

  it('Kế toán xác nhận: ghi nhãn "Kế toán" vào lịch sử; đơn của chính mình bị chặn, không lật PAID', async () => {
    const { svc, orderStatus } = make(bankOrder({ userId: 'u-other' }));
    await svc.confirmOrderPayment('kt-1', 'TB-1', { bankRef: 'FT1' }, { byStaff: true });
    expect(orderStatus.markPaid).toHaveBeenCalledWith('o1', { actorType: 'STAFF', actorId: 'kt-1', note: 'Kế toán xác nhận · Mã GD FT1', bankRef: 'FT1' });
    const own = make(bankOrder({ userId: 'kt-1' }));
    await expect(own.svc.confirmOrderPayment('kt-1', 'TB-1', {}, { byStaff: true })).rejects.toThrow(/của chính mình/);
    expect(own.orderStatus.markPaid).not.toHaveBeenCalled();
    const admin = make(bankOrder({ userId: 'admin-1' }));
    await expect(admin.svc.confirmOrderPayment('admin-1', 'TB-1', {})).resolves.toMatchObject({ ok: true });
  });

  it('Kế toán: đơn CTV đặt hộ có SĐT khách cuối hoặc người nhận trùng SĐT của mình → 403, không lật PAID', async () => {
    for (const over of [{ endCustomerKey: '0911222333' }, { shippingAddress: { recipient: 'A', phone: '+84 911 222 333' } }]) {
      const m = make(bankOrder({ userId: 'ctv-1', ...over }));
      (m.prisma as unknown as { user: { findUnique: jest.Mock } }).user = { findUnique: jest.fn().mockResolvedValue({ phone: '0911222333' }) };
      await expect(m.svc.confirmOrderPayment('kt-1', 'TB-1', {}, { byStaff: true })).rejects.toThrow(/của chính mình/);
      expect(m.orderStatus.markPaid).not.toHaveBeenCalled();
    }
  });

  it('Kế toán: đơn trả về (cả nhánh ALREADY_PAID 200 và PAID mới) che SĐT; ADMIN thấy đủ', async () => {
    const pii = { userId: 'u9', user: { id: 'u9', phone: '0912345678', fullName: 'A' }, endCustomerKey: '0933444555', shippingAddress: { recipient: 'B', phone: '0987654321' } };
    for (const [outcome, paid] of [['ALREADY_PAID', true], ['PAID', false]] as const) {
      const base = bankOrder(paid ? { paymentStatus: 'PAID', status: 'CONFIRMED', ...pii } : { ...pii });
      const kt = make(base, outcome);
      const k = await kt.svc.confirmOrderPayment('kt-1', 'TB-1', {}, { byStaff: true });
      expect(k.order).toMatchObject({ user: { phone: '*******678' }, endCustomerKey: '*******555', shippingAddress: { phone: '*******321', recipient: 'B' } });
      const ad = make(base, outcome);
      const a = await ad.svc.confirmOrderPayment('admin-1', 'TB-1', {});
      expect(a.order).toMatchObject({ user: { phone: '0912345678' }, endCustomerKey: '0933444555', shippingAddress: { phone: '0987654321' } });
    }
  });

  it('Kế toán: đơn đã huỷ/trả → 403 trước markPaid; đơn bị huỷ giữa chừng (CLOSED) → 403, không tạo khoản hoàn; ADMIN vẫn ghi được', async () => {
    for (const status of ['CANCELLED', 'RETURNED']) {
      const m = make(bankOrder({ status, userId: 'u9' }), 'CLOSED');
      await expect(m.svc.confirmOrderPayment('kt-1', 'TB-1', {}, { byStaff: true })).rejects.toThrow(/quản trị viên/);
      expect(m.orderStatus.markPaid).not.toHaveBeenCalled();
    }
    const race = make(bankOrder({ userId: 'u9' }), 'CLOSED');
    await expect(race.svc.confirmOrderPayment('kt-1', 'TB-1', {}, { byStaff: true })).rejects.toThrow(/vừa bị huỷ/);
    const createMany = (race.prisma as unknown as { orderCustomerRefund: { createMany: jest.Mock } }).orderCustomerRefund.createMany;
    expect(createMany).not.toHaveBeenCalled();
    const admin = make(bankOrder({ status: 'CANCELLED', userId: 'u9' }), 'CLOSED');
    await expect(admin.svc.confirmOrderPayment('admin-1', 'TB-1', {})).resolves.toMatchObject({ latePayment: true });
  });

  it('bấm lại / admin khác đã bấm → 200 alreadyPaid, không lỗi', async () => {
    const { svc } = make(bankOrder({ paymentStatus: 'PAID', status: 'CONFIRMED' }), 'ALREADY_PAID');
    await expect(svc.confirmOrderPayment('admin-2', 'o1')).resolves.toMatchObject({ ok: true, alreadyPaid: true });
  });

  it('tiền chuyển khoản về muộn cho đơn đã huỷ → ghi khoản hoàn LATE_PAYMENT vào hàng đợi Hoàn tiền khách (D2, R2-ADMINOPS-3)', async () => {
    const { svc, prisma } = make(bankOrder({ status: 'CANCELLED', userId: 'u9' }), 'CLOSED');
    const res = await svc.confirmOrderPayment('admin-1', 'TB-1', { bankRef: ' FT2627001 ' });
    expect(res).toMatchObject({ ok: true, latePayment: true });
    expect(res.message).toContain('Hoàn tiền khách');
    const createMany = (prisma as unknown as { orderCustomerRefund: { createMany: jest.Mock } }).orderCustomerRefund.createMany;
    expect(createMany.mock.calls[0][0].data[0]).toMatchObject({
      orderId: 'o1',
      kind: 'LATE_PAYMENT',
      refKey: 'ADMIN:manual',
      amount: 350000,
      method: 'MANUAL_TRANSFER',
      status: 'PENDING',
      adminNote: 'Admin ghi nhận tiền về muộn · Mã GD FT2627001',
    });
  });

  it('ghi tiền về muộn cho đơn đã huỷ KHÔNG gỡ cờ "Pancake báo đã thanh toán chờ đối chiếu" (chỉ Đã đối chiếu đóng); đơn mở gỡ trong câu lật PAID của markPaid', async () => {
    const closed = make(bankOrder({ status: 'CANCELLED', userId: 'u9' }), 'CLOSED');
    await closed.svc.confirmOrderPayment('admin-1', 'TB-1', { bankRef: 'FT1' });
    const updateMany = (closed.prisma as unknown as { order: { updateMany: jest.Mock } }).order.updateMany;
    expect(updateMany).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ paymentUnlinkedAt: null }) }));
    const open = make(bankOrder());
    await open.svc.confirmOrderPayment('admin-1', 'TB-1', {});
    expect(open.orderStatus.markPaid).toHaveBeenCalledTimes(1);
  });

  it('R3-MONEY-3: khách chỉ chuyển 50.000 cho đơn đã huỷ → khoản hoàn ghi đúng số tiền thực nhận, không phải tổng đơn', async () => {
    const { svc, prisma } = make(bankOrder({ status: 'CANCELLED', userId: 'u9' }), 'CLOSED');
    const res = await svc.confirmOrderPayment('admin-1', 'TB-1', { bankRef: 'FT50', amount: 50000 });
    expect(res.message).toContain('50.000đ');
    const createMany = (prisma as unknown as { orderCustomerRefund: { createMany: jest.Mock } }).orderCustomerRefund.createMany;
    expect(createMany.mock.calls[0][0].data[0]).toMatchObject({ kind: 'LATE_PAYMENT', amount: 50000 });
  });

  it.each([
    ['0đ', 0],
    ['vượt tổng đơn', 350001],
    ['số lẻ', 1000.5],
  ])('R3-MONEY-3: số tiền thực nhận %s → 400, không ghi gì', async (_l, amount) => {
    const { svc, orderStatus } = make(bankOrder({ status: 'CANCELLED', userId: 'u9' }), 'CLOSED');
    await expect(svc.confirmOrderPayment('admin-1', 'TB-1', { amount })).rejects.toThrow('Số tiền thực nhận');
    expect(orderStatus.markPaid).not.toHaveBeenCalled();
  });

  it('R3-MONEY-3: đơn còn sống mà số thực nhận thiếu → 400, không lật "đã thanh toán"', async () => {
    const { svc, orderStatus } = make(bankOrder());
    await expect(svc.confirmOrderPayment('admin-1', 'TB-1', { amount: 200000 })).rejects.toThrow('chưa xác nhận thanh toán được');
    expect(orderStatus.markPaid).not.toHaveBeenCalled();
  });

  it('đơn đã có khoản tiền về muộn (webhook Pancake ghi trước) → admin bấm không tạo khoản thứ hai (R2-ADMINOPS-3)', async () => {
    const { svc, prisma } = make(bankOrder({ status: 'CANCELLED', userId: 'u9' }), 'CLOSED');
    const refunds = (prisma as unknown as { orderCustomerRefund: { createMany: jest.Mock; findFirst: jest.Mock; update: jest.Mock } }).orderCustomerRefund;
    refunds.findFirst.mockResolvedValue({ id: 'r-pancake', adminNote: null });
    refunds.update = jest.fn().mockResolvedValue({});
    const res = await svc.confirmOrderPayment('admin-1', 'TB-1', { bankRef: 'FT-KHAC' });
    expect(refunds.update).toHaveBeenCalledWith({ where: { id: 'r-pancake' }, data: { adminNote: 'Mã GD FT-KHAC' } });
    expect(res).toMatchObject({ ok: true, latePayment: true });
    expect(res.message).toContain('đã được ghi trước đó');
    expect(refunds.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { orderId: 'o1', kind: 'LATE_PAYMENT', refKey: undefined } }));
    expect(refunds.createMany).not.toHaveBeenCalled();
  });

  it('bấm lại cùng mã GD (khoản hoàn đã ghi) → báo đã ghi trước đó, không tạo khoản thứ hai', async () => {
    const { svc, prisma } = make(bankOrder({ status: 'CANCELLED', userId: 'u9' }), 'CLOSED');
    (prisma as unknown as { orderCustomerRefund: { createMany: jest.Mock } }).orderCustomerRefund.createMany.mockResolvedValue({ count: 0 });
    const res = await svc.confirmOrderPayment('admin-1', 'TB-1', { bankRef: 'FT1' });
    expect(res).toMatchObject({ ok: true, latePayment: true });
    expect(res.message).toContain('đã được ghi trước đó');
  });

  it('đơn đã hoàn tiền (REFUNDED) → 400', async () => {
    const { svc } = make(bankOrder({ paymentStatus: 'REFUNDED', status: 'CONFIRMED' }), 'NOT_PAYABLE');
    await expect(svc.confirmOrderPayment('admin-1', 'o1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each(['COD', 'WALLET', 'ZALOPAY'])('đơn %s → 400, không gọi hàm PAID', async (paymentMethod) => {
    const { svc, orderStatus } = make(bankOrder({ paymentMethod }));
    await expect(svc.confirmOrderPayment('admin-1', 'o1')).rejects.toBeInstanceOf(BadRequestException);
    expect(orderStatus.markPaid).not.toHaveBeenCalled();
  });

  it('đơn đại lý → 400 chỉ đường sang xác nhận đơn đại lý (luật ghi công nợ ở đó)', async () => {
    const { svc, orderStatus } = make(bankOrder({ type: 'DEALER' }));
    const err = await svc.confirmOrderPayment('admin-1', 'o1').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as Error).message).toContain('đại lý');
    expect(orderStatus.markPaid).not.toHaveBeenCalled();
  });

  it('không có đơn → 404', async () => {
    const { svc } = make(null);
    await expect(svc.confirmOrderPayment('admin-1', 'x')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('AdminService.getDealerPriceHistory — sổ lịch sử giá đại lý cho màn admin (ADMINOPS-17)', () => {
  it('kèm tên sản phẩm/biến thể, tên bậc và người đổi; lọc theo SKU', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'h1',
        variationId: 'v1',
        sku: 'SKU-1',
        tierId: 'tier_gold',
        oldPrice: 200000,
        newPrice: 190000,
        changedBy: 'a1',
        createdAt: new Date('2026-10-10T00:00:00Z'),
        variation: { name: 'Chai 500ml', product: { name: 'Nước rửa chén' } },
      },
    ]);
    const count = jest.fn().mockResolvedValue(1);
    const prisma = makePrisma({
      dealerPriceHistory: { findMany, count },
      dealerTier: { findMany: jest.fn().mockResolvedValue([{ id: 'tier_gold', name: 'Vàng' }]) },
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'a1', fullName: 'Chủ shop' }]) },
    });
    const res = await mkAdmin(prisma).getDealerPriceHistory({ sku: ' sku-1 ' }, 1, 20);
    expect(findMany.mock.calls[0][0].where).toEqual({ sku: { contains: 'sku-1', mode: 'insensitive' } });
    expect(res.data[0]).toMatchObject({
      sku: 'SKU-1',
      productName: 'Nước rửa chén',
      variationName: 'Chai 500ml',
      tierName: 'Vàng',
      changedByName: 'Chủ shop',
      oldPrice: 200000,
      newPrice: 190000,
    });
    expect(res.meta.total).toBe(1);
  });
});

describe('AdminService coupon — nhân viên Marketing (D1-05)', () => {
  const base = {
    code: 'VIP1',
    type: 'AMOUNT' as const,
    value: 50_000,
    usageLimit: 100,
    startAt: '2026-01-01T00:00:00.000Z',
    endAt: '2099-12-31T00:00:00.000Z',
    scope: 'PUBLIC' as const,
  };
  const staff = { id: 's1', staff: true };
  const admin = { id: 'a1', staff: false };
  const cfg = (values: Record<string, unknown> = {}) =>
    ({ get: jest.fn(async (k: string, fb: unknown) => (k in values ? values[k] : fb)) }) as unknown as SystemConfigService;
  const creating = (over: Record<string, unknown> = {}, actor = staff, config = cfg()) => {
    const create = jest.fn().mockResolvedValue({ id: 'c1', code: 'VIP1' });
    const prisma = makePrisma({ coupon: { create }, user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1' }) } });
    return { create, p: mkAdmin(prisma, { config }).createCoupon({ ...base, ...over } as never, actor) };
  };

  it.each([
    ['% vượt trần 30%', { type: 'PERCENT', value: 40, maxDiscount: 50_000 }, 'tối đa 30%'],
    ['% không có Giảm tối đa', { type: 'PERCENT', value: 20, maxDiscount: undefined }, 'Giảm tối đa'],
    ['% có Giảm tối đa vượt 100.000đ', { type: 'PERCENT', value: 20, maxDiscount: 150_000 }, '100.000'],
    ['số tiền vượt 100.000đ', { type: 'AMOUNT', value: 150_000, minOrder: 500_000 }, '100.000'],
    ['không có Tổng lượt dùng', { usageLimit: undefined }, 'Tổng lượt'],
  ])('nhân viên tạo mã %s → 403, không ghi', async (_label, over, msg) => {
    const { create, p } = creating(over);
    await expect(p).rejects.toThrow(ForbiddenException);
    await expect(creating(over).p).rejects.toThrow(msg as string);
    expect(create).not.toHaveBeenCalled();
  });

  it('nhân viên tạo mã trong trần → ghi người tạo', async () => {
    const { create, p } = creating({ type: 'PERCENT', value: 30, maxDiscount: 100_000 });
    await p;
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ createdById: 's1', updatedById: 's1' }) }));
  });

  it('trần mặc định khi chưa cấu hình: 30%, 100.000đ, 10.000.000đ/ngày, 1.000 lượt', async () => {
    const { loadStaffCouponCaps } = await import('./coupon-input-rules');
    await expect(loadStaffCouponCaps(cfg())).resolves.toEqual({ maxPercent: 30, maxAmount: 100_000, maxUsage: 1000, dailyBudget: 10_000_000 });
  });

  it('trần đọc từ cấu hình coupon.staff_max_percent / coupon.staff_max_amount_vnd', async () => {
    const config = cfg({ 'coupon.staff_max_percent': 10, 'coupon.staff_max_amount_vnd': 30_000 });
    await expect(creating({ type: 'PERCENT', value: 15, maxDiscount: 20_000 }, staff, config).p).rejects.toThrow('tối đa 10%');
    await expect(creating({ value: 40_000 }, staff, config).p).rejects.toThrow('30.000');
    await creating({ value: 30_000 }, staff, config).p;
  });

  it('quản trị viên không bị trần nhân viên; vẫn ghi người tạo', async () => {
    const { create, p } = creating({ type: 'AMOUNT', value: 500_000, minOrder: 1_000_000, usageLimit: undefined }, admin, config);
    await p;
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ createdById: 'a1' }) }));
  });

  it('nhân viên không tạo mã cá nhân cho chính mình', async () => {
    const { create, p } = creating({ scope: 'USER_GROUP', scopeMeta: { userId: 's1' } });
    await expect(p).rejects.toBeInstanceOf(ForbiddenException);
    expect(create).not.toHaveBeenCalled();
  });

  it('nhân viên tạo mã: ghi sổ người tạo', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    await creating().p;
    expect(warn.mock.calls.map((c) => String(c[0])).some((m) => m.includes('s1') && m.includes('VIP1'))).toBe(true);
    warn.mockRestore();
  });

  it('nhân viên tạo mã quá 1.000 lượt (coupon.staff_max_usage) → 403', async () => {
    const { create, p } = creating({ value: 10_000, usageLimit: 1001 });
    await expect(p).rejects.toThrow('1.000 lượt');
    expect(create).not.toHaveBeenCalled();
    await expect(creating({ value: 10_000, usageLimit: 21 }, staff, cfg({ 'coupon.staff_max_usage': 20 })).p).rejects.toThrow('20 lượt');
  });

  describe('ngân sách mã theo ngày của nhân viên', () => {
    const rawValues = (m: unknown) => (m as jest.Mock).mock.calls.flatMap((c: unknown[]) => c.slice(1));
    const budgetCreate = (over: Record<string, unknown>, used: number, actor = staff, config = cfg()) => {
      const create = jest.fn().mockResolvedValue({ id: 'c1', code: 'VIP1' });
      const prisma = makePrisma({
        coupon: { create },
        $queryRaw: jest.fn().mockResolvedValue([{ used: BigInt(used) }]),
      });
      return { create, prisma: prisma as unknown as Record<string, jest.Mock>, p: mkAdmin(prisma, { config }).createCoupon({ ...base, ...over } as never, actor) };
    };

    it.each([
      ['giảm tiền: giá trị × lượt', { type: 'AMOUNT', value: 50_000, usageLimit: 100 }],
      ['giảm %: Giảm tối đa × lượt', { type: 'PERCENT', value: 20, maxDiscount: 100_000, usageLimit: 50 }],
      ['freeship: trần tiền nhân viên (100.000đ) × lượt', { type: 'FREESHIP', value: 0, usageLimit: 50 }],
    ])('%s (5.000.000đ): hôm nay đã phát 5.000.000đ → được; 6.000.000đ → 400 nói còn bao nhiêu', async (_label, over) => {
      const ok = budgetCreate(over, 5_000_000);
      await ok.p;
      expect(ok.create).toHaveBeenCalled();
      expect(rawValues(ok.prisma.$executeRaw)).toContain('coupon.staff_budget:s1');
      expect(rawValues(ok.prisma.$queryRaw)).toContain('s1');

      const over1 = budgetCreate(over, 6_000_000);
      await expect(over1.p).rejects.toBeInstanceOf(BadRequestException);
      await expect(budgetCreate(over, 6_000_000).p).rejects.toThrow(/còn 4\.000\.000đ.*nhờ quản trị viên tạo/);
      expect(over1.create).not.toHaveBeenCalled();
    });

    it('ngân sách đọc từ coupon.staff_daily_budget_vnd', async () => {
      const config = cfg({ 'coupon.staff_daily_budget_vnd': 1_000_000 });
      await expect(budgetCreate({ value: 50_000, usageLimit: 21 }, 0, staff, config).p).rejects.toThrow('còn 1.000.000đ');
      await budgetCreate({ value: 50_000, usageLimit: 20 }, 0, staff, config).p;
    });

    it('quản trị viên không bị ngân sách: không khoá, không cộng', async () => {
      const { create, prisma, p } = budgetCreate({ value: 500_000, minOrder: 1_000_000, usageLimit: 100_000 }, 1_000_000_000, admin);
      await p;
      expect(create).toHaveBeenCalled();
      expect(rawValues(prisma.$executeRaw)).not.toContain('coupon.staff_budget:a1');
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });
  });

  describe('sửa mã', () => {
    const row = (over: Record<string, unknown> = {}) => ({
      id: 'c1',
      code: 'VIP1',
      type: 'AMOUNT',
      value: 50_000,
      maxDiscount: null,
      usageLimit: 100,
      scope: 'PUBLIC',
      scopeMeta: null,
      batch: null,
      startAt: new Date('2026-01-01'),
      endAt: new Date('2099-01-01'),
      createdById: 's2',
      ...over,
    });
    const editing = (coupon: Record<string, unknown>, creatorRole: string | null, data: Record<string, unknown>, actor = staff) => {
      const update = jest.fn().mockResolvedValue({ id: 'c1' });
      const prisma = makePrisma({
        coupon: { findUnique: jest.fn().mockResolvedValue(coupon), update },
        couponRedemption: { count: jest.fn().mockResolvedValue(0) },
        user: { findMany: jest.fn().mockResolvedValue(creatorRole ? [{ id: coupon.createdById, role: creatorRole }] : []) },
      });
      return { update, p: mkAdmin(prisma, { config: cfg() }).updateCoupon('c1', data as never, actor) };
    };

    it('nhân viên sửa mã do nhân viên tạo → được, ghi người sửa', async () => {
      const { update, p } = editing(row(), 'STAFF', { isActive: false });
      await p;
      expect(update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { isActive: false, updatedById: 's1' } });
    });

    it.each([
      ['mã quản trị viên tạo', row({ createdById: 'a1' }), 'ADMIN'],
      ['mã hệ thống / mã cũ (không rõ người tạo)', row({ createdById: null }), null],
    ])('nhân viên không sửa %s (không bật lại mã quản trị viên đã tắt) → 403', async (_label, coupon, role) => {
      const { update, p } = editing(coupon, role, { isActive: true });
      await expect(p).rejects.toBeInstanceOf(ForbiddenException);
      expect(update).not.toHaveBeenCalled();
    });

    it('nhân viên không bỏ Tổng lượt dùng (kết quả phải còn trong trần)', async () => {
      const { update, p } = editing(row(), 'STAFF', { usageLimit: null });
      await expect(p).rejects.toThrow('Tổng lượt');
      expect(update).not.toHaveBeenCalled();
    });

    it('mã nhân viên tạo đã vượt trần mới (trần vừa hạ) → nhân viên không bật lại được', async () => {
      const { update, p } = editing(row({ value: 300_000, minOrder: 1_000_000 }), 'STAFF', { isActive: true });
      await expect(p).rejects.toThrow('100.000');
      expect(update).not.toHaveBeenCalled();
    });

    it('nhân viên không gia hạn mã cá nhân của chính mình', async () => {
      const { update, p } = editing(row({ scope: 'USER_GROUP', scopeMeta: { userId: 's1' } }), 'STAFF', { endAt: '2099-06-01T00:00:00.000Z' });
      await expect(p).rejects.toBeInstanceOf(ForbiddenException);
      expect(update).not.toHaveBeenCalled();
    });

    describe('mã quản trị viên đã tắt: nhân viên không bật lại', () => {
      const editingWithUpdater = (coupon: Record<string, unknown>, data: Record<string, unknown>, actor = staff) => {
        const update = jest.fn().mockResolvedValue({ id: 'c1' });
        const roles: Record<string, string> = { s2: 'STAFF', s1: 'STAFF', a1: 'ADMIN' };
        const prisma = makePrisma({
          coupon: { findUnique: jest.fn().mockResolvedValue(coupon), update },
          couponRedemption: { count: jest.fn().mockResolvedValue(0) },
          user: { findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.filter((id) => roles[id]).map((id) => ({ id, role: roles[id] }))) },
        });
        return { update, p: mkAdmin(prisma, { config: cfg() }).updateCoupon('c1', data as never, actor) };
      };

      it('mã đang tắt, ADMIN là người sửa cuối: nhân viên bật lại 403, không ghi', async () => {
        const { update, p } = editingWithUpdater(row({ isActive: false, updatedById: 'a1' }), { isActive: true });
        const err = await p.catch((e) => e);
        expect(err).toBeInstanceOf(ForbiddenException);
        expect((err as Error).message).toBe('Quản trị viên đã tắt mã này, nhờ quản trị viên bật lại.');
        expect(update).not.toHaveBeenCalled();
      });

      it.each([
        ['sửa tên', { title: 'Tên mới' }],
        ['tắt lại', { isActive: false }],
        ['đổi hiển thị', { listed: false }],
      ])('hai bước: mã ADMIN đã tắt, nhân viên %s cũng 403 (không ghi đè người sửa cuối để rồi tự bật)', async (_n, data) => {
        const { update, p } = editingWithUpdater(row({ isActive: false, updatedById: 'a1' }), data);
        await expect(p).rejects.toBeInstanceOf(ForbiddenException);
        expect(update).not.toHaveBeenCalled();
      });

      it('nhân viên ghi có điều kiện theo đúng trạng thái đã đọc (isActive + người sửa cuối)', async () => {
        const { update, p } = editingWithUpdater(row({ isActive: false, updatedById: 's1' }), { isActive: true });
        await p;
        expect(update).toHaveBeenCalledWith({ where: { id: 'c1', isActive: false, updatedById: 's1' }, data: expect.objectContaining({ isActive: true }) });
      });

      it('quản trị viên vừa tắt mã giữa lúc đọc và ghi (không còn dòng khớp điều kiện): 409, không bật lại đè', async () => {
        const { Prisma } = jest.requireActual('@prisma/client');
        const { update, p } = editingWithUpdater(row({ isActive: false, updatedById: 's1' }), { isActive: true });
        update.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('x', { code: 'P2025', clientVersion: 'test' }));
        await expect(p).rejects.toBeInstanceOf(ConflictException);
      });

      it('quản trị viên ghi không có điều kiện thêm', async () => {
        const { update, p } = editingWithUpdater(row({ isActive: false, updatedById: 'a1' }), { isActive: true }, { id: 'a9', staff: false } as never);
        await p;
        expect(update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: expect.anything() });
      });

      it('nhân viên tự tắt rồi tự bật lại: được', async () => {
        const { update, p } = editingWithUpdater(row({ isActive: false, updatedById: 's1' }), { isActive: true });
        await p;
        expect(update).toHaveBeenCalled();
      });

      it('mã đang BẬT mà ADMIN sửa cuối: nhân viên chỉnh kèm isActive=true không bị chặn nhầm', async () => {
        const { update, p } = editingWithUpdater(row({ isActive: true, updatedById: 'a1' }), { isActive: true, endAt: '2099-06-01T00:00:00.000Z' });
        await p;
        expect(update).toHaveBeenCalled();
      });

      it('nhân viên tắt mã mà ADMIN từng sửa: được', async () => {
        const { update, p } = editingWithUpdater(row({ isActive: true, updatedById: 'a1' }), { isActive: false });
        await p;
        expect(update).toHaveBeenCalled();
      });

      it.each([
        ['tắt lại', { isActive: false }],
        ['sửa tiêu đề', { title: 'x' }],
      ])('lách 2 bước: %s mã ADMIN đã tắt để ghi đè người sửa cuối: 403, không ghi', async (_n, data) => {
        const { update, p } = editingWithUpdater(row({ isActive: false, updatedById: 'a1' }), data);
        await expect(p).rejects.toBeInstanceOf(ForbiddenException);
        expect(update).not.toHaveBeenCalled();
      });

      it('updatedById null: như hiện nay', async () => {
        const { update, p } = editingWithUpdater(row({ isActive: false, updatedById: null }), { isActive: true });
        await p;
        expect(update).toHaveBeenCalled();
      });
    });

    it('nhân viên tắt mã nhân viên tạo đã vượt trần mới → được (tắt là thao tác an toàn)', async () => {
      const { update, p } = editing(row({ value: 300_000, minOrder: 1_000_000 }), 'STAFF', { isActive: false });
      await p;
      expect(update).toHaveBeenCalled();
    });

    describe('tăng tổng lượt: tính phần chênh vào ngân sách ngày tạo mã của người tạo', () => {
      const created = new Date('2026-10-17T03:00:00.000Z');
      const raising = (data: Record<string, unknown>, used: number, coupon = row({ createdAt: created })) => {
        const update = jest.fn().mockResolvedValue({ id: 'c1' });
        const prisma = makePrisma({
          coupon: { findUnique: jest.fn().mockResolvedValue(coupon), update },
          couponRedemption: { count: jest.fn().mockResolvedValue(0) },
          user: { findMany: jest.fn().mockResolvedValue([{ id: 's2', role: 'STAFF' }]) },
          $queryRaw: jest.fn().mockResolvedValue([{ used: BigInt(used) }]),
        }) as unknown as Record<string, jest.Mock>;
        return { update, prisma, p: mkAdmin(prisma as never, { config: cfg() }).updateCoupon('c1', data as never, staff) };
      };
      const values = (m: jest.Mock) => m.mock.calls.flatMap((c: unknown[]) => c.slice(1));

      it('100 → 200 lượt × 50.000đ = thêm 5.000.000đ: ngày tạo đã phát 5.000.000đ → được', async () => {
        const { update, prisma, p } = raising({ usageLimit: 200 }, 5_000_000);
        await p;
        expect(update).toHaveBeenCalled();
        expect(values(prisma.$executeRaw!)).toContain('coupon.staff_budget:s2');
        expect(values(prisma.$queryRaw!)).toEqual(expect.arrayContaining(['s2', new Date('2026-10-16T17:00:00.000Z'), new Date('2026-10-17T17:00:00.000Z')]));
      });

      it('đã phát 6.000.000đ → 400, không ghi', async () => {
        const { update, p } = raising({ usageLimit: 200 }, 6_000_000);
        await expect(p).rejects.toThrow(/còn 4\.000\.000đ/);
        expect(update).not.toHaveBeenCalled();
      });

      it('giảm tổng lượt hay chỉ gia hạn: không đụng ngân sách', async () => {
        for (const data of [{ usageLimit: 50 }, { endAt: '2099-06-01T00:00:00.000Z' }]) {
          const { update, prisma, p } = raising(data, 1_000_000_000);
          await p;
          expect(update).toHaveBeenCalled();
          expect(values(prisma.$executeRaw!)).not.toContain('coupon.staff_budget:s2');
          expect(values(prisma.$queryRaw!)).not.toContain('s2');
        }
      });
    });

    it('quản trị viên sửa mọi mã, ghi người sửa', async () => {
      const { update, p } = editing(row({ createdById: null }), null, { usageLimit: null }, admin);
      await p;
      expect(update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { usageLimit: null, updatedById: 'a1' } });
    });
  });
});

describe('AdminService: đánh dấu danh sách ảnh /img cũ sau khi đổi vai trò', () => {
  const mkMarked = (prisma: PrismaService) => {
    const invalidateRegistry = jest.fn();
    const svc = mkAdmin(prisma) as unknown as { imageResize: unknown };
    svc.imageResize = { invalidateRegistry };
    return { svc: svc as unknown as ReturnType<typeof mkAdmin>, invalidateRegistry };
  };

  describe('setUserRole', () => {
    const roleUpdate = { id: 'u1', phone: '0900000240', role: 'ADMIN', fullName: 'X' };
    const prismaFor = (over: Record<string, unknown> = {}) =>
      makePrisma({
        user: {
          findUnique: jest.fn().mockResolvedValue({ id: 'u1', phone: '0900000240', role: 'CUSTOMER' }),
          update: jest.fn().mockResolvedValue(roleUpdate),
          count: jest.fn().mockResolvedValue(3),
          ...over,
        },
      });

    it('đổi vai trò thành công → đánh dấu đúng một lần, CHỈ sau khi giao dịch xong', async () => {
      const prisma = prismaFor();
      const { svc, invalidateRegistry } = mkMarked(prisma);
      let insideCalls = -1;
      const original = (prisma as unknown as { $transaction: jest.Mock }).$transaction;
      (prisma as unknown as { $transaction: jest.Mock }).$transaction = jest.fn(async (cb: (tx: unknown) => unknown, opts?: unknown) => {
        const out = await original(cb, opts);
        insideCalls = invalidateRegistry.mock.calls.length;
        return out;
      });
      await svc.setUserRole('admin1', '0900000240', 'ADMIN');
      expect(insideCalls).toBe(0);
      expect(invalidateRegistry).toHaveBeenCalledTimes(1);
    });

    it('không tìm thấy user → ném lỗi, KHÔNG đánh dấu', async () => {
      const { svc, invalidateRegistry } = mkMarked(prismaFor({ findUnique: jest.fn().mockResolvedValue(null) }));
      await expect(svc.setUserRole('admin1', '0900000240', 'ADMIN')).rejects.toBeInstanceOf(NotFoundException);
      expect(invalidateRegistry).not.toHaveBeenCalled();
    });

    it('ghi user lỗi trong giao dịch → ném lỗi, KHÔNG đánh dấu', async () => {
      const { svc, invalidateRegistry } = mkMarked(prismaFor({ update: jest.fn().mockRejectedValue(new Error('db down')) }));
      await expect(svc.setUserRole('admin1', '0900000240', 'ADMIN')).rejects.toThrow('db down');
      expect(invalidateRegistry).not.toHaveBeenCalled();
    });

    it('không tiêm ImageResizeService (@Optional) → vẫn chạy bình thường', async () => {
      await expect(mkAdmin(prismaFor()).setUserRole('admin1', '0900000240', 'ADMIN')).resolves.toMatchObject({ previousRole: 'CUSTOMER' });
    });
  });

  describe('reviewDealerApplication', () => {
    const prismaFor = (tx: ReturnType<typeof makeApproveTx>) =>
      makePrisma({
        dealerApplication: {
          findUnique: jest.fn().mockResolvedValue({ id: 'd1', status: 'PENDING', userId: 'u1' }),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        dealerTier: { findUnique: jest.fn().mockResolvedValue({ id: 't1', name: 'Bạc' }) },
        user: { findUnique: jest.fn().mockResolvedValue({ metadata: null }) },
        $transaction: tx.$transaction,
      });

    it('duyệt → đánh dấu đúng một lần, CHỈ sau khi giao dịch xong', async () => {
      const tx = makeApproveTx({});
      const { svc, invalidateRegistry } = mkMarked(prismaFor(tx));
      let insideCalls = -1;
      const inner = tx.$transaction.getMockImplementation() as (cb: (t: unknown) => Promise<unknown>) => Promise<unknown>;
      tx.$transaction.mockImplementation(async (cb: (t: unknown) => Promise<unknown>) => {
        const out = await inner(cb);
        insideCalls = invalidateRegistry.mock.calls.length;
        return out;
      });
      await svc.reviewDealerApplication('admin1', 'd1', true, 't1');
      expect(insideCalls).toBe(0);
      expect(invalidateRegistry).toHaveBeenCalledTimes(1);
    });

    it('từ chối → KHÔNG đánh dấu', async () => {
      const { svc, invalidateRegistry } = mkMarked(prismaFor(makeApproveTx({})));
      await svc.reviewDealerApplication('admin1', 'd1', false, undefined, 'Thiếu ảnh CCCD');
      expect(invalidateRegistry).not.toHaveBeenCalled();
    });

    it('duyệt nhưng đơn đã được xử lý (giao dịch ném) → KHÔNG đánh dấu', async () => {
      const { svc, invalidateRegistry } = mkMarked(prismaFor(makeApproveTx({ dealerAppUpdateMany: jest.fn().mockResolvedValue({ count: 0 }) })));
      await expect(svc.reviewDealerApplication('admin1', 'd1', true, 't1')).rejects.toBeInstanceOf(BadRequestException);
      expect(invalidateRegistry).not.toHaveBeenCalled();
    });
  });
});
