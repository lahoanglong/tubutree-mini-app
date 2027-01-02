import { readFileSync } from 'node:fs';
import { resetWarnThrottleForTest } from '../../common/warn-throttled';
import { buyerFlashLimitKeys, flashLimitKeys } from '../flash-sale/flash-buyer-keys';
import { join } from 'node:path';
import { BadRequestException, ConflictException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CheckoutService } from './checkout.service';
import { FlashQuotaLineError } from '../flash-sale/flash-sale.service';
import { LOCK_BUSY_MESSAGE } from '../../common/lock-busy';
import type { PrismaService } from '../../prisma/prisma.service';
import type { CartService } from '../cart/cart.service';
import { CouponMinOrderError, CouponProductScopeError, type CouponsService } from '../coupons/coupons.service';
import { COUPON_PRODUCT_FLASH_REASON } from '../coupons/coupon-notice';
// P0 A3-05 (quyền lợi hạng): các test "tier perks" bên dưới dựng PricingService THẬT (không mock)
// để khẳng định khách THẬT SỰ nhận đúng số tiền hứa, không chỉ "hàm được gọi đúng tham số" — nên cần
// import giá trị (class), không chỉ type.
import { PricingService } from '../pricing/pricing.service';
import { LoyaltyService, type LockedPoints } from '../loyalty/loyalty.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { PancakeOrderService } from '../integrations/pancake/pancake-order.service';
import type { GomdonOrderService } from '../integrations/gomdon/gomdon-order.service';
import type { AffiliateService } from '../affiliate/affiliate.service';
import type { ComboService } from '../storefront/combo.service';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';
import { applyWalletDelta } from '../wallet/wallet-ledger.service';
import { PICKUP_BATTERY_HCM_ONLY_MESSAGE } from '../waste-exchange/core/waste-pickup-rules';
import { COUPON_CAP_ZERO_REASON } from '../pricing/redeem-cap';
import { runInClientChannel } from '../../common/client-channel';
import { deliveryConfirmDeadline } from '../orders/delivery-confirm-deadline';

// Sổ cái thật chạy trên Postgres ở test/integration-race/wallet-ledger*.race-spec.ts.
jest.mock('../wallet/wallet-ledger.service', () => ({
  applyWalletDelta: jest.fn().mockResolvedValue({ applied: true, balanceAfter: 0, entryId: 'wtx' }),
}));
const ledger = applyWalletDelta as jest.MockedFunction<typeof applyWalletDelta>;

jest.mock('../waste-exchange/pickup/waste-pickup-attach', () => ({
  ...jest.requireActual('../waste-exchange/pickup/waste-pickup-attach'),
  readPickupGate: jest.fn(),
  lockPickupRequestForCheckout: jest.fn(),
  attachPickupRequest: jest.fn(),
}));
import {
  attachPickupRequest,
  lockPickupRequestForCheckout,
  PICKUP_PAUSED_MESSAGE,
  PICKUP_REQUEST_GONE_MESSAGE,
  readPickupGate,
} from '../waste-exchange/pickup/waste-pickup-attach';
const gateMock = readPickupGate as jest.Mock;
const lockPickupMock = lockPickupRequestForCheckout as jest.Mock;
const attachMock = attachPickupRequest as jest.Mock;
const LOCKED_PICKUP = { id: 'r1', code: 'TR-ABC23', estimatedPoints: 5_000, lines: [{ itemName: 'Vỏ hộp sữa', unitLabel: 'vỏ', declaredQty: 12 }] };
beforeEach(() => {
  gateMock.mockReset().mockResolvedValue(true);
  lockPickupMock.mockReset().mockResolvedValue(LOCKED_PICKUP);
  attachMock.mockReset().mockResolvedValue(undefined);
});

/** Kết quả `prepareInlinePickup` (cấu hình giữ chỗ đọc ngoài tx): ngưỡng gói thu kèm 3.000 điểm. */
const PREPARED_INLINE = { holdCfg: { pickupMinPoints: 3_000 }, rulesVersion: 'v-test' };

/** Cửa sổ đổi/trả mà stub `returnWindowDays` trả: khác mặc định 7 để test thấy đúng giá trị này được truyền đi (PF-6a). */
const WINDOW_DAYS = 9;

const ADDRESS = {
  id: 'addr1', userId: 'u1', recipient: 'A', phone: '09', province: 'HN', district: 'BD',
  ward: 'W', street: 'S', provinceCode: '84_VN01', districtCode: '2', wardCode: '84_VN01_00003',
};
const TUBU_LINE = { kind: 'TUBU', storefrontId: null, name: 'Tubu Tree', ownerUserId: null };
const SF_BRAND = { id: 'sf-linh', slug: 'linh-shop', type: 'BRAND', ownerUserId: 'owner-linh' };
const SF_CTV = { id: 'sf-lan', slug: 'abcd1234', type: 'CTV', ownerUserId: 'ctv-lan' };
const CART = {
  items: [{ variationId: 'v1', productId: 'prod1', productName: 'P', variationName: 'V', unitPrice: 100, quantity: 1, total: 100 }],
  subtotal: 100, discount: 0, freeship: false, couponCode: null,
};

function build(
  opts: {
    walletBalance?: number;
    total?: number;
    pointsUsed?: number;
    decCount?: number;
    stockCount?: number; // số dòng câu UPDATE giữ chỗ tồn kho sửa được (0 = hết hàng)
    executeRaw?: jest.Mock; // override khi muốn mock chuỗi (race)
    combo?: { computeForStorefront: jest.Mock }; // override ComboService
    validateAndCompute?: jest.Mock; // override coupons.validateAndCompute
    getActiveTouch?: jest.Mock; // override affiliate.getActiveTouch (attribution 3 ngày)
    findEligibleReferrer?: jest.Mock; // override affiliate.findEligibleReferrer (mã CTV/đại lý → id, còn lại null)
    isCommissionEligible?: jest.Mock; // override affiliate.isCommissionEligible (chủ gian hàng / người của chạm đủ vai trò)
    createCommissionForOrder?: jest.Mock; // override affiliate.createCommissionForOrder
    cartData?: unknown; // override giỏ (test checkout tập con)
    flashSale?: { consumeQuotas: jest.Mock; resolveEffective: jest.Mock }; // override FlashSaleService
    gomdon?: unknown;
    pointsBalance?: number;
    /** PD-3: số dư lô CONVERTED (xu cũ quy đổi). */
    pointsConvertedBalance?: number;
    pointsMarketplaceBalance?: number;
    /** PD-3: phần lô CONVERTED mà pricing chia cho đơn (mặc định 0). */
    pointsUsedConverted?: number;
    /** Điểm Xanh còn có thể bị đảo (LoyaltyService.lockedOrderPoints) — mặc định 0. */
    locked?: number;
    /** P0 A3-05: hạng của user đặt đơn (mặc định null = chưa có hạng, giữ hành vi cũ). */
    tierId?: string | null;
    /** P0 A3-05: row MembershipTier trả về khi checkout tra `discountPct` theo tierId — mặc định null. */
    tier?: { discountPct: number } | null;
    /** P0 A3-05: dùng PricingService THẬT thay vì mock cứng — cho test end-to-end freeship/giảm % hạng. */
    pricing?: PricingService;
    geo?: { checkWard: jest.Mock };
    systemConfig?: { get: jest.Mock };
    /** Gian hàng đã xuất bản mà checkout tra theo storefrontSlug (slug/subdomain/tên miền). */
    storefront?: { id: string; slug: string; subdomain?: string; type: string; ownerUserId: string } | null;
    /** Cấu hình giao của gian hàng đối tác (phí giao, ngưỡng miễn phí, phí sàn). */
    merchantStores?: Array<{ id: string; shippingFee: number | null; freeShipFrom: number | null; commissionPct: number | null }>;
    /** Vùng đổi rác (thu kèm đơn + quà hiện vật): mặc định món rác chọn ngay được 5.000 điểm, không vi phạm luật nào. */
    wasteHold?: { evaluate: jest.Mock; validateAndHold: jest.Mock };
    wasteRequests?: { prepareInlinePickup: jest.Mock; createPickupInTx: jest.Mock };
    giftAttach?: { listPending: jest.Mock; attachInTx: jest.Mock };
    /** Quà hiện vật READY chưa gắn đơn mà `giftAttach.listPending` trả. */
    pendingGifts?: Array<{ id: string; code: string | null; giftName: string; kind: 'GIFT' | 'SEED_PACK'; pointsCost: number }>;
    /** Cờ tài khoản đổi rác (bị chặn / khoá đường kho). */
    wasteFlags?: { blockedAt: Date | null; shipLockedAt: Date | null } | null;
    /** Món rác (hazardous) mà truy vấn Pin của luật HCM đọc cho các id khách chọn ngay. */
    wasteItems?: Array<Record<string, unknown>>;
    /** Phiếu thu kèm có sẵn mà báo giá đọc cho `wasteRequestId` (null = phiếu không còn). */
    requestRow?: Record<string, unknown> | null;
    /** SĐT khách đã xác minh Zalo (mặc định true cho các test hiện có; false để kiểm cổng W179-C). */
    phoneVerified?: boolean;
    /** Dựng service như spec race tối giản: không nạp vùng đổi rác. */
    omitWaste?: boolean;
    /** Quà tặng dùng thử 0đ (GiftTrialService); thiếu = tính năng không nạp, như cờ tắt. */
    giftTrial?: unknown;
    returnPackaging?: { forAddress: jest.Mock };
    /** Quà vòng quay đang nằm trong giỏ (EventWheelGiftService.pending). */
    eventGifts?: { pending: jest.Mock };
    /** Cổng vào Giờ vàng (flash-admission.ts); không truyền thì không có cổng như trước. */
    flashAdmission?: { admit: jest.Mock };
  } = {},
) {
  const total = opts.total ?? 100;
  const updateMany = jest.fn().mockResolvedValue({ count: opts.decCount ?? 1 });
  const orderCreate = jest.fn().mockImplementation((args: any) => Promise.resolve({ id: 'o1', ...(args?.data ?? {}) }));
  // Giữ chỗ tồn kho đi bằng SQL thô (catalog/variation-stock.ts) — trả SỐ DÒNG bị sửa.
  const executeRaw = opts.executeRaw ?? jest.fn().mockResolvedValue(opts.stockCount ?? 1);
  const verifiedAt = opts.phoneVerified === false ? null : new Date('2026-10-01T00:00:00Z');
  const prisma = {
    order: { findUnique: jest.fn().mockResolvedValue(null), findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'o1', items: [] }), create: orderCreate },
    wasteRequest: { findFirst: jest.fn().mockResolvedValue(opts.requestRow ?? null) },
    // Dòng "Khách tự sửa đơn" của đơn cũ (lần gửi lại cùng khoá sau khi khách sửa địa chỉ): mặc định chưa sửa.
    orderStatusHistory: { findFirst: jest.fn().mockResolvedValue(null) },
    wasteUserFlags: { findUnique: jest.fn().mockResolvedValue(opts.wasteFlags ?? null) },
    wasteItem: { findMany: jest.fn().mockResolvedValue(opts.wasteItems ?? [{ hazardous: false }]) },
    user: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', walletBalance: opts.walletBalance ?? 1000, pointsBalance: opts.pointsBalance ?? 1000, pointsConvertedBalance: opts.pointsConvertedBalance ?? 0, pointsMarketplaceBalance: opts.pointsMarketplaceBalance ?? 0, phoneVerifiedAt: verifiedAt, tierId: opts.tierId ?? null }),
      findUnique: jest.fn().mockImplementation(async (args?: { select?: Record<string, boolean> }) =>
        args?.select?.phoneVerifiedAt ? { phoneVerifiedAt: verifiedAt } : null,
      ),
      findFirst: jest.fn().mockResolvedValue(null),
      updateMany,
    },
    // P0 A3-05: checkout.compute() tra MembershipTier.discountPct theo user.tierId để áp giảm giá
    // hạng tự động — mặc định null (không hạng/không giảm), test tier perks override qua opts.tier.
    membershipTier: { findUnique: jest.fn().mockResolvedValue(opts.tier ?? null) },
    $executeRaw: executeRaw,
    // SELECT … FOR UPDATE khoá dòng users trước khi trừ điểm (xem placeOrder); KEY SHARE gian hàng đối tác trước khi ghi đơn tự
    // giao: mặc định mọi gian hàng vẫn là đối tác.
    $queryRaw: jest.fn().mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.join('?').includes('"storefronts"')
        ? (values[0] as { values: unknown[] }).values.map(() => ({ type: 'MERCHANT', isPartner: true }))
        : [{ id: 'u1' }],
    ),
    address: { findUnique: jest.fn().mockResolvedValue(ADDRESS) },
    storefront: {
      findFirst: jest.fn().mockImplementation(({ where }: { where: { slug?: { equals: string }; subdomain?: string } }) => {
        const sf = opts.storefront;
        const hit = sf && ((where.slug && where.slug.equals === sf.slug) || (where.subdomain && where.subdomain === sf.subdomain));
        return Promise.resolve(hit ? { id: sf.id, slug: sf.slug, type: sf.type, ownerUserId: sf.ownerUserId } : null);
      }),
      findMany: jest.fn().mockResolvedValue(opts.merchantStores ?? []),
    },
    pointsTransaction: { create: jest.fn().mockResolvedValue({ id: 'ptx' }) },
    // Kiểm lại SP còn bán trong tx (cart/sellable.ts) — mặc định mọi variation đều còn bán.
    variation: {
      findMany: jest.fn().mockImplementation(({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(where.id.in.map((id) => ({ id }))),
      ),
      // Biến thể quà tặng dùng thử kiểm lại trong tx (bán được, kho Tubu giao).
      findFirst: jest.fn().mockImplementation(({ where }: { where: { id: string } }) =>
        Promise.resolve({ id: where.id, name: 'Gói bỏ túi', product: { name: 'Khăn giấy tre', slug: 'khan-giay-tre' } }),
      ),
    },
    cart: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
  } as unknown as PrismaService;
  (prisma as unknown as { $transaction: jest.Mock }).$transaction = jest
    .fn()
    .mockImplementation(async (cb: (tx: unknown) => unknown) => cb(prisma));

  const cartData = (opts.cartData ?? CART) as { items: Array<Record<string, unknown>> };
  const priced = async () => ({
    unavailableItems: [],
    ...cartData,
    items: cartData.items.map((it) => ({ fulfiller: TUBU_LINE, ...it })),
  });
  const cart = {
    // Đọc lúc gọi (không chụp lúc build): vài test sửa CART tại chỗ sau khi dựng service.
    getCart: jest.fn().mockImplementation(priced),
    getCartForCheckout: jest.fn().mockImplementation(priced),
    // Khoá giỏ trong tx đọc lại đúng các dòng giỏ hiện tại (không ai đổi giỏ giữa chừng).
    lockForCheckout: jest.fn().mockImplementation(async () =>
      cartData.items.map((it) => ({ id: it.id, variationId: it.variationId, quantity: it.quantity })),
    ),
    clearOrdered: jest.fn(),
    removeItems: jest.fn(),
  } as unknown as CartService;
  const coupons = {
    redeem: jest.fn(),
    validateAndCompute:
      opts.validateAndCompute ?? jest.fn().mockResolvedValue({ discount: 0, freeship: false }),
  } as unknown as CouponsService;
  const pricing =
    opts.pricing ??
    ({
      // opts.pointsUsed = phần lô STANDARD (giữ nghĩa cũ), opts.pointsUsedConverted = phần lô CONVERTED.
      resolvePointsRedemptionByLot: jest.fn().mockResolvedValue({
        pointsUsed: (opts.pointsUsed ?? 0) + (opts.pointsUsedConverted ?? 0),
        pointsUsedStandard: opts.pointsUsed ?? 0,
        pointsUsedConverted: opts.pointsUsedConverted ?? 0,
        pointsUsedMarketplace: 0,
        discount: 0,
      }),
      calcShippingFee: jest.fn().mockResolvedValue(0),
      calcPointsEarned: jest.fn().mockResolvedValue(10),
      // P0 A3-05: mock cứng vẫn cần triển khai calcTierDiscount thật (không phải jest.fn() rỗng) —
      // compute() GỌI hàm này cho MỌI đơn (kể cả tierId=null/discountPct=0), nên thiếu nó sẽ làm
      // vỡ toàn bộ các test cũ trong file này với lỗi "calcTierDiscount is not a function". Với
      // opts.tier mặc định null → discountPct 0 → luôn trả 0, giữ hành vi/số liệu các test cũ y hệt.
      calcTierDiscount: jest.fn().mockImplementation((goodsValue: number, pct: number) =>
        pct > 0 && goodsValue > 0 ? Math.floor(goodsValue * pct) : 0,
      ),
    } as unknown as PricingService);
  const lock: LockedPoints = { locked: opts.locked ?? 0, lockedReturn: 0, lockedUntil: null };
  const loyalty = {
    getTierMultiplier: jest.fn().mockResolvedValue(1),
    lockedOrderPoints: jest.fn().mockResolvedValue(lock),
    returnWindowDays: jest.fn().mockResolvedValue(WINDOW_DAYS),
    // Câu giải thích THẬT (không phụ thuộc state) — lỗi checkout phải dùng đúng câu của redeemReward.
    lockedPointsMessage: (l: LockedPoints) => LoyaltyService.prototype.lockedPointsMessage.call({}, l),
  } as unknown as LoyaltyService;
  const notifications = { notify: jest.fn().mockResolvedValue(undefined) } as unknown as NotificationsService;
  const pancake = { enqueuePush: jest.fn().mockResolvedValue(undefined) } as unknown as PancakeOrderService;
  const gomdon = (opts.gomdon ?? {
    enqueuePush: jest.fn().mockResolvedValue(undefined),
    isRecyclingEnabled: jest.fn().mockResolvedValue(true),
  }) as unknown as GomdonOrderService;
  const affiliate = {
    createCommissionForOrder: opts.createCommissionForOrder ?? jest.fn().mockResolvedValue(undefined),
    getActiveTouch: opts.getActiveTouch ?? jest.fn().mockResolvedValue(null),
    findEligibleReferrer: opts.findEligibleReferrer ?? jest.fn().mockResolvedValue(null),
    isCommissionEligible: opts.isCommissionEligible ?? jest.fn().mockResolvedValue(true),
    storefrontVisibility: jest.fn().mockResolvedValue({ eligibleRoles: ['AFFILIATE', 'DEALER'], requireApproval: false }),
    notifyCommissionCreated: jest.fn().mockResolvedValue(undefined),
  } as unknown as AffiliateService;
  // combo mặc định: không giảm (override qua opts.combo cho test combo).
  const combo = (opts.combo ?? { computeForStorefront: jest.fn().mockResolvedValue({ total: 0, perLine: {} }) }) as unknown as ComboService;
  // flash-sale mặc định: mọi dòng flash trừ suất OK (override qua opts.flashSale cho test flash).
  const flashSale = (opts.flashSale ?? {
    consumeQuotas: jest.fn().mockImplementation(async (_tx: unknown, _u: string, lines: unknown[]) => lines.map(() => 'OK')),
    resolveEffective: jest.fn().mockResolvedValue(new Map()),
  }) as any;
  // analytics: record/recordBestEffort no-op — không assert trong test cũ (Task 4 chỉ thêm
  // dependency mới, chưa viết test riêng cho sự kiện; atomicity + sự kiện thật kiểm ở Task 15
  // với Postgres thật). Cần mock để constructor gọi được (analytics.record bên trong tx).
  const analytics = {
    record: jest.fn().mockResolvedValue(undefined),
    recordBestEffort: jest.fn().mockResolvedValue(undefined),
  } as unknown as AnalyticsEventsService;

  const wasteHold = opts.wasteHold ?? {
    evaluate: jest.fn().mockResolvedValue({ result: { estimatedPoints: 5_000 }, blocks: [], messages: [] }),
    validateAndHold: jest.fn().mockResolvedValue({}),
  };
  const wasteRequests = opts.wasteRequests ?? {
    prepareInlinePickup: jest.fn().mockResolvedValue(PREPARED_INLINE),
    createPickupInTx: jest.fn().mockResolvedValue('r-inline'),
  };
  const giftAttach = opts.giftAttach ?? {
    listPending: jest.fn().mockResolvedValue(opts.pendingGifts ?? []),
    attachInTx: jest.fn().mockResolvedValue(undefined),
  };

  const svc = new CheckoutService(
    prisma,
    cart,
    coupons,
    pricing,
    loyalty,
    notifications,
    pancake,
    gomdon,
    affiliate,
    combo,
    flashSale,
    analytics,
    (opts.omitWaste ? undefined : wasteHold) as never,
    (opts.omitWaste ? undefined : wasteRequests) as never,
    (opts.omitWaste ? undefined : giftAttach) as never,
    opts.geo as never,
    opts.systemConfig as never,
    undefined,
    opts.giftTrial as never,
    opts.returnPackaging as never,
    undefined,
    opts.eventGifts as never,
    opts.flashAdmission as never,
  );
  return { svc, prisma, updateMany, orderCreate, executeRaw, total, combo, cart, coupons, flashSale, pancake, gomdon, pricing, loyalty, analytics, affiliate, notifications, wasteHold, wasteRequests, giftAttach };
}

describe('CheckoutService: tạm dừng chuyển khoản (checkout.bank_transfer_paused)', () => {
  const flag = (v: unknown) => ({ get: jest.fn(async (k: string, fb?: unknown) => (k === 'checkout.bank_transfer_paused' ? v : fb)) });
  const PAUSED = 'Tubu đang tạm dừng nhận chuyển khoản. Bạn chọn cách trả tiền khác nhé.';
  const place = (svc: CheckoutService, paymentMethod: string) => svc.placeOrder('u1', { addressId: 'addr1', paymentMethod } as never);

  it('cờ bật: báo giá khoá chuyển khoản kèm lý do; gửi thẳng BANK_TRANSFER bị từ chối đúng câu đó, không tạo đơn; COD vẫn đặt được', async () => {
    const { svc, orderCreate } = build({ systemConfig: flag(true) });
    expect((await svc.quote('u1', { addressId: 'addr1' } as never)).blockedPaymentMethods).toEqual({ BANK_TRANSFER: PAUSED });
    const err = (await place(svc, 'BANK_TRANSFER').catch((e: unknown) => e)) as BadRequestException;
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.getResponse()).toMatchObject({ code: 'PAYMENT_METHOD_NOT_ALLOWED', message: PAUSED });
    expect(orderCreate).not.toHaveBeenCalled();
    await place(svc, 'COD');
    expect(orderCreate).toHaveBeenCalledTimes(1);
  });

  it('báo giá sớm kèm loại nơi giao của từng kiện, để hứa ngày ngay khi mới chọn tỉnh', async () => {
    const { svc } = build({});
    expect((await svc.goodsQuote('u1', [])).fulfillerKinds).toEqual(['TUBU']);
  });

  it('cờ bật: báo giá sớm (chưa có địa chỉ) cũng khoá chuyển khoản', async () => {
    const { svc } = build({ systemConfig: flag(true) });
    expect((await svc.goodsQuote('u1', [])).blockedPaymentMethods).toEqual({ BANK_TRANSFER: PAUSED });
  });

  it.each([undefined, false, 'true', 1, null])('cờ = %p: như đang chạy, chuyển khoản không bị khoá và đặt được', async (v) => {
    const { svc, orderCreate } = build({ systemConfig: flag(v) });
    expect((await svc.quote('u1', { addressId: 'addr1' } as never)).blockedPaymentMethods).toEqual({});
    await place(svc, 'BANK_TRANSFER');
    expect(orderCreate.mock.calls[0][0].data).toMatchObject({ paymentMethod: 'BANK_TRANSFER', status: 'PENDING_PAYMENT' });
  });
});

describe('CheckoutService.quote — số vòng chờ DB', () => {
  /** Giữ một lời gọi lại tới khi test mở: thấy được lời gọi nào đã bắt đầu trong lúc nó còn chờ. */
  function hold(fn: jest.Mock) {
    const original = fn.getMockImplementation()!;
    let open: () => void = () => undefined;
    const gate = new Promise<void>((r) => (open = r));
    fn.mockImplementation(async (...a: unknown[]) => {
      await gate;
      return original(...a);
    });
    return () => open();
  }
  const tick = () => new Promise((r) => setImmediate(r));

  it('khách, địa chỉ, ghi công và quà chờ gắn đơn bắt đầu cùng lúc; khoá điểm và mốc freeship đơn đầu không chờ giá giỏ', async () => {
    const systemConfig = { get: jest.fn(async (_k: string, fb?: unknown) => fb) };
    const { svc, prisma, giftAttach, affiliate, loyalty, cart } = build({ pointsBalance: 500, systemConfig });
    const releaseUser = hold(prisma.user.findUniqueOrThrow as jest.Mock);
    const quoted = svc.quote('u1', { addressId: 'addr1' } as never);
    await tick();
    expect(prisma.address.findUnique).toHaveBeenCalledTimes(1);
    expect(affiliate.getActiveTouch).toHaveBeenCalledTimes(1);
    expect(giftAttach.listPending).toHaveBeenCalledTimes(1);
    expect(cart.getCartForCheckout).not.toHaveBeenCalled();
    const releaseCart = hold(cart.getCartForCheckout as jest.Mock);
    releaseUser();
    await tick();
    // Giá giỏ còn chờ mà hai lượt đọc theo khách đã chạy.
    expect(cart.getCartForCheckout).toHaveBeenCalledTimes(1);
    expect(loyalty.lockedOrderPoints).toHaveBeenCalledTimes(1);
    expect(systemConfig.get).toHaveBeenCalledWith('shipping.first_order_free_enabled', expect.anything());
    releaseCart();
    await expect(quoted).resolves.toHaveProperty('shipments');
  });

  it('khách vãng lai có số dư điểm trên tài khoản: báo giá không đọc điểm khoá, không tra ghi công', async () => {
    const { svc, loyalty, affiliate } = build({ pointsBalance: 500 });
    await svc.quote('u1', { addressId: 'addr1' } as never, { ipHash: null });
    expect(loyalty.lockedOrderPoints).not.toHaveBeenCalled();
    expect(affiliate.getActiveTouch).not.toHaveBeenCalled();
  });

  it('khách không có điểm: không đọc điểm khoá (như trước)', async () => {
    const { svc, loyalty } = build({ pointsBalance: 0 });
    await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(loyalty.lockedOrderPoints).not.toHaveBeenCalled();
  });
});

describe('CheckoutService — lần đặt 3 kiện Gia dụng + Thực phẩm + Hoa trả bằng Ví (MORN-04)', () => {
  const FOOD_SF = { kind: 'MERCHANT', storefrontId: 'sf-food', name: 'Chợ Deli', ownerUserId: 'u-food' };
  const FLOWER_SF = { kind: 'MERCHANT', storefrontId: 'sf-flower', name: 'La Vie Est Belle', ownerUserId: 'u-flower' };
  const line = (id: string, price: number, extra: Record<string, unknown>) => ({ id, variationId: `v-${id}`, productId: `p-${id}`, productName: id, variationName: 'V', unitPrice: price, quantity: 1, total: price, ...extra });
  const THREE = {
    items: [
      line('tubu', 120_000, {}),
      line('food', 80_000, { fulfiller: FOOD_SF, foodLine: true }),
      line('flower', 300_000, { fulfiller: FLOWER_SF, flowerLine: true }),
    ],
    subtotal: 500_000, discount: 0, freeship: false, couponCode: null,
  };
  const HCM = { id: 'addr1', userId: 'u1', recipient: 'A', phone: '09', province: 'Thành phố Hồ Chí Minh', district: '', ward: 'Phường Bến Thành', street: 'S', provinceCode: '84_VN79', districtCode: '', wardCode: '84_VN7926740' };
  const FLOWER_DTO = { cardMessage: 'Chúc mừng', recipientName: 'Lan', recipientPhone: '0912345678', deliverySlot: '16:00-18:00', deliveryDate: new Date(Date.now() + 7 * 3_600_000 + 2 * 86_400_000).toISOString().slice(0, 10) };
  const MERCHANTS = [
    { id: 'sf-food', shippingFee: 15_000, freeShipFrom: null, commissionPct: 0.1 },
    { id: 'sf-flower', shippingFee: 30_000, freeShipFrom: null, commissionPct: 0.1 },
  ];

  function setup() {
    // Danh sách phường loại hợp lệ (R22: không có danh sách thì cổng đóng); phường Bến Thành không nằm trong đó.
    const wards = ['84_VN7930001'];
    const systemConfig = { get: jest.fn(async (k: string, fb?: unknown) => (k === 'zones.flower_enabled' ? true : k === 'zones.hcm_excluded_wards' ? wards : fb)) };
    const r = build({ cartData: THREE as never, walletBalance: 5_000_000, total: 100, merchantStores: MERCHANTS, systemConfig });
    (r.prisma.address.findUnique as jest.Mock).mockResolvedValue(HCM);
    (r.prisma.storefront.findFirst as jest.Mock).mockImplementation(async ({ where }: { where: { slug?: unknown } }) => (where.slug === 'la-vie-est-belle' ? { id: 'sf-flower' } : null));
    return r;
  }

  it('mỗi kiện thành một đơn riêng: Ví trừ ĐÚNG tổng từng đơn (kèm phí giao riêng của kiện), tổng các lần trừ = tổng lần đặt', async () => {
    const { svc, orderCreate } = setup();
    (applyWalletDelta as jest.Mock).mockClear();
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET', flower: FLOWER_DTO } as never, 'split3-key-key-123');
    expect(orderCreate).toHaveBeenCalledTimes(3);
    const orders = orderCreate.mock.calls.map((c) => c[0].data as { total: number; shippingFee: number; paymentStatus: string; checkoutGroup: string | null });
    expect(orders.every((o) => o.paymentStatus === 'PAID' && o.checkoutGroup !== null)).toBe(true);
    expect(new Set(orders.map((o) => o.checkoutGroup)).size).toBe(1);
    const debits = (applyWalletDelta as jest.Mock).mock.calls.map((c) => c[1] as { delta: number; type: string; reason: string });
    expect(debits).toHaveLength(3);
    expect(debits.every((d) => d.type === 'ORDER_PAY')).toBe(true);
    expect(debits.map((d) => -d.delta).sort((a, b) => a - b)).toEqual(orders.map((o) => o.total).sort((a, b) => a - b));
    // Phí giao của hai kiện đối tác là của từng gian hàng, không dồn vào kiện khác.
    expect(orders.map((o) => o.shippingFee)).toEqual(expect.arrayContaining([15_000, 30_000]));
  });

  it('ngày giao D+1 chỉ gắn đúng đơn Thực phẩm, thông tin hoa chỉ gắn đúng đơn Hoa, đơn Gia dụng không mang gì', async () => {
    const { svc, orderCreate } = setup();
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET', flower: FLOWER_DTO } as never, 'split3-key-key-124');
    const byStore = (id: string | null) => orderCreate.mock.calls.map((c) => c[0].data).find((d) => (d.fulfillerStorefrontId ?? null) === id)!.shippingAddress as Record<string, unknown>;
    expect(byStore('sf-food')).toHaveProperty('food');
    expect(byStore('sf-food')).not.toHaveProperty('flower');
    expect(byStore('sf-flower')).toHaveProperty('flower');
    expect(byStore('sf-flower')).not.toHaveProperty('food');
    const tubu = byStore(null);
    expect(tubu).not.toHaveProperty('food');
    expect(tubu).not.toHaveProperty('flower');
  });

  it('địa chỉ ngoài TP.HCM: cả lần đặt bị chặn (không đơn nào được tạo, Ví không bị trừ)', async () => {
    const { svc, orderCreate, prisma } = setup();
    (prisma.address.findUnique as jest.Mock).mockResolvedValue({ ...HCM, province: 'Thành phố Hà Nội', provinceCode: '84_VN01' });
    (applyWalletDelta as jest.Mock).mockClear();
    await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET', flower: FLOWER_DTO } as never, 'split3-key-key-125')).rejects.toMatchObject({ status: 400 });
    expect(orderCreate).not.toHaveBeenCalled();
    expect(applyWalletDelta).not.toHaveBeenCalled();
  });

  it('chuyển khoản/ZaloPay bị từ chối cho lần đặt nhiều kiện (chỉ COD hoặc Ví): không có khoản thu nào không đối soát được theo từng kiện', async () => {
    const { svc, orderCreate } = setup();
    for (const method of ['BANK_TRANSFER', 'ZALOPAY']) {
      await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: method, flower: FLOWER_DTO } as never, `split3-${method}-key-1`)).rejects.toMatchObject({ status: 400 });
    }
    expect(orderCreate).not.toHaveBeenCalled();
  });
});

describe('CheckoutService — Thực phẩm Chợ Deli và Hoa chỉ giao TP.HCM', () => {
  const foodCart = { ...CART, items: [{ ...CART.items[0]!, foodLine: true }] };
  const flowerCart = { ...CART, items: [{ ...CART.items[0]!, flowerLine: true }] };
  const HCM_ADDRESS = { ...ADDRESS, province: 'Thành phố Hồ Chí Minh', provinceCode: '84_VN129', ward: 'Phường Bến Thành', wardCode: '84_VN12903' };
  const rejects = async (p: Promise<unknown>) => {
    const e = (await p.then(
      () => null,
      (err: unknown) => err,
    )) as { getResponse?: () => { code?: string; zones?: string[] } } | null;
    return e?.getResponse?.();
  };

  it('báo giá giỏ thực phẩm giao Hà Nội: 400 code ZONE_HCM_ONLY, không tính tiền', async () => {
    const { svc } = build({ cartData: foodCart as never });
    expect(await rejects(svc.quote('u1', { addressId: 'addr1' } as never))).toMatchObject({ code: 'ZONE_HCM_ONLY', zones: ['food'] });
  });

  it('báo giá bị chặn ZONE_HCM_ONLY KHÔNG ghi order_place_failed (luật giao hàng, không phải thanh toán hỏng); lỗi 400 khác vẫn ghi', async () => {
    const { svc, analytics } = build({ cartData: foodCart as never });
    await rejects(svc.quote('u1', { addressId: 'addr1' } as never));
    expect(analytics.recordBestEffort).not.toHaveBeenCalledWith(expect.objectContaining({ eventName: 'order_place_failed' }));
  });

  it('đặt đơn giỏ hoa giao Hà Nội: 400, không tạo đơn, không trừ ví', async () => {
    const { svc, orderCreate } = build({ cartData: flowerCart as never, walletBalance: 1000, total: 100 });
    expect(await rejects(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET' } as never, 'zone-key-key-123'))).toMatchObject({ code: 'ZONE_HCM_ONLY', zones: ['flower'] });
    expect(orderCreate).not.toHaveBeenCalled();
  });

  // Cấu hình có danh sách phường loại hợp lệ (hàng rào đủ): địa chỉ TP.HCM mới đi qua. Danh sách rỗng thì đóng (xem ca fail-closed bên dưới).
  const FENCE_OK = { get: jest.fn(async (key: string, fb?: unknown) => (key === 'zones.hcm_excluded_wards' ? ['84_VN7926740'] : fb)) };

  it('ĐÓNG khi chưa có danh sách phường loại (Opus R22): giỏ Thực phẩm/Hoa với địa chỉ mã tỉnh 79 bị ZONE_HCM_ONLY, không cần zones.enabled; báo giá và đặt đơn đều chặn, không tạo đơn', async () => {
    for (const cartData of [foodCart, flowerCart]) {
      const { svc, prisma, orderCreate } = build({ cartData: cartData as never, walletBalance: 1000, total: 100, systemConfig: { get: jest.fn(async (_k: string, fb?: unknown) => fb) } });
      (prisma.address.findUnique as jest.Mock).mockResolvedValue(HCM_ADDRESS);
      expect(await rejects(svc.quote('u1', { addressId: 'addr1' } as never))).toMatchObject({ code: 'ZONE_HCM_ONLY' });
      expect(await rejects(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET' } as never, 'closed-key-key-123'))).toMatchObject({ code: 'ZONE_HCM_ONLY' });
      expect(orderCreate).not.toHaveBeenCalled();
    }
  });

  it('công tắc zones.hcm_only_enabled TẮT (chủ chủ động mở vùng giao): không xét hàng rào, kể cả danh sách rỗng', async () => {
    const { svc, prisma } = build({ cartData: foodCart as never, systemConfig: { get: jest.fn(async (k: string, fb?: unknown) => (k === 'zones.hcm_only_enabled' ? false : fb)) } });
    (prisma.address.findUnique as jest.Mock).mockResolvedValue(HCM_ADDRESS);
    await expect(svc.quote('u1', { addressId: 'addr1' } as never)).resolves.toHaveProperty('shipments');
  });

  it('giỏ thực phẩm giao TP.HCM: báo giá qua bình thường', async () => {
    const { svc, prisma } = build({ cartData: foodCart as never, systemConfig: FENCE_OK });
    (prisma.address.findUnique as jest.Mock).mockResolvedValue(HCM_ADDRESS);
    await expect(svc.quote('u1', { addressId: 'addr1' } as never)).resolves.toHaveProperty('shipments');
  });

  describe('ngày giao Thực phẩm D+1 lưu vào đơn (shippingAddress.food)', () => {
    const FAKE_DATE_ONLY = { doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'performance', 'hrtime'] as never };
    afterEach(() => jest.useRealTimers());
    const placeAt = async (iso: string, cart: unknown) => {
      jest.useFakeTimers({ now: new Date(iso), ...FAKE_DATE_ONLY });
      const { svc, orderCreate, prisma } = build({ cartData: cart as never, walletBalance: 1000, total: 100, systemConfig: FENCE_OK });
      (prisma.address.findUnique as jest.Mock).mockResolvedValue(HCM_ADDRESS);
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET' } as never, 'food-key-key-123');
      return orderCreate.mock.calls[0]![0].data.shippingAddress as Record<string, unknown>;
    };

    it('đặt 20:00 giờ VN: giao ngày mai; đặt 21:30: giao ngày kia; kèm giờ chốt đã áp', async () => {
      expect((await placeAt('2026-12-09T13:00:00Z', foodCart)).food).toEqual({ date: '2026-12-10', cutoff: '21:00', afterCutoff: false });
      expect((await placeAt('2026-12-09T14:30:00Z', foodCart)).food).toEqual({ date: '2026-12-11', cutoff: '21:00', afterCutoff: true });
    });

    it('kiện chỉ có món đặt trước: không ghi ngày giao; kiện lẫn hai loại: ngày giao là của hàng thường', async () => {
      const pre = { ...CART, items: [{ ...CART.items[0]!, foodLine: true, preorderLine: true }] };
      expect(await placeAt('2026-12-09T13:00:00Z', pre)).not.toHaveProperty('food');
      const mixed = { ...CART, items: [{ ...CART.items[0]!, foodLine: true }, { ...CART.items[0]!, id: 'ci-pre', variationId: 'v-pre', foodLine: true, preorderLine: true }] };
      expect((await placeAt('2026-12-09T13:00:00Z', mixed)).food).toEqual({ date: '2026-12-10', cutoff: '21:00', afterCutoff: false });
    });

    it('đặt trước giờ chốt 31/12, khu nghỉ 01/01: đơn lưu ngày 02/01', async () => {
      const plain = FENCE_OK.get.getMockImplementation()!;
      FENCE_OK.get.mockImplementation(async (key: string, fb?: unknown) => (key === 'shipping.zone_days_off' ? { food: { dates: ['2027-01-01'], weekdays: [] } } : plain(key, fb)) as never);
      try {
        expect((await placeAt('2026-12-31T03:00:00Z', foodCart)).food).toEqual({ date: '2027-01-02', cutoff: '21:00', afterCutoff: false });
      } finally {
        FENCE_OK.get.mockImplementation(plain);
      }
    });

    it('giỏ không có thực phẩm: shippingAddress không có khoá food', async () => {
      expect(await placeAt('2026-12-09T13:00:00Z', CART)).not.toHaveProperty('food');
    });
  });

  it('giỏ hàng thường giao Hà Nội: vẫn qua (luật chỉ áp cho hai khu)', async () => {
    const { svc } = build({});
    await expect(svc.quote('u1', { addressId: 'addr1' } as never)).resolves.toHaveProperty('shipments');
  });
});

describe('CheckoutService.placeOrder — Idempotency-Key (P-T2-513)', () => {
  it('khoá rỗng hoặc khoảng trắng: đơn tạo KHÔNG mang khoá (null), không tra đơn theo khoá rỗng', async () => {
    for (const raw of ['', '   ']) {
      const { svc, orderCreate, prisma } = build({ walletBalance: 1000, total: 100 });
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET' } as never, raw);
      expect(orderCreate.mock.calls[0]![0].data.idempotencyKey).toBeNull();
      expect((prisma as unknown as { order: { findUnique: jest.Mock } }).order.findUnique).not.toHaveBeenCalledWith({ where: { idempotencyKey: '' } });
    }
  });

  it('khoá hợp lệ: lưu đúng khoá; khoá quá dài hay ký tự lạ → 400, không tạo đơn', async () => {
    const { svc, orderCreate } = build({ walletBalance: 1000, total: 100 });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET' } as never, 'idk-lq3x9a-k2j4h8s1d0');
    expect(orderCreate.mock.calls[0]![0].data.idempotencyKey).toBe('idk-lq3x9a-k2j4h8s1d0');
    orderCreate.mockClear();
    for (const bad of ['x'.repeat(3000), 'khoá có dấu cách']) {
      await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET' } as never, bad)).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(orderCreate).not.toHaveBeenCalled();
  });
});

describe('CheckoutService.placeOrder — money safety', () => {
  it('WALLET số dư không đủ (check sớm) → BadRequest', async () => {
    const { svc, orderCreate } = build({ walletBalance: 50, total: 100 });
    await expect(
      svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET' } as never),
    ).rejects.toThrow('Ví Tubu không đủ');
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('WALLET khi Ví đang âm (thu hồi hoa hồng đơn trả hàng) → lời nêu số âm và việc cần làm, không tạo đơn', async () => {
    const { svc, orderCreate } = build({ walletBalance: -50_000, total: 100 });
    await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET' } as never)).rejects.toThrow(
      'Số dư Ví Tubu đang âm 50.000đ do thu hồi hoa hồng đơn trả hàng. Hãy chọn cách thanh toán khác, hoa hồng mới sẽ bù vào số âm.',
    );
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('WALLET hợp lệ → trừ ví qua sổ cái (1 dòng ORDER_PAY theo đơn) trong tx tạo đơn', async () => {
    const { svc, prisma } = build({ walletBalance: 1000, total: 100 });
    ledger.mockClear();
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET' } as never);
    expect(ledger).toHaveBeenCalledTimes(1);
    expect(ledger).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({ userId: 'u1', delta: -100, type: 'ORDER_PAY', refType: 'ORDER', refId: 'o1' }),
    );
  });

  it('WALLET race overdraft: sổ cái báo không đủ → BadRequest (rollback)', async () => {
    const { svc } = build({ walletBalance: 1000, total: 100 });
    ledger.mockRejectedValueOnce(new BadRequestException('Số dư Ví Tubu không đủ.'));
    await expect(
      svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET' } as never),
    ).rejects.toThrow('Ví Tubu không đủ');
  });

  it('PD-3 (T18): XU lọt qua DTO (gọi service trực tiếp) → BadRequest, không tạo đơn, không ghi điểm/ví', async () => {
    const { svc, orderCreate, updateMany } = build({ total: 100 });
    ledger.mockClear();
    await expect(
      svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'XU' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(orderCreate).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
    expect(ledger).not.toHaveBeenCalled();
  });

  describe('gói quà + thiệp (cờ checkout.gift_wrap_enabled)', () => {
    const giftConfig = (on: boolean) => ({ get: jest.fn(async (k: string, fb?: unknown) => (k === 'checkout.gift_wrap_enabled' ? on : fb)) });

    it('cờ tắt mà vẫn gửi giftWrap → 400, không tạo đơn', async () => {
      const { svc, orderCreate } = build({ walletBalance: 1000, total: 100, systemConfig: giftConfig(false) });
      await expect(
        svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET', giftWrap: { message: 'Chúc Tết' } } as never),
      ).rejects.toThrow('Gói quà chưa mở');
      expect(orderCreate).not.toHaveBeenCalled();
    });

    it('không có SystemConfigService cũng coi là cờ tắt', async () => {
      const { svc, orderCreate } = build({ walletBalance: 1000, total: 100 });
      await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET', giftWrap: {} } as never)).rejects.toBeInstanceOf(BadRequestException);
      expect(orderCreate).not.toHaveBeenCalled();
    });

    it('cờ bật: dòng gói quà + thiệp đi đầu ghi chú, ghi chú khách giữ ở dòng sau, tổng tiền không đổi', async () => {
      const { svc, orderCreate } = build({ walletBalance: 1000, total: 100, systemConfig: giftConfig(true) });
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET', note: 'Gọi trước', giftWrap: { message: ' Chúc  mừng\nnăm mới ' } } as never);
      const data = orderCreate.mock.calls[0][0].data;
      expect(data.note).toBe('[Gói quà] Thiệp: Chúc mừng năm mới\nGọi trước');
      expect(data.total).toBe(100);
    });

    it('cờ bật, thiệp để trống: gói quà không thiệp', async () => {
      const { svc, orderCreate } = build({ walletBalance: 1000, total: 100, systemConfig: giftConfig(true) });
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET', giftWrap: { message: '   ' } } as never);
      expect(orderCreate.mock.calls[0][0].data.note).toBe('[Gói quà] Không thiệp');
    });

    it('không gửi giftWrap: ghi chú giữ nguyên; khách tự gõ dấu [Gói quà] không thành đơn gói quà', async () => {
      const { svc, orderCreate } = build({ walletBalance: 1000, total: 100, systemConfig: giftConfig(true) });
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET', note: '[Gói quà] Thiệp: giả' } as never);
      expect(orderCreate.mock.calls[0][0].data.note).toBe('Thiệp: giả');
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET', note: 'Gọi trước' } as never);
      expect(orderCreate.mock.calls[1][0].data.note).toBe('Gọi trước');
    });
  });

  it('mã đơn là mã ngắn TB + 4 ký tự và đã được kiểm không trùng', async () => {
    const { svc, orderCreate, prisma } = build({ walletBalance: 1000, total: 100 });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET' } as never);
    const code = orderCreate.mock.calls[0][0].data.code as string;
    expect(code).toMatch(/^TB[2-9A-HJ-NP-Z]{4}$/);
    expect(prisma.order.findUnique).toHaveBeenCalledWith({ where: { code } });
  });

  it('đơn WALLET/COD VẪN sinh điểm bình thường (pointsEarned từ pricing)', async () => {
    const { svc, orderCreate } = build({ walletBalance: 1000, total: 100 });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET' } as never);
    expect(orderCreate.mock.calls[0][0].data.pointsEarned).toBe(10); // calcPointsEarned mock = 10
  });

  it('COD vượt hạn mức 5tr → BadRequest PAYMENT_METHOD_NOT_ALLOWED, báo giá khoá COD với cùng lý do', async () => {
    const big = { ...CART, subtotal: 6_000_000, items: [{ ...CART.items[0]!, total: 6_000_000 }] };
    const { svc, orderCreate } = build({ cartData: big });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.blockedPaymentMethods.COD).toMatch(/^Thanh toán khi nhận hàng \(COD\) chỉ nhận đơn tối đa 5\.000\.000đ/);
    const err = await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never).catch((e: BadRequestException) => e);
    expect((err as BadRequestException).getResponse()).toEqual(
      expect.objectContaining({ code: 'PAYMENT_METHOD_NOT_ALLOWED', message: q.blockedPaymentMethods.COD }),
    );
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('idempotency: key đã tồn tại, cùng user + cùng payload → trả đơn cũ, không tạo mới', async () => {
    const { svc, prisma, orderCreate } = build();
    (prisma.order.findUnique as jest.Mock).mockResolvedValue({
      id: 'existing',
      userId: 'u1',
      paymentMethod: 'COD',
      // Thứ tự khoá CỐ Ý đảo khác addressSnapshot() (recipient/phone/province/district/ward/
      // street/provinceCode/districtCode/wardCode) — mô phỏng đúng hành vi Postgres `jsonb`
      // thật (không giữ thứ tự chèn, xem comment stableStringify). Test này TỪNG xanh giả vì
      // mock trả thẳng thứ tự đã viết trong code, không đi qua jsonb thật — đảo thứ tự ở đây để
      // lần sau ai lỡ quay lại so `JSON.stringify` thô thì test đỏ ngay, không phải đợi phát
      // hiện trên Postgres thật.
      shippingAddress: {
        ward: 'W', phone: '09', street: 'S', district: 'BD', province: 'HN',
        wardCode: '84_VN01_00003', recipient: 'A', districtCode: '2', provinceCode: '84_VN01',
      },
    });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never, 'idem-key-key-123');
    expect(orderCreate).not.toHaveBeenCalled();
  });

  describe('idempotency với đơn hoa (shippingAddress.flower)', () => {
    const STORED_FLOWER = {
      fulfillmentPartner: 'LAVIEESTBELLE',
      cardMessage: 'Chúc mừng',
      recipient: { name: 'Lan', phone: '0912345678' },
      delivery: { date: '2026-12-08', slot: '10:00-12:00' },
      photoBeforeDelivery: false,
    };
    const FLOWER_DTO = { cardMessage: 'Chúc mừng', recipientName: 'Lan', recipientPhone: '0912345678', deliverySlot: '10:00-12:00', deliveryDate: '2026-12-08' };
    const placed = {
      id: 'existing',
      userId: 'u1',
      paymentMethod: 'COD',
      shippingAddress: {
        ward: 'W', phone: '09', street: 'S', district: 'BD', province: 'HN',
        wardCode: '84_VN01_00003', recipient: 'A', districtCode: '2', provinceCode: '84_VN01', flower: STORED_FLOWER,
      },
    };

    it('gửi lại cùng khoá và cùng phần hoa → trả đơn cũ (trước đây 400 vì khoá flower làm lệch ảnh chụp địa chỉ), không tạo mới', async () => {
      const { svc, prisma, orderCreate } = build();
      (prisma.order.findUnique as jest.Mock).mockResolvedValue(placed);
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', flower: FLOWER_DTO } as never, 'idem-key-key-123');
      expect(orderCreate).not.toHaveBeenCalled();
    });

    it('cùng khoá nhưng đổi người nhận, ngày hoặc khung giờ → 400 "thông tin khác", không trả đơn cũ', async () => {
      for (const change of [{ recipientPhone: '0987654321' }, { deliveryDate: '2026-12-09' }, { deliverySlot: '15:00-18:00' }, { cardMessage: 'Khác' }]) {
        const { svc, prisma, orderCreate } = build();
        (prisma.order.findUnique as jest.Mock).mockResolvedValue(placed);
        await expect(
          svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', flower: { ...FLOWER_DTO, ...change } } as never, 'idem-key-key-123'),
        ).rejects.toThrow('thông tin khác đã được xử lý');
        expect(orderCreate).not.toHaveBeenCalled();
      }
    });

    it('khung giờ đã qua lúc gửi lại vẫn là cùng yêu cầu (so phần hoa không xét cửa sổ giao)', async () => {
      const { svc, prisma, orderCreate } = build();
      (prisma.order.findUnique as jest.Mock).mockResolvedValue({
        ...placed,
        shippingAddress: { ...(placed.shippingAddress as object), flower: { ...STORED_FLOWER, delivery: { date: '2020-01-01', slot: '08:00-10:00' } } },
      });
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', flower: { ...FLOWER_DTO, deliveryDate: '2020-01-01', deliverySlot: '08:00-10:00' } } as never, 'idem-key-key-123');
      expect(orderCreate).not.toHaveBeenCalled();
    });
  });

  it('idempotency IDOR: key trùng nhưng thuộc user KHÁC → BadRequest, KHÔNG lộ đơn của user khác', async () => {
    const { svc, prisma, orderCreate } = build();
    (prisma.order.findUnique as jest.Mock).mockResolvedValue({
      id: 'existing-of-u2',
      userId: 'u2',
      paymentMethod: 'COD',
      shippingAddress: {},
    });
    await expect(
      svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never, 'key-shared'),
    ).rejects.toThrow('Idempotency-Key không hợp lệ');
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('idempotency payload đổi (đổi phương thức thanh toán) → BadRequest, KHÔNG âm thầm trả đơn cũ', async () => {
    const { svc, prisma, orderCreate } = build();
    (prisma.order.findUnique as jest.Mock).mockResolvedValue({
      id: 'existing',
      userId: 'u1',
      paymentMethod: 'COD', // đơn cũ đã tạo bằng COD
      shippingAddress: {
        recipient: 'A', phone: '09', province: 'HN', district: 'BD', ward: 'W', street: 'S',
        provinceCode: '84_VN01', districtCode: '2', wardCode: '84_VN01_00003',
      },
    });
    // Lần gọi lại đổi sang WALLET với CÙNG key (client tưởng lần trước fail).
    await expect(
      svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET' } as never, 'idem-key-key-123'),
    ).rejects.toThrow('thông tin khác đã được xử lý');
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('idempotency payload đổi (đổi địa chỉ giao hàng) → BadRequest, KHÔNG âm thầm trả đơn cũ', async () => {
    const { svc, prisma, orderCreate } = build();
    (prisma.order.findUnique as jest.Mock).mockResolvedValue({
      id: 'existing',
      userId: 'u1',
      paymentMethod: 'COD',
      shippingAddress: {
        recipient: 'A', phone: '09', province: 'HN', district: 'BD', ward: 'W', street: 'S',
        provinceCode: '84_VN01', districtCode: '2', wardCode: '84_VN01_00003',
      },
    });
    // address.findUnique mặc định trả ADDRESS (addr1, HN/BD) — mock đè để mô phỏng đổi sang địa chỉ khác.
    (prisma.address.findUnique as jest.Mock).mockResolvedValue({
      id: 'addr2', userId: 'u1', recipient: 'A', phone: '09', province: 'HCM', district: 'Q1',
      ward: 'W2', street: 'S2', provinceCode: '9', districtCode: '8', wardCode: '7',
    });
    await expect(
      svc.placeOrder('u1', { addressId: 'addr2', paymentMethod: 'COD' } as never, 'idem-key-key-123'),
    ).rejects.toThrow('thông tin khác đã được xử lý');
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('idempotency sau khi khách tự sửa địa chỉ đơn: ảnh chụp lệch sổ địa chỉ vẫn là cùng yêu cầu → trả đúng đơn đó; đổi cách trả tiền vẫn 400', async () => {
    const { svc, prisma, orderCreate } = build();
    (prisma.order.findUnique as jest.Mock).mockResolvedValue({
      id: 'existing',
      userId: 'u1',
      paymentMethod: 'COD',
      // Ảnh chụp sau lần khách sửa người nhận + số nhà: không còn khớp addr1 trong sổ địa chỉ.
      shippingAddress: {
        recipient: 'B', phone: '09', province: 'HN', district: 'BD', ward: 'W', street: 'S2',
        provinceCode: '84_VN01', districtCode: '2', wardCode: '84_VN01_00003',
      },
    });
    const history = (prisma as unknown as { orderStatusHistory: { findFirst: jest.Mock } }).orderStatusHistory.findFirst;
    await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never, 'idem-key-key-123')).rejects.toThrow('thông tin khác');
    history.mockResolvedValue({ id: 'h1' });
    await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never, 'idem-key-key-123')).resolves.toBeDefined();
    expect(history).toHaveBeenCalledWith({
      where: { orderId: 'existing', actorType: 'CUSTOMER', note: { startsWith: 'Khách tự sửa đơn' } },
      select: { id: true },
    });
    await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET' } as never, 'idem-key-key-123')).rejects.toThrow('thông tin khác');
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it.each<[string, Record<string, unknown>]>([
    ['địa chỉ trong sổ của người khác', { id: 'addr-x', userId: 'u2' }],
    ['địa chỉ khác tỉnh', { id: 'addr3', provinceCode: '84_VN79', province: 'HCM' }],
  ])('đơn đã tự sửa nhưng lần gửi lại dùng %s → vẫn 400, không trả đơn cũ', async (_l, other) => {
    const { svc, prisma, orderCreate } = build();
    (prisma.order.findUnique as jest.Mock).mockResolvedValue({
      id: 'existing',
      userId: 'u1',
      paymentMethod: 'COD',
      shippingAddress: {
        recipient: 'B', phone: '09', province: 'HN', district: 'BD', ward: 'W', street: 'S2',
        provinceCode: '84_VN01', districtCode: '2', wardCode: '84_VN01_00003',
      },
    });
    (prisma as unknown as { orderStatusHistory: { findFirst: jest.Mock } }).orderStatusHistory.findFirst.mockResolvedValue({ id: 'h1' });
    (prisma.address.findUnique as jest.Mock).mockResolvedValue({ ...ADDRESS, ...other });
    await expect(svc.placeOrder('u1', { addressId: String(other.id), paymentMethod: 'COD' } as never, 'idem-key-key-123')).rejects.toThrow('thông tin khác');
    expect(orderCreate).not.toHaveBeenCalled();
  });
});

describe('CheckoutService.placeOrder — giỏ đổi khi chờ khoá giỏ (R2-MONEY-2)', () => {
  const CART_I1 = {
    items: [{ id: 'i1', variationId: 'v1', productId: 'p1', productName: 'A', variationName: 'VA', unitPrice: 100, quantity: 1, total: 100 }],
    subtotal: 100, discount: 0, freeship: false, couponCode: null,
  };

  it('số lượng dòng vừa đổi ở tab khác → CART_CHANGED, không tạo đơn, không trừ ví', async () => {
    const { svc, cart, orderCreate } = build({ cartData: CART_I1 });
    (cart.lockForCheckout as jest.Mock).mockResolvedValueOnce([{ id: 'i1', variationId: 'v1', quantity: 3 }]);
    ledger.mockClear();
    const err = await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET' } as never, 'idem-key-k1').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(((err as BadRequestException).getResponse() as { code?: string }).code).toBe('CART_CHANGED');
    expect(orderCreate).not.toHaveBeenCalled();
    expect(ledger).not.toHaveBeenCalled();
  });

  it('dòng đã biến mất (lần bấm trước vừa đặt xong) và không có đơn mới khớp → CART_CHANGED', async () => {
    const { svc, cart, prisma, orderCreate } = build({ cartData: CART_I1 });
    (cart.lockForCheckout as jest.Mock).mockResolvedValueOnce([]);
    (prisma.order as unknown as { findFirst: jest.Mock }).findFirst = jest.fn().mockResolvedValue(null);
    const err = await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never, 'idem-key-k2').catch((e: unknown) => e);
    expect(((err as BadRequestException).getResponse() as { code?: string }).code).toBe('CART_CHANGED');
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('dòng đã biến mất và có đơn vừa đặt cùng địa chỉ + cách trả → trả lại đơn đó', async () => {
    const { svc, cart, prisma, orderCreate } = build({ cartData: CART_I1 });
    (cart.lockForCheckout as jest.Mock).mockResolvedValueOnce([]);
    const { id: _id, userId: _u, ...snapshot } = ADDRESS;
    (prisma.order as unknown as { findFirst: jest.Mock }).findFirst = jest.fn().mockResolvedValue({
      id: 'o-prev', code: 'TUBU1', checkoutGroup: null, paymentMethod: 'COD', total: 100, shippingAddress: snapshot, hasRecyclingPickup: false,
    });
    (prisma.order.findUniqueOrThrow as jest.Mock).mockResolvedValue({ id: 'o-prev', items: [] });
    const res = await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never, 'idem-key-k3');
    expect(res.id).toBe('o-prev');
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('đơn đầu nhóm đã bị quản trị xoá: lần gửi lại nhận ra và trả kiện còn sống, không trả đơn đã xoá', async () => {
    const { svc, cart, prisma, orderCreate } = build({ cartData: CART_I1 });
    (cart.lockForCheckout as jest.Mock).mockResolvedValueOnce([]);
    const { id: _id, userId: _u, ...snapshot } = ADDRESS;
    const row = { paymentMethod: 'COD', total: 100, shippingAddress: snapshot, hasRecyclingPickup: false };
    // Giả lập middleware xoá mềm: đơn đã xoá chỉ hiện khi câu truy vấn tự nêu `deletedAt`.
    (prisma.order as unknown as { findFirst: jest.Mock }).findFirst = jest.fn().mockImplementation(({ where }: { where: { code?: string } }) =>
      Promise.resolve(where.code ? ('deletedAt' in where ? { ...row, id: 'o-dau', code: 'TUBU1', checkoutGroup: 'TUBU1', deletedAt: new Date() } : null) : { ...row, id: 'o-sau', code: 'TUBU2', checkoutGroup: 'TUBU1' }));
    (prisma.order as unknown as { findMany: jest.Mock }).findMany = jest.fn().mockResolvedValue([{ shippingAddress: snapshot }]);
    (prisma.order.findUniqueOrThrow as jest.Mock).mockImplementation(({ where }: { where: { id: string } }) => Promise.resolve({ id: where.id, items: [] }));
    const res = await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never, 'idem-key-k4');
    expect(res.id).toBe('o-sau');
    expect(orderCreate).not.toHaveBeenCalled();
  });

  describe('cạn pool / hết hạn giao dịch khi đặt món hot (W245)', () => {
    const p2028 = () => new Prisma.PrismaClientKnownRequestError('Transaction API error: Unable to start a transaction in the given time.', { code: 'P2028', clientVersion: 'test' });

    it('P2028 khi mở/giữ giao dịch đặt đơn → 503 kèm câu "thử lại", không phải 500', async () => {
      const { svc, prisma } = build({ cartData: CART_I1 });
      (prisma as unknown as { $transaction: jest.Mock }).$transaction.mockRejectedValueOnce(p2028());
      const err = await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never, 'idem-key-k-busy').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ServiceUnavailableException);
      expect((err as ServiceUnavailableException).message).toBe(LOCK_BUSY_MESSAGE);
    });

    it('giao dịch đặt đơn dùng hạn chờ dài hơn mặc định (maxWait 10 s, timeout 15 s)', async () => {
      const { svc, prisma } = build({ cartData: CART_I1 });
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never, 'idem-key-k-opts').catch(() => undefined);
      const call = (prisma as unknown as { $transaction: jest.Mock }).$transaction.mock.calls[0]!;
      expect(call[1]).toEqual({ maxWait: 10_000, timeout: 15_000 });
    });

    it('lỗi khác (không phải hết hạn/khoá) vẫn ném nguyên, không bị đổi thành 503', async () => {
      const { svc, prisma } = build({ cartData: CART_I1 });
      const boom = new Error('boom');
      (prisma as unknown as { $transaction: jest.Mock }).$transaction.mockRejectedValueOnce(boom);
      const err = await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never, 'idem-key-k-boom').catch((e: unknown) => e);
      expect(err).toBe(boom);
    });
  });
});

describe('CheckoutService.placeOrder — storefrontSlug attribution (Lớp 2)', () => {
  it('lưu storefrontSlug vào order khi đặt từ gian hàng', async () => {
    const { svc, orderCreate } = build({ stockCount: 1, storefront: SF_BRAND });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', storefrontSlug: 'linh-shop' } as never);
    expect(orderCreate.mock.calls[0][0].data.storefrontSlug).toBe('linh-shop');
    expect(orderCreate.mock.calls[0][0].data.storefrontId).toBe('sf-linh');
  });

  it('SELLER-5: định danh không khớp gian hàng đang xuất bản nào → không ghi công (slug + storefrontId null)', async () => {
    const { svc, orderCreate } = build({ stockCount: 1, storefront: SF_BRAND });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', storefrontSlug: 'shop-gia-mao' } as never);
    expect(orderCreate.mock.calls[0][0].data.storefrontSlug).toBeNull();
    expect(orderCreate.mock.calls[0][0].data.storefrontId).toBeNull();
  });

  it('SELLER-5: mua qua subdomain → đơn lưu slug CHUẨN và id gian hàng, không lưu chuỗi khách gửi', async () => {
    const { svc, orderCreate } = build({ stockCount: 1, storefront: { ...SF_BRAND, subdomain: 'linh' } });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', storefrontSlug: 'LINH' } as never);
    expect(orderCreate.mock.calls[0][0].data.storefrontSlug).toBe('linh-shop');
    expect(orderCreate.mock.calls[0][0].data.storefrontId).toBe('sf-linh');
  });

  it('SELLER-4: gian hàng CTV, mã giới thiệu phiên không khớp ai → chủ gian hàng là người giới thiệu (trước touch cũ)', async () => {
    const getActiveTouch = jest.fn().mockResolvedValue({ referrerUserId: 'ctv-khac', storefrontSlug: null, kind: 'ctv' });
    const { svc, orderCreate } = build({ stockCount: 1, getActiveTouch, storefront: { ...SF_CTV, subdomain: 'lan' } });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', storefrontSlug: 'lan', referralCode: 'LAN' } as never);
    expect(orderCreate.mock.calls[0][0].data.referrerUserId).toBe('ctv-lan');
    expect(orderCreate.mock.calls[0][0].data.storefrontSlug).toBe('abcd1234');
    expect(getActiveTouch).not.toHaveBeenCalled();
  });

  it('SELLER-4: chủ gian hàng CTV tự mua trong gian hàng mình → không tự giới thiệu chính mình', async () => {
    const getActiveTouch = jest.fn().mockResolvedValue(null);
    const { svc, orderCreate } = build({ stockCount: 1, getActiveTouch, storefront: { ...SF_CTV, ownerUserId: 'u1' } });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', storefrontSlug: 'abcd1234' } as never);
    expect(orderCreate.mock.calls[0][0].data.referrerUserId).toBeNull();
  });

  describe('CTV tự mua qua mã của mình bằng tài khoản thứ hai (đơn đăng nhập)', () => {
    const place = async (addressPhone: string, referrerPhone: string | null) => {
      const createCommissionForOrder = jest.fn().mockResolvedValue(undefined);
      const { svc, orderCreate, prisma } = build({ stockCount: 1, findEligibleReferrer: jest.fn().mockResolvedValue('ctv-lan'), createCommissionForOrder });
      (prisma.address.findUnique as jest.Mock).mockResolvedValue({ ...ADDRESS, phone: addressPhone });
      const base = (prisma.user.findUnique as jest.Mock).getMockImplementation()!;
      (prisma.user.findUnique as jest.Mock).mockImplementation(async (args: { where?: { id?: string }; select?: Record<string, boolean> }) =>
        args?.where?.id === 'ctv-lan' && args.select?.phone ? { phone: referrerPhone } : base(args),
      );
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', referralCode: 'LAN' } as never);
      return { data: orderCreate.mock.calls[0][0].data, createCommissionForOrder };
    };

    it('giao về SĐT của chính người giới thiệu → không ghi công, không tạo hoa hồng', async () => {
      const { data, createCommissionForOrder } = await place('0912345678', '0912345678');
      expect(data.referrerUserId).toBeNull();
      expect(data.affiliateLinkCode).toBeNull();
      expect(createCommissionForOrder).not.toHaveBeenCalled();
    });

    it('SĐT nhận viết dạng 84… hay có dấu cách vẫn nhận ra là cùng số', async () => {
      expect((await place('+84 912 345 678', '0912345678')).data.referrerUserId).toBeNull();
    });

    it('giao về SĐT khác → vẫn ghi công', async () => {
      const { data, createCommissionForOrder } = await place('0987654321', '0912345678');
      expect(data.referrerUserId).toBe('ctv-lan');
      expect(createCommissionForOrder).toHaveBeenCalled();
    });

    it('người giới thiệu chưa có SĐT → không so được, giữ ghi công', async () => {
      expect((await place('0912345678', null)).data.referrerUserId).toBe('ctv-lan');
    });
  });

  it('chủ gian hàng CTV không đủ vai trò (vd ADMIN) → bỏ qua, xét chạm còn hạn; người của chạm cũng không đủ → không ai', async () => {
    const getActiveTouch = jest.fn().mockResolvedValue({ referrerUserId: 'ctv9', storefrontSlug: null, kind: 'ctv' });
    const isCommissionEligible = jest.fn(async (id: string) => id === 'ctv9');
    const a = build({ stockCount: 1, getActiveTouch, isCommissionEligible, storefront: SF_CTV });
    await a.svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', storefrontSlug: 'abcd1234' } as never);
    expect(a.orderCreate.mock.calls[0][0].data.referrerUserId).toBe('ctv9');
    expect(isCommissionEligible).toHaveBeenCalledWith('ctv-lan');

    const b = build({ stockCount: 1, getActiveTouch, isCommissionEligible: jest.fn().mockResolvedValue(false), storefront: SF_CTV });
    await b.svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', storefrontSlug: 'abcd1234' } as never);
    expect(b.orderCreate.mock.calls[0][0].data.referrerUserId).toBeNull();
  });

  it('storefrontSlug null khi không truyền', async () => {
    const { svc, orderCreate } = build({ stockCount: 1 });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect(orderCreate.mock.calls[0][0].data.storefrontSlug).toBeNull();
  });

  it('attribution 3 ngày: KHÔNG có referralCode nhưng còn touch → referrer + slug từ touch', async () => {
    const getActiveTouch = jest.fn().mockResolvedValue({ referrerUserId: 'ctv9', storefrontSlug: 'shopX', kind: 'ctv' });
    const { svc, orderCreate } = build({ stockCount: 1, getActiveTouch, storefront: { ...SF_CTV, id: 'sf-x', slug: 'shopx', ownerUserId: 'ctv9' } });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    const data = orderCreate.mock.calls[0][0].data;
    expect(data.referrerUserId).toBe('ctv9');
    expect(data.storefrontSlug).toBe('shopx');
  });

  it('attribution 3 ngày: touch kind=brand → KHÔNG lấy storefrontSlug (vẫn lấy referrer)', async () => {
    const getActiveTouch = jest.fn().mockResolvedValue({ referrerUserId: 'ctv9', storefrontSlug: null, kind: 'brand' });
    const { svc, orderCreate } = build({ stockCount: 1, getActiveTouch });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    const data = orderCreate.mock.calls[0][0].data;
    expect(data.referrerUserId).toBe('ctv9');
    expect(data.storefrontSlug).toBeNull();
  });

  // P0 A5-01 (đường CHÍNH, không phải fallback touch 3 ngày): slug gian hàng CTV mở trong Zalo
  // là referralCode viết THƯỜNG (storefront.service.ts sinh slug = referralCode.toLowerCase()),
  // trong khi User.referralCode luôn lưu HOA — resolveReferrer tra khớp phân biệt hoa/thường nên
  // referrer luôn null, CTV không bao giờ được ghi nhận hoa hồng cho khách mua ngay trong Zalo.
  // Hoa hoá mã nằm ở AffiliateService.findEligibleReferrer (affiliate.service.spec), dùng chung với recordTouch.
  it('P0 A5-01: referralCode viết THƯỜNG (từ slug gian hàng mở trong Zalo) vẫn khớp User.referralCode viết HOA', async () => {
    const getActiveTouch = jest.fn().mockResolvedValue(null);
    const findEligibleReferrer = jest.fn().mockResolvedValue('ctv9');
    const { svc, orderCreate } = build({ stockCount: 1, getActiveTouch, findEligibleReferrer });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', referralCode: 'abcd1234' } as never);
    expect(findEligibleReferrer).toHaveBeenCalledWith('abcd1234', 'u1');
    expect(orderCreate.mock.calls[0][0].data.referrerUserId).toBe('ctv9');
  });
});

describe('CheckoutService.placeOrder — nguồn nội dung Cẩm nang (contentSource)', () => {
  const NOW = new Date();
  const GUEST_CTX = { phone: '0901234567', tokenHash: 'hash', ipHash: 'ip', codMax: 5_000_000, assertCaps: jest.fn().mockResolvedValue(undefined) };
  const touchAt = (ageMs: number, type: 'VIDEO' | 'ARTICLE' = 'VIDEO', id = 'v1') => ({ type, id, at: new Date(NOW.getTime() - ageMs).toISOString() });
  const DAY = 24 * 3600_000;

  function withContent(published: { videos?: string[]; articles?: string[] } = { videos: ['v1'] }) {
    const b = build({ stockCount: 1 });
    const shortVideo = { findFirst: jest.fn().mockImplementation(async ({ where }: { where: { id: string } }) => ((published.videos ?? []).includes(where.id) ? { id: where.id } : null)) };
    const article = {
      findFirst: jest.fn().mockImplementation(async ({ where }: { where: { OR: { id?: string; slug?: string }[] } }) => {
        const key = where.OR[0]?.id ?? '';
        return (published.articles ?? []).includes(key) ? { id: key } : null;
      }),
    };
    Object.assign(b.prisma, { shortVideo, article, articleRedirect: { findUnique: jest.fn().mockResolvedValue(null) } });
    return { ...b, shortVideo, article };
  }

  it('khách vãng lai (không tài khoản) chạm video trong 7 ngày: đơn mang contentSourceType VIDEO và mã video', async () => {
    const { svc, orderCreate } = withContent();
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', contentSource: touchAt(2 * DAY) } as never, undefined, 'web', GUEST_CTX as never);
    const data = orderCreate.mock.calls[0][0].data;
    expect(data.contentSourceType).toBe('VIDEO');
    expect(data.contentSourceId).toBe('v1');
    expect(data.guestPhone).toBe('0901234567');
  });

  it('người đăng nhập chạm bài viết: đơn mang ARTICLE và mã bài', async () => {
    const { svc, orderCreate } = withContent({ articles: ['a1'] });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', contentSource: touchAt(DAY, 'ARTICLE', 'a1') } as never);
    const data = orderCreate.mock.calls[0][0].data;
    expect([data.contentSourceType, data.contentSourceId]).toEqual(['ARTICLE', 'a1']);
  });

  it('lần chạm cách 8 ngày: đơn vẫn tạo, không mang nguồn, không tra nội dung', async () => {
    const { svc, orderCreate, shortVideo } = withContent();
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', contentSource: touchAt(8 * DAY) } as never);
    const data = orderCreate.mock.calls[0][0].data;
    expect(data.contentSourceType).toBeNull();
    expect(data.contentSourceId).toBeNull();
    expect(shortVideo.findFirst).not.toHaveBeenCalled();
  });

  it('video chưa đăng / đã gỡ hoặc mã không có thật: đơn vẫn tạo, không mang nguồn', async () => {
    const { svc, orderCreate } = withContent({ videos: [] });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', contentSource: touchAt(DAY) } as never);
    expect(orderCreate.mock.calls[0][0].data.contentSourceType).toBeNull();
  });

  it.each([['chuỗi', 'abc'], ['mảng', []], ['kiểu lạ', { type: 'PRODUCT', id: 'v1', at: new Date().toISOString() }], ['thiếu at', { type: 'VIDEO', id: 'v1' }]])(
    'contentSource sai khuôn (%s): đơn vẫn tạo, không nguồn',
    async (_n, bad) => {
      const { svc, orderCreate } = withContent();
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', contentSource: bad } as never);
      expect(orderCreate.mock.calls[0][0].data.contentSourceType).toBeNull();
    },
  );

  it('id chứa byte NUL: đơn vẫn đặt được, không mang nguồn, không chạm DB', async () => {
    const { svc, orderCreate, shortVideo } = withContent();
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', contentSource: touchAt(DAY, 'VIDEO', 'v1\u0000x') } as never);
    expect(orderCreate).toHaveBeenCalledTimes(1);
    expect(orderCreate.mock.calls[0][0].data.contentSourceType).toBeNull();
    expect(shortVideo.findFirst).not.toHaveBeenCalled();
  });

  it('tra nội dung ném lỗi (DB chập chờn): đơn vẫn đặt được, không mang nguồn', async () => {
    const { svc, orderCreate, shortVideo } = withContent();
    shortVideo.findFirst.mockRejectedValueOnce(new Error('db blip'));
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', contentSource: touchAt(DAY) } as never);
    expect(orderCreate).toHaveBeenCalledTimes(1);
    expect(orderCreate.mock.calls[0][0].data.contentSourceType).toBeNull();
    expect(orderCreate.mock.calls[0][0].data.contentSourceId).toBeNull();
  });

  it('không gửi contentSource: không tra nội dung và đơn không mang nguồn', async () => {
    const { svc, orderCreate, shortVideo, article } = withContent();
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect(orderCreate.mock.calls[0][0].data.contentSourceId).toBeNull();
    expect(shortVideo.findFirst).not.toHaveBeenCalled();
    expect(article.findFirst).not.toHaveBeenCalled();
  });
});

// C-002: hoa hồng từng được tạo SAU commit với `.catch(log)` — lỗi DB/process chết giữa chừng làm
// CTV mất hoa hồng vĩnh viễn mà không ai biết.
describe('CheckoutService.placeOrder — hoa hồng CTV tạo trong tx của đơn (C-002)', () => {
  const touch = () => jest.fn().mockResolvedValue({ referrerUserId: 'ctv9', storefrontSlug: null, kind: 'ctv' });

  it('có người giới thiệu → createCommissionForOrder(orderId, tx) chạy trong tx, trước các bước sau commit', async () => {
    const { svc, prisma, affiliate, cart, pancake } = build({ stockCount: 1, getActiveTouch: touch() });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    const create = affiliate.createCommissionForOrder as jest.Mock;
    expect(create).toHaveBeenCalledTimes(1);
    // $transaction mock truyền chính `prisma` làm tx.
    expect(create).toHaveBeenCalledWith('o1', prisma);
    expect(create.mock.invocationCallOrder[0]!).toBeLessThan((cart.clearOrdered as jest.Mock).mock.invocationCallOrder[0]!);
    expect(create.mock.invocationCallOrder[0]!).toBeLessThan((pancake.enqueuePush as jest.Mock).mock.invocationCallOrder[0]!);
  });

  it('tạo hoa hồng lỗi → placeOrder lỗi (đơn rollback), không nuốt lỗi, không đẩy Pancake/báo khách', async () => {
    const createCommissionForOrder = jest.fn().mockRejectedValue(new Error('db blip'));
    const { svc, pancake, notifications } = build({ stockCount: 1, getActiveTouch: touch(), createCommissionForOrder });
    await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never)).rejects.toThrow('db blip');
    expect(pancake.enqueuePush).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('không có người giới thiệu → không gọi tạo hoa hồng', async () => {
    const { svc, affiliate } = build({ stockCount: 1 });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect(affiliate.createCommissionForOrder).not.toHaveBeenCalled();
  });

  // C-029: báo CTV có đơn mới SAU commit (hoa hồng nằm trong tx của đơn nên không báo từ trong tx).
  it('có người giới thiệu → báo CTV sau commit, sau khi hoa hồng đã tạo', async () => {
    const { svc, affiliate } = build({ stockCount: 1, getActiveTouch: touch() });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    const notify = affiliate.notifyCommissionCreated as jest.Mock;
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('o1');
    const create = affiliate.createCommissionForOrder as jest.Mock;
    expect(create.mock.invocationCallOrder[0]!).toBeLessThan(notify.mock.invocationCallOrder[0]!);
  });

  it('không có người giới thiệu → không báo CTV', async () => {
    const { svc, affiliate } = build({ stockCount: 1 });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect(affiliate.notifyCommissionCreated).not.toHaveBeenCalled();
  });

  it('báo CTV lỗi không làm hỏng đơn đã đặt', async () => {
    const { svc, affiliate } = build({ stockCount: 1, getActiveTouch: touch() });
    (affiliate.notifyCommissionCreated as jest.Mock).mockRejectedValue(new Error('zns down'));
    await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never)).resolves.toBeDefined();
  });
});

describe('CheckoutService.placeOrder — combo discount (§7.2)', () => {
  it('combo giảm: trừ vào OrderItem.total + cộng vào order.discount + giảm total', async () => {
    const combo = { computeForStorefront: jest.fn().mockResolvedValue({ total: 10, perLine: { v1: 10 } }) };
    const { svc, orderCreate } = build({ stockCount: 1, combo });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', storefrontSlug: 'linh-shop' } as never);
    const data = orderCreate.mock.calls[0][0].data;
    // item.total = 100 - 10 = 90 → hoa hồng tính trên 90
    expect(data.items.create[0].total).toBe(90);
    // order.discount gồm combo (coupon 0 + combo 10 + points 0)
    expect(data.discount).toBe(10);
    // total = goods (100-10) + ship(0) = 90
    expect(data.total).toBe(90);
  });

  it('combo nhận đúng storefrontSlug + lines có productId', async () => {
    const combo = { computeForStorefront: jest.fn().mockResolvedValue({ total: 0, perLine: {} }) };
    const { svc } = build({ stockCount: 1, combo, storefront: SF_BRAND });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', storefrontSlug: 'linh-shop' } as never);
    expect(combo.computeForStorefront).toHaveBeenCalledWith(
      'linh-shop',
      [{ variationId: 'v1', productId: 'prod1', total: 100, quantity: 1 }],
      'u1',
    );
  });

  it('không combo (perLine rỗng) → item.total giữ nguyên', async () => {
    const { svc, orderCreate } = build({ stockCount: 1 });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect(orderCreate.mock.calls[0][0].data.items.create[0].total).toBe(100);
  });

  it('combo + coupon TUẦN TỰ: coupon tính trên base SAU combo (không giảm chồng) + invariant', async () => {
    // subtotal 100, combo 20 → goodsAfterCombo 80; coupon 20% → validateAndCompute(_, 80) = 16 (dưới trần gộp 20% tạm tính = 20)
    const combo = { computeForStorefront: jest.fn().mockResolvedValue({ total: 20, perLine: { v1: 20 } }) };
    const validateAndCompute = jest.fn().mockResolvedValue({ discount: 16, freeship: false });
    (CART as { couponCode: string | null }).couponCode = 'SALE30';
    try {
      const { svc, orderCreate } = build({ stockCount: 1, combo, validateAndCompute });
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', storefrontSlug: 'linh-shop' } as never);
      // coupon được tính trên 80 (sau combo), KHÔNG phải 100
      expect(validateAndCompute).toHaveBeenCalledWith('SALE30', 'u1', 80, [{ productId: 'prod1', total: 80 }]);
      const data = orderCreate.mock.calls[0][0].data;
      // discount = combo 20 + coupon 16 = 36 (≤ subtotal); total = 100 - 36 = 64
      expect(data.discount).toBe(36);
      expect(data.total).toBe(64);
      expect(data.discount).toBeLessThanOrEqual(data.subtotal);
    } finally {
      (CART as { couponCode: string | null }).couponCode = null;
    }
  });

  it('invariant: tổng giảm KHÔNG vượt subtotal (coupon AMOUNT lớn + combo)', async () => {
    // subtotal 100, combo 20 → 80; coupon AMOUNT 90 nhưng validateAndCompute trả min(90,80)=80
    const combo = { computeForStorefront: jest.fn().mockResolvedValue({ total: 20, perLine: { v1: 20 } }) };
    const validateAndCompute = jest.fn().mockResolvedValue({ discount: 80, freeship: false });
    (CART as { couponCode: string | null }).couponCode = 'BIG';
    try {
      const { svc, orderCreate } = build({ stockCount: 1, combo, validateAndCompute });
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', storefrontSlug: 'linh-shop' } as never);
      const data = orderCreate.mock.calls[0][0].data;
      // coupon 80 bị kẹp ở trần gộp voucher + Điểm Xanh 20% tạm tính = 20: combo 20 + coupon 20 = 40; total = 60
      expect(data.couponDiscount).toBe(20);
      expect(data.discount).toBe(40);
      expect(data.discount).toBeLessThanOrEqual(data.subtotal);
      expect(data.total).toBe(60);
    } finally {
      (CART as { couponCode: string | null }).couponCode = null;
    }
  });
});

describe('CheckoutService.placeOrder — stock atomic (B5)', () => {
  it('stock đủ → trừ đúng số lượng atomic (where gte) + tạo đơn', async () => {
    const { svc, executeRaw, orderCreate } = build({ stockCount: 1 });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    // Tham số câu UPDATE giữ chỗ: (số lượng, số lượng, variationId, số lượng) — điều kiện
    // `stock >= số lượng` nằm TRONG câu lệnh nên hai đơn tranh nhau chỉ một đơn thắng.
    expect(executeRaw.mock.calls[0]!.slice(1)).toEqual([1, 1, 'v1', 1]);
    expect((executeRaw.mock.calls[0]![0] as string[]).join('?')).toContain('reservedStock');
    expect(orderCreate).toHaveBeenCalled();
  });

  it('stock không đủ → BadRequestException, KHÔNG tạo order (rollback)', async () => {
    const { svc, orderCreate } = build({ stockCount: 0 });
    await expect(
      svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never),
    ).rejects.toThrow('không đủ tồn kho');
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('B4: placeOrder với couponCode → coupons.redeem được gọi với tx (tham số 4)', async () => {
    // Đẩy couponCode vào CART rồi khôi phục để không ảnh hưởng test khác.
    (CART as { couponCode: string | null }).couponCode = 'SALE10';
    try {
      const { svc, prisma } = build({ stockCount: 1, validateAndCompute: jest.fn().mockResolvedValue({ discount: 10000, freeship: false }) });
      // Lấy reference tới coupons mock từ instance (đã inject trong build).
      const coupons = (svc as unknown as { coupons: { redeem: jest.Mock } }).coupons;
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
      expect(coupons.redeem).toHaveBeenCalledWith('SALE10', 'u1', 'o1', prisma);
    } finally {
      (CART as { couponCode: string | null }).couponCode = null;
    }
  });

  describe('chống lạm dụng mã nhiều tài khoản (tubu-w125)', () => {
    const withCoupon = async (enforce: jest.Mock | undefined, run: (b: ReturnType<typeof build>) => Promise<void>) => {
      (CART as { couponCode: string | null }).couponCode = 'SALE10';
      try {
        const b = build({ stockCount: 1, validateAndCompute: jest.fn().mockResolvedValue({ discount: 10000, freeship: false }) });
        if (enforce) (b.svc as unknown as { couponAbuse: unknown }).couponAbuse = { enforce };
        await run(b);
      } finally {
        (CART as { couponCode: string | null }).couponCode = null;
      }
    };

    it('mã áp được: gọi enforce với mã, người dùng, địa chỉ giao và nền tảng, TRƯỚC khi tạo đơn', async () => {
      const enforce = jest.fn().mockResolvedValue(undefined);
      await withCoupon(enforce, async ({ svc, orderCreate }) => {
        await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
        expect(enforce).toHaveBeenCalledTimes(1);
        expect(enforce.mock.calls[0]![0]).toMatchObject({ code: 'SALE10', userId: 'u1' });
        expect(enforce.mock.invocationCallOrder[0]!).toBeLessThan(orderCreate.mock.invocationCallOrder[0]!);
      });
    });

    it('enforce từ chối (chế độ block): đơn KHÔNG được tạo và mã không bị tiêu', async () => {
      const enforce = jest.fn().mockRejectedValue(new Error('COUPON_PER_PERSON'));
      await withCoupon(enforce, async ({ svc, orderCreate, coupons }) => {
        await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never)).rejects.toThrow('COUPON_PER_PERSON');
        expect(orderCreate).not.toHaveBeenCalled();
        expect(coupons.redeem).not.toHaveBeenCalled();
      });
    });

    it('không có mã trong giỏ: không gọi enforce', async () => {
      const enforce = jest.fn().mockResolvedValue(undefined);
      const { svc } = build({ stockCount: 1 });
      (svc as unknown as { couponAbuse: unknown }).couponAbuse = { enforce };
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
      expect(enforce).not.toHaveBeenCalled();
    });
  });

  it('race 2 placeOrder đồng thời chỉ 1 thắng (lần 1 count=1, lần 2 count=0)', async () => {
    const executeRaw = jest
      .fn()
      .mockResolvedValueOnce(1) // request A thắng
      .mockResolvedValueOnce(0); // request B thua → throw
    const { svc } = build({ executeRaw });
    // Lần 1 OK
    await expect(
      svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never),
    ).resolves.toBeDefined();
    // Lần 2 fail vì stock đã hết
    await expect(
      svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never),
    ).rejects.toThrow('không đủ tồn kho');
  });
});

/**
 * Điểm Xanh của đơn vừa giao còn có thể bị đảo (trả hàng trong hạn / đang có yêu cầu đổi-trả / đã huỷ-trả
 * chờ trừ) — LoyaltyService.redeemReward đã từ chối tiêu phần đó; checkout trước đây thì không: nhận điểm
 * đơn A → tiêu ngay vào đơn B → trả đơn A (điểm bị trừ lại, số dư có thể âm) nhưng giảm giá ở đơn B vẫn giữ.
 */
describe('CheckoutService — chỉ tiêu Điểm Xanh DÙNG ĐƯỢC (cùng luật lockedOrderPoints của đổi quà)', () => {
  it('quote: kẹp điểm theo số dùng được (số dư − phần khoá) và trả redeemablePoints/lockedPoints cho FE', async () => {
    const { svc, pricing } = build({ pointsBalance: 1000, locked: 600 });
    const q = await svc.quote('u1', { addressId: 'addr1', pointsToUse: 1000 } as never);
    expect(pricing.resolvePointsRedemptionByLot).toHaveBeenCalledWith(1000, { marketplace: 0, standardUsable: 400, converted: 0 }, expect.any(Number), expect.any(Number));
    expect(q).toMatchObject({ pointsBalance: 1000, lockedPoints: 600, redeemablePoints: 400 });
  });

  it('quote: phần khoá ≥ số dư (điểm đã tiêu trước đó) → redeemablePoints = 0, không âm; không tiêu điểm nào', async () => {
    const { svc, pricing } = build({ pointsBalance: 100, locked: 250 });
    const q = await svc.quote('u1', { addressId: 'addr1', pointsToUse: 100 } as never);
    expect(pricing.resolvePointsRedemptionByLot).toHaveBeenCalledWith(100, { marketplace: 0, standardUsable: 0, converted: 0 }, expect.any(Number), expect.any(Number));
    expect(q.redeemablePoints).toBe(0);
  });

  it('placeOrder: kẹp theo số dùng được như quote (không tin pointsToUse client gửi)', async () => {
    const { svc, pricing } = build({ pointsBalance: 1000, locked: 600, pointsUsed: 400 });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', pointsToUse: 1000 } as never);
    expect(pricing.resolvePointsRedemptionByLot).toHaveBeenCalledWith(1000, { marketplace: 0, standardUsable: 400, converted: 0 }, expect.any(Number), expect.any(Number));
  });

  it('placeOrder: khoá dòng user (FOR UPDATE) rồi tính phần khoá TRONG tx, guard pointsBalance ≥ dùng + khoá', async () => {
    const { svc, prisma, updateMany, loyalty } = build({ pointsBalance: 1000, locked: 600, pointsUsed: 300 });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', pointsToUse: 300 } as never);
    const queryRaw = prisma.$queryRaw as unknown as jest.Mock;
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect((queryRaw.mock.calls[0][0] as string[]).join('?')).toMatch(/FROM "users"[\s\S]*FOR UPDATE/);
    expect(queryRaw.mock.calls[0][1]).toBe('u1');
    const lockedCalls = (loyalty.lockedOrderPoints as jest.Mock).mock;
    // Lần đọc trong tx nhận CHÍNH tx (ở mock này tx = prisma) và chạy SAU khi đã khoá dòng user.
    const inTxIdx = lockedCalls.calls.findIndex((c) => c[2] === prisma);
    expect(inTxIdx).toBeGreaterThanOrEqual(0);
    expect(lockedCalls.invocationCallOrder[inTxIdx]).toBeGreaterThan(queryRaw.mock.invocationCallOrder[0]!);
    const pointsCall = updateMany.mock.calls.find((c) => c[0].data.pointsBalance);
    expect(pointsCall[0]).toEqual({
      where: { id: 'u1', pointsBalance: { gte: 900 } },
      data: { pointsBalance: { decrement: 300 } },
    });
  });

  it('PF-6a (b): placeOrder đọc cửa sổ đổi/trả NGOÀI tx (trước $transaction) và truyền cho lockedOrderPoints trong tx', async () => {
    const { svc, prisma, loyalty } = build({ pointsBalance: 1000, locked: 100, pointsUsed: 300 });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', pointsToUse: 300 } as never);

    const returnWindowDays = loyalty.returnWindowDays as jest.Mock;
    const transaction = (prisma as unknown as { $transaction: jest.Mock }).$transaction;
    expect(returnWindowDays).toHaveBeenCalledTimes(1);
    expect(returnWindowDays.mock.invocationCallOrder[0]).toBeLessThan(transaction.mock.invocationCallOrder[0]!);
    const locked = (loyalty.lockedOrderPoints as jest.Mock).mock;
    const inTx = locked.calls.filter((c) => c[2] === prisma);
    expect(inTx).toHaveLength(1);
    expect(inTx[0]![3]).toBe(WINDOW_DAYS);
    // Lần đọc ngoài tx (báo giá trong compute) không truyền gì: không có tx nào đang giữ kết nối, hành vi giữ nguyên.
    expect(locked.calls.filter((c) => c[2] === undefined).every((c) => c[3] === undefined)).toBe(true);
  });

  it('PF-6a (b): placeOrder không tiêu điểm thường (chỉ lô quy đổi) → không đọc cửa sổ đổi/trả và không đọc phần khoá trong tx', async () => {
    const { svc, prisma, loyalty } = build({ pointsBalance: 1000, pointsConvertedBalance: 500, pointsUsedConverted: 200 });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', pointsToUse: 200 } as never);

    expect(loyalty.returnWindowDays as jest.Mock).not.toHaveBeenCalled();
    expect((loyalty.lockedOrderPoints as jest.Mock).mock.calls.some((c) => c[2] === prisma)).toBe(false);
  });

  it('placeOrder: điểm vừa bị khoá giữa báo giá và đặt đơn (đơn cũ vừa chuyển trả hàng) → lỗi tiếng Việt giải thích, không tạo đơn', async () => {
    const { svc, prisma, loyalty } = build({ pointsBalance: 1000, locked: 0, pointsUsed: 500, decCount: 0 });
    // Ngoài tx (báo giá/compute) chưa khoá gì; trong tx: 800 điểm đơn cũ đang chờ xử lý đổi/trả.
    (loyalty.lockedOrderPoints as jest.Mock)
      .mockResolvedValueOnce({ locked: 0, lockedReturn: 0, lockedUntil: null })
      .mockResolvedValueOnce({ locked: 800, lockedReturn: 800, lockedUntil: null });
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({ pointsBalance: 1000 });
    const err = await svc
      .placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', pointsToUse: 500 } as never)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as Error).message).toBe(
      'Đơn này dùng 500 Điểm Xanh nhưng hiện bạn chỉ dùng được 200/1.000 điểm: 800 điểm từ đơn đang chờ xử lý đổi/trả sẽ dùng được khi yêu cầu được xử lý xong. Bạn tải lại trang thanh toán nhé.',
    );
  });

  it('placeOrder: số dư thật sự không đủ (không liên quan phần khoá) → giữ thông báo cũ', async () => {
    const { svc, prisma } = build({ pointsBalance: 1000, locked: 0, pointsUsed: 500, decCount: 0 });
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({ pointsBalance: 100 });
    await expect(
      svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', pointsToUse: 500 } as never),
    ).rejects.toThrow('Số điểm Xanh không đủ (hiện có 100 điểm).');
  });

  it('placeOrder: lô quy đổi đổi giữa chừng → số điểm trong câu báo khách có dấu chấm nghìn', async () => {
    const { svc } = build({ pointsBalance: 1000, pointsConvertedBalance: 200_000, pointsUsedConverted: 123_456, decCount: 0 });
    await expect(
      svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', pointsToUse: 123_456 } as never),
    ).rejects.toThrow('đơn này cần 123.456 điểm');
  });

  it('placeOrder không dùng điểm → KHÔNG khoá dòng user, KHÔNG đọc phần khoá trong tx', async () => {
    const { svc, prisma, loyalty } = build({ pointsBalance: 1000, locked: 600, pointsUsed: 0 });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect(prisma.$queryRaw as unknown as jest.Mock).not.toHaveBeenCalled();
    expect((loyalty.lockedOrderPoints as jest.Mock).mock.calls.some((c) => c[2] !== undefined)).toBe(false);
  });

  /**
   * CONCURRENCY: 2 đơn song song, cả hai báo giá lúc số dư còn 100 (khoá 30 → dùng được 70) và mỗi
   * đơn xin 40 điểm. Guard cũ (`pointsBalance >= dùng`) cho cả hai qua: tổng tiêu 80 > 70, 10 điểm
   * của đơn còn có thể bị trả đã bị tiêu. Guard mới (khoá dòng user + `>= dùng + khoá`) chỉ cho 1 đơn.
   */
  it('CONCURRENCY: 2 đơn song song cùng tiêu điểm — tổng điểm tiêu KHÔNG lấn vào phần khoá', async () => {
    const LOCKED = 30;
    const state = { pointsBalance: 100 };
    const { svc, prisma, pricing, loyalty } = build({ locked: LOCKED });
    const tick = () => new Promise((r) => setImmediate(r));
    // Rào chắn: cả 2 compute() đều đọc số dư 100 trước khi đơn nào kịp vào tx.
    let reads = 0;
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    (prisma.user.findUniqueOrThrow as jest.Mock).mockImplementation(async () => {
      const snap = { id: 'u1', walletBalance: 0, pointsBalance: state.pointsBalance, pointsConvertedBalance: 0, pointsMarketplaceBalance: 0, tierId: null };
      reads += 1;
      if (reads === 2) open();
      await gate;
      return snap;
    });
    (prisma.user.findUnique as jest.Mock).mockImplementation(async () => ({ pointsBalance: state.pointsBalance }));
    (pricing.resolvePointsRedemptionByLot as jest.Mock).mockImplementation(async (want: number, lots: { standardUsable: number }) => {
      const used = Math.max(0, Math.min(want, lots.standardUsable));
      return { pointsUsed: used, pointsUsedStandard: used, pointsUsedConverted: 0, pointsUsedMarketplace: 0, discount: used };
    });
    (loyalty.lockedOrderPoints as jest.Mock).mockImplementation(async () => {
      await tick();
      return { locked: LOCKED, lockedReturn: LOCKED, lockedUntil: null };
    });
    (prisma.user.updateMany as unknown as jest.Mock).mockImplementation(async ({ where, data }: any) => {
      await tick();
      if (where.pointsBalance?.gte != null && !(state.pointsBalance >= where.pointsBalance.gte)) return { count: 0 };
      if (data.pointsBalance?.decrement) state.pointsBalance -= data.pointsBalance.decrement;
      return { count: 1 };
    });
    // Khoá dòng users kiểu Postgres: FOR UPDATE giữ tới hết transaction.
    let chain = Promise.resolve();
    let txCalls = 0;
    (prisma as unknown as { $transaction: jest.Mock }).$transaction.mockImplementation(async (cb: (tx: unknown) => unknown) => {
      txCalls += 1;
      const releases: (() => void)[] = [];
      const tx = {
        ...prisma,
        $queryRaw: async (strings: TemplateStringsArray) => {
          if (!/FOR UPDATE/.test(strings.join('?'))) throw new Error('unexpected raw');
          let release!: () => void;
          const mine = new Promise<void>((r) => (release = r));
          const prev = chain;
          chain = prev.then(() => mine);
          await prev;
          releases.push(release);
          return [{ id: 'u1' }];
        },
      };
      try {
        return await cb(tx);
      } finally {
        releases.forEach((r) => r());
      }
    });

    const results = await Promise.allSettled([
      svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', pointsToUse: 40 } as never),
      svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', pointsToUse: 40 } as never),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(txCalls).toBe(2); // cả 2 lọt kiểm tra ngoài tx → chính guard trong tx chặn kẻ thua
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0]!.reason).toBeInstanceOf(BadRequestException);
    expect((failed[0]!.reason as Error).message).toContain('dùng được 30/60 điểm');
    expect(state.pointsBalance).toBe(60);
    expect(state.pointsBalance).toBeGreaterThanOrEqual(LOCKED);
  });
});

describe('CheckoutService — checkout TẬP CON (chọn từng món)', () => {
  // Giỏ 2 dòng: chọn thanh toán chỉ 1 dòng (i2).
  const TWO_ITEM_CART = {
    items: [
      { id: 'i1', variationId: 'v1', productId: 'p1', productName: 'A', variationName: 'VA', unitPrice: 100, quantity: 1, total: 100 },
      { id: 'i2', variationId: 'v2', productId: 'p2', productName: 'B', variationName: 'VB', unitPrice: 300, quantity: 1, total: 300 },
    ],
    subtotal: 400, discount: 0, freeship: false, couponCode: null,
  };

  it('quote itemIds=[i2] → subtotal chỉ tính dòng đã chọn (300, không phải 400)', async () => {
    const { svc } = build({ cartData: TWO_ITEM_CART });
    const q = await svc.quote('u1', { addressId: 'addr1', itemIds: ['i2'] } as never);
    expect(q.subtotal).toBe(300);
    expect(q.items).toHaveLength(1);
    expect(q.items[0]?.id).toBe('i2');
  });

  it('placeOrder itemIds=[i2] → chỉ xoá món đã mua (removeItems), KHÔNG clear cả giỏ', async () => {
    const { svc, cart, prisma } = build({ cartData: TWO_ITEM_CART });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', itemIds: ['i2'] } as never);
    const cartMock = cart as unknown as { removeItems: jest.Mock; clearOrdered: jest.Mock };
    expect(cartMock.removeItems).toHaveBeenCalledWith('u1', ['i2'], prisma, expect.anything());
    expect(cartMock.clearOrdered).not.toHaveBeenCalled();
  });

  it('subset < minOrder coupon → BỎ coupon (không redeem, order.couponCode=null)', async () => {
    // Coupon áp được trên full cart, nhưng subset 300đ < minOrder → validateAndCompute THROW.
    const validateAndCompute = jest.fn().mockRejectedValue(new BadRequestException('Đơn tối thiểu chưa đạt'));
    const { svc, orderCreate, coupons } = build({
      cartData: { ...TWO_ITEM_CART, couponCode: 'GIAM50', discount: 50 },
      validateAndCompute,
    });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', itemIds: ['i2'] } as never);
    // KHÔNG redeem coupon (không tiêu lượt của khách khi không được giảm).
    expect((coupons as unknown as { redeem: jest.Mock }).redeem).not.toHaveBeenCalled();
    // Đơn không gắn coupon + subtotal = 300 (subset), discount coupon = 0.
    const orderData = orderCreate.mock.calls[0][0].data;
    expect(orderData.couponCode).toBeNull();
    expect(orderData.subtotal).toBe(300);
  });

  it('full cart (không itemIds) → dọn đúng các dòng đã đọc (món đã mua + dòng ngừng bán) và bỏ mã, giữ dòng vào giỏ sau đó', async () => {
    const stale = { id: 'i3', variationId: 'v3', productId: 'p3', productName: 'C', variationName: 'VC', unitPrice: 50, quantity: 1, total: 50 };
    const { svc, cart, prisma } = build({ cartData: { ...TWO_ITEM_CART, unavailableItems: [stale] } });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    const cartMock = cart as unknown as { removeItems: jest.Mock; clearOrdered: jest.Mock };
    expect(cartMock.clearOrdered).toHaveBeenCalledWith('u1', ['i1', 'i2', 'i3'], prisma);
    expect(cartMock.removeItems).not.toHaveBeenCalled();
  });

  it('quote itemIds không khớp món nào (đã bị xoá khỏi giỏ) → BadRequest, KHÔNG trả quote rỗng', async () => {
    const { svc } = build({ cartData: TWO_ITEM_CART });
    await expect(svc.quote('u1', { addressId: 'addr1', itemIds: ['khong-ton-tai'] } as never)).rejects.toThrow(
      'Chưa chọn sản phẩm để thanh toán.',
    );
  });
});

describe('CheckoutService — flash-sale server-authoritative (Task 5)', () => {
  it('compute LOẠI flash khỏi combo input + coupon base (chỉ line non-flash)', async () => {
    // Giỏ: v1 flash 80k + v2 thường 100k. Combo/coupon CHỈ trên non-flash (100k).
    const FLASH_CART = {
      items: [
        { id: 'i1', variationId: 'v1', productId: 'p1', productName: 'F', variationName: 'VF', unitPrice: 80000, quantity: 1, total: 80000, isFlash: true, flashSaleItemId: 'fi1', flashEndAt: new Date(), soldPct: 10 },
        { id: 'i2', variationId: 'v2', productId: 'p2', productName: 'N', variationName: 'VN', unitPrice: 100000, quantity: 1, total: 100000, isFlash: false, flashSaleItemId: null, flashEndAt: null, soldPct: 0 },
      ],
      subtotal: 180000, discount: 0, freeship: false, couponCode: 'SALE',
    };
    const combo = { computeForStorefront: jest.fn().mockResolvedValue({ total: 0, perLine: {} }) };
    const validateAndCompute = jest.fn().mockResolvedValue({ discount: 0, freeship: false });
    const { svc } = build({ cartData: FLASH_CART, combo, validateAndCompute, storefront: { ...SF_BRAND, slug: 'storex' } });
    await svc.quote('u1', { addressId: 'addr1', storefrontSlug: 'storeX' } as never);
    // combo nhận ĐÚNG 1 line non-flash (v2), KHÔNG có v1 flash.
    expect(combo.computeForStorefront).toHaveBeenCalledWith(
      'storex',
      [{ variationId: 'v2', productId: 'p2', total: 100000, quantity: 1 }],
      'u1',
    );
    // coupon base = 100000 (loại flash 80k), KHÔNG phải 180000.
    expect(validateAndCompute).toHaveBeenCalledWith('SALE', 'u1', 100000, [{ productId: 'p2', total: 100000 }]);
  });

  const flashLine = (id: string, fid: string, quantity = 1) => ({
    id, variationId: `v-${id}`, productId: `p-${id}`, productName: `SP ${id}`, variationName: 'V', unitPrice: 80000, quantity,
    total: 80000 * quantity, isFlash: true, flashSaleItemId: fid, flashEndAt: new Date(), soldPct: 10,
  });
  const flashCart = (...items: ReturnType<typeof flashLine>[]) => ({
    items, subtotal: items.reduce((t, l) => t + l.total, 0), discount: 0, freeship: false, couponCode: null,
  });
  const flashLimitError = (id: string) =>
    new BadRequestException({ statusCode: 400, error: 'Bad Request', code: 'FLASH_LIMIT', limit: 5, message: `Giá Giờ vàng chỉ áp cho 5 sản phẩm mỗi khách (${id}).` });
  const flashWith = (consumeQuotas: jest.Mock) => ({
    consumeQuotas,
    resolveEffective: jest.fn().mockResolvedValue(new Map()),
    overLimitError: jest.fn().mockImplementation(async (_tx: unknown, id: string) => flashLimitError(id)),
  });

  it('placeOrder gọi consumeQuotas(tx) MỘT lần cho mọi line flash + đóng dấu flashSaleItemId lên OrderItem', async () => {
    const { svc, orderCreate, flashSale, prisma } = build({ cartData: flashCart(flashLine('i1', 'fi1', 2)), stockCount: 1 });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect(flashSale.consumeQuotas).toHaveBeenCalledTimes(1);
    // u1 của bộ dựng chưa có SĐT/Zalo (chưa xác thực): suất còn đếm theo SĐT nhận hàng của địa chỉ giao.
    // Khoá kiểm gồm bí danh khoá SĐT cũ (chỉ đọc); đơn chỉ ghi các khoá được cộng (flashLimitKeys), để huỷ đơn hoàn đúng các khoá đó.
    expect(flashSale.consumeQuotas).toHaveBeenCalledWith(prisma, 'u1', [{ flashSaleItemId: 'fi1', quantity: 2 }], expect.any(Date), buyerFlashLimitKeys(null, { phone: '09' }));
    expect(orderCreate.mock.calls[0][0].data.flashLimitKeys).toEqual(flashLimitKeys({ phone: '09' }));
    // OrderItem được đóng dấu flashSaleItemId để reconciliation/hoàn suất về sau.
    const items = orderCreate.mock.calls[0][0].data.items.create;
    expect(items).toContainEqual(expect.objectContaining({ flashSaleItemId: 'fi1' }));
  });

  it('hết suất giữa lúc checkout (SOLD_OUT) → PRICE_CHANGED, KHÔNG tạo đơn', async () => {
    const flashSale = flashWith(jest.fn().mockResolvedValue(['SOLD_OUT']));
    const { svc, orderCreate } = build({ cartData: flashCart(flashLine('i1', 'fi1')), stockCount: 1, flashSale });
    await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never)).rejects.toThrow('PRICE_CHANGED');
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('vượt giới hạn mua (OVER_LIMIT) → lỗi FLASH_LIMIT kèm limit của suất đó (lấy trên tx đặt đơn), KHÔNG map PRICE_CHANGED', async () => {
    const flashSale = flashWith(jest.fn().mockResolvedValue(['OVER_LIMIT']));
    const { svc, orderCreate, prisma } = build({ cartData: flashCart(flashLine('i1', 'fi1')), stockCount: 1, flashSale });
    const err = await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).getResponse()).toMatchObject({ code: 'FLASH_LIMIT', limit: 5, message: expect.stringContaining('chỉ áp cho 5 sản phẩm') });
    expect(flashSale.overLimitError).toHaveBeenCalledWith(prisma, 'fi1');
    expect(orderCreate).not.toHaveBeenCalled();
  });

  describe('cổng vào Giờ vàng (flash-admission)', () => {
    const tx = (prisma: unknown) => (prisma as { $transaction: jest.Mock }).$transaction;

    it('cổng báo hết suất: PRICE_CHANGED như DB, KHÔNG mở giao dịch', async () => {
      const flashAdmission = { admit: jest.fn().mockResolvedValue({ kind: 'sold_out', flashSaleItemId: 'fi1' }) };
      const { svc, prisma, orderCreate } = build({ cartData: flashCart(flashLine('i1', 'fi1', 2)), stockCount: 1, flashAdmission });
      await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never)).rejects.toThrow('PRICE_CHANGED');
      expect(flashAdmission.admit).toHaveBeenCalledWith([{ flashSaleItemId: 'fi1', quantity: 2 }]);
      expect(tx(prisma)).not.toHaveBeenCalled();
      expect(orderCreate).not.toHaveBeenCalled();
    });

    it('cổng báo đông: 503 "thử lại" như thua tranh khoá, KHÔNG mở giao dịch', async () => {
      const flashAdmission = { admit: jest.fn().mockResolvedValue({ kind: 'busy', flashSaleItemId: 'fi1' }) };
      const { svc, prisma } = build({ cartData: flashCart(flashLine('i1', 'fi1')), stockCount: 1, flashAdmission });
      await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never)).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(tx(prisma)).not.toHaveBeenCalled();
    });

    it('vào được và đặt xong: settle(placed = true)', async () => {
      const settle = jest.fn().mockResolvedValue(undefined);
      const flashAdmission = { admit: jest.fn().mockResolvedValue({ kind: 'admitted', settle }) };
      const { svc } = build({ cartData: flashCart(flashLine('i1', 'fi1')), stockCount: 1, flashAdmission });
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
      expect(settle).toHaveBeenCalledWith(true, []);
    });

    it('vào được nhưng DB báo hết suất: settle(false) kèm suất đó để cổng nạp lại vé từ DB', async () => {
      const settle = jest.fn().mockResolvedValue(undefined);
      const flashAdmission = { admit: jest.fn().mockResolvedValue({ kind: 'admitted', settle }) };
      const flashSale = flashWith(jest.fn().mockResolvedValue(['SOLD_OUT']));
      const { svc } = build({ cartData: flashCart(flashLine('i1', 'fi1')), stockCount: 1, flashSale, flashAdmission });
      await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never)).rejects.toThrow('PRICE_CHANGED');
      expect(settle).toHaveBeenCalledWith(false, ['fi1']);
    });

    it('giỏ không có dòng Giờ vàng: không xin cổng', async () => {
      const flashAdmission = { admit: jest.fn() };
      const { svc } = build({ stockCount: 1, flashAdmission });
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
      expect(flashAdmission.admit).not.toHaveBeenCalled();
    });
  });

  describe('hạn giữ hàng ngắn của đơn Giờ vàng (paymentHoldUntil)', () => {
    const cfgWith = (values: Record<string, unknown>) => ({ get: jest.fn(async (k: string, fb?: unknown) => (k in values ? values[k] : fb)) });

    it('chuyển khoản + có suất Giờ vàng: giữ hàng 15 phút (mặc định)', async () => {
      const before = Date.now();
      const { svc, orderCreate } = build({ cartData: flashCart(flashLine('i1', 'fi1')), stockCount: 1, systemConfig: cfgWith({}) });
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'BANK_TRANSFER' } as never);
      const data = orderCreate.mock.calls[0][0].data;
      expect(data.status).toBe('PENDING_PAYMENT');
      const hold = (data.paymentHoldUntil as Date).getTime();
      expect(hold).toBeGreaterThanOrEqual(before + 15 * 60_000);
      expect(hold).toBeLessThanOrEqual(Date.now() + 15 * 60_000);
    });

    it('COD (CONFIRMED ngay), giỏ không có suất, hay admin tắt (0): không đặt hạn giữ hàng', async () => {
      const cod = build({ cartData: flashCart(flashLine('i1', 'fi1')), stockCount: 1, systemConfig: cfgWith({}) });
      await cod.svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
      expect(cod.orderCreate.mock.calls[0][0].data.paymentHoldUntil).toBeNull();

      const plain = build({ stockCount: 1, systemConfig: cfgWith({}) });
      await plain.svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'BANK_TRANSFER' } as never);
      expect(plain.orderCreate.mock.calls[0][0].data.paymentHoldUntil).toBeNull();

      const off = build({ cartData: flashCart(flashLine('i1', 'fi1')), stockCount: 1, systemConfig: cfgWith({ 'orders.flash_hold_minutes': 0 }) });
      await off.svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'BANK_TRANSFER' } as never);
      expect(off.orderCreate.mock.calls[0][0].data.paymentHoldUntil).toBeNull();
    });
  });

  it('lỗi hạ tầng khác khi trừ suất → log rồi PRICE_CHANGED như trước', async () => {
    const flashSale = flashWith(jest.fn().mockRejectedValue(new FlashQuotaLineError(0, new Error('connection reset'))));
    const { svc, orderCreate } = build({ cartData: flashCart(flashLine('i1', 'fi1')), stockCount: 1, flashSale });
    await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never)).rejects.toThrow('PRICE_CHANGED');
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it.each([
    ['40P01 (câu raw)', new FlashQuotaLineError(0, new Error('Raw query failed. Code: `40P01`. Message: `ERROR: deadlock detected`'))],
    ['55P03 lock_timeout', new FlashQuotaLineError(0, new Error('Code: `55P03`. Message: `canceling statement due to lock timeout`'))],
    ['57014 statement_timeout', new FlashQuotaLineError(0, new Error('Code: `57014`. Message: `canceling statement due to statement timeout`'))],
    ['P2034', new Prisma.PrismaClientKnownRequestError('Transaction failed due to a write conflict or a deadlock', { code: 'P2034', clientVersion: 'x' })],
  ])('thua tranh khoá khi trừ suất (%s) → 503 "đang bận" để thử lại, KHÔNG báo PRICE_CHANGED', async (_what, err) => {
    const flashSale = flashWith(jest.fn().mockRejectedValue(err));
    const { svc, orderCreate } = build({ cartData: flashCart(flashLine('i1', 'fi1')), stockCount: 1, flashSale });
    const res = await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never).catch((e: unknown) => e);
    expect(res).toBeInstanceOf(ServiceUnavailableException);
    expect((res as Error).message).toBe(LOCK_BUSY_MESSAGE);
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('nhiều dòng hỏng → báo lỗi của dòng hỏng ĐẦU TIÊN theo thứ tự giỏ', async () => {
    const cart = flashCart(flashLine('i1', 'fi2'), flashLine('i2', 'fi1'));
    const soldFirst = build({ cartData: cart, stockCount: 1, flashSale: flashWith(jest.fn().mockResolvedValue(['SOLD_OUT', 'OVER_LIMIT'])) });
    await expect(soldFirst.svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never)).rejects.toThrow('PRICE_CHANGED');
    const overFirst = build({ cartData: cart, stockCount: 1, flashSale: flashWith(jest.fn().mockResolvedValue(['OK', 'OVER_LIMIT'])) });
    await expect(overFirst.svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never)).rejects.toThrow('chỉ áp cho 5 sản phẩm');
    expect(overFirst.flashSale.overLimitError).toHaveBeenCalledWith(expect.anything(), 'fi1');
  });

  it('dòng 2 thiếu hàng nhưng dòng 1 hết suất → lỗi của dòng 1 (như làm từng dòng); chỉ trừ suất các dòng trước dòng thiếu', async () => {
    const consumeQuotas = jest.fn().mockResolvedValue(['SOLD_OUT']);
    const executeRaw = jest.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(0).mockResolvedValue(1);
    const { svc } = build({ cartData: flashCart(flashLine('i1', 'fi1'), flashLine('i2', 'fi2')), executeRaw, flashSale: flashWith(consumeQuotas) });
    await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never)).rejects.toThrow('PRICE_CHANGED');
    expect(consumeQuotas).toHaveBeenCalledWith(expect.anything(), 'u1', [{ flashSaleItemId: 'fi1', quantity: 1 }], expect.any(Date), buyerFlashLimitKeys(null, { phone: '09' }));
  });

  it('dòng 1 thiếu hàng → lỗi tồn kho của dòng 1, không trừ suất', async () => {
    const consumeQuotas = jest.fn().mockResolvedValue([]);
    const executeRaw = jest.fn().mockResolvedValueOnce(0).mockResolvedValue(1);
    const { svc } = build({ cartData: flashCart(flashLine('i1', 'fi1'), flashLine('i2', 'fi2')), executeRaw, flashSale: flashWith(consumeQuotas) });
    await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never)).rejects.toThrow('Sản phẩm "SP i1" không đủ tồn kho.');
    expect(consumeQuotas).not.toHaveBeenCalled();
  });

  describe('thu kèm rác — wasteRequestId (§12.2 bước 2)', () => {
    const PICKUP_DTO = { addressId: 'addr1', paymentMethod: 'COD', wasteRequestId: 'r1' };

    it('đặt đơn có wasteRequestId → đơn Tubu tạo sẵn cờ + ghi chú server dựng, vào gomdon-push, không vào Pancake (§17.3)', async () => {
      const { svc, prisma, orderCreate, gomdon, pancake } = build();
      await svc.placeOrder('u1', PICKUP_DTO as never);
      expect(orderCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ hasRecyclingPickup: true, recyclingNote: 'Thu kèm rác TR-ABC23: Vỏ hộp sữa: 12 vỏ' }),
        }),
      );
      expect(lockPickupMock).toHaveBeenCalledWith(prisma, 'u1', 'r1', expect.objectContaining({ province: 'HN' }));
      expect(attachMock).toHaveBeenCalledWith(prisma, 'u1', 'r1', 'o1');
      expect((gomdon as unknown as { enqueuePush: jest.Mock }).enqueuePush).toHaveBeenCalledWith('o1');
      expect((pancake as unknown as { enqueuePush: jest.Mock }).enqueuePush).not.toHaveBeenCalled();
    });

    it('thứ tự khoá: giỏ → dòng yêu cầu → tạo đơn → gắn yêu cầu → users FOR UPDATE (lock order 14)', async () => {
      const { svc, prisma, cart, orderCreate, executeRaw } = build({ pointsBalance: 1_000_000, pointsUsed: 300_000 });
      await svc.placeOrder('u1', { ...PICKUP_DTO, pointsToUse: 300_000 } as never);
      const queryRaw = prisma.$queryRaw as unknown as jest.Mock;
      const usersIdx = queryRaw.mock.calls.findIndex((c) => {
        const [strings] = c as [TemplateStringsArray, ...unknown[]];
        return strings.join('?').includes('FROM "users"');
      });
      expect(usersIdx).toBeGreaterThanOrEqual(0);
      const at = (m: jest.Mock, i = 0) => m.mock.invocationCallOrder[i]!;
      expect(at(cart.lockForCheckout as jest.Mock)).toBeLessThan(at(lockPickupMock));
      // §12.2 bước 2: khoá dòng yêu cầu trước mọi khoá khác của tx (giữ kho biến thể chạy qua $executeRaw).
      expect(at(lockPickupMock)).toBeLessThan(at(executeRaw));
      expect(at(lockPickupMock)).toBeLessThan(at(orderCreate));
      expect(at(orderCreate)).toBeLessThan(at(attachMock));
      expect(at(attachMock)).toBeLessThan(at(queryRaw, usersIdx));
    });

    it('cờ và ghi chú chỉ đặt trong tx.order.create, không có order.update nào mang hasRecyclingPickup', async () => {
      const src = readFileSync(join(__dirname, 'checkout.service.ts'), 'utf-8');
      expect(src).not.toMatch(/order\.update(Many)?\(\{[^;]*hasRecyclingPickup/);
      expect(src).not.toContain('dto.recyclingNote');
      expect(src).not.toContain('dto.hasRecyclingPickup');
    });

    it('không gửi wasteRequestId → không đọc cổng, không khoá/gắn yêu cầu, đơn như cũ', async () => {
      const { svc, prisma, orderCreate, pancake } = build();
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
      expect(gateMock).not.toHaveBeenCalled();
      expect(lockPickupMock).not.toHaveBeenCalled();
      expect(attachMock).not.toHaveBeenCalled();
      expect((prisma as unknown as { wasteRequest: { findFirst: jest.Mock } }).wasteRequest.findFirst).not.toHaveBeenCalled();
      expect(orderCreate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ hasRecyclingPickup: false, recyclingNote: null }) }));
      expect((pancake as unknown as { enqueuePush: jest.Mock }).enqueuePush).toHaveBeenCalledWith('o1');
    });

    it('cổng đóng (waste.enabled / lane_pickup / Gomdon) → 400 trước tx, không khoá, không tạo đơn', async () => {
      gateMock.mockResolvedValue(false);
      const { svc, prisma, orderCreate } = build();
      await expect(svc.placeOrder('u1', PICKUP_DTO as never)).rejects.toThrow(
        new BadRequestException('Thu kèm đồ tái chế hiện chưa mở, bạn tắt công tắc hoặc tải lại trang nhé.'),
      );
      expect(gateMock).toHaveBeenCalledWith(undefined, expect.any(Function));
      expect((prisma.$transaction as unknown as jest.Mock)).not.toHaveBeenCalled();
      expect(lockPickupMock).not.toHaveBeenCalled();
      expect(orderCreate).not.toHaveBeenCalled();
    });

    it.each([
      ['bị khoá đường kho (shipLockedAt)', PICKUP_PAUSED_MESSAGE],
      ['bị chặn (blockedAt)', PICKUP_PAUSED_MESSAGE],
      ['yêu cầu đã hết hạn/huỷ/đã gắn đơn khác', PICKUP_REQUEST_GONE_MESSAGE],
    ])('%s → 409, không tạo đơn, không đẩy hàng đợi nào (§17.3)', async (_case, message) => {
      lockPickupMock.mockRejectedValue(new ConflictException(message));
      const { svc, orderCreate, gomdon, pancake } = build();
      const err = await svc.placeOrder('u1', PICKUP_DTO as never).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect((err as ConflictException).message).toBe(message);
      expect(orderCreate).not.toHaveBeenCalled();
      expect((gomdon as unknown as { enqueuePush: jest.Mock }).enqueuePush).not.toHaveBeenCalled();
      expect((pancake as unknown as { enqueuePush: jest.Mock }).enqueuePush).not.toHaveBeenCalled();
    });

    it('câu gắn không trúng dòng nào → 409 huỷ cả tx, không đẩy hàng đợi', async () => {
      attachMock.mockRejectedValue(new ConflictException(PICKUP_REQUEST_GONE_MESSAGE));
      const { svc, gomdon, pancake } = build();
      await expect(svc.placeOrder('u1', PICKUP_DTO as never)).rejects.toThrow(PICKUP_REQUEST_GONE_MESSAGE);
      expect((gomdon as unknown as { enqueuePush: jest.Mock }).enqueuePush).not.toHaveBeenCalled();
      expect((pancake as unknown as { enqueuePush: jest.Mock }).enqueuePush).not.toHaveBeenCalled();
    });

    it('enqueue Gomdon lỗi (Redis) → KHÔNG đẩy thẳng Pancake, đơn vẫn tạo', async () => {
      const gomdon = { enqueuePush: jest.fn().mockRejectedValue(new Error('redis')), isRecyclingEnabled: jest.fn() };
      const { svc, pancake } = build({ gomdon });
      await expect(svc.placeOrder('u1', PICKUP_DTO as never)).resolves.toBeDefined();
      expect((pancake as unknown as { enqueuePush: jest.Mock }).enqueuePush).not.toHaveBeenCalled();
    });

    describe('idempotency: isSameRequest tính wasteRequestId (§12.2 quy tắc)', () => {
      const EXISTING = {
        id: 'existing', userId: 'u1', paymentMethod: 'COD', checkoutGroup: null,
        shippingAddress: { recipient: 'A', phone: '09', province: 'HN', district: 'BD', ward: 'W', street: 'S', provinceCode: '84_VN01', districtCode: '2', wardCode: '84_VN01_00003' },
      };

      it('lần trước không gắn yêu cầu, lần này gửi wasteRequestId → 400 "thông tin khác"', async () => {
        const { svc, prisma, orderCreate } = build();
        (prisma.order.findUnique as jest.Mock).mockResolvedValue(EXISTING);
        await expect(svc.placeOrder('u1', PICKUP_DTO as never, 'idem-key-key-r')).rejects.toThrow('thông tin khác');
        expect(orderCreate).not.toHaveBeenCalled();
        expect((prisma as unknown as { wasteRequest: { findFirst: jest.Mock } }).wasteRequest.findFirst).toHaveBeenCalledWith({ where: { orderId: 'existing' }, select: { id: true } });
      });

      it('lần trước gắn r1, lần này không gửi → 400; gửi r2 → 400; gửi r1 → trả lại đơn cũ', async () => {
        const { svc, prisma, orderCreate } = build();
        (prisma.order.findUnique as jest.Mock).mockResolvedValue({ ...EXISTING, checkoutGroup: 'TB-G1' });
        Object.assign(prisma.order, { findMany: jest.fn().mockResolvedValue([{ shippingAddress: EXISTING.shippingAddress }]) });
        const findFirst = (prisma as unknown as { wasteRequest: { findFirst: jest.Mock } }).wasteRequest.findFirst;
        findFirst.mockResolvedValue({ id: 'r1' });
        await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never, 'idem-key-key-r')).rejects.toThrow('thông tin khác');
        await expect(svc.placeOrder('u1', { ...PICKUP_DTO, wasteRequestId: 'r2' } as never, 'idem-key-key-r')).rejects.toThrow('thông tin khác');
        await expect(svc.placeOrder('u1', PICKUP_DTO as never, 'idem-key-key-r')).resolves.toBeDefined();
        expect(findFirst).toHaveBeenCalledWith({ where: { order: { checkoutGroup: 'TB-G1' } }, select: { id: true } });
        expect(orderCreate).not.toHaveBeenCalled();
      });
    });
  });
});

/**
 * P0 A3-05 (docs/audit-2026-09/03-retention-loops.md, MASTER-SUMMARY P0 table): hạng thành viên
 * hiển thị cho khách (seed.ts TIERS) hứa "Cổ Thụ: Freeship + giảm 5% mọi đơn" nhưng
 * `pricing.service.ts` không hề đọc `MembershipTier.discountPct` — mọi hạng nhận giá GIỐNG HỆT
 * nhau. Freeship theo hạng (`shipping.tier_freeship_overrides`) hoá ra ĐÃ được nối đúng từ trước
 * (xem pricing.service.spec.ts) — các test freeship dưới đây là REGRESSION GUARD xác nhận điều đó
 * vẫn đúng sau khi thêm giảm % hạng, không phải một fix mới. Phần THỰC SỰ thiếu và được thêm ở đây
 * là giảm % tự động theo `discountPct`.
 *
 * Dùng PricingService THẬT (không mock) để khẳng định số tiền cuối cùng đúng bằng tay tính, không
 * chỉ "đúng hàm được gọi" — đây là code tính tiền đơn thật.
 */
describe('CheckoutService — quyền lợi hạng thành viên tự động (P0 A3-05)', () => {
  const TIER_PRICING_CONFIG = {
    'shipping.free_threshold': 200000,
    'shipping.flat_fee_below_threshold': 19000,
    'shipping.tier_freeship_overrides': { LOC_BIEC: 99000, DAI_THU: 0, CO_THU: 0 },
    'loyalty.vnd_per_point': 10000,
    'loyalty.vnd_per_point_redeem': 1000,
    'loyalty.max_redeem_pct': 0.2,
  };
  function realPricing(): PricingService {
    const values = TIER_PRICING_CONFIG as Record<string, unknown>;
    const config = { get: async <T>(k: string, fb?: T): Promise<T> => (k in values ? (values[k] as T) : (fb as T)) };
    return new PricingService(config as never);
  }

  const SMALL_CART = {
    items: [{ variationId: 'v1', productId: 'p1', productName: 'P', variationName: 'V', unitPrice: 100000, quantity: 1, total: 100000 }],
    subtotal: 100000, discount: 0, freeship: false, couponCode: null,
  };
  const MED_CART = {
    items: [{ variationId: 'v1', productId: 'p1', productName: 'P', variationName: 'V', unitPrice: 300000, quantity: 1, total: 300000 }],
    subtotal: 300000, discount: 0, freeship: false, couponCode: null,
  };

  it('regression: KHÔNG có hạng (tierId null) → pricing giữ NGUYÊN như trước fix (ship 19k, không giảm)', async () => {
    const { svc, orderCreate } = build({ cartData: SMALL_CART, tierId: null, pricing: realPricing() });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.shippingFee).toBe(19000); // đơn 100k < ngưỡng freeship chung 200k, không hạng nào che
    expect(q.total).toBe(119000);
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    const data = orderCreate.mock.calls[0][0].data;
    expect(data.shippingFee).toBe(19000);
    expect(data.discount).toBe(0);
    expect(data.total).toBe(119000);
  });

  it('Lộc Biếc (freeship ≥99k, discountPct=0): freeship áp nhưng KHÔNG giảm % (đúng như seed hứa)', async () => {
    const { svc, orderCreate } = build({
      cartData: SMALL_CART, // subtotal 100k ≥ ngưỡng riêng 99k của Lộc Biếc
      tierId: 'LOC_BIEC',
      tier: { discountPct: 0 },
      pricing: realPricing(),
    });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.shippingFee).toBe(0);
    expect(q.total).toBe(100000); // không giảm % — Lộc Biếc chỉ hứa freeship, không hứa giảm giá
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect(orderCreate.mock.calls[0][0].data.discount).toBe(0);
  });

  it('Cổ Thụ (freeship toàn shop + giảm 5% mọi đơn): quote() VÀ placeOrder() đều trả shippingFee=0 và giảm đúng 5%', async () => {
    const { svc, orderCreate } = build({
      cartData: MED_CART, // subtotal 300.000đ, không coupon/điểm/combo
      tierId: 'CO_THU',
      tier: { discountPct: 0.05 },
      pricing: realPricing(),
    });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.shippingFee).toBe(0); // freeship toàn shop, kể cả đơn nhỏ
    // 300.000 × 5% = 15.000 → total = 300.000 - 15.000 + ship(0) = 285.000
    expect(q.total).toBe(285000);

    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    const data = orderCreate.mock.calls[0][0].data;
    expect(data.shippingFee).toBe(0);
    expect(data.discount).toBe(15000);
    expect(data.total).toBe(285000);
    // Điểm tích vẫn tính trên giá trị hàng SAU giảm hạng (đồng bộ coupon/combo/điểm hiện có).
    expect(data.subtotal).toBe(300000);
  });

  it('STACKING toàn phần: combo + coupon + giảm hạng (Cổ Thụ 5%) + điểm Xanh cùng lúc → tổng đúng theo thứ tự combo → coupon → hạng → điểm, không âm, không giảm chồng 2 lần cùng 1 đồng', async () => {
    // subtotal 500.000 → combo (shop tài trợ) giảm 50.000 → 450.000
    //   → coupon (Tubu tài trợ, tính trên base SAU combo) giảm 45.000 → 405.000
    //   → giảm hạng Cổ Thụ 5% trên phần CÒN LẠI sau coupon (không phải trên subtotal gốc): 405.000×5%=20.250 → 384.750
    //   → điểm Xanh (khách TỰ CHỌN dùng, luôn tính SAU CÙNG trên phần nhỏ nhất còn lại): trần 20%×384.750=76.950, nhưng trần gộp
    //     voucher + Điểm Xanh = 20%×500.000 = 100.000, mã đã dùng 45.000 → điểm còn tối đa 55.000
    //     → 55 điểm (1.000đ/điểm); user có 1000 điểm, xin dùng 1000 → chỉ dùng được 55 → giảm 55.000
    // goodsAfterAll = 384.750 - 55.000 = 329.750; freeship (Cổ Thụ) nên total = 329.750
    const STACK_CART = {
      items: [{ variationId: 'v1', productId: 'p1', productName: 'P', variationName: 'V', unitPrice: 500000, quantity: 1, total: 500000 }],
      subtotal: 500000, discount: 0, freeship: false, couponCode: 'SALE10',
    };
    const combo = { computeForStorefront: jest.fn().mockResolvedValue({ total: 50000, perLine: { v1: 50000 } }) };
    const validateAndCompute = jest.fn().mockResolvedValue({ discount: 45000, freeship: false });
    const { svc, orderCreate } = build({
      cartData: STACK_CART,
      combo,
      validateAndCompute,
      tierId: 'CO_THU',
      tier: { discountPct: 0.05 },
      pricing: realPricing(),
      pointsBalance: 1000,
    });

    await svc.placeOrder(
      'u1',
      { addressId: 'addr1', paymentMethod: 'COD', storefrontSlug: 'linh-shop', pointsToUse: 1000 } as never,
    );
    const data = orderCreate.mock.calls[0][0].data;

    expect(validateAndCompute).toHaveBeenCalledWith('SALE10', 'u1', 450000, [{ productId: 'p1', total: 450000 }]); // coupon vẫn thấy base ĐÚNG NHƯ TRƯỚC (không bị hạng thu nhỏ trước)
    expect(data.pointsUsed).toBe(55);
    expect(data.shippingFee).toBe(0);
    // discount field gộp cả 4 nguồn: combo 50.000 + coupon 45.000 + điểm 55.000 + hạng 20.250 = 170.250
    expect(data.discount).toBe(170250);
    expect(data.total).toBe(329750);
    // Bất biến an toàn tiền: không âm, không vượt subtotal, và discount+total khớp đúng subtotal
    // (không có flash trong test này nên không lệch phần flash).
    expect(data.total).toBeGreaterThan(0);
    expect(data.discount).toBeLessThan(data.subtotal);
    expect(data.discount + data.total).toBe(data.subtotal);
    // R2-BUYERMINI-8: lưu từng phần để chi tiết đơn tách "Mã giảm giá" và "Điểm Xanh" bằng số tiền thật.
    expect(data).toMatchObject({ comboDiscount: 50000, couponDiscount: 45000, tierDiscount: 20250, pointsDiscount: 55000 });
    // Trần gộp: mã + Điểm Xanh = 100.000 = 20% tạm tính.
    expect(data.couponDiscount + data.pointsDiscount).toBe(100000);
    expect(data.comboDiscount + data.couponDiscount + data.tierDiscount + data.pointsDiscount).toBe(data.discount);
  });
});

describe('CheckoutService — trần giảm gộp voucher + Điểm Xanh ≤ 20% tạm tính (w5-01, luật A6)', () => {
  const CAP_CONFIG = {
    'shipping.free_threshold': 199000,
    'shipping.flat_fee_below_threshold': 19000,
    'loyalty.vnd_per_point_redeem': 1,
    'loyalty.max_redeem_pct': 0.2,
  };
  function realPricing(): PricingService {
    const values = CAP_CONFIG as Record<string, unknown>;
    const config = { get: async <T>(k: string, fb?: T): Promise<T> => (k in values ? (values[k] as T) : (fb as T)) };
    return new PricingService(config as never);
  }
  const cartOf = (subtotal: number, couponCode: string | null) => ({
    items: [{ variationId: 'v1', productId: 'p1', productName: 'P', variationName: 'V', unitPrice: subtotal, quantity: 1, total: subtotal }],
    subtotal, discount: 0, freeship: false, couponCode,
  });
  const couponOf = (discount: number) => jest.fn().mockResolvedValue({ discount, freeship: false });

  it('mã một mình vượt 20% tạm tính (50.000đ trên 100.000đ) → chỉ giảm 20.000đ, vẫn áp và vẫn tiêu lượt, kèm câu giải thích', async () => {
    const { svc, orderCreate, coupons } = build({ cartData: cartOf(100_000, 'GIAM50K'), validateAndCompute: couponOf(50_000), pricing: realPricing(), pointsBalance: 0 });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q).toMatchObject({ discount: 20_000, couponApplied: true, couponNotice: null, total: 80_000 + 19_000 });
    expect(q.couponCapNote).toBe('Voucher và Điểm Xanh giảm tối đa 20% tạm tính mỗi đơn, nên mã giảm 20.000đ cho đơn này.');
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    const data = orderCreate.mock.calls[0][0].data;
    expect(data).toMatchObject({ couponCode: 'GIAM50K', couponDiscount: 20_000, discount: 20_000, total: 99_000 });
    expect((coupons as unknown as { redeem: jest.Mock }).redeem).toHaveBeenCalled();
  });

  it('mã 12% tạm tính → Điểm Xanh chỉ còn 8% (40.000đ trên 500.000đ), báo giá và đặt đơn cùng số, mã + điểm = đúng 20%', async () => {
    const { svc, orderCreate } = build({ cartData: cartOf(500_000, 'GIAM12'), validateAndCompute: couponOf(60_000), pricing: realPricing(), pointsBalance: 1_000_000 });
    const q = await svc.quote('u1', { addressId: 'addr1', pointsToUse: 1_000_000 } as never);
    expect(q).toMatchObject({ discount: 60_000, pointsMax: 40_000, pointsUsed: 40_000, pointsDiscount: 40_000, total: 400_000 });
    expect(q.couponCapNote).toBeUndefined();
    expect(q.pointsCapNote).toBe('Đơn này dùng tối đa 40.000 Điểm Xanh: voucher và Điểm Xanh giảm tối đa 20% tạm tính mỗi đơn.');
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', pointsToUse: 1_000_000 } as never);
    const data = orderCreate.mock.calls[0][0].data;
    expect(data).toMatchObject({ couponDiscount: 60_000, pointsDiscount: 40_000, pointsUsed: 40_000, total: 400_000 });
    expect(data.couponDiscount + data.pointsDiscount).toBe(Math.floor(500_000 * 0.2));
  });

  it('mã dùng hết 20% → ô Điểm Xanh về 0 kèm lý do; lô quy đổi từ xu cũ vẫn trả được (PD-3: lô này không trần)', async () => {
    const onlyStandard = build({ cartData: cartOf(500_000, 'GIAM100K'), validateAndCompute: couponOf(100_000), pricing: realPricing(), pointsBalance: 1_000_000 });
    const q1 = await onlyStandard.svc.quote('u1', { addressId: 'addr1', pointsToUse: 1_000_000 } as never);
    expect(q1).toMatchObject({ discount: 100_000, pointsMax: 0, pointsUsed: 0, pointsDiscount: 0, total: 400_000 });
    expect(q1.pointsCapNote).toBe('Voucher đã dùng hết mức giảm 20% tạm tính của đơn này, nên chưa dùng thêm được Điểm Xanh.');

    const withConverted = build({ cartData: cartOf(500_000, 'GIAM100K'), validateAndCompute: couponOf(100_000), pricing: realPricing(), pointsBalance: 1_000_000, pointsConvertedBalance: 50_000 });
    const q2 = await withConverted.svc.quote('u1', { addressId: 'addr1', pointsToUse: 1_050_000 } as never);
    expect(q2).toMatchObject({ pointsMax: 50_000, pointsUsed: 50_000, pointsUsedConverted: 50_000, pointsDiscount: 50_000, total: 350_000 });
    expect(q2.pointsCapNote).toBe('Đơn này dùng tối đa 50.000 Điểm Xanh: voucher và Điểm Xanh giảm tối đa 20% tạm tính mỗi đơn.');
  });

  it('W43: pointsMaxMarketplace = phần lô sàn khi dùng hết điểm (chung trần 20% với lô thường), không lấy từ pointsMax có lô quy đổi', async () => {
    const { svc } = build({ cartData: cartOf(100_000, null), pricing: realPricing(), pointsBalance: 0, pointsConvertedBalance: 50_000, pointsMarketplaceBalance: 30_000 });
    const before = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(before).toMatchObject({ pointsMax: 70_000, pointsMaxMarketplace: 20_000, pointsUsed: 0, pointsUsedMarketplace: 0 });
    const after = await svc.quote('u1', { addressId: 'addr1', pointsToUse: 80_000 } as never);
    expect(after).toMatchObject({ pointsUsed: 70_000, pointsUsedMarketplace: 20_000, pointsUsedConverted: 50_000 });
    expect(after.pointsUsedMarketplace).toBe(before.pointsMaxMarketplace);
  });

  it('không có mã → trần Điểm Xanh như cũ (20% giá trị hàng), không có câu trần gộp', async () => {
    const { svc } = build({ cartData: cartOf(500_000, null), pricing: realPricing(), pointsBalance: 1_000_000 });
    const q = await svc.quote('u1', { addressId: 'addr1', pointsToUse: 1_000_000 } as never);
    expect(q).toMatchObject({ discount: 0, pointsMax: 100_000, pointsUsed: 100_000, total: 400_000 });
    expect(q.couponCapNote).toBeUndefined();
    expect(q.pointsCapNote).toBeUndefined();
  });

  it('admin hạ trần về 0% → mã giữ trong giỏ nhưng không giảm, không tiêu lượt, nói đúng lý do', async () => {
    const zero = { get: async <T>(k: string, fb?: T): Promise<T> => (k === 'loyalty.max_redeem_pct' ? (0 as T) : (fb as T)) };
    const { svc, orderCreate, coupons } = build({ cartData: cartOf(300_000, 'GIAM10'), validateAndCompute: couponOf(30_000), pricing: realPricing(), systemConfig: zero as never, pointsBalance: 0 });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q).toMatchObject({ discount: 0, couponApplied: false });
    expect(q.couponNotice).toContain('Mức giảm tối đa từ voucher và Điểm Xanh đang là 0%');
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect((coupons as unknown as { redeem: jest.Mock }).redeem).not.toHaveBeenCalled();
    expect(orderCreate.mock.calls[0][0].data.couponCode).toBeNull();
  });

  it('xem trước mã (thẻ voucher) ghi số đã kẹp trần gộp, cùng số báo giá trừ', async () => {
    const { svc, coupons, loyalty } = build({ cartData: cartOf(100_000, null), pricing: realPricing() });
    (loyalty as unknown as { getAvailableCoupons: jest.Mock }).getAvailableCoupons = jest.fn().mockResolvedValue([{ code: 'GIAM50K' }, { code: 'GIAM10K' }]);
    (coupons as unknown as { previewMany: jest.Mock }).previewMany = jest.fn().mockResolvedValue(
      new Map([
        ['GIAM50K', { discount: 50_000, freeship: false }],
        ['GIAM10K', { discount: 10_000, freeship: false }],
      ]),
    );
    const res = await svc.couponPreviews('u1', {} as never);
    expect((loyalty as unknown as { getAvailableCoupons: jest.Mock }).getAvailableCoupons).toHaveBeenCalledWith('u1', { includeExhausted: true });
    expect(res.coupons).toEqual([
      { code: 'GIAM50K', eligible: true, discount: 20_000, cappedFrom: 50_000 },
      { code: 'GIAM10K', eligible: true, discount: 10_000 },
    ]);
  });

  it('xem trước mã freeship: giỏ đã đủ ngưỡng miễn phí giao của sự kiện thì mã không "tiết kiệm" 19.000đ và không được tự áp', async () => {
    const eventGifts = {
      pending: jest.fn().mockResolvedValue({
        claimId: 'c1', variationId: 'vg', label: 'Quà', productName: 'Q', productSlug: 'q', variationName: 'V', imageUrl: null,
        expiresAt: new Date(Date.now() + 86_400_000), freeshipThresholdVnd: 100_000, themeKey: 'christmas', stock: 5, flatFee: 19_000,
      }),
    };
    const { svc, coupons, loyalty } = build({ cartData: cartOf(150_000, null), pricing: realPricing(), eventGifts });
    (loyalty as unknown as { getAvailableCoupons: jest.Mock }).getAvailableCoupons = jest.fn().mockResolvedValue([{ code: 'SHIPFREE' }]);
    (coupons as unknown as { previewMany: jest.Mock }).previewMany = jest.fn().mockResolvedValue(new Map([['SHIPFREE', { discount: 0, freeship: true }]]));
    const res = await svc.couponPreviews('u1', {} as never, { assumeShipping: true });
    expect(res.coupons[0]).toMatchObject({ code: 'SHIPFREE', eligible: false, freeshipSaving: 0 });
  });

  it('cùng giỏ nhưng không có quà sự kiện: mã freeship vẫn tiết kiệm phí giao như cũ', async () => {
    const { svc, coupons, loyalty } = build({ cartData: cartOf(150_000, null), pricing: realPricing() });
    (loyalty as unknown as { getAvailableCoupons: jest.Mock }).getAvailableCoupons = jest.fn().mockResolvedValue([{ code: 'SHIPFREE' }]);
    (coupons as unknown as { previewMany: jest.Mock }).previewMany = jest.fn().mockResolvedValue(new Map([['SHIPFREE', { discount: 0, freeship: true }]]));
    const res = await svc.couponPreviews('u1', {} as never, { assumeShipping: true });
    expect(res.coupons[0]).toMatchObject({ code: 'SHIPFREE', eligible: true, freeshipSaving: 19_000 });
  });

  it('trần 0% với giỏ có hàng Giờ vàng → câu lý do không kèm ngoặc "hàng Giờ vàng … điều kiện của mã" (không liên quan trần)', async () => {
    const zero = { get: async <T>(k: string, fb?: T): Promise<T> => (k === 'loyalty.max_redeem_pct' ? (0 as T) : (fb as T)) };
    const cart = {
      items: [
        { variationId: 'v1', productId: 'p1', productName: 'P', variationName: 'V', unitPrice: 300_000, quantity: 1, total: 300_000 },
        { variationId: 'v2', productId: 'p2', productName: 'F', variationName: 'V', unitPrice: 50_000, quantity: 1, total: 50_000, isFlash: true },
      ],
      subtotal: 350_000, discount: 0, freeship: false, couponCode: 'GIAM10',
    };
    const { svc } = build({ cartData: cart, validateAndCompute: couponOf(30_000), pricing: realPricing(), systemConfig: zero as never, pointsBalance: 0 });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q).toMatchObject({ discount: 0, couponApplied: false });
    expect(q.couponNotice).toBe(`Mã chưa được áp dụng cho đơn này: ${COUPON_CAP_ZERO_REASON}`);
  });
});

describe('CheckoutService — SP ngừng bán (C-007, Q-14)', () => {
  const GONE = { id: 'ci-gone', variationId: 'v-gone', productId: 'p-gone', productName: 'SP đã gỡ', variationName: 'V', quantity: 1 };

  it('mua ngay đúng dòng đã ngừng bán → 400 code PRODUCT_DISCONTINUED, không tạo đơn', async () => {
    const { svc, orderCreate } = build({ cartData: { ...CART, unavailableItems: [GONE] } });
    await expect(
      svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', itemIds: ['ci-gone'] } as never),
    ).rejects.toMatchObject({ response: { code: 'PRODUCT_DISCONTINUED' } });
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('giỏ chỉ còn dòng ngừng bán → báo ngừng bán (không phải "chưa chọn sản phẩm")', async () => {
    const { svc } = build({ cartData: { ...CART, items: [], subtotal: 0, unavailableItems: [GONE] } });
    await expect(svc.quote('u1', { addressId: 'addr1' } as never)).rejects.toMatchObject({
      response: { code: 'PRODUCT_DISCONTINUED', message: expect.stringContaining('SP đã gỡ') },
    });
  });

  describe('giỏ rỗng sau lần đặt trước: gửi lại (có flower hoặc giftWrap) trả đơn vừa đặt, không 400 sai', () => {
    const giftOn = { get: jest.fn(async (k: string, fb?: unknown) => (k === 'checkout.gift_wrap_enabled' ? true : fb)) };
    const recentOrder = async (extra: Record<string, unknown>) => {
      const b = build({ cartData: { ...CART, items: [], subtotal: 0 }, systemConfig: giftOn });
      const { id: _id, userId: _u, ...snapshot } = ADDRESS;
      (b.prisma.order as unknown as { findFirst: jest.Mock }).findFirst = jest.fn().mockResolvedValue({
        id: 'o-prev', code: 'TUBU1', checkoutGroup: null, paymentMethod: 'COD', total: 100, shippingAddress: snapshot, hasRecyclingPickup: false,
      });
      (b.prisma.order.findUniqueOrThrow as jest.Mock).mockResolvedValue({ id: 'o-prev', items: [] });
      const res = await b.svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', ...extra } as never, 'idem-key-empty-1');
      return { res, orderCreate: b.orderCreate };
    };

    it('giftWrap=true: trả đơn vừa đặt (trước đây 400 "Gói quà chưa dùng được")', async () => {
      const { res, orderCreate } = await recentOrder({ giftWrap: { message: 'Chúc Tết' } });
      expect(res.id).toBe('o-prev');
      expect(orderCreate).not.toHaveBeenCalled();
    });

    it('có phần flower: không 400 "thông tin giao hoa chỉ dùng cho đơn hoa", trả đơn vừa đặt', async () => {
      const { res, orderCreate } = await recentOrder({ flower: { recipientName: 'Lan', recipientPhone: '0912345678', deliverySlot: '10:00-12:00', deliveryDate: '2026-12-08' } });
      expect(res.id).toBe('o-prev');
      expect(orderCreate).not.toHaveBeenCalled();
    });
  });

  it('SP bị gỡ sau khi tính giá: kiểm lại trong tx thấy thiếu → rollback trước khi giữ kho/tạo đơn', async () => {
    const { svc, prisma, orderCreate, executeRaw } = build();
    (prisma.variation.findMany as jest.Mock).mockResolvedValueOnce([]);
    await expect(
      svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never),
    ).rejects.toMatchObject({ response: { code: 'PRODUCT_DISCONTINUED' } });
    expect(executeRaw).not.toHaveBeenCalled();
    expect(orderCreate).not.toHaveBeenCalled();
  });
});

/**
 * PD-3 (spec 2.3, 6.1): điểm quy đổi từ xu (lô CONVERTED) tiêu qua `pointsToUse`, không trần 20%.
 * Trừ lô nào ghi dòng sổ đúng lô đó; đơn ghi `pointsUsedConverted` để huỷ/trả hoàn đúng lô.
 */
describe('CheckoutService — PD-3 tiêu Điểm Xanh hai lô, bỏ XU, đơn 0đ', () => {
  const PD3_CONFIG = {
    'shipping.free_threshold': 200000,
    'shipping.flat_fee_below_threshold': 19000,
    'loyalty.vnd_per_point': 10000,
    'loyalty.vnd_per_point_redeem': 1000,
    'loyalty.max_redeem_pct': 0.2,
  };
  function realPricing(): PricingService {
    const values = PD3_CONFIG as Record<string, unknown>;
    const config = { get: async <T>(k: string, fb?: T): Promise<T> => (k in values ? (values[k] as T) : (fb as T)) };
    return new PricingService(config as never);
  }
  const CART_500K = {
    items: [{ variationId: 'v1', productId: 'p1', productName: 'P', variationName: 'V', unitPrice: 500000, quantity: 1, total: 500000 }],
    subtotal: 500000, discount: 0, freeship: false, couponCode: null,
  };
  const CART_150K = {
    items: [{ variationId: 'v1', productId: 'p1', productName: 'P', variationName: 'V', unitPrice: 150000, quantity: 1, total: 150000 }],
    subtotal: 150000, discount: 0, freeship: false, couponCode: null,
  };

  it('T8 quote: đơn 500.000đ, STANDARD 1.000, CONVERTED 1.000, dùng 1.000 → s 100, c 400, total = phí ship', async () => {
    const { svc } = build({ cartData: CART_500K, pointsBalance: 1000, pointsConvertedBalance: 1000, pricing: realPricing() });
    const q = await svc.quote('u1', { addressId: 'addr1', pointsToUse: 1000 } as never);
    expect(q).toMatchObject({
      pointsUsed: 500,
      pointsUsedConverted: 400,
      pointsDiscount: 500000,
      total: 0, // 500k ≥ ngưỡng freeship 200k
      pointsBalance: 1000,
      pointsConvertedBalance: 1000,
      redeemablePoints: 1000,
      redeemableConvertedPoints: 1000,
    });
  });

  it('T8/T9 placeOrder: trừ STANDARD s (guard s + khoá) và CONVERTED c (guard pointsConvertedBalance ≥ c), hai dòng sổ đúng lô, đơn ghi pointsUsedConverted', async () => {
    const { svc, prisma, updateMany, orderCreate } = build({
      cartData: CART_150K, pointsBalance: 1000, pointsConvertedBalance: 1000, locked: 50, pricing: realPricing(),
    });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', pointsToUse: 1000 } as never);
    // redeemBase 150.000 → s = 30 (trần 20%), c = 120; total = 0 + ship 19.000.
    const data = orderCreate.mock.calls[0][0].data;
    expect(data).toMatchObject({ pointsUsed: 150, pointsUsedConverted: 120, total: 19000, discount: 150000 });
    expect(updateMany.mock.calls.map((c) => c[0])).toEqual([
      { where: { id: 'u1', pointsBalance: { gte: 30 + 50 } }, data: { pointsBalance: { decrement: 30 } } },
      { where: { id: 'u1', pointsConvertedBalance: { gte: 120 } }, data: { pointsConvertedBalance: { decrement: 120 } } },
    ]);
    const entries = (prisma.pointsTransaction.create as jest.Mock).mock.calls.map((c) => c[0].data);
    expect(entries).toEqual([
      expect.objectContaining({ delta: -30, lot: 'STANDARD', reason: expect.stringMatching(/^ORDER_REDEEM:TB[2-9A-HJ-NP-Z]{4}$/), refType: 'ORDER', refId: 'o1' }),
      expect.objectContaining({ delta: -120, lot: 'CONVERTED', reason: expect.stringMatching(/^ORDER_REDEEM_CONVERTED:TB[2-9A-HJ-NP-Z]{4}$/), refType: 'ORDER', refId: 'o1', expiresAt: null }),
    ]);
  });

  it('T9: khách chỉ có lô CONVERTED → giảm được 100% giá trị hàng, không đụng lô STANDARD', async () => {
    const { svc, updateMany, orderCreate } = build({
      cartData: CART_150K, pointsBalance: 0, pointsConvertedBalance: 500, pricing: realPricing(),
    });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', pointsToUse: 500 } as never);
    expect(orderCreate.mock.calls[0][0].data).toMatchObject({ pointsUsed: 150, pointsUsedConverted: 150, total: 19000 });
    expect(updateMany.mock.calls.map((c) => c[0].data)).toEqual([{ pointsConvertedBalance: { decrement: 150 } }]);
  });

  it.each([true, false])('Mini App, đơn 0đ (khoá Checkout configured=%s): đặt như thường, CONFIRMED và đẩy kho ngay, không qua SDK', async (configured) => {
    const { svc, orderCreate, pancake } = build({ cartData: CART_500K, pointsBalance: 1000, pointsConvertedBalance: 1000, pricing: realPricing() });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'ZALOPAY', pointsToUse: 1000 } as never, undefined, 'miniapp', undefined, null, { configured });
    expect(orderCreate.mock.calls[0][0].data).toMatchObject({ total: 0, paymentMethod: 'COD', status: 'CONFIRMED' });
    expect((pancake as unknown as { enqueuePush: jest.Mock }).enqueuePush).toHaveBeenCalledWith('o1');
  });

  it('T9: STANDARD đang khoá (lockedOrderPoints) không được tiêu; phần còn lại lấy từ CONVERTED', async () => {
    const { svc, orderCreate } = build({
      cartData: CART_150K, pointsBalance: 100, locked: 100, pointsConvertedBalance: 500, pricing: realPricing(),
    });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', pointsToUse: 40 } as never);
    expect(orderCreate.mock.calls[0][0].data).toMatchObject({ pointsUsed: 40, pointsUsedConverted: 40 });
  });

  it('lô CONVERTED bị tiêu mất giữa báo giá và đặt đơn → 400 "tải lại trang thanh toán", không ghi dòng CONVERTED', async () => {
    const { svc, prisma, updateMany } = build({ pointsUsed: 0, pointsUsedConverted: 50 });
    updateMany.mockResolvedValue({ count: 0 });
    const err = await svc
      .placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', pointsToUse: 50 } as never)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as Error).message).toMatch(/tải lại trang thanh toán/);
    expect(prisma.pointsTransaction.create).not.toHaveBeenCalled();
  });

  it('chỉ dùng lô CONVERTED vẫn khoá dòng user trước khi trừ', async () => {
    const { svc, prisma } = build({ pointsUsed: 0, pointsUsedConverted: 10 });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', pointsToUse: 10 } as never);
    expect((prisma.$queryRaw as unknown as jest.Mock).mock.calls).toHaveLength(1);
  });

  describe('T18: đơn tổng 0đ (điểm phủ hết hàng + freeship) → ép COD, CONFIRMED, không thu tiền', () => {
    it.each(['BANK_TRANSFER', 'ZALOPAY', 'WALLET', 'COD'])('%s → COD CONFIRMED UNPAID, không trừ ví, không treo PENDING_PAYMENT', async (method) => {
      const { svc, orderCreate } = build({ cartData: CART_500K, pointsBalance: 0, pointsConvertedBalance: 1000, pricing: realPricing() });
      ledger.mockClear();
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: method, pointsToUse: 1000 } as never);
      expect(orderCreate.mock.calls[0][0].data).toMatchObject({
        total: 0, paymentMethod: 'COD', status: 'CONFIRMED', paymentStatus: 'UNPAID', paidAt: null,
      });
      expect(ledger).not.toHaveBeenCalled();
    });

    it('review C2: FE đã báo khách thấy đơn 0đ (quotedZeroTotal) mà lúc đặt tổng > 0 → 400 tải lại, KHÔNG tạo đơn COD khách không chọn', async () => {
      // FE ẩn chọn phương thức và gửi COD vì báo giá 0đ; lô quy đổi vừa bị tiêu bớt nên hiện chỉ giảm được 10.000đ.
      const { svc, orderCreate } = build({ cartData: CART_150K, pointsBalance: 0, pointsConvertedBalance: 10, pricing: realPricing() });
      const err = await svc
        .placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', pointsToUse: 150, quotedZeroTotal: true } as never)
        .catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect((err as Error).message).toMatch(/tải lại trang thanh toán/);
      expect(orderCreate).not.toHaveBeenCalled();
    });

    it('review C2: quotedZeroTotal mà tổng vẫn 0đ → tạo đơn COD bình thường', async () => {
      const { svc, orderCreate } = build({ cartData: CART_500K, pointsBalance: 0, pointsConvertedBalance: 1000, pricing: realPricing() });
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', pointsToUse: 1000, quotedZeroTotal: true } as never);
      expect(orderCreate.mock.calls[0][0].data).toMatchObject({ total: 0, paymentMethod: 'COD', status: 'CONFIRMED' });
    });

    it('review C2: khách CHỌN COD cho đơn > 0đ (không có cờ) → vẫn tạo đơn COD như cũ', async () => {
      const { svc, orderCreate } = build({ cartData: CART_150K, pointsBalance: 0, pointsConvertedBalance: 10, pricing: realPricing() });
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', pointsToUse: 10 } as never);
      expect(orderCreate.mock.calls[0][0].data).toMatchObject({ paymentMethod: 'COD', status: 'CONFIRMED' });
      expect(orderCreate.mock.calls[0][0].data.total).toBeGreaterThan(0);
    });

    it('đơn > 0đ giữ phương thức khách chọn (BANK_TRANSFER → PENDING_PAYMENT)', async () => {
      const { svc, orderCreate } = build({ cartData: CART_150K, pointsBalance: 0, pointsConvertedBalance: 10, pricing: realPricing() });
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'BANK_TRANSFER', pointsToUse: 10 } as never);
      expect(orderCreate.mock.calls[0][0].data).toMatchObject({ paymentMethod: 'BANK_TRANSFER', status: 'PENDING_PAYMENT' });
    });

    it('gửi lại cùng Idempotency-Key sau khi đơn 0đ đã bị ép COD → trả đơn cũ, không báo "thông tin khác"', async () => {
      const { svc, prisma, orderCreate } = build();
      (prisma.order.findUnique as jest.Mock).mockResolvedValue({
        id: 'existing', userId: 'u1', paymentMethod: 'COD', total: 0,
        shippingAddress: {
          recipient: 'A', phone: '09', province: 'HN', district: 'BD', ward: 'W', street: 'S',
          provinceCode: '84_VN01', districtCode: '2', wardCode: '84_VN01_00003',
        },
      });
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'BANK_TRANSFER' } as never, 'idem-key-key-0d');
      expect(orderCreate).not.toHaveBeenCalled();
      expect(prisma.order.findUniqueOrThrow).toHaveBeenCalledWith({ where: { id: 'existing' }, include: { items: true } });
    });
  });
});

describe('CheckoutService — chặn đơn sai giá / sai tổng / sai địa giới', () => {
  it('PANCAKE-13: tổng tính lại CAO HƠN tổng khách đã thấy → 400 TOTAL_CHANGED, không tạo đơn, không trừ ví', async () => {
    const { svc, orderCreate } = build({ walletBalance: 1000 });
    ledger.mockClear();
    const err = await svc
      .placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET', expectedTotal: 90 } as never)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).getResponse()).toMatchObject({
      code: 'TOTAL_CHANGED',
      message: expect.stringContaining('Tổng tiền đơn vừa thay đổi từ 90đ thành 100đ'),
    });
    expect(orderCreate).not.toHaveBeenCalled();
    expect(ledger).not.toHaveBeenCalled();
  });

  describe('R4-CHECKOUT-4: câu TOTAL_CHANGED nói đúng nguyên nhân thay vì luôn "do giá hoặc phí giao"', () => {
    const totalChanged = async (b: ReturnType<typeof build>, expectedTotal: number) => {
      const err = await b.svc
        .placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', expectedTotal } as never)
        .catch((e: BadRequestException) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      const res = (err as BadRequestException).getResponse() as { code: string; message: string };
      expect(res.code).toBe('TOTAL_CHANGED');
      expect(b.orderCreate).not.toHaveBeenCalled();
      return res.message;
    };

    it('mã giảm giá bị gỡ khỏi giỏ ngay lúc đặt (admin tắt mã) → nêu mã và lý do, không đổ cho giá/phí giao', async () => {
      const b = build({ cartData: { ...CART, couponRemoved: { code: 'GIAM50', reason: 'Mã giảm giá đã ngừng áp dụng.' } } });
      expect(await totalChanged(b, 60)).toBe(
        'Tổng tiền đơn vừa thay đổi từ 60đ thành 100đ vì mã GIAM50 không còn được áp dụng. Lý do: Mã giảm giá đã ngừng áp dụng. Bạn xem lại trước khi đặt nhé.',
      );
    });

    it('mã còn trong giỏ nhưng lúc đặt không áp được → kèm lời báo của mã', async () => {
      const b = build({
        cartData: { ...CART, couponCode: 'XANH10' },
        validateAndCompute: jest.fn().mockRejectedValue(new BadRequestException('Đơn tối thiểu 150.000đ để dùng mã này.')),
      });
      expect(await totalChanged(b, 60)).toBe(
        'Tổng tiền đơn vừa thay đổi từ 60đ thành 100đ. Mã chưa được áp dụng cho đơn này: Đơn tối thiểu 150.000đ để dùng mã này. Bạn xem lại trước khi đặt nhé.',
      );
    });

    it('mã còn trong giỏ nhưng thiếu đơn tối thiểu lúc đặt → lời báo kèm số tiền còn thiếu (tính trên phần hàng máy chủ xét)', async () => {
      const b = build({
        cartData: { ...CART, couponCode: 'XANH10' },
        validateAndCompute: jest.fn().mockRejectedValue(new CouponMinOrderError(150000, 90000)),
      });
      expect(await totalChanged(b, 60)).toBe(
        'Tổng tiền đơn vừa thay đổi từ 60đ thành 100đ. Mã chưa được áp dụng cho đơn này: Đơn tối thiểu 150.000đ để dùng mã này. Bạn mua thêm 60.000đ nữa là dùng được. Bạn xem lại trước khi đặt nhé.',
      );
    });

    it('không liên quan mã → câu trung tính nêu cả ưu đãi, không khẳng định riêng giá hoặc phí giao', async () => {
      expect(await totalChanged(build(), 60)).toBe(
        'Tổng tiền đơn vừa thay đổi từ 60đ thành 100đ do giá, phí giao hoặc ưu đãi vừa thay đổi. Bạn xem lại trước khi đặt nhé.',
      );
    });
  });

  it('R4-CHECKOUT-3: mã gắn sản phẩm mà sản phẩm đó chỉ có ở giá giờ vàng → lời báo nói đang giờ vàng, không nói giỏ chưa có sản phẩm đó', async () => {
    const cartData = {
      ...CART,
      couponCode: 'PSGRAN',
      items: [
        { ...CART.items[0]!, isFlash: true, flashSaleItemId: 'fi1' },
        { variationId: 'v2', productId: 'prod2', productName: 'Q', variationName: 'V', unitPrice: 50, quantity: 1, total: 50 },
      ],
      subtotal: 150,
    };
    const { svc } = build({ cartData, validateAndCompute: jest.fn().mockRejectedValue(new CouponProductScopeError(['prod1'])) });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.couponApplied).toBe(false);
    expect(q.couponNotice).toContain(COUPON_PRODUCT_FLASH_REASON);
    expect(q.couponNotice).not.toContain('chưa có sản phẩm đó');
  });

  it('PANCAKE-13: tổng bằng hoặc thấp hơn số đã thấy, hoặc client cũ không gửi → đặt bình thường', async () => {
    for (const expectedTotal of [100, 150, undefined]) {
      const { svc, orderCreate } = build();
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', expectedTotal } as never);
      expect(orderCreate).toHaveBeenCalledTimes(1);
    }
  });

  it('PANCAKE-12: dòng giỏ có đơn giá 0đ → không báo giá, không đặt được', async () => {
    const cartData = {
      ...CART,
      items: [{ ...CART.items[0], productName: 'Nước rửa chén 5L', unitPrice: 0, total: 0 }],
      subtotal: 0,
    };
    const { svc, orderCreate } = build({ cartData });
    await expect(svc.quote('u1', { addressId: 'addr1' })).rejects.toThrow('"Nước rửa chén 5L" đang được cập nhật giá');
    await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never)).rejects.toThrow(BadRequestException);
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('W88: dòng giỏ giá thường 880đ (giá lỗi sót từ sàn) → không báo giá, không đặt được', async () => {
    const cartData = {
      ...CART,
      items: [{ ...CART.items[0], productName: 'Nước lau sàn 1L', unitPrice: 880, listUnitPrice: 880, isFlash: false, total: 880 }],
      subtotal: 880,
    };
    const { svc, orderCreate } = build({ cartData });
    await expect(svc.quote('u1', { addressId: 'addr1' })).rejects.toThrow('"Nước lau sàn 1L" đang được cập nhật giá');
    await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never)).rejects.toThrow(BadRequestException);
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('PANCAKE-16: địa chỉ mã cũ "00" → báo giá và đặt đơn đều 400 ADDRESS_OUTDATED', async () => {
    const { svc, prisma, orderCreate } = build();
    (prisma.address.findUnique as jest.Mock).mockResolvedValue({ ...ADDRESS, provinceCode: '00', districtCode: '00', wardCode: '00' });
    const err = await svc.quote('u1', { addressId: 'addr1' }).catch((e: unknown) => e);
    expect((err as BadRequestException).getResponse()).toMatchObject({ code: 'ADDRESS_OUTDATED' });
    await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never)).rejects.toThrow('địa giới mới');
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('PANCAKE-16: phường không thuộc tỉnh theo danh mục Pancake → 400; danh mục chưa tải được → vẫn đặt', async () => {
    const bad = build({ geo: { checkWard: jest.fn().mockResolvedValue('invalid') } });
    await expect(bad.svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never)).rejects.toThrow(
      'Phường/xã không thuộc tỉnh/thành',
    );
    expect(bad.orderCreate).not.toHaveBeenCalled();

    const down = build({ geo: { checkWard: jest.fn().mockResolvedValue('unknown') } });
    await down.svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect(down.orderCreate).toHaveBeenCalledTimes(1);
  });
});

describe('CheckoutService — MONEY-3: mã không đạt điều kiện trên phần hàng được tính thì KHÔNG tiêu lượt', () => {
  // Giỏ: 1 hàng thường 89k + 2 hàng flash 39k. Mã UAT50K minOrder 150k: đạt trên cả giỏ (167k) nhưng
  // không đạt trên phần không flash (89k) → giỏ giữ mã với giảm 0đ.
  const FLASH_MIX = {
    items: [
      { id: 'i1', variationId: 'v1', productId: 'p1', productName: 'N', variationName: 'VN', unitPrice: 89000, quantity: 1, total: 89000, isFlash: false, flashSaleItemId: null },
      { id: 'i2', variationId: 'v2', productId: 'p2', productName: 'F', variationName: 'VF', unitPrice: 39000, quantity: 2, total: 78000, isFlash: true, flashSaleItemId: 'fi2' },
    ],
    subtotal: 167000, discount: 0, freeship: false, couponCode: 'UAT50K',
  };
  const notMet = () => jest.fn().mockRejectedValue(new BadRequestException('Đơn tối thiểu 150.000đ để dùng mã này.'));

  it('đặt TOÀN giỏ: không redeem, đơn không gắn mã, không giảm', async () => {
    const { svc, orderCreate, coupons } = build({ cartData: FLASH_MIX, validateAndCompute: notMet() });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect((coupons as unknown as { redeem: jest.Mock }).redeem).not.toHaveBeenCalled();
    const data = orderCreate.mock.calls[0][0].data;
    expect(data.couponCode).toBeNull();
    expect(data.discount).toBe(0);
  });

  it('quote: giảm 0 + couponNotice giải thích vì sao mã chưa áp', async () => {
    const { svc } = build({ cartData: FLASH_MIX, validateAndCompute: notMet() });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.discount).toBe(0);
    expect(q.couponApplied).toBe(false);
    expect(q.couponNotice).toContain('150.000đ');
    expect(q.couponNotice).toContain('Giờ vàng');
  });

  // W28: số tiền còn thiếu tính trên phần hàng máy chủ dùng để xét (89.000đ không Giờ vàng), không phải 167.000đ cả giỏ.
  it('W28 quote: mã thiếu đơn tối thiểu → couponShortfall là phần thiếu trên hàng không Giờ vàng', async () => {
    const { svc } = build({ cartData: FLASH_MIX, validateAndCompute: jest.fn().mockRejectedValue(new CouponMinOrderError(150000, 89000)) });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.couponApplied).toBe(false);
    expect(q.couponShortfall).toBe(61000);
  });

  it('W28 quote: mã bị từ chối vì lý do khác (hết lượt) hoặc mã gắn sản phẩm → không có couponShortfall', async () => {
    const other = build({ cartData: FLASH_MIX, validateAndCompute: jest.fn().mockRejectedValue(new BadRequestException('Bạn đã dùng hết lượt cho mã này.')) });
    expect(await other.svc.quote('u1', { addressId: 'addr1' } as never)).not.toHaveProperty('couponShortfall');
    const scoped = build({ cartData: FLASH_MIX, validateAndCompute: jest.fn().mockRejectedValue(new CouponMinOrderError(150000, 89000, true)) });
    expect(await scoped.svc.quote('u1', { addressId: 'addr1' } as never)).not.toHaveProperty('couponShortfall');
  });

  it('W28 quote: mã áp được → không có couponShortfall', async () => {
    const { svc } = build({ cartData: FLASH_MIX, validateAndCompute: jest.fn().mockResolvedValue({ discount: 10000, freeship: false }) });
    expect(await svc.quote('u1', { addressId: 'addr1' } as never)).not.toHaveProperty('couponShortfall');
  });

  it('lỗi hạ tầng khi kiểm mã (không phải BadRequest) → báo lỗi, không âm thầm đặt đơn bỏ mã', async () => {
    const { svc, orderCreate } = build({ cartData: FLASH_MIX, validateAndCompute: jest.fn().mockRejectedValue(new Error('db timeout')) });
    await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never)).rejects.toThrow('db timeout');
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('R2-BUYERMINI-3: mã áp được trên giỏ có hàng giờ vàng → couponNotice nói mã chỉ giảm trên phần hàng còn lại', async () => {
    const { svc } = build({ cartData: FLASH_MIX, validateAndCompute: jest.fn().mockResolvedValue({ discount: 8900, freeship: false }) });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.couponApplied).toBe(true);
    expect(q.couponNotice).toBe('Hàng Giờ vàng không được giảm thêm theo mã: mã chỉ tính trên 89.000đ hàng còn lại.');
  });

  it('mã áp được → couponApplied true, couponNotice null', async () => {
    const { svc } = build({
      cartData: { ...FLASH_MIX, items: [FLASH_MIX.items[0]], subtotal: 89000 },
      validateAndCompute: jest.fn().mockResolvedValue({ discount: 15000, freeship: false }),
    });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.discount).toBe(15000);
    expect(q.couponApplied).toBe(true);
    expect(q.couponNotice).toBeNull();
  });

  // Mã không có đơn tối thiểu (BIRTHDAY/WINBACK, mã admin không đặt minOrder) vẫn "hợp lệ" trên phần
  // hàng được tính bằng 0đ → giảm 0đ. Không được tính là đã áp, nếu không mã một lần bị đốt cho đơn 0đ giảm.
  const ALL_FLASH = { ...FLASH_MIX, items: [FLASH_MIX.items[1]], subtotal: 78000 };
  const zeroDiscount = () => jest.fn().mockResolvedValue({ discount: 0, freeship: false });

  it('giỏ toàn hàng giờ vàng + mã không có đơn tối thiểu → giảm 0đ: không redeem, đơn không gắn mã', async () => {
    const { svc, orderCreate, coupons } = build({ cartData: ALL_FLASH, validateAndCompute: zeroDiscount() });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect((coupons as unknown as { redeem: jest.Mock }).redeem).not.toHaveBeenCalled();
    const data = orderCreate.mock.calls[0][0].data;
    expect(data.couponCode).toBeNull();
    expect(data.discount).toBe(0);
  });

  it('quote: mã hợp lệ nhưng giảm 0đ → couponApplied false + couponNotice nói rõ', async () => {
    const { svc } = build({ cartData: ALL_FLASH, validateAndCompute: zeroDiscount() });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.discount).toBe(0);
    expect(q.couponApplied).toBe(false);
    expect(q.couponNotice).toMatch(/^Mã chưa được áp dụng cho đơn này/);
    expect(q.couponNotice).toContain('Giờ vàng');
  });

  it('mã miễn phí vận chuyển (giảm hàng 0đ nhưng miễn được phí giao 19.000đ) → vẫn tính là đã áp', async () => {
    const { svc, pricing } = build({ cartData: ALL_FLASH, validateAndCompute: jest.fn().mockResolvedValue({ discount: 0, freeship: true }) });
    (pricing.calcShippingFee as jest.Mock).mockResolvedValue(19_000);
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.couponApplied).toBe(true);
    expect(q.couponNotice).toBeNull();
  });
});

describe('CheckoutService — thông báo khi đặt đơn (BUYERMINI-8)', () => {
  beforeAll(() => jest.useFakeTimers({ now: new Date('2026-10-13T03:00:00Z'), doNotFake: ['nextTick', 'setImmediate'] }));
  afterAll(() => jest.useRealTimers());

  it.each(['BANK_TRANSFER', 'ZALOPAY'])('đơn %s chưa trả → "chờ thanh toán" kèm số tiền và hạn (TTL từ SystemConfig), KHÔNG "đã xác nhận"', async (paymentMethod) => {
    const systemConfig = { get: jest.fn().mockResolvedValue(24) };
    const { svc, notifications } = build({ total: 114_000, systemConfig });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod } as never);
    expect(systemConfig.get).toHaveBeenCalledWith('orders.pending_payment_ttl_hours', 24);
    expect(notifications.notify).toHaveBeenCalledWith('u1', 'ORDER_AWAITING_PAYMENT', {
      order_code: expect.any(String),
      amount: expect.stringMatching(/đ$/),
      deadline: '10:00 14/10/2026',
    });
    expect(notifications.notify).not.toHaveBeenCalledWith('u1', 'ORDER_CONFIRMED', expect.anything());
  });

  it('đơn COD → "đã xác nhận" như cũ, không nói đã nhận thanh toán', async () => {
    const { svc, notifications } = build({ walletBalance: 1_000_000 });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect(notifications.notify).toHaveBeenCalledWith('u1', 'ORDER_CONFIRMED', { order_code: expect.any(String) });
  });

  it('đơn WALLET (đã trừ Ví lúc đặt) → "đã xác nhận" kèm câu đã nhận đủ thanh toán', async () => {
    const { svc, notifications } = build({ walletBalance: 1_000_000 });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET' } as never);
    expect(notifications.notify).toHaveBeenCalledWith('u1', 'ORDER_CONFIRMED', {
      order_code: expect.any(String),
      payment_note: ' Tubu Tree đã nhận đủ thanh toán.',
    });
  });
});

// D4 (docs/2026-10-14-merchant-fulfilment-design.md mục 3): một lần đặt có hàng Tubu và hàng đối tác tự giao thành một đơn
// cho mỗi nơi giao.
describe('CheckoutService — tách đơn theo nơi giao (D4)', () => {
  const SHOP_A = { kind: 'MERCHANT', storefrontId: 'sf-a', name: 'Shop A', ownerUserId: 'u-a' };
  const TUBU_ITEM = { id: 'i1', variationId: 'v1', productId: 'p1', productName: 'Nước rửa chén', variationName: '5L', unitPrice: 100_000, quantity: 1, total: 100_000 };
  const SHOP_ITEM = { id: 'i2', variationId: 'vm', productId: 'pm', productName: 'Mật ong', variationName: '500ml', unitPrice: 200_000, quantity: 1, total: 200_000, fulfiller: SHOP_A };
  const MIXED = { items: [SHOP_ITEM, TUBU_ITEM], subtotal: 300_000, discount: 0, freeship: false, couponCode: 'GIAM30' };
  const ONLY_SHOP = { items: [SHOP_ITEM], subtotal: 200_000, discount: 0, freeship: false, couponCode: null };

  function buildSplit(over: Parameters<typeof build>[0] = {}) {
    const b = build({
      cartData: MIXED,
      validateAndCompute: jest.fn().mockResolvedValue({ discount: 30_000, freeship: false }),
      ...over,
    });
    b.orderCreate.mockImplementation((args: any) => Promise.resolve({ id: `id-${args.data.code}`, ...args.data }));
    (b.pricing.calcShippingFee as jest.Mock).mockResolvedValue(20_000);
    return b;
  }

  describe('gói quà + thiệp (W139) trong đơn tách', () => {
    const giftConfig = { get: jest.fn(async (k: string, fb?: unknown) => (k === 'checkout.gift_wrap_enabled' ? true : fb)) };

    it('chỉ đơn Tubu mang dòng gói quà; đơn của gian hàng đối tác chỉ có ghi chú thường của khách', async () => {
      const { svc, orderCreate } = buildSplit({ systemConfig: giftConfig });
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', note: 'Gọi trước', giftWrap: { message: 'Chúc Tết' } } as never, 'idem-key-idem-g1');
      const [tubu, shop] = orderCreate.mock.calls.map((c) => c[0].data);
      expect(tubu.note).toBe('[Gói quà] Thiệp: Chúc Tết\nGọi trước');
      expect(shop.note).toBe('Gọi trước');
    });

    it('giỏ toàn hàng đối tác mà vẫn xin gói quà → 400, không tạo đơn', async () => {
      const { svc, orderCreate } = buildSplit({ systemConfig: giftConfig, cartData: ONLY_SHOP });
      await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', giftWrap: {} } as never, 'idem-key-idem-g2')).rejects.toThrow('Gói quà chưa dùng được cho món của đối tác');
      expect(orderCreate).not.toHaveBeenCalled();
    });
  });

  it('hàng Tubu + hàng đối tác → 2 đơn: Tubu trước, cùng checkoutGroup, phí giao từng kiện, giảm giá chia theo tỉ lệ', async () => {
    const { svc, orderCreate, coupons } = buildSplit();
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never, 'idem-key-1');
    expect(orderCreate).toHaveBeenCalledTimes(2);
    const [tubu, shop] = orderCreate.mock.calls.map((c) => c[0].data);
    expect(tubu.fulfiller).toBe('TUBU');
    expect(tubu.fulfillerStorefrontId).toBeNull();
    expect(tubu.merchantCommissionPct).toBeNull();
    expect(shop.fulfiller).toBe('MERCHANT');
    expect(shop.fulfillerStorefrontId).toBe('sf-a');
    expect(shop.merchantCommissionPct).toBe(0.15);
    expect(tubu.checkoutGroup).toBe(tubu.code);
    expect(shop.checkoutGroup).toBe(tubu.code);
    expect(shop.code).not.toBe(tubu.code);
    expect(tubu.items.create.map((i: { variationId: string }) => i.variationId)).toEqual(['v1']);
    expect(shop.items.create.map((i: { variationId: string }) => i.variationId)).toEqual(['vm']);
    expect(tubu.shippingFee).toBe(20_000);
    expect(shop.shippingFee).toBe(30_000);
    // Mã giảm 30.000đ trên 300.000đ hàng: 1/3 vào kiện Tubu, 2/3 vào kiện shop; tổng hai đơn đúng từng đồng.
    expect(tubu.discount).toBe(10_000);
    expect(shop.discount).toBe(20_000);
    expect(tubu.total + shop.total).toBe(300_000 - 30_000 + 20_000 + 30_000);
    expect(tubu.idempotencyKey).toBe('idem-key-1');
    expect(shop.idempotencyKey).toBeNull();
    expect(tubu.couponCode).toBe('GIAM30');
    expect(shop.couponCode).toBeNull();
    expect(coupons.redeem).toHaveBeenCalledTimes(1);
    expect((coupons.redeem as jest.Mock).mock.calls[0][2]).toBe(`id-${tubu.code}`);
  });

  it('KEY SHARE gian hàng đối tác sau khi giữ kho, trước khi chèn đơn; cờ đã tắt dưới khoá → 409, không tạo đơn', async () => {
    const { svc, prisma, orderCreate } = buildSplit();
    const queryRaw = prisma.$queryRaw as unknown as jest.Mock;
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    const lockIdx = queryRaw.mock.calls.findIndex((c) => (c[0] as string[]).join('?').includes('"storefronts"'));
    expect((queryRaw.mock.calls[lockIdx]![0] as string[]).join('?')).toMatch(/FOR KEY SHARE/);
    expect((queryRaw.mock.calls[lockIdx]![1] as { values: unknown[] }).values).toEqual(['sf-a']);
    const lockAt = queryRaw.mock.invocationCallOrder[lockIdx]!;
    expect(lockAt).toBeGreaterThan(Math.max(...(prisma.$executeRaw as unknown as jest.Mock).mock.invocationCallOrder));
    expect(lockAt).toBeLessThan(orderCreate.mock.invocationCallOrder[0]!);

    const off = buildSplit();
    (off.prisma.$queryRaw as unknown as jest.Mock).mockImplementation(async (strings: TemplateStringsArray) =>
      strings.join('?').includes('"storefronts"') ? [{ type: 'CTV', isPartner: false }] : [{ id: 'u1' }],
    );
    const err = await off.svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).message).toBe('Nhà cung cấp vừa thay đổi, bạn đặt lại nhé.');
    expect(off.orderCreate).not.toHaveBeenCalled();
  });

  it('chỉ đơn Tubu đi Pancake; đơn đối tác báo chủ gian hàng MERCHANT_ORDER_NEW', async () => {
    const { svc, pancake, notifications } = buildSplit();
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect(pancake.enqueuePush).toHaveBeenCalledTimes(1);
    const notify = notifications.notify as jest.Mock;
    expect(notify).toHaveBeenCalledWith('u-a', 'MERCHANT_ORDER_NEW', expect.objectContaining({ total: expect.any(String) }));
    expect(notify.mock.calls.filter((c) => c[1] === 'ORDER_CONFIRMED')).toHaveLength(2);
  });

  it('đổi chủ gian hàng giữa lúc tính giá và lúc ghi đơn: báo CHỦ HIỆN TẠI đọc lại sau khi ghi, không báo chủ cũ lúc tính giá', async () => {
    const { svc, prisma, notifications } = buildSplit();
    (prisma.storefront as unknown as { findUnique: jest.Mock }).findUnique = jest.fn().mockResolvedValue({ ownerUserId: 'u-new' });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    const notify = notifications.notify as jest.Mock;
    expect(notify).toHaveBeenCalledWith('u-new', 'MERCHANT_ORDER_NEW', expect.objectContaining({ total: expect.any(String) }));
    expect(notify.mock.calls.filter((c) => c[1] === 'MERCHANT_ORDER_NEW' && c[0] === 'u-a')).toHaveLength(0);
  });

  it('gian hàng bị mất chủ giữa chừng (ownerUserId null) hoặc đọc chủ lỗi: không báo ai thừa; đọc lỗi thì dùng chủ lúc tính giá', async () => {
    const none = buildSplit();
    (none.prisma.storefront as unknown as { findUnique: jest.Mock }).findUnique = jest.fn().mockResolvedValue({ ownerUserId: null });
    await none.svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect((none.notifications.notify as jest.Mock).mock.calls.filter((c) => c[1] === 'MERCHANT_ORDER_NEW')).toHaveLength(0);
    const down = buildSplit();
    (down.prisma.storefront as unknown as { findUnique: jest.Mock }).findUnique = jest.fn().mockRejectedValue(new Error('db'));
    await down.svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect(down.notifications.notify as jest.Mock).toHaveBeenCalledWith('u-a', 'MERCHANT_ORDER_NEW', expect.anything());
  });

  it('chuyển khoản/ZaloPay bị chặn khi có hàng đối tác tự giao → PAYMENT_METHOD_NOT_ALLOWED, không tạo đơn', async () => {
    const { svc, orderCreate } = buildSplit();
    const err = await svc
      .placeOrder('u1', { addressId: 'addr1', paymentMethod: 'BANK_TRANSFER' } as never)
      .catch((e: BadRequestException) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).getResponse()).toEqual(expect.objectContaining({ code: 'PAYMENT_METHOD_NOT_ALLOWED' }));
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('quote trả từng kiện và lý do chặn phương thức để FE khoá nút', async () => {
    const { svc } = buildSplit();
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.shipments.map((s) => [s.fulfiller.kind, s.itemIds, s.shippingFee])).toEqual([
      ['TUBU', ['i1'], 20_000],
      ['MERCHANT', ['i2'], 30_000],
    ]);
    expect(Object.keys(q.blockedPaymentMethods).sort()).toEqual(['BANK_TRANSFER', 'ZALOPAY']);
    expect(q.total).toBe(q.shipments.reduce((s, x) => s + x.total, 0));
  });

  it('giỏ chỉ hàng Tubu: một đơn, không checkoutGroup, không chặn phương thức nào', async () => {
    const { svc } = build();
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.shipments).toHaveLength(1);
    expect(q.blockedPaymentMethods).toEqual({});
  });

  describe('R4-CHECKOUT-2: hạn mức COD theo từng đơn sau khi tách; báo giá là nguồn duy nhất của lựa chọn bị khoá', () => {
    const big = (item: Record<string, unknown>, unitPrice: number, quantity: number) => ({ ...item, unitPrice, quantity, total: unitPrice * quantity });
    // 2.600.000đ hàng Tubu + 3.000.000đ hàng đối tác = 5.600.000đ; mỗi đơn đều dưới 5.000.000đ.
    const MIXED_BIG = {
      items: [big(TUBU_ITEM, 260_000, 10), big(SHOP_ITEM, 150_000, 20)],
      subtotal: 5_600_000, discount: 0, freeship: false, couponCode: null,
    };
    // Phần đối tác 5.200.000đ: riêng đơn đó vượt mức.
    const SHOP_OVER = {
      items: [big(TUBU_ITEM, 100_000, 1), big(SHOP_ITEM, 260_000, 20)],
      subtotal: 5_300_000, discount: 0, freeship: false, couponCode: null,
    };

    it('giỏ tổng 5.600.000đ, từng đơn dưới mức → báo giá không khoá COD, đặt COD tạo đủ hai đơn', async () => {
      const { svc, orderCreate } = buildSplit({ cartData: MIXED_BIG, walletBalance: 0 });
      const q = await svc.quote('u1', { addressId: 'addr1' } as never);
      expect(q.total).toBeGreaterThan(5_000_000);
      expect(q.blockedPaymentMethods.COD).toBeUndefined();
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', expectedTotal: q.total } as never);
      expect(orderCreate).toHaveBeenCalledTimes(2);
      expect(orderCreate.mock.calls.map((c) => c[0].data.paymentMethod)).toEqual(['COD', 'COD']);
    });

    it('một đơn con vượt mức → báo giá khoá COD kèm lý do; đặt COD bị từ chối đúng câu đó, mã PAYMENT_METHOD_NOT_ALLOWED', async () => {
      const { svc, orderCreate } = buildSplit({ cartData: SHOP_OVER });
      const q = await svc.quote('u1', { addressId: 'addr1' } as never);
      expect(Object.keys(q.blockedPaymentMethods).sort()).toEqual(['BANK_TRANSFER', 'COD', 'ZALOPAY']);
      expect(q.blockedPaymentMethods.COD).toContain('đơn do Shop A giao là 5.230.000đ');
      const err = await svc
        .placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', expectedTotal: q.total } as never)
        .catch((e: BadRequestException) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect((err as BadRequestException).getResponse()).toEqual(
        expect.objectContaining({ code: 'PAYMENT_METHOD_NOT_ALLOWED', message: q.blockedPaymentMethods.COD }),
      );
      expect(orderCreate).not.toHaveBeenCalled();
    });

    it('mọi phương thức khoá trong báo giá đều bị đặt hàng từ chối, phương thức không khoá thì đặt được', async () => {
      for (const cartData of [MIXED_BIG, SHOP_OVER, ONLY_SHOP]) {
        const { svc } = buildSplit({ cartData, walletBalance: 100_000_000 });
        const q = await svc.quote('u1', { addressId: 'addr1' } as never);
        for (const method of ['COD', 'BANK_TRANSFER', 'ZALOPAY', 'WALLET']) {
          const res = await svc
            .placeOrder('u1', { addressId: 'addr1', paymentMethod: method, expectedTotal: q.total } as never)
            .then(() => null, (e: BadRequestException) => (e.getResponse() as { message: string }).message);
          expect([method, res]).toEqual([method, q.blockedPaymentMethods[method] ?? null]);
        }
      }
    });
  });

  it('phí giao theo cấu hình của shop; miễn phí khi đạt ngưỡng của shop; mã freeship Tubu không miễn phí giao của đối tác', async () => {
    const { svc, orderCreate } = buildSplit({
      cartData: ONLY_SHOP,
      validateAndCompute: jest.fn().mockResolvedValue({ discount: 0, freeship: true }),
      merchantStores: [{ id: 'sf-a', shippingFee: 25_000, freeShipFrom: null, commissionPct: 0.1 }],
    });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect(orderCreate.mock.calls[0][0].data.shippingFee).toBe(25_000);
    expect(orderCreate.mock.calls[0][0].data.merchantCommissionPct).toBe(0.1);
    expect(orderCreate.mock.calls[0][0].data.checkoutGroup).toBeNull();

    const b2 = buildSplit({
      cartData: ONLY_SHOP,
      merchantStores: [{ id: 'sf-a', shippingFee: 25_000, freeShipFrom: 150_000, commissionPct: null }],
    });
    await b2.svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect(b2.orderCreate.mock.calls[0][0].data.shippingFee).toBe(0);
  });

  it('mã freeship trên giỏ chỉ có hàng gian hàng tự giao → không miễn được gì: không tính là đã áp, không tiêu lượt, báo rõ', async () => {
    const { svc, orderCreate, coupons } = buildSplit({
      cartData: { ...ONLY_SHOP, couponCode: 'FREESHIP' },
      validateAndCompute: jest.fn().mockResolvedValue({ discount: 0, freeship: true }),
    });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.couponApplied).toBe(false);
    expect(q.couponNotice).toMatch(/^Mã chưa được áp dụng cho đơn này/);
    expect(q.couponNotice).toContain('Tubu Tree giao');
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect(coupons.redeem).not.toHaveBeenCalled();
    expect(orderCreate.mock.calls[0][0].data.couponCode).toBeNull();
  });

  it('mã freeship khi kiện Tubu đã được miễn phí giao (đạt ngưỡng) → không tiêu lượt', async () => {
    const { svc, coupons, pricing } = buildSplit({
      cartData: { ...MIXED, couponCode: 'FREESHIP' },
      validateAndCompute: jest.fn().mockResolvedValue({ discount: 0, freeship: true }),
    });
    (pricing.calcShippingFee as jest.Mock).mockResolvedValue(0);
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.couponApplied).toBe(false);
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect(coupons.redeem).not.toHaveBeenCalled();
  });

  it('mã freeship khi kiện Tubu có phí giao → miễn phí giao kiện Tubu, tính là đã áp, phí gian hàng giữ nguyên', async () => {
    const { svc, orderCreate, coupons } = buildSplit({
      cartData: { ...MIXED, couponCode: 'FREESHIP' },
      validateAndCompute: jest.fn().mockResolvedValue({ discount: 0, freeship: true }),
    });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.couponApplied).toBe(true);
    expect(q.couponNotice).toBeNull();
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    const [tubu, shop] = orderCreate.mock.calls.map((c) => c[0].data);
    expect(tubu.shippingFee).toBe(0);
    expect(shop.shippingFee).toBe(30_000);
    expect(tubu.couponCode).toBe('FREESHIP');
    expect(coupons.redeem).toHaveBeenCalledTimes(1);
  });

  it('thu kèm rác mà đơn không có hàng Tubu → 400, không khoá yêu cầu, không tạo đơn', async () => {
    const { svc, orderCreate } = buildSplit({ cartData: ONLY_SHOP });
    await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', wasteRequestId: 'r1' } as never)).rejects.toThrow(
      new BadRequestException('Thu kèm đồ tái chế chỉ đi cùng hàng do Tubu Tree giao. Bạn tắt công tắc thu kèm đồ tái chế hoặc thêm hàng Tubu Tree vào đơn nhé.'),
    );
    expect(lockPickupMock).not.toHaveBeenCalled();
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('thu kèm rác chỉ gắn vào đơn Tubu của lần đặt bị tách (cờ, ghi chú, orderId của yêu cầu)', async () => {
    const { svc, orderCreate, gomdon, pancake } = buildSplit();
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', wasteRequestId: 'r1' } as never);
    const [tubu, shop] = orderCreate.mock.calls.map((c) => c[0].data);
    expect(tubu.hasRecyclingPickup).toBe(true);
    expect(tubu.recyclingNote).toBe('Thu kèm rác TR-ABC23: Vỏ hộp sữa: 12 vỏ');
    expect(shop.hasRecyclingPickup).toBe(false);
    expect(shop.recyclingNote).toBeNull();
    expect(attachMock).toHaveBeenCalledTimes(1);
    expect(attachMock.mock.calls[0]![3]).toBe(`id-${tubu.code}`);
    expect(gomdon.enqueuePush).toHaveBeenCalledTimes(1);
    expect(pancake.enqueuePush).not.toHaveBeenCalled();
  });

  it('dòng không có đường giao (hàng Tubu thiếu mã Pancake) → 400 nêu tên sản phẩm, không tạo đơn', async () => {
    const lost = { ...TUBU_ITEM, fulfiller: { kind: 'UNAVAILABLE', storefrontId: null, name: '', ownerUserId: null } };
    const { svc, orderCreate } = buildSplit({ cartData: { ...MIXED, items: [lost] } });
    await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never)).rejects.toThrow(
      'Nước rửa chén',
    );
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('WALLET: trừ ví riêng từng đơn, tổng trừ = tổng hai đơn', async () => {
    const { svc, orderCreate } = buildSplit({ walletBalance: 10_000_000 });
    ledger.mockClear();
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'WALLET' } as never);
    const totals = orderCreate.mock.calls.map((c) => c[0].data.total as number);
    expect(ledger).toHaveBeenCalledTimes(2);
    expect(ledger.mock.calls.map((c) => -(c[1] as { delta: number }).delta)).toEqual(totals);
  });
});

// R3-MERCHANT-1: phản hồi đặt hàng và báo giá cho khách không kèm phí sàn đối tác, khoá nội bộ hay ID chủ gian hàng.
describe('CheckoutService — không lộ trường nội bộ cho khách (R3-MERCHANT-1)', () => {
  const SHOP_A = { kind: 'MERCHANT', storefrontId: 'sf-a', name: 'Shop A', ownerUserId: 'u-a' };
  const SHOP_ITEM = { id: 'i2', variationId: 'vm', productId: 'pm', productName: 'Xà phòng', variationName: '100g', unitPrice: 50_000, quantity: 1, total: 50_000, fulfiller: SHOP_A };
  const ONLY_SHOP = { items: [SHOP_ITEM], subtotal: 50_000, discount: 0, freeship: false, couponCode: null };
  const RAW_ORDER = {
    id: 'o1',
    code: 'TT1',
    total: 80_000,
    status: 'PENDING_PAYMENT',
    checkoutGroup: null,
    userId: 'u1',
    items: [{ id: 'oi1', variationId: 'vm' }],
    merchantCommissionPct: 0.15,
    commission: 0,
    endCustomerKey: '0912345678',
    idempotencyKey: 'idem-key-1',
    pancakeOrderId: 'pk-1',
    pancakePushStatus: 'SYNCED',
    pancakeSyncError: 'lỗi',
    pancakePushAttempts: 2,
    gomdonAttempt: 1,
    reviewInvitedAt: null,
    gomdonStatusAt: null,
    autoCancelBlockedAt: null,
    recipientSearch: 'khach it 1 duong it',
  };
  const HIDDEN = [
    'merchantCommissionPct', 'commission', 'endCustomerKey', 'idempotencyKey', 'pancakeOrderId', 'pancakePushStatus',
    'pancakeSyncError', 'pancakePushAttempts', 'gomdonAttempt', 'reviewInvitedAt', 'gomdonStatusAt', 'autoCancelBlockedAt',
    'recipientSearch',
  ];

  it('placeOrder trả đơn đã lọc cột nội bộ, vẫn giữ mã đơn và tổng tiền', async () => {
    const { svc, prisma } = build({ cartData: ONLY_SHOP });
    (prisma.order.findUniqueOrThrow as jest.Mock).mockResolvedValue({ ...RAW_ORDER });
    const res = (await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never)) as unknown as Record<string, unknown>;
    expect(res).toMatchObject({ code: 'TT1', total: 80_000 });
    for (const key of HIDDEN) expect(res).not.toHaveProperty(key);
  });

  it('lần đặt bị tách theo nơi giao: đơn trả về cũng đã lọc, kèm splitOrders', async () => {
    const { svc, prisma } = build({ cartData: ONLY_SHOP });
    (prisma.order.findUniqueOrThrow as jest.Mock).mockResolvedValue({ ...RAW_ORDER, checkoutGroup: 'TT1' });
    (prisma.order as unknown as { findMany: jest.Mock }).findMany = jest.fn().mockResolvedValue([]);
    const res = (await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never)) as unknown as Record<string, unknown>;
    expect(res).toHaveProperty('splitOrders');
    for (const key of HIDDEN) expect(res).not.toHaveProperty(key);
  });

  it('báo giá: items[].fulfiller không kèm ownerUserId của chủ gian hàng', async () => {
    const { svc } = build({ cartData: ONLY_SHOP });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.items[0]!.fulfiller).toEqual({ kind: 'MERCHANT', storefrontId: 'sf-a', name: 'Shop A' });
    expect(JSON.stringify(q)).not.toContain('u-a');
  });
});

describe('CheckoutService — freeship đơn đầu (D2-08)', () => {
  const SMALL = {
    items: [{ id: 'l1', variationId: 'v1', productId: 'p1', productName: 'P', variationName: 'V', unitPrice: 100000, quantity: 1, total: 100000 }],
    subtotal: 100000, discount: 0, freeship: false, couponCode: null,
  };
  const BASE_CONFIG: Record<string, unknown> = { 'shipping.free_threshold': 200000, 'shipping.flat_fee_below_threshold': 19000 };
  const config = (extra: Record<string, unknown> = {}) => {
    const values = { ...BASE_CONFIG, ...extra };
    return { get: jest.fn().mockImplementation(async (k: string, fb?: unknown) => (k in values ? values[k] : fb)) };
  };
  // Mặc định hệ thống nay BẬT từ 199k; các ca dưới dùng đơn 100k nên ghim ngưỡng 0 để kiểm cơ chế, ngưỡng mặc định có ca riêng.
  const ON = { 'shipping.first_order_free_enabled': true, 'shipping.first_order_free_min_subtotal': 0 };
  const OFF = { 'shipping.first_order_free_enabled': false };

  function setup(
    opts: {
      config?: { get: jest.Mock };
      user?: unknown;
      priorOrders?: Array<unknown>;
      cartData?: unknown;
      validateAndCompute?: jest.Mock;
      merchantStores?: Array<{ id: string; shippingFee: number | null; freeShipFrom: number | null; commissionPct: number | null }>;
    } = {},
  ) {
    const systemConfig = opts.config ?? config();
    const b = build({
      merchantStores: opts.merchantStores,
      cartData: opts.cartData ?? SMALL,
      pricing: new PricingService(systemConfig as never),
      systemConfig,
      validateAndCompute: opts.validateAndCompute,
    });
    const user = opts.user === undefined ? { phone: '0912345678', zaloId: 'z1' } : opts.user;
    (b.prisma.user.findUnique as jest.Mock).mockImplementation(async (args: { select?: Record<string, boolean> }) =>
      args?.select?.zaloId && args.select.phone ? user : null,
    );
    // Lần đọc "đã có đơn chưa" theo thứ tự gọi: báo giá, compute lúc đặt, rồi lần kiểm trong tx.
    const queue = [...(opts.priorOrders ?? [])];
    const findFirst = jest.fn().mockImplementation(async () => (queue.length ? queue.shift() : null));
    (b.prisma as unknown as { order: Record<string, unknown> }).order.findFirst = findFirst;
    return { ...b, findFirst, systemConfig };
  }
  const firstOrderLocks = (executeRaw: jest.Mock) =>
    executeRaw.mock.calls.filter((c) => (c[0] as TemplateStringsArray).join('?').includes('pg_advisory_xact_lock') && c[1] === 'first-order');

  it('mặc định BẬT từ 199k: đơn đầu 100k chưa đạt ngưỡng mặc định → phí giao như cũ, không miễn', async () => {
    const { svc } = setup();
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.shippingFee).toBe(19000);
    expect(q.firstOrderShipWaived).toBe(0);
  });

  it('TẮT tường minh: phí giao như cũ (19k), không đọc đơn cũ, không khoá', async () => {
    const { svc, orderCreate, findFirst, executeRaw } = setup({ config: config(OFF) });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.shippingFee).toBe(19000);
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect(orderCreate.mock.calls[0][0].data.shippingFee).toBe(19000);
    expect(findFirst).not.toHaveBeenCalled();
    expect(firstOrderLocks(executeRaw)).toHaveLength(0);
  });

  it('bật + khách thật chưa có đơn: phí giao 0 ở báo giá và lúc đặt; trong tx khoá first-order rồi kiểm lại (bỏ qua chính đơn đang tạo)', async () => {
    const { svc, orderCreate, findFirst, executeRaw } = setup({ config: config(ON) });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.shippingFee).toBe(0);
    expect(q.total).toBe(100000);
    expect(q.firstOrderShipWaived).toBe(19000);
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', expectedTotal: 100000 } as never);
    expect(orderCreate.mock.calls[0][0].data.shippingFee).toBe(0);
    expect(orderCreate.mock.calls[0][0].data.total).toBe(100000);
    expect(firstOrderLocks(executeRaw)).toHaveLength(1);
    expect(findFirst.mock.calls.at(-1)![0].where).toMatchObject({ userId: 'u1', status: { not: 'CANCELLED' }, id: { notIn: ['o1'] } });
  });

  it('bật nhưng đã có đơn trước → phí giao như cũ', async () => {
    const { svc } = setup({ config: config(ON), priorOrders: [{ id: 'o0' }, { id: 'o0' }] });
    expect((await svc.quote('u1', { addressId: 'addr1' } as never)).shippingFee).toBe(19000);
  });

  it('bật nhưng khách vãng lai (chưa xác thực) → phí giao như cũ', async () => {
    const { svc } = setup({ config: config(ON), user: { phone: null, zaloId: 'guest_dev1' } });
    expect((await svc.quote('u1', { addressId: 'addr1' } as never)).shippingFee).toBe(19000);
  });

  it('bật với ngưỡng 150k, đơn đầu 100k → chưa đạt ngưỡng, phí giao như cũ', async () => {
    const { svc } = setup({ config: config({ ...ON, 'shipping.first_order_free_min_subtotal': 150000 }) });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.shippingFee).toBe(19000);
    expect(q.firstOrderShipWaived).toBe(0);
  });

  it('mã freeship trên đơn đầu đã miễn phí giao → mã không miễn thêm gì: không tính là đã áp, không tiêu lượt', async () => {
    const { svc, coupons } = setup({
      config: config(ON),
      cartData: { ...SMALL, couponCode: 'FREESHIP' },
      validateAndCompute: jest.fn().mockResolvedValue({ discount: 0, freeship: true }),
    });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.shippingFee).toBe(0);
    expect(q.couponApplied).toBe(false);
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect(coupons.redeem).not.toHaveBeenCalled();
  });

  const FIRST_ORDER_FREESHIP_REASON = 'Đơn đầu đã được miễn phí giao, mã miễn phí giao hàng được giữ cho đơn sau.';

  it('mã freeship trên đơn đầu đã miễn phí giao → lời báo nói đúng lý do là đơn đầu, không nói "không có phí giao" (U1-B03)', async () => {
    const { svc } = setup({
      config: config(ON),
      cartData: { ...SMALL, couponCode: 'FREESHIP' },
      validateAndCompute: jest.fn().mockResolvedValue({ discount: 0, freeship: true }),
    });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.couponApplied).toBe(false);
    expect(q.couponNotice).toBe(`Mã chưa được áp dụng cho đơn này: ${FIRST_ORDER_FREESHIP_REASON}`);
  });

  it('xem trước mã ở trang giỏ (chưa có địa chỉ): FREESHIP trên đơn đầu đã miễn phí giao → không dùng được, kèm lý do đơn đầu; mã giảm tiền vẫn dùng được', async () => {
    const { svc, coupons, loyalty } = setup({ config: config(ON) });
    (loyalty as unknown as { getAvailableCoupons: jest.Mock }).getAvailableCoupons = jest.fn().mockResolvedValue([{ code: 'FREESHIP' }, { code: 'GIAM10' }]);
    (coupons as unknown as { previewMany: jest.Mock }).previewMany = jest.fn().mockResolvedValue(
      new Map([
        ['FREESHIP', { discount: 0, freeship: true }],
        ['GIAM10', { discount: 10000, freeship: false }],
      ]),
    );
    const res = await svc.couponPreviews('u1', {} as never);
    expect(res.coupons).toEqual([
      { code: 'FREESHIP', eligible: false, reason: FIRST_ORDER_FREESHIP_REASON, discount: 0 },
      { code: 'GIAM10', eligible: true, discount: 10000 },
    ]);
  });

  it('W28 xem trước mã: mã thiếu đơn tối thiểu kèm shortfall; mã gắn sản phẩm và mã lỗi khác không có shortfall', async () => {
    const { svc, coupons, loyalty } = setup({ config: config(OFF) });
    (loyalty as unknown as { getAvailableCoupons: jest.Mock }).getAvailableCoupons = jest
      .fn()
      .mockResolvedValue([{ code: 'MIN300' }, { code: 'SCOPED' }, { code: 'HETLUOT' }, { code: 'GIAM10' }]);
    (coupons as unknown as { previewMany: jest.Mock }).previewMany = jest.fn().mockResolvedValue(
      new Map<string, unknown>([
        ['MIN300', new CouponMinOrderError(300000, 210000)],
        ['SCOPED', new CouponMinOrderError(300000, 210000, true)],
        ['HETLUOT', new BadRequestException('Bạn đã dùng hết lượt cho mã này.')],
        ['GIAM10', { discount: 10000, freeship: false }],
      ]),
    );
    const res = await svc.couponPreviews('u1', {} as never);
    expect(res.coupons).toEqual([
      { code: 'MIN300', eligible: false, reason: 'Đơn tối thiểu 300.000đ để dùng mã này.', discount: 0, shortfall: 90000 },
      { code: 'SCOPED', eligible: false, reason: 'Đơn tối thiểu 300.000đ để dùng mã này.', discount: 0 },
      { code: 'HETLUOT', eligible: false, reason: 'Bạn đã dùng hết lượt cho mã này.', discount: 0 },
      { code: 'GIAM10', eligible: true, discount: 10000 },
    ]);
  });

  it('xem trước mã ở trang giỏ: khách không còn freeship đơn đầu → FREESHIP vẫn dùng được như cũ', async () => {
    const { svc, coupons, loyalty } = setup({ config: config(OFF) });
    (loyalty as unknown as { getAvailableCoupons: jest.Mock }).getAvailableCoupons = jest.fn().mockResolvedValue([{ code: 'FREESHIP' }]);
    (coupons as unknown as { previewMany: jest.Mock }).previewMany = jest.fn().mockResolvedValue(new Map([['FREESHIP', { discount: 0, freeship: true }]]));
    const res = await svc.couponPreviews('u1', {} as never);
    expect(res.coupons).toEqual([{ code: 'FREESHIP', eligible: true, discount: 0 }]);
  });

  describe('mã freeship trên đơn có phí giao đã bằng 0 vì đạt ngưỡng miễn phí giao thường (U1-B03 sau Q12)', () => {
    const BIG = {
      items: [{ id: 'l1', variationId: 'v1', productId: 'p1', productName: 'P', variationName: 'V', unitPrice: 250000, quantity: 1, total: 250000 }],
      subtotal: 250000, discount: 0, freeship: false, couponCode: null,
    };
    const THRESHOLD_REASON = 'Đơn từ 199.000đ đã được miễn phí giao, mã miễn phí giao hàng được giữ cho đơn sau.';
    const GENERIC_REASON = 'Đơn này đã được miễn phí giao, mã miễn phí giao hàng được giữ cho đơn sau.';
    // Cấu hình sau Q12: ngưỡng miễn phí giao thường và ngưỡng đơn đầu cùng 199.000đ, nên đơn đầu 250k được miễn vì ĐẠT NGƯỠNG.
    const Q12 = { 'shipping.free_threshold': 199000, 'shipping.first_order_free_enabled': true, 'shipping.first_order_free_min_subtotal': 199000 };
    const previewOf = (svc: CheckoutService, coupons: unknown, loyalty: unknown) => {
      (loyalty as { getAvailableCoupons: jest.Mock }).getAvailableCoupons = jest.fn().mockResolvedValue([{ code: 'FREESHIP' }, { code: 'GIAM10' }]);
      (coupons as { previewMany: jest.Mock }).previewMany = jest.fn().mockResolvedValue(
        new Map([
          ['FREESHIP', { discount: 0, freeship: true }],
          ['GIAM10', { discount: 10000, freeship: false }],
        ]),
      );
      return svc;
    };

    it.each([
      ['đơn đầu đạt ngưỡng (cấu hình Q12)', Q12],
      ['khách đã có đơn, chỉ đạt ngưỡng thường', { ...Q12, 'shipping.first_order_free_enabled': false }],
    ])('báo giá: %s → lời báo nói đạt ngưỡng, không nói "không có phí giao"', async (_n, extra) => {
      const { svc, coupons } = setup({
        config: config(extra),
        cartData: { ...BIG, couponCode: 'FREESHIP' },
        validateAndCompute: jest.fn().mockResolvedValue({ discount: 0, freeship: true }),
      });
      const q = await svc.quote('u1', { addressId: 'addr1' } as never);
      expect(q.shippingFee).toBe(0);
      expect(q.couponApplied).toBe(false);
      expect(q.couponNotice).toBe(`Mã chưa được áp dụng cho đơn này: ${THRESHOLD_REASON}`);
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
      expect(coupons.redeem).not.toHaveBeenCalled();
    });

    it.each([
      ['chưa có địa chỉ (trang giỏ)', {}],
      ['đã có địa chỉ', { addressId: 'addr1' }],
    ])('xem trước mã, %s: FREESHIP không dùng được, kèm lý do đạt ngưỡng, cùng câu với báo giá; mã giảm tiền vẫn dùng được', async (_n, dto) => {
      const { svc, coupons, loyalty } = setup({ config: config(Q12), cartData: BIG });
      const res = await previewOf(svc, coupons, loyalty).couponPreviews('u1', dto as never);
      expect(res.coupons).toEqual([
        { code: 'FREESHIP', eligible: false, reason: THRESHOLD_REASON, discount: 0, ...('addressId' in dto ? { freeshipSaving: 0 } : {}) },
        { code: 'GIAM10', eligible: true, discount: 10000 },
      ]);
    });

    it('số ngưỡng lấy từ cấu hình đang dùng, không cứng 199.000đ', async () => {
      const { svc, coupons, loyalty } = setup({
        config: config({ ...Q12, 'shipping.free_threshold': 150000, 'shipping.first_order_free_enabled': false }),
        cartData: BIG,
      });
      const res = await previewOf(svc, coupons, loyalty).couponPreviews('u1', {} as never);
      expect(res.coupons[0]).toMatchObject({ code: 'FREESHIP', eligible: false, reason: 'Đơn từ 150.000đ đã được miễn phí giao, mã miễn phí giao hàng được giữ cho đơn sau.' });
    });

    it('hạng được freeship toàn shop (ngưỡng 0đ): câu chung "đơn đã được miễn phí giao", không in "từ 0đ"', async () => {
      const { svc, coupons, loyalty, prisma } = setup({
        config: config({ ...Q12, 'shipping.first_order_free_enabled': false, 'shipping.tier_freeship_overrides': { DAI_THU: 0 } }),
        cartData: SMALL,
      });
      (prisma.user.findUniqueOrThrow as jest.Mock).mockResolvedValue({
        id: 'u1', walletBalance: 1000, pointsBalance: 1000, pointsConvertedBalance: 0, pointsMarketplaceBalance: 0, tierId: 'DAI_THU',
      });
      const res = await previewOf(svc, coupons, loyalty).couponPreviews('u1', {} as never);
      expect(res.coupons[0]).toMatchObject({ code: 'FREESHIP', eligible: false, reason: GENERIC_REASON });
    });

    it('phí giao dưới ngưỡng cấu hình bằng 0đ (chiến dịch freeship) mà đơn chưa đạt ngưỡng: không nói "đơn từ 199.000đ", dùng câu chung', async () => {
      const { svc, coupons, loyalty } = setup({
        config: config({ ...Q12, 'shipping.first_order_free_enabled': false, 'shipping.flat_fee_below_threshold': 0 }),
        cartData: SMALL,
      });
      const res = await previewOf(svc, coupons, loyalty).couponPreviews('u1', {} as never);
      expect(res.coupons[0]).toMatchObject({ code: 'FREESHIP', eligible: false, reason: GENERIC_REASON });
    });

    it('báo giá, giỏ có hàng giờ vàng đạt ngưỡng: câu lý do freeship không kèm ngoặc "hàng giờ vàng không được tính", giống câu ở giỏ', async () => {
      const flashCart = {
        items: [
          { id: 'l1', variationId: 'v1', productId: 'p1', productName: 'F', variationName: 'VF', unitPrice: 119000, quantity: 2, total: 238000, isFlash: true, flashSaleItemId: 'fi1', flashEndAt: new Date(), soldPct: 10 },
        ],
        subtotal: 238000, discount: 0, freeship: false, couponCode: 'FREESHIP',
      };
      const { svc } = setup({
        config: config({ ...Q12, 'shipping.first_order_free_enabled': false }),
        cartData: flashCart,
        validateAndCompute: jest.fn().mockResolvedValue({ discount: 0, freeship: true }),
      });
      const q = await svc.quote('u1', { addressId: 'addr1' } as never);
      expect(q.couponApplied).toBe(false);
      expect(q.couponNotice).toBe(`Mã chưa được áp dụng cho đơn này: ${THRESHOLD_REASON}`);
    });

    describe('đơn hỗn hợp: kiện Tubu đã miễn phí giao nhưng còn kiện gian hàng đối tác có phí giao', () => {
      const SHOP_A = { kind: 'MERCHANT', storefrontId: 'sf-a', name: 'Shop A', ownerUserId: 'u-a' };
      const MIXED = {
        items: [
          ...BIG.items,
          { id: 'l2', variationId: 'vm', productId: 'pm', productName: 'Xà phòng', variationName: '100g', unitPrice: 80000, quantity: 1, total: 80000, fulfiller: SHOP_A },
        ],
        subtotal: 330000, discount: 0, freeship: false, couponCode: null,
      };
      const SHOP_FEE = [{ id: 'sf-a', shippingFee: 25000, freeShipFrom: null, commissionPct: null }];
      const SHOP_FREE = [{ id: 'sf-a', shippingFee: 25000, freeShipFrom: 80000, commissionPct: null }];
      const TAIL = 'mã miễn phí giao hàng chỉ áp cho hàng Tubu Tree nên được giữ cho đơn sau.';
      const MIXED_THRESHOLD = `Phần hàng Tubu Tree giao đã được miễn phí giao (đơn từ 199.000đ), ${TAIL}`;
      const MIXED_FIRST_ORDER = `Phần hàng Tubu Tree giao đã được miễn phí giao (đơn đầu), ${TAIL}`;
      const MIXED_GENERIC = `Phần hàng Tubu Tree giao đã được miễn phí giao, ${TAIL}`;
      const NOT_FIRST_ORDER = { ...Q12, 'shipping.first_order_free_enabled': false };
      // Ngưỡng thường cao hơn giỏ Tubu nên kiện Tubu chỉ được miễn nhờ đơn đầu.
      const FIRST_ORDER_ONLY = { ...Q12, 'shipping.free_threshold': 500000 };

      it.each([
        ['đạt ngưỡng thường', NOT_FIRST_ORDER, MIXED_THRESHOLD],
        ['đơn đầu', FIRST_ORDER_ONLY, MIXED_FIRST_ORDER],
      ])('báo giá, %s: nói rõ chỉ phần hàng Tubu Tree được miễn, mã được giữ, không tiêu lượt', async (_n, extra, reason) => {
        const { svc, coupons } = setup({
          config: config(extra),
          cartData: { ...MIXED, couponCode: 'FREESHIP' },
          merchantStores: SHOP_FEE,
          validateAndCompute: jest.fn().mockResolvedValue({ discount: 0, freeship: true }),
        });
        const q = await svc.quote('u1', { addressId: 'addr1' } as never);
        expect(q.couponApplied).toBe(false);
        expect(q.couponNotice).toBe(`Mã chưa được áp dụng cho đơn này: ${reason}`);
        await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
        expect(coupons.redeem).not.toHaveBeenCalled();
      });

      it.each([
        ['đạt ngưỡng thường', NOT_FIRST_ORDER, MIXED_THRESHOLD],
        ['đơn đầu', FIRST_ORDER_ONLY, MIXED_FIRST_ORDER],
      ])('xem trước, %s: giỏ và thanh toán cùng một câu', async (_n, extra, reason) => {
        const { svc, coupons, loyalty } = setup({ config: config(extra), cartData: MIXED, merchantStores: SHOP_FEE });
        const view = previewOf(svc, coupons, loyalty);
        const cart = await view.couponPreviews('u1', {} as never);
        const checkout = await view.couponPreviews('u1', { addressId: 'addr1' } as never);
        expect(cart.coupons[0]).toMatchObject({ code: 'FREESHIP', eligible: false, reason });
        expect(checkout.coupons[0]).toMatchObject({ code: 'FREESHIP', eligible: false, reason, freeshipSaving: 0 });
      });

      it('hạng được freeship toàn shop (ngưỡng 0đ) mà còn kiện đối tác có phí: câu hỗn hợp không kèm số ngưỡng', async () => {
        const { svc, coupons, loyalty, prisma } = setup({
          config: config({ ...NOT_FIRST_ORDER, 'shipping.tier_freeship_overrides': { DAI_THU: 0 } }),
          cartData: MIXED,
          merchantStores: SHOP_FEE,
        });
        (prisma.user.findUniqueOrThrow as jest.Mock).mockResolvedValue({
          id: 'u1', walletBalance: 1000, pointsBalance: 1000, pointsConvertedBalance: 0, pointsMarketplaceBalance: 0, tierId: 'DAI_THU',
        });
        const res = await previewOf(svc, coupons, loyalty).couponPreviews('u1', {} as never);
        expect(res.coupons[0]).toMatchObject({ code: 'FREESHIP', eligible: false, reason: MIXED_GENERIC });
      });

      it('kiện đối tác cũng hết phí giao (đạt ngưỡng của shop): cả đơn không còn phí giao nên giữ câu của đơn chỉ có hàng Tubu', async () => {
        const { svc, coupons, loyalty } = setup({ config: config(NOT_FIRST_ORDER), cartData: MIXED, merchantStores: SHOP_FREE });
        const res = await previewOf(svc, coupons, loyalty).couponPreviews('u1', {} as never);
        expect(res.coupons[0]).toMatchObject({ code: 'FREESHIP', eligible: false, reason: THRESHOLD_REASON });
      });

      it('kiện Tubu chưa đạt ngưỡng + kiện đối tác: mã vẫn miễn phí giao Tubu như cũ', async () => {
        const small = { ...MIXED, items: [{ ...BIG.items[0]!, unitPrice: 60000, total: 60000 }, MIXED.items[1]!] };
        const { svc, coupons, loyalty } = setup({ config: config(NOT_FIRST_ORDER), cartData: small, merchantStores: SHOP_FEE });
        const res = await previewOf(svc, coupons, loyalty).couponPreviews('u1', { addressId: 'addr1' } as never);
        expect(res.coupons[0]).toEqual({ code: 'FREESHIP', eligible: true, discount: 0, freeshipSaving: 19000 });
      });
    });

    it('đơn chưa đạt ngưỡng: FREESHIP vẫn dùng được và miễn phí giao như cũ', async () => {
      const { svc, coupons, loyalty } = setup({ config: config({ ...Q12, 'shipping.first_order_free_enabled': false }), cartData: SMALL });
      const res = await previewOf(svc, coupons, loyalty).couponPreviews('u1', { addressId: 'addr1' } as never);
      expect(res.coupons[0]).toEqual({ code: 'FREESHIP', eligible: true, discount: 0, freeshipSaving: 19000 });
    });
  });

  it('đơn khác của khách vừa ghi xong giữa lúc tính giá và lúc ghi đơn → kiểm trong tx từ chối, không ghi lượt mã', async () => {
    // compute lúc đặt chưa thấy đơn nào (null), lần kiểm trong tx dưới khoá thấy đơn vừa ghi.
    const { svc, coupons } = setup({
      config: config(ON),
      priorOrders: [null, { id: 'o-other' }],
      cartData: { ...SMALL, couponCode: 'GIAM10' },
      validateAndCompute: jest.fn().mockResolvedValue({ discount: 10000, freeship: false }),
    });
    await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never)).rejects.toThrow(
      'Ưu đãi miễn phí giao hàng đơn đầu',
    );
    expect(coupons.redeem).not.toHaveBeenCalled();
  });
});

describe('CheckoutService.placeOrder — chạm đầu của khách trên order_placed (props)', () => {
  const placedEvent = (analytics: AnalyticsEventsService) =>
    (analytics.record as jest.Mock).mock.calls.map((c) => c[1]).find((e) => e.eventName === 'order_placed');

  it('mang nguồn và chiến dịch chạm đầu của khách đặt đơn', async () => {
    const { svc, prisma, analytics } = build();
    (prisma.user.findUniqueOrThrow as jest.Mock).mockResolvedValue({
      id: 'u1', walletBalance: 1000, pointsBalance: 1000, pointsConvertedBalance: 0, pointsMarketplaceBalance: 0, tierId: null,
      firstTouchSource: 'card-2610', firstTouchCampaign: 'hop-hang',
    });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    const e = placedEvent(analytics);
    expect(e.props).toMatchObject({ firstTouchSource: 'card-2610', firstTouchCampaign: 'hop-hang' });
    // Phong bì (entrySource/campaign) là nguồn của PHIÊN ở sự kiện client; đơn không có phiên nên không được điền vào đó.
    expect(e.entrySource).toBeUndefined();
    expect(e.campaign).toBeUndefined();
  });

  it('khách chưa có nguồn (tài khoản cũ) → null, đơn vẫn đặt được', async () => {
    const { svc, analytics } = build();
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect(placedEvent(analytics).props).toMatchObject({ firstTouchSource: null, firstTouchCampaign: null });
  });
});

describe('CheckoutService.placeOrder — nguồn chạm đầu đóng dấu lên đơn (Order.firstTouch*)', () => {
  const DAY = 24 * 3600_000;
  const GUEST_CTX = { phone: '0901234567', tokenHash: 'hash', ipHash: 'ip', codMax: 5_000_000, assertCaps: jest.fn().mockResolvedValue(undefined) };
  const place = async (b: ReturnType<typeof build>, firstTouch: unknown, guest = true) => {
    const dto = { addressId: 'addr1', paymentMethod: 'COD', ...(firstTouch === undefined ? {} : { firstTouch }) };
    await b.svc.placeOrder('u1', dto as never, undefined, 'web', guest ? (GUEST_CTX as never) : undefined);
    const { firstTouchSource: source, firstTouchCampaign: campaign, firstTouchAt: at } = b.orderCreate.mock.calls[0][0].data;
    const props = (b.analytics.record as jest.Mock).mock.calls.map((c) => c[1]).find((e) => e.eventName === 'order_placed').props;
    return { stamp: { source, campaign, at }, props };
  };

  it('đơn vãng lai có nguồn: đơn và order_placed cùng mang nguồn, chiến dịch, giờ chạm', async () => {
    const at = new Date(Date.now() - 3 * DAY).toISOString();
    const { stamp, props } = await place(build({ stockCount: 1 }), { source: 'Shopee', campaign: 'card-2612', at });
    expect(stamp).toEqual({ source: 'shopee', campaign: 'card-2612', at: new Date(at) });
    expect(props).toMatchObject({ firstTouchSource: 'shopee', firstTouchCampaign: 'card-2612' });
  });

  it.each([
    ['không gửi', undefined],
    ['chuỗi', 'shopee'],
    ['mảng', ['shopee']],
    ['thẻ HTML', { source: '<script>alert(1)</script>' }],
    ['byte NUL', { source: 'fb\u0000' }],
    ['nguồn là object', { source: { not: null } }],
    ['chạm quá 90 ngày', { source: 'fb', at: new Date(Date.now() - 91 * DAY).toISOString() }],
  ])('nguồn vắng hay bẩn (%s): đơn vẫn đặt, ba cột null', async (_n, bad) => {
    const { stamp, props } = await place(build({ stockCount: 1 }), bad);
    expect(stamp).toEqual({ source: null, campaign: null, at: null });
    expect(props).toMatchObject({ firstTouchSource: null, firstTouchCampaign: null });
  });

  it('tài khoản đã có nguồn: lấy trọn bộ của tài khoản, không trộn với nguồn trình duyệt gửi', async () => {
    const b = build({ stockCount: 1 });
    const accountAt = new Date('2026-10-20T00:00:00.000Z');
    (b.prisma.user.findUniqueOrThrow as jest.Mock).mockResolvedValue({
      id: 'u1', walletBalance: 1000, pointsBalance: 1000, pointsConvertedBalance: 0, pointsMarketplaceBalance: 0, tierId: null,
      firstTouchSource: 'oa', firstTouchCampaign: null, firstTouchAt: accountAt,
    });
    const { stamp, props } = await place(b, { source: 'fb', campaign: 'noel' }, false);
    expect(stamp).toEqual({ source: 'oa', campaign: null, at: accountAt });
    expect(props).toMatchObject({ firstTouchSource: 'oa', firstTouchCampaign: null });
  });

  it('tài khoản chưa có nguồn: dùng nguồn trình duyệt gửi', async () => {
    const { stamp } = await place(build({ stockCount: 1 }), { source: 'fb' }, false);
    expect(stamp).toEqual({ source: 'fb', campaign: null, at: expect.any(Date) });
  });
});

// D3-18: đơn khách tự mua qua gian hàng mang nguồn `storefront`, tách khỏi `ctv_assisted` (đơn CTV lên hộ, do affiliate.service ghi).
describe('CheckoutService.placeOrder: nguồn của đơn (Order.source)', () => {
  const placedSource = (analytics: AnalyticsEventsService) =>
    (analytics.record as jest.Mock).mock.calls.map((c) => c[1]).find((e) => e.eventName === 'order_placed').props.orderSource;

  it('đặt qua gian hàng (khách tự mua) → source "storefront", sự kiện order_placed cùng nhãn', async () => {
    const { svc, orderCreate, analytics } = build({ stockCount: 1, storefront: SF_CTV });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', storefrontSlug: 'abcd1234' } as never);
    expect(orderCreate.mock.calls[0][0].data.source).toBe('storefront');
    expect(placedSource(analytics)).toBe('storefront');
  });

  it('gian hàng nhãn hàng/đối tác cũng là "storefront" (chỉ có CTV lên đơn hộ mới là ctv_assisted)', async () => {
    const { svc, orderCreate } = build({ stockCount: 1, storefront: SF_BRAND });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', storefrontSlug: 'linh-shop' } as never);
    expect(orderCreate.mock.calls[0][0].data.source).toBe('storefront');
  });

  it('định danh gian hàng không khớp (không ghi công) → không phải "storefront"', async () => {
    const { svc, orderCreate } = build({ stockCount: 1, storefront: SF_BRAND });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', storefrontSlug: 'shop-gia-mao' } as never);
    expect(orderCreate.mock.calls[0][0].data.source).toBe('checkout');
  });

  it('không qua gian hàng: giỏ hàng → "checkout", chọn dòng mua ngay → "buy_now"', async () => {
    const full = build();
    await full.svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect(full.orderCreate.mock.calls[0][0].data.source).toBe('checkout');
    const picked = build({ cartData: { items: [{ id: 'i1', variationId: 'v1', productId: 'p1', productName: 'A', variationName: 'VA', unitPrice: 100, quantity: 1, total: 100 }], subtotal: 100, discount: 0, freeship: false, couponCode: null } });
    await picked.svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', itemIds: ['i1'] } as never);
    expect(picked.orderCreate.mock.calls[0][0].data.source).toBe('buy_now');
  });
});

// W168-C: đổi rác kèm đơn (món rác chọn ngay hoặc phiếu có sẵn) miễn phí giao kiện Tubu, chọn số kg gửi lại, quà hiện vật 0đ đi kèm.
describe('CheckoutService — đổi rác kèm đơn: miễn phí giao, số kg gửi lại, quà hiện vật 0đ', () => {
  const HCM = 'Thành phố Hồ Chí Minh';
  const INLINE = { lines: [{ itemId: 'w1', qty: 3 }] };
  const SHOP_A = { kind: 'MERCHANT', storefrontId: 'sf-a', name: 'Shop A', ownerUserId: 'u-a' };
  // 2 chai nặng 1.200g → kiện Tubu 2.400g, trần gói rác gửi lại 2,4 kg.
  const TUBU_HEAVY = { id: 'i1', variationId: 'v1', productId: 'p1', productName: 'Nước rửa chén', variationName: '5L', unitPrice: 100_000, quantity: 2, total: 200_000, weight: 1200 };
  const SHOP_ITEM = { id: 'i2', variationId: 'vm', productId: 'pm', productName: 'Mật ong', variationName: '500ml', unitPrice: 200_000, quantity: 1, total: 200_000, fulfiller: SHOP_A };
  const TUBU_CART = { items: [TUBU_HEAVY], subtotal: 200_000, discount: 0, freeship: false, couponCode: null };
  const ONLY_SHOP = { items: [SHOP_ITEM], subtotal: 200_000, discount: 0, freeship: false, couponCode: null };
  const MIXED = { items: [SHOP_ITEM, TUBU_HEAVY], subtotal: 400_000, discount: 0, freeship: false, couponCode: null };
  const QUOTE = { addressId: 'addr1', inlinePickup: INLINE };
  const PLACE = { addressId: 'addr1', paymentMethod: 'COD', inlinePickup: INLINE };
  const GIFTS = [
    { id: 'g1', code: 'QG-7K2M', giftName: 'Túi vải Tubu', kind: 'GIFT' as const, pointsCost: 500 },
    { id: 'g2', code: 'QG-9P4Q', giftName: 'Gói hạt giống rau muống', kind: 'SEED_PACK' as const, pointsCost: 300 },
  ];

  function buildPickup(over: Parameters<typeof build>[0] = {}) {
    const b = build({ cartData: TUBU_CART, ...over });
    b.orderCreate.mockImplementation((args: any) => Promise.resolve({ id: `id-${args.data.code}`, ...args.data }));
    (b.pricing.calcShippingFee as jest.Mock).mockResolvedValue(19_000);
    return b;
  }
  const inHcm = (prisma: PrismaService) =>
    ((prisma as unknown as { address: { findUnique: jest.Mock } }).address.findUnique).mockResolvedValue({ ...ADDRESS, province: HCM, ward: 'Phường Bến Thành', wardCode: '84_VN12903' });
  const belowMin = (estimatedPoints = 1_000) => {
    const message = 'Còn thiếu 2.000 điểm để thu kèm đơn.';
    return {
      message,
      wasteHold: {
        evaluate: jest.fn().mockResolvedValue({ result: { estimatedPoints }, blocks: [{ code: 'BELOW_MIN' }], messages: [message] }),
        validateAndHold: jest.fn().mockRejectedValue(new ConflictException(message)),
      },
    };
  };

  describe('cân nặng dự phòng (P-T-415)', () => {
    afterEach(() => {
      jest.restoreAllMocks();
      resetWarnThrottleForTest();
    });
    it('đọc cấu hình Gomdon lỗi: vẫn trả cân nặng mặc định (không đổi hành vi khách) nhưng log warn, lặp lại chỉ một dòng mỗi phút', async () => {
      resetWarnThrottleForTest();
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const { svc } = buildPickup();
      Object.assign(svc as object, { config: { get: jest.fn().mockRejectedValue(new Error('cfg down')) } });
      const weight = (svc as unknown as { weightFallbackGrams(): Promise<number> }).weightFallbackGrams.bind(svc);
      const out = await Promise.all([weight(), weight()]);
      expect(out[0]).toBe(out[1]);
      expect(out[0]).toBeGreaterThan(0);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]![0])).toContain('cfg down');
    });
  });

  describe('báo giá', () => {
    it('món rác chọn ngay đủ điểm tối thiểu → phí giao kiện Tubu 19.000đ về 0, lý do RECYCLE_PICKUP, tổng giảm đúng phần phí', async () => {
      const { svc, wasteHold } = buildPickup();
      const q = await svc.quote('u1', QUOTE as never);
      expect(q.shippingFee).toBe(0);
      expect(q.shippingFeeWaived).toBe(19_000);
      expect(q.shippingFeeWaivedReason).toBe('RECYCLE_PICKUP');
      expect(q.total).toBe(200_000);
      expect(q.shipments[0]).toMatchObject({ shippingFee: 0, shippingFeeWaived: 19_000, total: 200_000 });
      expect(q.pickup).toEqual({
        gateOpen: true,
        eligible: true,
        reason: null,
        mode: 'INLINE',
        estimatedPoints: 5_000,
        minPoints: 3_000,
        freeShip: true,
        shippingFeeWaived: 19_000,
        orderWeightGrams: 2_400,
        maxReturnWeightGrams: 2_400,
        returnWeightGrams: null,
      });
      // Báo giá chỉ đọc: tính thử bằng luật giữ chỗ, không tạo phiếu.
      expect(wasteHold.evaluate).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ method: 'PICKUP', userId: 'u1', lines: [{ itemId: 'w1', declaredQty: 3 }] }),
        PREPARED_INLINE.holdCfg,
      );
    });

    it('chưa đủ điểm tối thiểu → phí giao giữ nguyên, eligible=false kèm câu của luật giữ chỗ, không miễn', async () => {
      const { message, wasteHold } = belowMin();
      const { svc } = buildPickup({ wasteHold });
      const q = await svc.quote('u1', QUOTE as never);
      expect(q.shippingFee).toBe(19_000);
      expect(q.shippingFeeWaived).toBe(0);
      expect(q.shippingFeeWaivedReason).toBeNull();
      expect(q.total).toBe(219_000);
      expect(q.pickup).toMatchObject({ eligible: false, freeShip: false, mode: 'INLINE', estimatedPoints: 1_000, minPoints: 3_000, reason: message, shippingFeeWaived: 0 });
    });

    it('không chọn thu rác → báo giá y như cũ: phí giao giữ, pickup báo cổng mở nhưng chưa chọn, không đọc luật giữ chỗ', async () => {
      const { svc, wasteHold } = buildPickup();
      const q = await svc.quote('u1', { addressId: 'addr1' } as never);
      expect(q.shippingFee).toBe(19_000);
      expect(q.shippingFeeWaived).toBe(0);
      expect(q.shippingFeeWaivedReason).toBeNull();
      expect(q.pickup).toMatchObject({ gateOpen: true, eligible: false, mode: null, estimatedPoints: 0, minPoints: 3_000, freeShip: false, reason: null });
      expect(wasteHold.evaluate).not.toHaveBeenCalled();
    });

    it('cổng thu kèm đóng, khách không chọn → pickup null và không miễn', async () => {
      gateMock.mockResolvedValue(false);
      const { svc, wasteHold } = buildPickup();
      const q = await svc.quote('u1', { addressId: 'addr1' } as never);
      expect(q.pickup).toBeNull();
      expect(q.shippingFee).toBe(19_000);
      expect(wasteHold.evaluate).not.toHaveBeenCalled();
    });

    it('cổng đóng mà khách vẫn gửi món rác → gateOpen=false, không miễn, lý do nói rõ', async () => {
      gateMock.mockResolvedValue(false);
      const { svc } = buildPickup();
      const q = await svc.quote('u1', QUOTE as never);
      expect(q.shippingFee).toBe(19_000);
      expect(q.pickup).toMatchObject({ gateOpen: false, eligible: false, freeShip: false, reason: 'Thu kèm đồ tái chế hiện chưa mở, bạn tắt công tắc hoặc tải lại trang nhé.' });
    });

    it.each([
      ['bị chặn (blockedAt)', { blockedAt: new Date('2026-11-01'), shipLockedAt: null }],
      ['bị khoá đường kho (shipLockedAt)', { blockedAt: null, shipLockedAt: new Date('2026-11-01') }],
    ])('tài khoản %s → không miễn phí giao dù món rác đủ điểm', async (_c, flags) => {
      const { svc } = buildPickup({ wasteFlags: flags });
      const q = await svc.quote('u1', QUOTE as never);
      expect(q.shippingFee).toBe(19_000);
      expect(q.shippingFeeWaived).toBe(0);
      expect(q.pickup).toMatchObject({ eligible: false, freeShip: false, reason: PICKUP_PAUSED_MESSAGE });
    });

    it('tài khoản bị khoá nhưng khách không chọn thu rác → pickup nêu lý do tạm dừng để UI ẩn công tắc', async () => {
      const { svc } = buildPickup({ wasteFlags: { blockedAt: null, shipLockedAt: new Date('2026-11-01') } });
      const q = await svc.quote('u1', { addressId: 'addr1' } as never);
      expect(q.pickup).toMatchObject({ gateOpen: true, eligible: false, mode: null, reason: PICKUP_PAUSED_MESSAGE });
    });

    it('giỏ không có kiện Tubu → pickup null, phí giao kiện đối tác giữ nguyên', async () => {
      const { svc } = buildPickup({ cartData: ONLY_SHOP });
      const q = await svc.quote('u1', { addressId: 'addr1' } as never);
      expect(q.pickup).toBeNull();
      expect(q.shipments).toHaveLength(1);
      expect(q.shippingFee).toBe(30_000);
      expect(q.shippingFeeWaived).toBe(0);
    });

    it('giỏ có cả hàng đối tác: chỉ kiện Tubu được miễn, phí giao kiện đối tác giữ nguyên', async () => {
      const { svc } = buildPickup({ cartData: MIXED });
      const q = await svc.quote('u1', QUOTE as never);
      const [tubu, shop] = q.shipments;
      expect(shop).toMatchObject({ fulfiller: expect.objectContaining({ kind: 'MERCHANT' }), shippingFee: 30_000, shippingFeeWaived: 0 });
      expect(tubu).toMatchObject({ fulfiller: expect.objectContaining({ kind: 'TUBU' }), shippingFee: 0, shippingFeeWaived: 19_000 });
      expect(q.shippingFee).toBe(30_000);
      expect(q.shippingFeeWaived).toBe(19_000);
    });

    it('miễn phí giao kể cả khi tiền hàng dưới ngưỡng freeship thường (bất kể giá trị hàng)', async () => {
      const cheap = { items: [{ ...TUBU_HEAVY, unitPrice: 1_000, total: 2_000 }], subtotal: 2_000, discount: 0, freeship: false, couponCode: null };
      const { svc } = buildPickup({ cartData: cheap });
      const q = await svc.quote('u1', QUOTE as never);
      expect(q.shippingFee).toBe(0);
      expect(q.shippingFeeWaived).toBe(19_000);
      expect(q.total).toBe(2_000);
    });

    it('phí giao vốn đã 0 (đủ ngưỡng freeship thường) → shippingFeeWaived 0, không gắn lý do RECYCLE_PICKUP', async () => {
      const { svc, pricing } = buildPickup();
      (pricing.calcShippingFee as jest.Mock).mockResolvedValue(0);
      const q = await svc.quote('u1', QUOTE as never);
      expect(q.shippingFee).toBe(0);
      expect(q.shippingFeeWaived).toBe(0);
      expect(q.shippingFeeWaivedReason).toBeNull();
      expect(q.pickup).toMatchObject({ eligible: true, shippingFeeWaived: 0 });
    });

    it('mã freeship không bị tiêu khi phí giao đã được miễn nhờ đổi rác: báo "giữ cho đơn sau", không redeem', async () => {
      const { svc, coupons } = buildPickup({
        cartData: { ...TUBU_CART, couponCode: 'FREESHIP' },
        validateAndCompute: jest.fn().mockResolvedValue({ discount: 0, freeship: true }),
      });
      const q = await svc.quote('u1', QUOTE as never);
      expect(q.shippingFee).toBe(0);
      expect(q.couponApplied).toBe(false);
      expect(q.couponNotice).toContain('Phí giao đã được miễn nhờ đổi rác kèm đơn');
      await svc.placeOrder('u1', PLACE as never);
      expect(coupons.redeem).not.toHaveBeenCalled();
    });

    it('phiếu thu kèm có sẵn đủ điểm → miễn phí giao, mode REQUEST, điểm lấy từ phiếu', async () => {
      const { svc } = buildPickup({ requestRow: { estimatedPoints: 4_000, lines: [{ item: { hazardous: false } }] } });
      const q = await svc.quote('u1', { addressId: 'addr1', wasteRequestId: 'r1' } as never);
      expect(q.shippingFee).toBe(0);
      expect(q.pickup).toMatchObject({ mode: 'REQUEST', eligible: true, estimatedPoints: 4_000, minPoints: 3_000, freeShip: true });
    });

    it('phiếu có sẵn chưa đủ điểm tối thiểu → không miễn, câu nêu số điểm còn thiếu', async () => {
      const { svc } = buildPickup({ requestRow: { estimatedPoints: 2_000, lines: [{ item: { hazardous: false } }] } });
      const q = await svc.quote('u1', { addressId: 'addr1', wasteRequestId: 'r1' } as never);
      expect(q.shippingFee).toBe(19_000);
      expect(q.pickup).toMatchObject({ mode: 'REQUEST', eligible: false, freeShip: false, estimatedPoints: 2_000 });
      expect(q.pickup!.reason).toContain('1.000');
    });

    it('phiếu có sẵn không còn (hết hạn/huỷ/đã gắn đơn khác) → không miễn, lý do là câu "yêu cầu không còn"', async () => {
      const { svc } = buildPickup({ requestRow: null });
      const q = await svc.quote('u1', { addressId: 'addr1', wasteRequestId: 'r1' } as never);
      expect(q.shippingFee).toBe(19_000);
      expect(q.pickup).toMatchObject({ mode: 'REQUEST', eligible: false, reason: PICKUP_REQUEST_GONE_MESSAGE });
    });

    it('gửi cả wasteRequestId lẫn inlinePickup → 400 nêu việc cần làm', async () => {
      const { svc } = buildPickup();
      await expect(svc.quote('u1', { ...QUOTE, wasteRequestId: 'r1' } as never)).rejects.toThrow(
        new BadRequestException('Chọn một trong hai: phiếu thu đồ tái chế có sẵn hoặc chọn món tái chế ngay trên đơn, không gửi cả hai.'),
      );
    });

    describe('W424: rác gửi kèm đơn không nặng hơn kiện mua (cờ waste.received_credit_enabled)', () => {
      const flag = (value: unknown) => ({ get: jest.fn(async (k: string, fb?: unknown) => (k === 'waste.received_credit_enabled' ? value : fb)) });
      const NOTE = 'Đồ tái chế gửi kèm đơn không được nặng hơn kiện hàng bạn mua (tối đa 2,4 kg) để không bị tính thêm phí.';
      const HEAVY_REASON = 'Đồ tái chế bạn khai nặng khoảng 3 kg, vượt mức tối đa 2,4 kg theo kiện hàng mua. Bạn bớt số lượng để không bị tính thêm phí nhé.';
      const waste = (gramsPerUnit: number | null) => [{ id: 'w1', hazardous: false, gramsPerUnit }];

      it('cờ TẮT: không có weightNote, rác nặng hơn kiện vẫn đủ điều kiện như cũ', async () => {
        const { svc } = buildPickup({ wasteItems: waste(1_000), systemConfig: flag(false) });
        const q = await svc.quote('u1', QUOTE as never);
        expect(q.pickup).toMatchObject({ eligible: true, freeShip: true });
        expect(await svc.pickupOptions('u1', { addressId: 'addr1' } as never)).not.toHaveProperty('weightNote');
      });

      it('cờ BẬT: ngăn chọn món rác nói rõ luật cân nặng', async () => {
        const { svc, prisma } = buildPickup({ systemConfig: flag(true) });
        (prisma as unknown as { wasteItem: { findMany: jest.Mock } }).wasteItem.findMany.mockResolvedValue([]);
        const options = await svc.pickupOptions('u1', { addressId: 'addr1' } as never);
        expect(options.weightNote).toBe(NOTE);
      });

      it('cờ BẬT: rác khai 3 × 1 kg nặng hơn kiện 2,4 kg → không đủ điều kiện, không miễn phí giao', async () => {
        const { svc } = buildPickup({ wasteItems: waste(1_000), systemConfig: flag(true) });
        const q = await svc.quote('u1', QUOTE as never);
        expect(q.pickup).toMatchObject({ eligible: false, freeShip: false, reason: HEAVY_REASON });
        expect(q.shippingFee).toBe(19_000);
      });

      it('cờ BẬT: đặt đơn với rác quá nặng bị từ chối, không tạo đơn', async () => {
        const { svc, orderCreate } = buildPickup({ wasteItems: waste(1_000), systemConfig: flag(true) });
        await expect(svc.placeOrder('u1', PLACE as never)).rejects.toThrow(HEAVY_REASON);
        expect(orderCreate).not.toHaveBeenCalled();
      });

      it('cờ BẬT: bằng đúng cân kiện mua thì nhận', async () => {
        const { svc } = buildPickup({ wasteItems: waste(800), systemConfig: flag(true) });
        const q = await svc.quote('u1', QUOTE as never);
        expect(q.pickup).toMatchObject({ eligible: true, reason: null });
      });

      it('cờ BẬT: món chưa có cân mỗi đơn vị thì không tính được, không chặn', async () => {
        const { svc } = buildPickup({ wasteItems: waste(null), systemConfig: flag(true) });
        const q = await svc.quote('u1', QUOTE as never);
        expect(q.pickup).toMatchObject({ eligible: true });
      });

      it('cờ BẬT: phiếu thu kèm có sẵn cũng theo cân đã khai trên phiếu', async () => {
        const wasteRequest = { estimatedPoints: 5_000, lines: [{ declaredQty: 3, gramsPerUnit: 1_000, item: { hazardous: false } }] };
        const { svc, prisma } = buildPickup({ systemConfig: flag(true) });
        (prisma as unknown as { wasteRequest: { findFirst: jest.Mock } }).wasteRequest.findFirst.mockResolvedValue(wasteRequest);
        const q = await svc.quote('u1', { addressId: 'addr1', wasteRequestId: 'r1' } as never);
        expect(q.pickup).toMatchObject({ eligible: false, reason: HEAVY_REASON });
      });
    });

    describe('cân nặng gói rác gửi lại', () => {
      it('trong khoảng 500g tới cân kiện mua → nhận, pickup.returnWeightGrams ghi lại số khách khai', async () => {
        const { svc } = buildPickup();
        const q = await svc.quote('u1', { ...QUOTE, returnWeightGrams: 2_000 } as never);
        expect(q.pickup).toMatchObject({ returnWeightGrams: 2_000, orderWeightGrams: 2_400, maxReturnWeightGrams: 2_400 });
      });

      it('cân nặng trong inlinePickup thắng cân nặng cấp trên', async () => {
        const { svc } = buildPickup();
        const q = await svc.quote('u1', { addressId: 'addr1', inlinePickup: { ...INLINE, returnWeightGrams: 1_500 }, returnWeightGrams: 2_000 } as never);
        expect(q.pickup!.returnWeightGrams).toBe(1_500);
      });

      it('vượt cân kiện mua → 400 nêu trần "tối đa 2.4 kg theo kiện mua"', async () => {
        const { svc } = buildPickup();
        const err = await svc.quote('u1', { ...QUOTE, returnWeightGrams: 2_500 } as never).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(BadRequestException);
        expect((err as BadRequestException).message).toContain('tối đa 2.4 kg theo kiện mua');
      });

      it('kiện mua nhẹ hơn 500g → trần là sàn 500g (không thể khai ít hơn sàn)', async () => {
        const light = { items: [{ ...TUBU_HEAVY, quantity: 1, total: 100_000, weight: 100 }], subtotal: 100_000, discount: 0, freeship: false, couponCode: null };
        const { svc } = buildPickup({ cartData: light });
        const q = await svc.quote('u1', { ...QUOTE, returnWeightGrams: 500 } as never);
        expect(q.pickup).toMatchObject({ orderWeightGrams: 100, maxReturnWeightGrams: 500, returnWeightGrams: 500 });
      });

      it('kiện mua nặng hơn 10 kg → trần chặn ở 10 kg', async () => {
        const heavy = { items: [{ ...TUBU_HEAVY, quantity: 20, total: 2_000_000, weight: 1_000 }], subtotal: 2_000_000, discount: 0, freeship: false, couponCode: null };
        const { svc } = buildPickup({ cartData: heavy });
        const q = await svc.quote('u1', QUOTE as never);
        expect(q.pickup).toMatchObject({ orderWeightGrams: 20_000, maxReturnWeightGrams: 10_000 });
        await expect(svc.quote('u1', { ...QUOTE, returnWeightGrams: 10_500 } as never)).rejects.toThrow('tối đa 10.0 kg theo kiện mua');
      });

      it('dòng thiếu cân dùng cân mặc định 500g', async () => {
        const noWeight = { items: [{ ...TUBU_HEAVY, quantity: 3, total: 300_000, weight: null }], subtotal: 300_000, discount: 0, freeship: false, couponCode: null };
        const { svc } = buildPickup({ cartData: noWeight });
        const q = await svc.quote('u1', QUOTE as never);
        expect(q.pickup).toMatchObject({ orderWeightGrams: 1_500, maxReturnWeightGrams: 1_500 });
      });
    });

    describe('Pin cũ (hazardous) chỉ thu kèm đơn khi giao tới TP.HCM', () => {
      it('món chọn ngay là Pin, địa chỉ ngoài HCM → 400', async () => {
        const { svc } = buildPickup({ wasteItems: [{ hazardous: true }] });
        await expect(svc.quote('u1', QUOTE as never)).rejects.toThrow(PICKUP_BATTERY_HCM_ONLY_MESSAGE);
      });

      it('món chọn ngay là Pin, địa chỉ TP.HCM → nhận và miễn phí giao', async () => {
        const { svc, prisma } = buildPickup({ wasteItems: [{ hazardous: true }] });
        inHcm(prisma);
        const q = await svc.quote('u1', QUOTE as never);
        expect(q.shippingFee).toBe(0);
        expect(q.pickup).toMatchObject({ eligible: true });
      });

      it('phiếu có sẵn chứa Pin, địa chỉ ngoài HCM → 400', async () => {
        const { svc } = buildPickup({ requestRow: { estimatedPoints: 4_000, lines: [{ item: { hazardous: true } }] } });
        await expect(svc.quote('u1', { addressId: 'addr1', wasteRequestId: 'r1' } as never)).rejects.toThrow(PICKUP_BATTERY_HCM_ONLY_MESSAGE);
      });
    });

    describe('quà hiện vật 0đ', () => {
      it('giỏ có kiện Tubu >= 99k & SĐT đã xác minh → gắn tối đa 1 quà đầu tiên, quà thứ 2 báo ONE_PER_ORDER, quà khách bỏ có blockedReason=null', async () => {
        const { svc } = buildPickup({ pendingGifts: GIFTS });
        const qAll = await svc.quote('u1', { addressId: 'addr1' } as never);
        expect(qAll.pendingGiftRedemptions).toEqual([
          { ...GIFTS[0], included: true, blockedReason: null },
          { ...GIFTS[1], included: false, blockedReason: 'ONE_PER_ORDER' },
        ]);

        const qSkip2 = await svc.quote('u1', { addressId: 'addr1', excludeGiftRedemptionIds: ['g2'] } as never);
        expect(qSkip2.pendingGiftRedemptions).toEqual([
          { ...GIFTS[0], included: true, blockedReason: null },
          { ...GIFTS[1], included: false, blockedReason: null },
        ]);
      });

      it('W179-C: mã giảm hoặc Điểm Xanh kéo tiền hàng ròng của kiện Tubu xuống dưới 99.000đ (kể cả phí giao 19.000đ đẩy tổng > 99.000đ) → không gắn quà, báo MIN_ORDER + giftShortfallVnd', async () => {
        const SMALL_CART = {
          items: [{ id: 'ci1', variationId: 'v1', productId: 'p1', productName: 'Bánh xà bông', variationName: '100g', slug: 'xa-bong', unitPrice: 120_000, quantity: 1, total: 120_000, weight: 800, stock: 10, isFlash: false }],
          subtotal: 120_000,
          couponCode: 'GIAM30K',
        };
        const { svc } = buildPickup({
          cartData: SMALL_CART,
          pendingGifts: GIFTS,
          validateAndCompute: jest.fn().mockResolvedValue({ discount: 24_000, freeship: false }),
        });
        const q = await svc.quote('u1', { addressId: 'addr1' } as never);
        // subtotal 120k - discount 24k (đúng trần gộp 20%) = 96k < 99k (dù cộng phí giao 19k thì total = 115k)
        expect(q.total).toBe(115_000);
        expect(q.giftShortfallVnd).toBe(3_000);
        expect(q.pendingGiftRedemptions.map((g) => [g.included, g.blockedReason])).toEqual([
          [false, 'MIN_ORDER'],
          [false, 'MIN_ORDER'],
        ]);
      });

      it('W179-C: khách chưa xác minh SĐT (phoneVerifiedAt=null) → quà READY giữ ở kho, báo PHONE_NOT_VERIFIED', async () => {
        const { svc } = buildPickup({ pendingGifts: GIFTS, phoneVerified: false });
        const q = await svc.quote('u1', { addressId: 'addr1' } as never);
        expect(q.pendingGiftRedemptions.map((g) => [g.included, g.blockedReason])).toEqual([
          [false, 'PHONE_NOT_VERIFIED'],
          [false, 'PHONE_NOT_VERIFIED'],
        ]);
      });

      it('giỏ không có kiện Tubu → quà chờ vẫn hiện nhưng không included (không đơn nào mang quà)', async () => {
        const { svc } = buildPickup({ cartData: ONLY_SHOP, pendingGifts: GIFTS });
        const q = await svc.quote('u1', { addressId: 'addr1' } as never);
        expect(q.pendingGiftRedemptions.map((g) => g.included)).toEqual([false, false]);
      });

      it('không có quà chờ → mảng rỗng', async () => {
        const { svc } = buildPickup();
        expect((await svc.quote('u1', { addressId: 'addr1' } as never)).pendingGiftRedemptions).toEqual([]);
      });
    });
  });

  describe('đặt đơn', () => {
    it('món rác chọn ngay: phiếu tạo TRONG tx với khoá dẫn xuất từ Idempotency-Key, rồi khoá + gắn như phiếu có sẵn; phí giao 0', async () => {
      lockPickupMock.mockResolvedValue({ ...LOCKED_PICKUP, id: 'r-inline' });
      const { svc, prisma, orderCreate, wasteRequests } = buildPickup();
      await svc.placeOrder('u1', PLACE as never, 'idem-key-1');
      expect(wasteRequests.createPickupInTx).toHaveBeenCalledTimes(1);
      expect(wasteRequests.createPickupInTx).toHaveBeenCalledWith(prisma, 'u1', 'ck:idem-key-1', [{ itemId: 'w1', declaredQty: 3 }], PREPARED_INLINE, expect.objectContaining({ province: expect.any(String) }));
      expect(lockPickupMock).toHaveBeenCalledWith(prisma, 'u1', 'r-inline', expect.objectContaining({ province: 'HN' }));
      const data = orderCreate.mock.calls[0][0].data;
      expect(attachMock).toHaveBeenCalledWith(prisma, 'u1', 'r-inline', `id-${data.code}`);
      expect(data).toMatchObject({ shippingFee: 0, hasRecyclingPickup: true, total: 200_000 });
      // Cấu hình giữ chỗ đọc một lần ngoài tx (lúc tính giá), không đọc lại trong tx.
      expect(wasteRequests.prepareInlinePickup).toHaveBeenCalledTimes(1);
    });

    it('không có Idempotency-Key → khoá dẫn xuất từ mã đơn đầu tiên', async () => {
      const { svc, orderCreate, wasteRequests } = buildPickup();
      await svc.placeOrder('u1', PLACE as never);
      const code = orderCreate.mock.calls[0][0].data.code;
      expect((wasteRequests.createPickupInTx as jest.Mock).mock.calls[0]![2]).toBe(`ck:${code}`);
    });

    it('thứ tự trong tx: khoá giỏ → tạo phiếu → khoá phiếu → giữ kho → tạo đơn → gắn phiếu', async () => {
      const { svc, cart, wasteRequests, orderCreate, executeRaw } = buildPickup();
      await svc.placeOrder('u1', PLACE as never, 'idem-key-1');
      const at = (m: jest.Mock) => m.mock.invocationCallOrder[0]!;
      expect(at(cart.lockForCheckout as jest.Mock)).toBeLessThan(at(wasteRequests.createPickupInTx));
      expect(at(wasteRequests.createPickupInTx)).toBeLessThan(at(lockPickupMock));
      expect(at(lockPickupMock)).toBeLessThan(at(executeRaw));
      expect(at(executeRaw)).toBeLessThan(at(orderCreate));
      expect(at(orderCreate)).toBeLessThan(at(attachMock));
    });

    it('cân nặng khách chọn lưu vào Order.recyclingWeightGrams và ghi chú "gửi lại ~2.0kg" (server dựng)', async () => {
      const { svc, orderCreate } = buildPickup();
      await svc.placeOrder('u1', { ...PLACE, returnWeightGrams: 2_000 } as never, 'idem-key-1');
      const data = orderCreate.mock.calls[0][0].data;
      expect(data.recyclingWeightGrams).toBe(2_000);
      expect(data.recyclingNote).toBe('Thu kèm rác TR-ABC23: Vỏ hộp sữa: 12 vỏ; gửi lại ~2.0kg');
    });

    it('không khai cân nặng → recyclingWeightGrams null, ghi chú như cũ', async () => {
      const { svc, orderCreate } = buildPickup();
      await svc.placeOrder('u1', PLACE as never, 'idem-key-1');
      const data = orderCreate.mock.calls[0][0].data;
      expect(data.recyclingWeightGrams).toBeNull();
      expect(data.recyclingNote).toBe('Thu kèm rác TR-ABC23: Vỏ hộp sữa: 12 vỏ');
    });

    it('đơn không thu rác → recyclingWeightGrams null, không tạo phiếu, không khoá', async () => {
      const { svc, orderCreate, wasteRequests } = buildPickup();
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
      expect(orderCreate.mock.calls[0][0].data).toMatchObject({ recyclingWeightGrams: null, hasRecyclingPickup: false, shippingFee: 19_000 });
      expect(wasteRequests.createPickupInTx).not.toHaveBeenCalled();
      expect(lockPickupMock).not.toHaveBeenCalled();
    });

    it('cân nặng vượt trần → 400 trước tx: không tạo phiếu, không tạo đơn', async () => {
      const { svc, prisma, orderCreate, wasteRequests } = buildPickup();
      await expect(svc.placeOrder('u1', { ...PLACE, returnWeightGrams: 2_500 } as never)).rejects.toThrow('tối đa 2.4 kg theo kiện mua');
      expect((prisma.$transaction as unknown as jest.Mock)).not.toHaveBeenCalled();
      expect(wasteRequests.createPickupInTx).not.toHaveBeenCalled();
      expect(orderCreate).not.toHaveBeenCalled();
    });

    it('Pin ngoài TP.HCM → 400 trước tx: không tạo phiếu, không tạo đơn', async () => {
      const { svc, orderCreate, wasteRequests } = buildPickup({ wasteItems: [{ hazardous: true }] });
      await expect(svc.placeOrder('u1', PLACE as never)).rejects.toThrow(PICKUP_BATTERY_HCM_ONLY_MESSAGE);
      expect(wasteRequests.createPickupInTx).not.toHaveBeenCalled();
      expect(orderCreate).not.toHaveBeenCalled();
    });

    it('gửi cả wasteRequestId lẫn inlinePickup → 400, kể cả lần gửi lại cùng Idempotency-Key', async () => {
      const { svc, prisma, orderCreate } = buildPickup();
      (prisma.order.findUnique as jest.Mock).mockResolvedValue({ id: 'existing', userId: 'u1', paymentMethod: 'COD' });
      await expect(svc.placeOrder('u1', { ...PLACE, wasteRequestId: 'r1' } as never, 'idem-key-key-x')).rejects.toThrow('Chọn một trong hai');
      expect(orderCreate).not.toHaveBeenCalled();
    });

    it('cổng đóng → 400 trước tx với món rác chọn ngay, không tạo phiếu', async () => {
      gateMock.mockResolvedValue(false);
      const { svc, prisma, wasteRequests } = buildPickup();
      await expect(svc.placeOrder('u1', PLACE as never)).rejects.toThrow('Thu kèm đồ tái chế hiện chưa mở');
      expect((prisma.$transaction as unknown as jest.Mock)).not.toHaveBeenCalled();
      expect(wasteRequests.createPickupInTx).not.toHaveBeenCalled();
    });

    it('đơn chỉ có hàng đối tác mà gửi món rác → 400, không tạo phiếu', async () => {
      const { svc, wasteRequests, orderCreate } = buildPickup({ cartData: ONLY_SHOP });
      await expect(svc.placeOrder('u1', PLACE as never)).rejects.toThrow(
        new BadRequestException('Thu kèm đồ tái chế chỉ đi cùng hàng do Tubu Tree giao. Bạn tắt công tắc thu kèm đồ tái chế hoặc thêm hàng Tubu Tree vào đơn nhé.'),
      );
      expect(wasteRequests.createPickupInTx).not.toHaveBeenCalled();
      expect(orderCreate).not.toHaveBeenCalled();
    });

    it('chưa đủ điểm tối thiểu: vẫn đặt được, phiếu vẫn tạo, nhưng phí giao giữ nguyên', async () => {
      const { wasteHold } = belowMin();
      const { svc, orderCreate } = buildPickup({ wasteHold });
      await svc.placeOrder('u1', PLACE as never, 'idem-key-1');
      expect(orderCreate.mock.calls[0][0].data).toMatchObject({ shippingFee: 19_000, total: 219_000 });
    });

    it('tài khoản bị khoá đường kho → phí giao giữ nguyên, đơn vẫn đặt', async () => {
      const { svc, orderCreate } = buildPickup({ wasteFlags: { blockedAt: null, shipLockedAt: new Date('2026-11-01') } });
      await svc.placeOrder('u1', PLACE as never, 'idem-key-1');
      expect(orderCreate.mock.calls[0][0].data).toMatchObject({ shippingFee: 19_000 });
    });

    it('phiếu có sẵn bị sửa còn dưới ngưỡng giữa lúc tính giá và lúc khoá → 409, không giao miễn phí cho phiếu thiếu điểm', async () => {
      lockPickupMock.mockResolvedValue({ ...LOCKED_PICKUP, estimatedPoints: 1_000 });
      const { svc, orderCreate } = buildPickup({ requestRow: { estimatedPoints: 4_000, lines: [{ item: { hazardous: false } }] } });
      await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', wasteRequestId: 'r1' } as never)).rejects.toThrow(ConflictException);
      expect(orderCreate).not.toHaveBeenCalled();
      expect(attachMock).not.toHaveBeenCalled();
    });

    it('phiếu có sẵn đủ điểm → phí giao 0, điểm thật dưới khoá đủ ngưỡng nên không báo đổi', async () => {
      const { svc, orderCreate } = buildPickup({ requestRow: { estimatedPoints: 4_000, lines: [{ item: { hazardous: false } }] } });
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', wasteRequestId: 'r1' } as never);
      expect(orderCreate.mock.calls[0][0].data).toMatchObject({ shippingFee: 0, hasRecyclingPickup: true });
    });

    it('tạo phiếu trong tx lỗi → cả đơn dừng, không đẩy hàng đợi nào', async () => {
      const wasteRequests = {
        prepareInlinePickup: jest.fn().mockResolvedValue(PREPARED_INLINE),
        createPickupInTx: jest.fn().mockRejectedValue(new ConflictException('Món rác vừa tạm ngưng nhận.')),
      };
      const { svc, orderCreate, gomdon, pancake } = buildPickup({ wasteRequests });
      await expect(svc.placeOrder('u1', PLACE as never, 'idem-key-1')).rejects.toThrow('Món rác vừa tạm ngưng nhận.');
      expect(orderCreate).not.toHaveBeenCalled();
      expect((gomdon as unknown as { enqueuePush: jest.Mock }).enqueuePush).not.toHaveBeenCalled();
      expect((pancake as unknown as { enqueuePush: jest.Mock }).enqueuePush).not.toHaveBeenCalled();
    });

    it('Điểm Xanh từ rác chỉ cộng khi kho kiểm nhận: đặt đơn kèm rác không ghi sổ điểm nào', async () => {
      const { svc, prisma } = buildPickup();
      await svc.placeOrder('u1', PLACE as never, 'idem-key-1');
      expect(prisma.pointsTransaction.create).not.toHaveBeenCalled();
    });

    it('đơn tách: phiếu và phí giao chỉ áp cho đơn Tubu, đơn đối tác giữ phí giao riêng', async () => {
      const { svc, orderCreate } = buildPickup({ cartData: MIXED });
      await svc.placeOrder('u1', PLACE as never, 'idem-key-1');
      const [tubu, shop] = orderCreate.mock.calls.map((c) => c[0].data);
      expect(tubu).toMatchObject({ fulfiller: 'TUBU', shippingFee: 0, hasRecyclingPickup: true });
      expect(shop).toMatchObject({ fulfiller: 'MERCHANT', shippingFee: 30_000, hasRecyclingPickup: false, recyclingWeightGrams: null });
      expect(attachMock.mock.calls[0]![3]).toBe(`id-${tubu.code}`);
    });

    describe('idempotency của món rác chọn ngay', () => {
      const EXISTING = {
        id: 'existing', userId: 'u1', paymentMethod: 'COD', checkoutGroup: null,
        shippingAddress: { recipient: 'A', phone: '09', province: 'HN', district: 'BD', ward: 'W', street: 'S', provinceCode: '84_VN01', districtCode: '2', wardCode: '84_VN01_00003' },
      };

      it('gửi lại cùng món và số lượng (thứ tự khác) → trả đơn cũ, không tạo phiếu thứ hai', async () => {
        const { svc, prisma, orderCreate, wasteRequests } = buildPickup();
        (prisma.order.findUnique as jest.Mock).mockResolvedValue(EXISTING);
        (prisma as unknown as { wasteRequest: { findFirst: jest.Mock } }).wasteRequest.findFirst.mockResolvedValue({
          id: 'r-inline',
          lines: [{ itemId: 'w2', declaredQty: 1 }, { itemId: 'w1', declaredQty: 3 }],
        });
        const body = { addressId: 'addr1', paymentMethod: 'COD', inlinePickup: { lines: [{ itemId: 'w1', qty: 3 }, { itemId: 'w2', qty: 1 }] } };
        await expect(svc.placeOrder('u1', body as never, 'idem-key-key-r')).resolves.toBeDefined();
        expect(orderCreate).not.toHaveBeenCalled();
        expect(wasteRequests.createPickupInTx).not.toHaveBeenCalled();
      });

      it('gửi lại với món hoặc số lượng khác → 400 "thông tin khác"', async () => {
        const { svc, prisma, orderCreate } = buildPickup();
        (prisma.order.findUnique as jest.Mock).mockResolvedValue(EXISTING);
        (prisma as unknown as { wasteRequest: { findFirst: jest.Mock } }).wasteRequest.findFirst.mockResolvedValue({ id: 'r-inline', lines: [{ itemId: 'w1', declaredQty: 3 }] });
        await expect(svc.placeOrder('u1', { ...PLACE, inlinePickup: { lines: [{ itemId: 'w1', qty: 4 }] } } as never, 'idem-key-key-r')).rejects.toThrow('thông tin khác');
        await expect(svc.placeOrder('u1', { ...PLACE, inlinePickup: { lines: [{ itemId: 'w9', qty: 3 }] } } as never, 'idem-key-key-r')).rejects.toThrow('thông tin khác');
        expect(orderCreate).not.toHaveBeenCalled();
      });

      it('lần trước không gắn phiếu, lần này gửi món rác → 400 "thông tin khác"', async () => {
        const { svc, prisma } = buildPickup();
        (prisma.order.findUnique as jest.Mock).mockResolvedValue(EXISTING);
        await expect(svc.placeOrder('u1', PLACE as never, 'idem-key-key-r')).rejects.toThrow('thông tin khác');
      });
    });
  });

  describe('quà hiện vật 0đ gắn vào đơn', () => {
    it('đơn có kiện Tubu >= 99k & SĐT đã xác minh → chỉ gắn ĐÚNG 1 quà đầu tiên vào đơn Tubu trong chính tx đặt đơn', async () => {
      const { svc, prisma, orderCreate, giftAttach } = buildPickup({ pendingGifts: GIFTS });
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never, 'idem-key-1');
      const code = orderCreate.mock.calls[0][0].data.code;
      expect(giftAttach.listPending).toHaveBeenCalledWith('u1', prisma);
      expect(giftAttach.attachInTx).toHaveBeenCalledTimes(1);
      expect(giftAttach.attachInTx).toHaveBeenCalledWith(prisma, 'u1', ['g1'], `id-${code}`);
    });

    it('W179-C: đơn dưới 99.000đ ròng hoặc khách chưa xác minh SĐT → đơn vẫn đặt thành công, quà ở lại kho (không gọi attachInTx)', async () => {
      const LOW_CART = {
        items: [{ id: 'ci1', variationId: 'v1', productId: 'p1', productName: 'Xà bông', variationName: '100g', slug: 'xa-bong', unitPrice: 85_000, quantity: 1, total: 85_000, weight: 800, stock: 10, isFlash: false }],
        subtotal: 85_000,
        couponCode: null,
      };
      const low = buildPickup({ cartData: LOW_CART, pendingGifts: GIFTS });
      await low.svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never, 'idem-key-low');
      expect(low.giftAttach.attachInTx).not.toHaveBeenCalled();

      const unv = buildPickup({ pendingGifts: GIFTS, phoneVerified: false });
      await unv.svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never, 'idem-key-unv');
      expect(unv.giftAttach.attachInTx).not.toHaveBeenCalled();
    });

    it('quà khách bỏ ra không được gắn, ở lại ví cho đơn sau', async () => {
      const { svc, prisma, orderCreate, giftAttach } = buildPickup({ pendingGifts: GIFTS });
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', excludeGiftRedemptionIds: ['g1'] } as never, 'idem-key-1');
      const code = orderCreate.mock.calls[0][0].data.code;
      expect(giftAttach.attachInTx).toHaveBeenCalledWith(prisma, 'u1', ['g2'], `id-${code}`);
    });

    it('bỏ ra hết quà → không gọi gắn', async () => {
      const { svc, giftAttach } = buildPickup({ pendingGifts: GIFTS });
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', excludeGiftRedemptionIds: ['g1', 'g2'] } as never, 'idem-key-1');
      expect(giftAttach.attachInTx).not.toHaveBeenCalled();
    });

    it('đơn không có kiện Tubu → không gắn quà (kho Tubu không soạn đơn đó)', async () => {
      const { svc, giftAttach } = buildPickup({ cartData: ONLY_SHOP, pendingGifts: GIFTS });
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
      expect(giftAttach.listPending).not.toHaveBeenCalled();
      expect(giftAttach.attachInTx).not.toHaveBeenCalled();
    });

    it('lần đặt bị tách: quà chỉ gắn vào đơn Tubu, không vào đơn đối tác', async () => {
      const { svc, orderCreate, giftAttach } = buildPickup({ cartData: MIXED, pendingGifts: GIFTS });
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never, 'idem-key-1');
      const tubu = orderCreate.mock.calls.map((c) => c[0].data).find((d) => d.fulfiller === 'TUBU');
      expect(giftAttach.attachInTx).toHaveBeenCalledTimes(1);
      expect((giftAttach.attachInTx as jest.Mock).mock.calls[0]![3]).toBe(`id-${tubu.code}`);
    });

    it('không có quà chờ → không gọi gắn', async () => {
      const { svc, giftAttach } = buildPickup();
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
      expect(giftAttach.attachInTx).not.toHaveBeenCalled();
    });

    it('gắn quà lỗi (quà vừa bị nhận ở kho) → cả đơn dừng, không đẩy hàng đợi', async () => {
      const giftAttach = {
        listPending: jest.fn().mockResolvedValue(GIFTS),
        attachInTx: jest.fn().mockRejectedValue(new ConflictException('Quà vừa được nhận.')),
      };
      const { svc, pancake } = buildPickup({ giftAttach });
      await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never, 'idem-key-1')).rejects.toThrow('Quà vừa được nhận.');
      expect((pancake as unknown as { enqueuePush: jest.Mock }).enqueuePush).not.toHaveBeenCalled();
    });
  });

  describe('GET /checkout/pickup-options', () => {
    const ITEMS = [
      { id: 'w1', code: 'VO-HOP-SUA', name: 'Vỏ hộp sữa', unitLabel: 'vỏ', unitsPerPoint: 10, pointsPerGroup: 50, hazardous: false, prepInstructions: 'Rửa sạch, ép dẹp.' },
      { id: 'w2', code: 'PIN-CU', name: 'Pin cũ', unitLabel: 'viên', unitsPerPoint: 1, pointsPerGroup: 100, hazardous: true, prepInstructions: null },
    ];
    const withItems = (prisma: PrismaService) => ((prisma as unknown as { wasteItem: { findMany: jest.Mock } }).wasteItem.findMany).mockResolvedValue(ITEMS);

    it('địa chỉ ngoài HCM → Pin hiện nhưng khoá BATTERY_OUT_OF_HCM; kèm ngưỡng điểm và trần cân nặng của kiện Tubu', async () => {
      const { svc, prisma } = buildPickup();
      withItems(prisma);
      const out = await svc.pickupOptions('u1', { addressId: 'addr1' } as never);
      expect(out).toMatchObject({ gateOpen: true, minPoints: 3_000, orderWeightGrams: 2_400, maxReturnWeightGrams: 2_400, existingRequest: null });
      expect(out.items.map((i) => [i.code, i.blockedReason])).toEqual([['VO-HOP-SUA', null], ['PIN-CU', 'BATTERY_OUT_OF_HCM']]);
    });

    it('địa chỉ TP.HCM → không món nào bị khoá', async () => {
      const { svc, prisma } = buildPickup();
      withItems(prisma);
      inHcm(prisma);
      const out = await svc.pickupOptions('u1', { addressId: 'addr1' } as never);
      expect(out.items.every((i) => i.blockedReason === null)).toBe(true);
    });

    it('khách có phiếu thu kèm đang mở → trả existingRequest để UI cho chọn dùng lại', async () => {
      const existing = {
        id: 'r9',
        code: 'TR-XYZ12',
        estimatedPoints: 4_200,
        lines: [{ itemId: 'w1', itemName: 'Vỏ hộp sữa', unitLabel: 'vỏ', declaredQty: 20 }],
      };
      const { svc, prisma } = buildPickup();
      withItems(prisma);
      ((prisma as unknown as { wasteRequest: { findFirst: jest.Mock } }).wasteRequest.findFirst).mockResolvedValue(existing);
      const out = await svc.pickupOptions('u1', { addressId: 'addr1' } as never);
      expect(out.existingRequest).toEqual(existing);
    });

    it('cổng đóng → gateOpen=false, không món nào', async () => {
      gateMock.mockResolvedValue(false);
      const { svc, prisma } = buildPickup();
      withItems(prisma);
      const out = await svc.pickupOptions('u1', { addressId: 'addr1' } as never);
      expect(out).toMatchObject({ gateOpen: false, items: [], existingRequest: null });
    });

    it('phần giỏ đang thanh toán không có kiện Tubu → gateOpen=false', async () => {
      const { svc, prisma } = buildPickup({ cartData: ONLY_SHOP });
      withItems(prisma);
      const out = await svc.pickupOptions('u1', { addressId: 'addr1' } as never);
      expect(out).toMatchObject({ gateOpen: false, items: [] });
    });

    it('chỉ tính cân phần giỏ được chọn (itemIds)', async () => {
      const { svc, prisma } = buildPickup({ cartData: MIXED });
      withItems(prisma);
      const out = await svc.pickupOptions('u1', { addressId: 'addr1', itemIds: ['i2'] } as never);
      expect(out.gateOpen).toBe(false);
      const both = await svc.pickupOptions('u1', { addressId: 'addr1', itemIds: ['i1'] } as never);
      expect(both).toMatchObject({ gateOpen: true, orderWeightGrams: 2_400 });
    });

    it('địa chỉ không phải của khách → 400', async () => {
      const { svc, prisma } = buildPickup();
      ((prisma as unknown as { address: { findUnique: jest.Mock } }).address.findUnique).mockResolvedValue({ ...ADDRESS, userId: 'other' });
      await expect(svc.pickupOptions('u1', { addressId: 'addr1' } as never)).rejects.toThrow('Địa chỉ giao hàng không hợp lệ');
    });

    describe('gợi ý bao bì gửi lại (checkout.return_packaging_nudge_enabled)', () => {
      const SUGGESTION = {
        orderCodes: ['TT9'],
        lines: [{ itemId: 'wi-carton', code: 'CARTON', name: 'Thùng carton cũ', unitLabel: 'thùng', qty: 1, unitsPerPoint: 1, pointsPerGroup: 1000 }],
        estimatedPoints: 1000,
        minPoints: 3000,
      };

      it('trả gợi ý theo đúng khách và địa chỉ giao; đúng các dòng gợi ý qua kiểm tra của báo giá → oneTapReady', async () => {
        const returnPackaging = { forAddress: jest.fn().mockResolvedValue(SUGGESTION) };
        const { svc, prisma, wasteHold } = buildPickup({ returnPackaging });
        withItems(prisma);
        const out = await svc.pickupOptions('u1', { addressId: 'addr1' } as never);
        expect(out.suggestion).toEqual({ ...SUGGESTION, oneTapReady: true });
        expect(returnPackaging.forAddress).toHaveBeenCalledWith('u1', expect.objectContaining({ street: ADDRESS.street, ward: ADDRESS.ward, wardCode: ADDRESS.wardCode }));
        expect(wasteHold.evaluate).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ method: 'PICKUP', userId: 'u1', lines: [{ itemId: 'wi-carton', declaredQty: 1 }] }),
          PREPARED_INLINE.holdCfg,
        );
      });

      it('kiểm tra của báo giá chặn (trần tháng, trần điểm, đủ yêu cầu đang mở, dưới ngưỡng) hay lỗi → oneTapReady false, gợi ý vẫn còn', async () => {
        for (const evaluate of [
          jest.fn().mockResolvedValue({ result: { estimatedPoints: 1_000 }, blocks: [{ code: 'MAX_OPEN' }], messages: [] }),
          jest.fn().mockRejectedValue(new Error('db down')),
        ]) {
          const returnPackaging = { forAddress: jest.fn().mockResolvedValue(SUGGESTION) };
          const { svc, prisma } = buildPickup({ returnPackaging, wasteHold: { evaluate, validateAndHold: jest.fn() } });
          withItems(prisma);
          const out = await svc.pickupOptions('u1', { addressId: 'addr1' } as never);
          expect(out.suggestion).toEqual({ ...SUGGESTION, oneTapReady: false });
        }
      });

      it('kiểm tra giữ chỗ lỗi → oneTapReady false và LOG cảnh báo nêu khách + lỗi (không nuốt im)', async () => {
        const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        try {
          const returnPackaging = { forAddress: jest.fn().mockResolvedValue(SUGGESTION) };
          const { svc, prisma } = buildPickup({ returnPackaging, wasteHold: { evaluate: jest.fn().mockRejectedValue(new Error('hold db down')), validateAndHold: jest.fn() } });
          withItems(prisma);
          const out = await svc.pickupOptions('u1', { addressId: 'addr1' } as never);
          expect(out.suggestion).toEqual({ ...SUGGESTION, oneTapReady: false });
          const logged = warn.mock.calls.map((c) => String(c[0])).join('\n');
          expect(logged).toContain('khách u1');
          expect(logged).toContain('hold db down');
        } finally {
          warn.mockRestore();
        }
      });

      it('kiểm tra giữ chỗ ném lỗi Prisma mang SĐT trong message: log cảnh báo không chứa SĐT', async () => {
        const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        try {
          const leak = new Prisma.PrismaClientKnownRequestError('Raw query failed. DETAIL: Key (phone)=(0912345678) already exists.', { code: 'P2010', clientVersion: 'test', meta: { modelName: 'User' } });
          const returnPackaging = { forAddress: jest.fn().mockResolvedValue(SUGGESTION) };
          const { svc, prisma } = buildPickup({ returnPackaging, wasteHold: { evaluate: jest.fn().mockRejectedValue(leak), validateAndHold: jest.fn() } });
          withItems(prisma);
          await svc.pickupOptions('u1', { addressId: 'addr1' } as never);
          const logged = warn.mock.calls.map((c) => String(c[0])).join('\n');
          expect(logged).not.toContain('0912345678');
          expect(logged).toContain('khách u1');
          expect(logged).toContain('P2010');
        } finally {
          warn.mockRestore();
        }
      });

      it('khách có phiếu thu kèm đang mở → phiếu thắng, không đọc gợi ý', async () => {
        const returnPackaging = { forAddress: jest.fn().mockResolvedValue(SUGGESTION) };
        const { svc, prisma } = buildPickup({ returnPackaging });
        withItems(prisma);
        ((prisma as unknown as { wasteRequest: { findFirst: jest.Mock } }).wasteRequest.findFirst).mockResolvedValue({ id: 'r9', code: 'TR-XYZ12', estimatedPoints: 4_200, lines: [] });
        const out = await svc.pickupOptions('u1', { addressId: 'addr1' } as never);
        expect(out.suggestion).toBeNull();
        expect(returnPackaging.forAddress).not.toHaveBeenCalled();
      });

      it('đọc gợi ý lỗi → ngăn chọn món vẫn mở, suggestion null', async () => {
        const returnPackaging = { forAddress: jest.fn().mockRejectedValue(new Error('db down')) };
        const { svc, prisma } = buildPickup({ returnPackaging });
        withItems(prisma);
        const out = await svc.pickupOptions('u1', { addressId: 'addr1' } as never);
        expect(out).toMatchObject({ gateOpen: true, suggestion: null });
        expect(out.items).toHaveLength(2);
      });

      it('cổng đóng hoặc không có kiện Tubu → không hỏi gợi ý', async () => {
        const returnPackaging = { forAddress: jest.fn().mockResolvedValue(SUGGESTION) };
        gateMock.mockResolvedValue(false);
        const { svc, prisma } = buildPickup({ returnPackaging });
        withItems(prisma);
        const out = await svc.pickupOptions('u1', { addressId: 'addr1' } as never);
        expect(out.suggestion).toBeUndefined();
        expect(returnPackaging.forAddress).not.toHaveBeenCalled();
      });

      it('service không nạp vùng gợi ý (spec dựng tay) → suggestion null', async () => {
        const { svc, prisma } = buildPickup();
        withItems(prisma);
        const out = await svc.pickupOptions('u1', { addressId: 'addr1' } as never);
        expect(out.suggestion).toBeNull();
      });
    });
  });

  describe('dựng service không nạp vùng đổi rác (spec race tối giản)', () => {
    it('đặt đơn và báo giá thường vẫn chạy: không quà, không thu rác', async () => {
      const { svc, orderCreate } = buildPickup({ omitWaste: true });
      const q = await svc.quote('u1', { addressId: 'addr1' } as never);
      expect(q.pickup).toBeNull();
      expect(q.pendingGiftRedemptions).toEqual([]);
      await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
      expect(orderCreate).toHaveBeenCalledTimes(1);
    });

    it('khách đòi thu kèm rác mà vùng đổi rác không có → 503 rõ ràng, không tạo đơn', async () => {
      const { svc, orderCreate } = buildPickup({ omitWaste: true });
      await expect(svc.placeOrder('u1', PLACE as never)).rejects.toThrow(ServiceUnavailableException);
      await expect(svc.quote('u1', QUOTE as never)).rejects.toThrow(ServiceUnavailableException);
      expect(orderCreate).not.toHaveBeenCalled();
    });
  });
});

describe('CheckoutService: Hộp Xanh đi đúng đường combo (commerce.green_box_enabled)', () => {
  const line = (n: number, o: Record<string, unknown> = {}) => ({
    id: `ci${n}`,
    variationId: `v${n}`,
    productId: `p${n}`,
    productName: `SP ${n}`,
    variationName: 'V',
    unitPrice: 100_000,
    quantity: 1,
    total: 100_000,
    stock: 20,
    isFlash: false,
    partnerOwned: false,
    ...o,
  });
  const cartOf = (items: ReturnType<typeof line>[]) => ({ items, subtotal: items.reduce((s, l) => s + (l.total as number), 0), discount: 0, freeship: false, couponCode: null });
  const configOf = (on: boolean) => ({ get: jest.fn(async (k: string, d: unknown) => (k === 'commerce.green_box_enabled' ? on : d)) });
  const comboStub = () => ({
    computeForStorefront: jest.fn().mockResolvedValue({ total: 0, perLine: {} }),
    computeWithGroups: jest.fn().mockResolvedValue({ total: 0, perLine: {}, groups: [] }),
  });
  const three = [line(1), line(2), line(3)];

  it('cờ tắt: báo giá không có greenBoxDiscount, chỉ một lời gọi combo như cũ', async () => {
    const combo = comboStub();
    const { svc } = build({ cartData: cartOf(three), combo: combo as never, systemConfig: configOf(false) });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q).not.toHaveProperty('greenBoxDiscount');
    expect(q.comboDiscount).toBe(0);
    expect(combo.computeForStorefront).toHaveBeenCalledTimes(1);
    expect(combo.computeWithGroups).not.toHaveBeenCalled();
  });

  it('cờ bật, 3 món: báo giá giảm 3% trong comboDiscount, tổng = tiền hàng − giảm', async () => {
    const { svc } = build({ cartData: cartOf(three), combo: comboStub() as never, systemConfig: configOf(true) });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.greenBoxDiscount).toBe(9_000);
    expect(q.comboDiscount).toBe(9_000);
    expect(q.total).toBe(300_000 - 9_000);
  });

  it('mã giảm giá xét đơn tối thiểu trên tiền hàng sau Hộp Xanh', async () => {
    const validateAndCompute = jest.fn().mockResolvedValue({ discount: 10_000, freeship: false });
    const { svc } = build({ cartData: { ...cartOf(three), couponCode: 'XANH10' }, combo: comboStub() as never, systemConfig: configOf(true), validateAndCompute });
    await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(validateAndCompute.mock.calls[0]![2]).toBe(291_000);
  });

  it('đặt đơn: khoản giảm vào Order.comboDiscount và từng dòng (OrderItem.total, paidTotal), tổng dòng = tổng đơn', async () => {
    const { svc, orderCreate } = build({ cartData: cartOf(three), combo: comboStub() as never, systemConfig: configOf(true) });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    const data = orderCreate.mock.calls[0]![0].data;
    expect(data.comboDiscount).toBe(9_000);
    expect(data.discount).toBe(9_000);
    const items = data.items.create as Array<{ total: number; paidTotal: number }>;
    expect(items.map((i) => i.total)).toEqual([97_000, 97_000, 97_000]);
    expect(items.reduce((s, i) => s + i.paidTotal, 0)).toBe(data.subtotal - data.discount);
  });

  it('giỏ tụt bậc giữa lúc xem và lúc đặt (tổng tăng so với số khách thấy): chặn bằng "tổng đã đổi", không đặt với số cũ', async () => {
    // Khách thấy 291.000đ (3 món, giảm 3%); tới lúc đặt món thứ ba vào Giờ vàng (99.000đ) nên không còn được đếm: 2 món, mất bậc, tổng 299.000đ.
    const { svc, orderCreate } = build({
      cartData: cartOf([line(1), line(2), line(3, { isFlash: true, unitPrice: 99_000, total: 99_000 })]),
      combo: comboStub() as never,
      systemConfig: configOf(true),
    });
    await expect(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', expectedTotal: 291_000 } as never)).rejects.toThrow(/291\.000/);
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('dòng Giờ vàng và dòng thiếu tồn không được đếm', async () => {
    const { svc } = build({
      cartData: cartOf([line(1), line(2), line(3, { isFlash: true }), line(4, { stock: 0 })]),
      combo: comboStub() as never,
      systemConfig: configOf(true),
    });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.greenBoxDiscount).toBe(0);
  });
});

describe('CheckoutService: quà tặng dùng thử 0đ theo mốc (commerce.gift_trial_enabled)', () => {
  const { giftTrialBase, giftTrialSummary } = jest.requireActual('../gift-tiers/gift-trial') as typeof import('../gift-tiers/gift-trial');
  const SETTINGS = { enabled: true, minOrder: 299_000, options: [{ variationId: 'g1', minOrder: 299_000 }] };
  const STOCK = new Map([['g1', { variationId: 'g1', productName: 'Khăn giấy tre', variationName: 'Gói bỏ túi', slug: 'khan-giay-tre', thumbnail: null }]]);
  const giftStub = (choice: string | null = null) => ({
    settings: jest.fn().mockResolvedValue(SETTINGS),
    summaryFor: jest.fn(async (_u: string, lines: Array<{ total: number }>) => giftTrialSummary(SETTINGS, giftTrialBase(lines), STOCK, choice)),
  });
  const cartOf = (total: number) => ({
    items: [{ id: 'ci1', variationId: 'v1', productId: 'p1', productName: 'Nước giặt', variationName: '2L', unitPrice: total, quantity: 1, total, stock: 9, isFlash: false }],
    subtotal: total,
    discount: 0,
    freeship: false,
    couponCode: null,
  });
  const codeOf = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return ((e as ConflictException).getResponse() as { code?: string }).code;
    }
    return 'NO_THROW';
  };

  it('không nạp GiftTrialService (cờ tắt): báo giá không có giftTrial, đơn không có dòng quà', async () => {
    const { svc, orderCreate } = build({ cartData: cartOf(320_000) });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q).not.toHaveProperty('giftTrial');
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect((orderCreate.mock.calls[0]![0].data.items.create as unknown[]).length).toBe(1);
  });

  it('báo giá kèm khối quà tính trên đúng phần hàng đang đặt', async () => {
    const { svc } = build({ cartData: cartOf(320_000), giftTrial: giftStub() });
    const q = await svc.quote('u1', { addressId: 'addr1' } as never);
    expect(q.giftTrial).toMatchObject({ base: 320_000, selectedVariationId: 'g1', shortfall: 0 });
  });

  it('đặt đơn kèm quà khách thấy: thêm một dòng 0đ (isGift), giữ 1 đơn vị kho quà, tiền đơn không đổi, xoá lựa chọn ở giỏ', async () => {
    const { svc, orderCreate, executeRaw, prisma } = build({ cartData: cartOf(320_000), giftTrial: giftStub() });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', giftVariationId: 'g1' } as never);
    const data = orderCreate.mock.calls[0]![0].data;
    const items = data.items.create as Array<Record<string, unknown>>;
    expect(items).toHaveLength(2);
    expect(items[1]).toEqual({
      variationId: 'g1',
      productName: 'Khăn giấy tre',
      productSlug: 'khan-giay-tre',
      variationName: 'Gói bỏ túi',
      unitPrice: 0,
      quantity: 1,
      total: 0,
      paidTotal: 0,
      pointsDiscount: 0,
      flashSaleItemId: null,
      isGift: true,
    });
    expect(data.subtotal).toBe(320_000);
    expect(data.total).toBe(320_000 + data.shippingFee - data.discount);
    // Lần giữ kho thứ hai là của quà (sau dòng hàng), đúng 1 đơn vị.
    const reserveCalls = executeRaw.mock.calls.filter((c: unknown[]) => String((c[0] as string[]).join('?')).includes('"reservedStock" = "reservedStock" +'));
    expect(reserveCalls.map((c: unknown[]) => c.slice(1))).toEqual([
      [1, 1, 'v1', 1],
      [1, 1, 'g1', 1],
    ]);
    expect((prisma as unknown as { cart: { updateMany: jest.Mock } }).cart.updateMany).toHaveBeenCalledWith({ where: { userId: 'u1', giftChoice: { not: null } }, data: { giftChoice: null } });
  });

  it('quà khách gửi lên chưa mở với phần hàng này: 409 GIFT_TRIAL_CHANGED, không ghi đơn', async () => {
    const { svc, orderCreate } = build({ cartData: cartOf(250_000), giftTrial: giftStub() });
    expect(await codeOf(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', giftVariationId: 'g1' } as never))).toBe('GIFT_TRIAL_CHANGED');
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('quà khách đã thấy vừa hết lúc giữ kho: 409 GIFT_TRIAL_UNAVAILABLE (cả đơn rollback)', async () => {
    const executeRaw = jest.fn().mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => (values.includes('g1') ? 0 : 1));
    const { svc, orderCreate } = build({ cartData: cartOf(320_000), giftTrial: giftStub(), executeRaw });
    expect(await codeOf(svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', giftVariationId: 'g1' } as never))).toBe('GIFT_TRIAL_UNAVAILABLE');
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('app cũ không gửi trường quà: theo lựa chọn ở giỏ; quà hết thì đặt không kèm quà (app cũ không hứa quà)', async () => {
    const executeRaw = jest.fn().mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => (values.includes('g1') ? 0 : 1));
    const { svc, orderCreate } = build({ cartData: cartOf(320_000), giftTrial: giftStub(), executeRaw });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD' } as never);
    expect((orderCreate.mock.calls[0]![0].data.items.create as unknown[]).length).toBe(1);
  });

  it('khách chọn không nhận quà (null): không dòng quà, không giữ kho quà', async () => {
    const { svc, orderCreate, executeRaw } = build({ cartData: cartOf(320_000), giftTrial: giftStub() });
    await svc.placeOrder('u1', { addressId: 'addr1', paymentMethod: 'COD', giftVariationId: null } as never);
    expect((orderCreate.mock.calls[0]![0].data.items.create as unknown[]).length).toBe(1);
    expect(executeRaw.mock.calls.some((c: unknown[]) => c.includes('g1'))).toBe(false);
  });
});


describe('CheckoutService.placeOrder — quà vòng quay (cờ tắt/bật, đơn chỉ quà)', () => {
  const GIFT = {
    claimId: 'c1', variationId: 'vg', label: 'Quà', productName: 'Khăn tre', productSlug: 'khan-tre', variationName: 'V', imageUrl: null,
    expiresAt: new Date(Date.now() + 86_400_000), freeshipThresholdVnd: 199_000, themeKey: 'christmas', stock: 5, flatFee: 19_000,
  };
  const body = (extra: Record<string, unknown> = {}) => ({ addressId: 'addr1', paymentMethod: 'COD', ...extra }) as never;

  it('cờ tắt (không có quà đang chờ) mà khách gửi eventGiftClaimId: 409 EVENT_GIFT_CHANGED, không tạo đơn, không trừ kho', async () => {
    const eventGifts = { pending: jest.fn().mockResolvedValue(null) };
    const { svc, orderCreate, executeRaw } = build({ eventGifts });
    await expect(svc.placeOrder('u1', body({ eventGiftClaimId: 'c1' }))).rejects.toMatchObject({ response: { code: 'EVENT_GIFT_CHANGED' } });
    expect(orderCreate).not.toHaveBeenCalled();
    expect(executeRaw).not.toHaveBeenCalled();
  });

  it('cờ tắt và không gửi eventGiftClaimId: đơn thường, không dòng quà', async () => {
    const eventGifts = { pending: jest.fn().mockResolvedValue(null) };
    const { svc, orderCreate } = build({ eventGifts });
    await svc.placeOrder('u1', body());
    const items = orderCreate.mock.calls[0][0].data.items.create as { isGift?: boolean }[];
    expect(items.some((i) => i.isGift)).toBe(false);
  });

  it('giỏ rỗng, khách đặt đích danh quà: một đơn 0đ có đúng một dòng quà, giữ 1 tồn kho', async () => {
    const eventGifts = { pending: jest.fn().mockResolvedValue(GIFT) };
    const { svc, prisma, orderCreate, executeRaw } = build({ eventGifts, cartData: { ...CART, items: [], subtotal: 0 } });
    const claimUpdate = jest.fn().mockResolvedValue({ count: 1 });
    (prisma as unknown as { seasonalEventGiftClaim: unknown }).seasonalEventGiftClaim = { updateMany: claimUpdate };
    await svc.placeOrder('u1', body({ eventGiftClaimId: 'c1' }));
    expect(claimUpdate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'REDEEMED' }) }));
    const data = orderCreate.mock.calls[0][0].data;
    const items = data.items.create as { isGift?: boolean; unitPrice: number; quantity: number; variationId: string }[];
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ isGift: true, unitPrice: 0, quantity: 1, variationId: 'vg' });
    expect(data.subtotal).toBe(0);
    expect(executeRaw).toHaveBeenCalled();
  });

  it('SĐT nhận hàng đã nhận quà của sự kiện (tài khoản khác): 409, không tạo đơn, không giữ kho', async () => {
    const eventGifts = { pending: jest.fn().mockResolvedValue(GIFT) };
    const { svc, prisma, orderCreate, executeRaw } = build({ eventGifts });
    (prisma.$queryRaw as unknown as jest.Mock).mockImplementation(async (strings: TemplateStringsArray) =>
      strings.join('?').includes('"seasonal_event_gift_claims"') ? [{ used: 1, max: 1 }] : [{ id: 'u1' }],
    );
    await expect(svc.placeOrder('u1', body({ eventGiftClaimId: 'c1' }))).rejects.toMatchObject({
      response: { code: 'EVENT_GIFT_CHANGED', message: expect.stringContaining('đã nhận quà của sự kiện') },
    });
    expect(orderCreate).not.toHaveBeenCalled();
    expect(executeRaw.mock.calls.every((c: unknown[]) => (c[0] as string[]).join('?').includes('pg_advisory_xact_lock'))).toBe(true);
  });

  it('đơn có quà vòng quay: ghi event_wheel_order trong cùng transaction, nối về claimId để bàn admin tính theo nguồn mời', async () => {
    const eventGifts = { pending: jest.fn().mockResolvedValue(GIFT) };
    const { svc, prisma, analytics } = build({ eventGifts, cartData: { ...CART, items: [], subtotal: 0 } });
    (prisma as unknown as { seasonalEventGiftClaim: unknown }).seasonalEventGiftClaim = { updateMany: jest.fn().mockResolvedValue({ count: 1 }) };
    await svc.placeOrder('u1', body({ eventGiftClaimId: 'c1' }));
    const events = (analytics.record as jest.Mock).mock.calls.map((c) => c[1]);
    const ev = events.find((e) => e.eventName === 'event_wheel_order');
    expect(ev).toMatchObject({ userId: 'u1', props: expect.objectContaining({ claimId: 'c1', subtotal: 0 }) });
    expect(typeof ev.props.orderId).toBe('string');
  });

  it('đơn không có quà vòng quay: không ghi event_wheel_order', async () => {
    const eventGifts = { pending: jest.fn().mockResolvedValue(null) };
    const { svc, analytics } = build({ eventGifts });
    await svc.placeOrder('u1', body());
    expect((analytics.record as jest.Mock).mock.calls.some((c) => c[1].eventName === 'event_wheel_order')).toBe(false);
  });

  it('giỏ rỗng và không đặt đích danh quà: 400, không sinh đơn quà', async () => {
    const eventGifts = { pending: jest.fn().mockResolvedValue(GIFT) };
    const { svc, orderCreate } = build({ eventGifts, cartData: { ...CART, items: [], subtotal: 0 } });
    await expect(svc.placeOrder('u1', body())).rejects.toBeDefined();
    expect(orderCreate).not.toHaveBeenCalled();
  });
});

describe('CheckoutService — Mini App đặt COD qua Checkout SDK của Zalo', () => {
  const place = (svc: CheckoutService, paymentMethod: string, gate: { configured: boolean } | null, platform: 'miniapp' | 'web' = 'miniapp') =>
    svc.placeOrder('u1', { addressId: 'addr1', paymentMethod } as never, undefined, platform, undefined, null, gate);
  const caught = async (p: Promise<unknown>) =>
    (await p.then(
      () => null,
      (e: unknown) => e,
    )) as { getStatus: () => number; getResponse: () => { code?: string } } | null;
  const queued = (p: unknown) => (p as { enqueuePush: jest.Mock }).enqueuePush;

  it('đơn có tiền: tạo PENDING_PAYMENT + COD + UNPAID, chưa đẩy kho, chưa báo ai', async () => {
    const { svc, orderCreate, pancake, gomdon, notifications, affiliate } = build({ total: 100 });
    await place(svc, 'COD', { configured: true });
    const data = orderCreate.mock.calls[0][0].data;
    expect(data).toMatchObject({ status: 'PENDING_PAYMENT', paymentMethod: 'COD' });
    expect(data.paymentStatus).not.toBe('PAID');
    expect(queued(pancake)).not.toHaveBeenCalled();
    expect(queued(gomdon)).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
    expect(affiliate.notifyCommissionCreated).not.toHaveBeenCalled();
  });

  it('có hàng Thực phẩm: chỉ chờ xác nhận tới hạn đặt của ngày giao; web COD không có hạn này', async () => {
    const foodCart = { ...CART, items: [{ ...CART.items[0]!, foodLine: true }] };
    const anyArea = { get: jest.fn(async (k: string, fb?: unknown) => (k === 'zones.hcm_only_enabled' ? false : fb)) };
    const mini = build({ total: 100, cartData: foodCart as never, systemConfig: anyArea });
    await place(mini.svc, 'COD', { configured: true });
    const data = mini.orderCreate.mock.calls[0][0].data;
    const hold = data.paymentHoldUntil as Date;
    expect(hold).toEqual(deliveryConfirmDeadline(data.shippingAddress));
    expect(hold.getTime()).toBeGreaterThan(Date.now());
    const web = build({ total: 100, cartData: foodCart as never, systemConfig: anyArea });
    await place(web.svc, 'COD', null, 'web');
    expect(web.orderCreate.mock.calls[0][0].data.paymentHoldUntil).toBeNull();
  });

  it('web (không có cổng Mini): COD vẫn CONFIRMED và đẩy kho ngay như cũ', async () => {
    const { svc, orderCreate, pancake, notifications } = build({ total: 100 });
    await place(svc, 'COD', null, 'web');
    expect(orderCreate.mock.calls[0][0].data).toMatchObject({ status: 'CONFIRMED', paymentMethod: 'COD' });
    expect(queued(pancake)).toHaveBeenCalledWith('o1');
    expect(notifications.notify).toHaveBeenCalledWith('u1', 'ORDER_CONFIRMED', { order_code: expect.any(String) });
  });

  it('máy chủ chưa có khoá: 422 ZALO_CHECKOUT_UNAVAILABLE, không tạo đơn, không đụng điểm và ví', async () => {
    const { svc, orderCreate, updateMany, executeRaw } = build({ total: 100 });
    ledger.mockClear();
    const err = await caught(place(svc, 'COD', { configured: false }));
    expect(err!.getStatus()).toBe(422);
    expect(err!.getResponse().code).toBe('ZALO_CHECKOUT_UNAVAILABLE');
    expect(orderCreate).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
    expect(executeRaw).not.toHaveBeenCalled();
    expect(ledger).not.toHaveBeenCalled();
  });

  it.each(['WALLET', 'BANK_TRANSFER', 'ZALOPAY', 'VNPAY'])('đơn có tiền trả bằng %s trong Mini App: 400 PAYMENT_METHOD_NOT_ALLOWED, không tạo đơn', async (method) => {
    const { svc, orderCreate } = build({ total: 100, walletBalance: 1_000_000 });
    ledger.mockClear();
    const err = await caught(place(svc, method, { configured: true }));
    expect(err!.getStatus()).toBe(400);
    expect(err!.getResponse().code).toBe('PAYMENT_METHOD_NOT_ALLOWED');
    expect(orderCreate).not.toHaveBeenCalled();
    expect(ledger).not.toHaveBeenCalled();
  });

  it('báo giá trong Mini App chặn mọi cách trả trừ COD; web không đổi', async () => {
    const { svc } = build({ total: 100 });
    const dto = { addressId: 'addr1' } as never;
    const mini = await runInClientChannel({ miniapp: true, hideRestricted: false }, () => svc.quote('u1', dto));
    const blocked = mini.blockedPaymentMethods as Record<string, string>;
    expect(blocked.COD).toBeUndefined();
    for (const method of ['BANK_TRANSFER', 'ZALOPAY']) expect(blocked[method]).toContain('chỉ trả tiền khi nhận hàng');
    const web = await svc.quote('u1', dto);
    expect(web.blockedPaymentMethods).toEqual({});
  });
});
