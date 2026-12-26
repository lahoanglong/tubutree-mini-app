import { OpsInboxService } from './ops-inbox.service';
import { partialRefundWhere, reviewQueueWhere } from '../external-points/external-points-attention';
import { UNCATEGORIZED_ON_SALE_WHERE } from '../catalog/public-product';
import type { PrismaService } from '../../prisma/prisma.service';
import type { MerchantFulfilmentService } from '../merchant/merchant-fulfilment.service';
import { OPEN_CUSTOMER_REFUND_STATUSES } from '../orders/refund-queue';
import { CONSIGNMENT_PENDING_LINK_WHERE } from '../merchant/merchant-pancake-link';
import { buildAdminOrderWhere } from '../admin/admin-order-filter';
import type { SystemConfigService } from '../system-config/system-config.service';
import {
  WASTE_PERKS_PENDING_WHERE,
  WASTE_POINTS_PENDING_WHERE,
  WASTE_TO_COUNT_WHERE,
  WASTE_UNMATCHED_OPEN_WHERE,
  wasteCustomerBlockedWhere,
  wasteGiftOverdueWhere,
  wasteOrderMismatchWhere,
  wasteTransitOverdueWhere,
} from '../waste-exchange/core/waste-queue-filters';

const build = (
  over: { products?: number; links?: number; slips?: number; settle?: number; refunds?: number; communityPending?: number; unanswered?: number; invoices?: number; toPay?: number; dealerPending?: number; dealerToPay?: number; extReview?: number; extAttempts?: number; extPartial?: number; extClosed?: number; extStuck?: number; extPhotos?: number; config?: Record<string, unknown>; noConfig?: boolean; supportUnforwarded?: number; deletions?: number; shifts?: number; creditReports?: number; b2b?: number; stores?: number; returnsPending?: number; storeOldest?: Date; returnsOldest?: Date; deletionsOldest?: Date; shiftsOldest?: Date; creditOldest?: Date; articles?: number; articleOldest?: Date; comments?: number; commentOldest?: Date; partner?: { count: number; oldestAt: Date | null }; bridge?: { state: string; since: Date }; bridgeUrl?: string } = {},
) => {
  const zero = { count: jest.fn().mockResolvedValue(0) };
  const orderCount = jest.fn((args?: { where?: { paymentMethod?: string } }) => Promise.resolve(args?.where?.paymentMethod === 'BANK_TRANSFER' ? 0 : (over.invoices ?? 0)));
  const postCount = jest.fn().mockResolvedValue(over.communityPending ?? 0);
  // returnsToReceive dùng template literal (đối số đầu là mảng chuỗi); câu hỏi chưa trả lời dùng Prisma.sql.
  const queryRaw = jest.fn((q: unknown) => Promise.resolve([{ n: !Array.isArray(q) && String((q as { sql: string }).sql).includes('feed_posts') ? (over.unanswered ?? 0) : 0 }]));
  const config = { get: jest.fn(async (key: string, fallback?: unknown) => (over.config && key in over.config ? over.config[key] : key === 'chat.enabled' ? true : fallback)) };
  const productCount = jest.fn((args?: { where?: { images?: unknown } }) => Promise.resolve(args?.where?.images ? 0 : (over.products ?? 0)));
  const linkCount = jest.fn().mockResolvedValue(over.links ?? 0);
  const payoutCount = jest.fn().mockResolvedValue(over.slips ?? 0);
  const withdrawalCount = jest.fn((args: { where: { status: string } }) => Promise.resolve(args.where.status === 'APPROVED' ? (over.toPay ?? 0) : 0));
  const refundCount = jest.fn().mockResolvedValue(over.refunds ?? 0);
  const dealerClaimCount = jest.fn((args: { where: { status: string } }) =>
    Promise.resolve(args.where.status === 'APPROVED' ? (over.dealerToPay ?? 0) : args.where.status === 'PENDING' ? (over.dealerPending ?? 0) : 0),
  );
  // R52: hàng "Đang kiểm duyệt" nay là OR [REVIEW, đã cộng + tranh chấp]; hàng "kẹt" cũng là OR nhưng bắt đầu bằng điều kiện state PENDING/…, nên nhận ra theo phần tử đầu.
  const extClaimCount = jest.fn((args: { where: { state?: string; reviewReason?: unknown; OR?: Array<{ state?: string }> } }) =>
    Promise.resolve(
      args.where.OR?.[0]?.state === 'REVIEW' ? (over.extReview ?? 0) : args.where.reviewReason ? (over.extPartial ?? 0) : args.where.OR ? (over.extStuck ?? 0) : (over.extClosed ?? 0),
    ),
  );
  const extAttemptCount = jest.fn().mockResolvedValue(over.extAttempts ?? 0);
  const extPhotoCount = jest.fn().mockResolvedValue(over.extPhotos ?? 0);
  const wasteReqCount = jest.fn().mockResolvedValue(0);
  const unmatchedCount = jest.fn().mockResolvedValue(0);
  const pointCount = jest.fn().mockResolvedValue(0);
  const giftCount = jest.fn().mockResolvedValue(0);
  const supportConvCount = jest.fn().mockResolvedValue(over.supportUnforwarded ?? 0);
  const bridgeFind = jest.fn().mockResolvedValue(over.bridge ?? null);
  const articleCount = jest.fn().mockResolvedValue(over.articles ?? 0);
  const commentCount = jest.fn().mockResolvedValue(over.comments ?? 0);
  const partnerSummary = jest.fn().mockResolvedValue(over.partner ?? { count: 0, oldestAt: null });
  const prisma = {
    article: { count: articleCount, findFirst: jest.fn().mockResolvedValue(over.articleOldest ? { updatedAt: over.articleOldest } : null) },
    articleComment: { count: commentCount, findFirst: jest.fn().mockResolvedValue(over.commentOldest ? { createdAt: over.commentOldest } : null) },
    product: { count: productCount },
    order: { count: orderCount, findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
    storefront: { count: jest.fn().mockResolvedValue(over.stores ?? 0), findFirst: jest.fn().mockResolvedValue(over.storeOldest ? { publishedAt: over.storeOldest, createdAt: new Date('2026-01-01T00:00:00Z') } : null) },
    communityReport: { count: jest.fn().mockResolvedValue(0) },
    feedPost: { count: postCount },
    orderCustomerRefund: { count: refundCount },
    returnRequest: { count: jest.fn().mockResolvedValue(over.returnsPending ?? 0), findFirst: jest.fn().mockResolvedValue(over.returnsOldest ? { createdAt: over.returnsOldest } : null) },
    dealerApplication: zero,
    b2bInquiry: { count: jest.fn().mockResolvedValue(over.b2b ?? 0) },
    dealerRewardClaim: { count: dealerClaimCount },
    payout: { count: withdrawalCount },
    wasteRequest: { count: wasteReqCount },
    wasteUnmatchedParcel: { count: unmatchedCount },
    wastePoint: { count: pointCount },
    wasteGiftRedemption: { count: giftCount },
    merchantPancakeLink: { count: linkCount },
    merchantPayout: { count: payoutCount },
    externalPointsClaim: { count: extClaimCount },
    externalClaimAttempt: { count: extAttemptCount },
    externalPhotoClaim: { count: extPhotoCount },
    supportConversation: { count: supportConvCount },
    supportBridgeStatus: { findUnique: bridgeFind },
    accountDeletionRequest: { count: jest.fn().mockResolvedValue(over.deletions ?? 0), findFirst: jest.fn().mockResolvedValue(over.deletionsOldest ? { createdAt: over.deletionsOldest } : null) },
    shift: { count: jest.fn().mockResolvedValue(over.shifts ?? 0), findFirst: jest.fn().mockResolvedValue(over.shiftsOldest ? { createdAt: over.shiftsOldest } : null) },
    dealerCreditPaymentReport: { count: jest.fn().mockResolvedValue(over.creditReports ?? 0), findFirst: jest.fn().mockResolvedValue(over.creditOldest ? { createdAt: over.creditOldest } : null) },
    $queryRaw: queryRaw,
  } as unknown as PrismaService;
  const merchant = {
    countOverdue: jest.fn().mockResolvedValue(0),
    countStoresToSettle: jest.fn().mockResolvedValue(over.settle ?? 0),
  } as unknown as MerchantFulfilmentService;
  const svc = new OpsInboxService(prisma, merchant, over.noConfig ? undefined : (config as unknown as SystemConfigService), { get: (k: string) => (k.startsWith('OPS_') ? 0 : (over.bridgeUrl ?? 'http://bridge:3110')) } as never, { summary: partnerSummary } as never);
  return { svc, articleCount, commentCount, partnerSummary, config, dealerClaimCount, productCount, linkCount, payoutCount, withdrawalCount, refundCount, merchant, orderCount, postCount, queryRaw, extClaimCount, extAttemptCount, extPhotoCount, wasteReqCount, unmatchedCount, pointCount, giftCount, supportConvCount, bridgeFind };
};

describe('OpsInboxService — đơn đối tác đẩy lỗi, bài và bình luận Cẩm nang chờ duyệt', () => {
  const find = (res: { items: { key: string; count: number; oldestAt?: string }[] }, key: string) => res.items.find((i) => i.key === key);
  const at = new Date('2026-12-20T03:00:00.000Z');

  it('ADMIN thấy cả ba, đếm đúng điều kiện của danh sách mở ra, kèm mốc chờ lâu nhất', async () => {
    const { svc, articleCount, commentCount, partnerSummary } = build({ articles: 2, articleOldest: at, comments: 4, commentOldest: at, partner: { count: 3, oldestAt: at } });

    const res = await svc.counts({ role: 'ADMIN' });

    expect(find(res, 'partnerPushFailed')).toEqual({ key: 'partnerPushFailed', count: 3, oldestAt: at.toISOString() });
    expect(find(res, 'articlesInReview')).toEqual({ key: 'articlesInReview', count: 2, oldestAt: at.toISOString() });
    expect(find(res, 'articleCommentsPending')).toEqual({ key: 'articleCommentsPending', count: 4, oldestAt: at.toISOString() });
    expect(articleCount).toHaveBeenCalledWith({ where: { status: 'IN_REVIEW' } });
    expect(commentCount).toHaveBeenCalledWith({ where: { status: 'PENDING' } });
    expect(partnerSummary).toHaveBeenCalledTimes(1);
  });

  it('MARKETING chỉ thấy bình luận (duyệt được); đăng bài và đơn đối tác là việc của ADMIN', async () => {
    const { svc, articleCount, partnerSummary } = build({ articles: 2, comments: 4, partner: { count: 3, oldestAt: null } });

    const res = await svc.counts({ role: 'STAFF', staffPermissions: ['MARKETING'] });

    expect(find(res, 'articleCommentsPending')?.count).toBe(4);
    expect(find(res, 'articlesInReview')).toBeUndefined();
    expect(find(res, 'partnerPushFailed')).toBeUndefined();
    expect(articleCount).not.toHaveBeenCalled();
    expect(partnerSummary).not.toHaveBeenCalled();
  });

  it('nhóm khác không thấy thẻ nào trong ba thẻ', async () => {
    const res = await build({ articles: 1, comments: 1 }).svc.counts({ role: 'STAFF', staffPermissions: ['CSKH', 'KHO', 'KE_TOAN'] });
    for (const k of ['partnerPushFailed', 'articlesInReview', 'articleCommentsPending']) expect(find(res, k)).toBeUndefined();
  });
});

describe('OpsInboxService — merchantProducts', () => {
  it('R3-MERCHANT-4: đếm cả sản phẩm đang bán có bản sửa chờ duyệt, cùng điều kiện với màn Duyệt SP đối tác', async () => {
    const { svc, productCount } = build({ products: 3 });

    const res = await svc.counts({ role: 'ADMIN' });

    expect(res.items.find((i) => i.key === 'merchantProducts')?.count).toBe(3);
    expect(productCount).toHaveBeenCalledWith({
      where: { OR: [{ approvalStatus: 'PENDING_REVIEW' }, { editDraft: { isNot: null } }] },
    });
  });
});

describe('OpsInboxService — customerRefunds', () => {
  it('R4-ADMIN-3: đếm đúng tập "Đang mở" của hàng đợi Hoàn tiền khách (một nguồn với bộ lọc và huy hiệu tab)', async () => {
    const { svc, refundCount } = build({ refunds: 4 });

    const res = await svc.counts({ role: 'ADMIN' });

    expect(res.items.find((i) => i.key === 'customerRefunds')?.count).toBe(4);
    expect(refundCount).toHaveBeenCalledWith({ where: { status: { in: [...OPEN_CUSTOMER_REFUND_STATUSES] } } });
    expect([...OPEN_CUSTOMER_REFUND_STATUSES]).toEqual(['UNVERIFIED', 'PENDING', 'PROCESSING']);
  });
});

describe('OpsInboxService — việc với đối tác (R4-ADMIN-7)', () => {
  it('đếm liên kết ký gửi (takeover) đang chờ admin xác nhận, cùng điều kiện với bộ lọc ở màn Duyệt SP đối tác', async () => {
    const { svc, linkCount } = build({ links: 2 });

    const res = await svc.counts({ role: 'ADMIN' });

    expect(res.items.find((i) => i.key === 'consignmentPending')?.count).toBe(2);
    expect(linkCount).toHaveBeenCalledWith({ where: CONSIGNMENT_PENDING_LINK_WHERE });
    expect(CONSIGNMENT_PENDING_LINK_WHERE).toEqual({ takeover: true, consignmentConfirmedAt: null, unlinkedAt: null });
  });

  it('đếm gian hàng có khoản đã đủ hạn chờ lập phiếu và phiếu đối soát đang chờ chuyển/thu', async () => {
    const { svc, payoutCount, merchant } = build({ settle: 3, slips: 4 });
    const now = new Date('2026-10-14T03:00:00.000Z');

    const res = await svc.counts({ role: 'ADMIN' }, now);

    expect(res.items.find((i) => i.key === 'merchantToSettle')?.count).toBe(3);
    expect(res.items.find((i) => i.key === 'merchantPayoutsPending')?.count).toBe(4);
    expect(merchant.countStoresToSettle).toHaveBeenCalledWith(now);
    expect(payoutCount).toHaveBeenCalledWith({ where: { status: 'PENDING' } });
  });

  it('chỉ ADMIN thấy các việc này; nhân viên không thấy và không tốn truy vấn đếm', async () => {
    const { svc, linkCount, payoutCount, merchant } = build({ links: 1, slips: 1, settle: 1 });

    const staff = await svc.counts({ role: 'STAFF', staffPermissions: ['CSKH', 'KHO'] });

    const keys = staff.items.map((i) => i.key);
    expect(keys).not.toContain('consignmentPending');
    expect(keys).not.toContain('merchantToSettle');
    expect(keys).not.toContain('merchantPayoutsPending');
    expect(linkCount).not.toHaveBeenCalled();
    expect(payoutCount).not.toHaveBeenCalled();
    expect(merchant.countStoresToSettle).not.toHaveBeenCalled();
  });
});

describe('OpsInboxService — cộng đồng và hoá đơn VAT (launch review D1-08, D1-17)', () => {
  const count = (res: { items: { key: string; count: number }[] }, key: string) => res.items.find((i) => i.key === key)?.count;

  it('communityPending: đếm bài PENDING, đúng điều kiện hàng chờ ở tab Cộng đồng', async () => {
    const { svc, postCount } = build({ communityPending: 5 });

    const res = await svc.counts({ role: 'ADMIN' });

    expect(count(res, 'communityPending')).toBe(5);
    expect(postCount).toHaveBeenCalledWith({ where: { status: 'PENDING' } });
  });

  it('communityUnanswered: đếm câu hỏi chưa ai trả lời quá 24 giờ (mặc định) theo giờ của lần gọi', async () => {
    const { svc, queryRaw } = build({ unanswered: 3 });
    const now = new Date('2026-10-17T12:00:00.000Z');

    const res = await svc.counts({ role: 'ADMIN' }, now);

    expect(count(res, 'communityUnanswered')).toBe(3);
    const call = queryRaw.mock.calls.map((c) => c[0] as { sql?: string; values?: unknown[] }).find((q) => !Array.isArray(q) && q.sql?.includes('feed_posts'))!;
    expect(call.values).toEqual([new Date('2026-10-16T12:00:00.000Z')]);
  });

  it('communityUnanswered: khoá community.unanswered_alert_hours đổi ngưỡng', async () => {
    const { svc, queryRaw } = build({ config: { 'community.unanswered_alert_hours': 12 } });

    await svc.counts({ role: 'ADMIN' }, new Date('2026-10-17T12:00:00.000Z'));

    const call = queryRaw.mock.calls.map((c) => c[0] as { sql?: string; values?: unknown[] }).find((q) => !Array.isArray(q) && q.sql?.includes('feed_posts'))!;
    expect(call.values).toEqual([new Date('2026-10-17T00:00:00.000Z')]);
  });

  it('invoicePending: đếm đơn VAT chờ xuất bằng ĐÚNG điều kiện bộ lọc "VAT chờ xuất" của tab Đơn hàng', async () => {
    const { svc, orderCount } = build({ invoices: 2 });

    const res = await svc.counts({ role: 'ADMIN' });

    expect(count(res, 'invoicePending')).toBe(2);
    expect(orderCount).toHaveBeenCalledWith({ where: buildAdminOrderWhere({ invoice: 'pending' }) });
    expect(buildAdminOrderWhere({ invoice: 'pending' })).toEqual({
      invoiceStatus: { in: ['REQUESTED', 'FAILED'] },
      status: { notIn: ['CANCELLED', 'RETURNED'] },
      paymentStatus: { not: 'REFUNDED' },
    });
  });

  it('KE_TOAN thấy VAT chờ xuất (kế toán bấm "Đã xuất hoá đơn"), đếm cùng điều kiện với ADMIN', async () => {
    const { svc, orderCount } = build({ invoices: 3 });

    const res = await svc.counts({ role: 'STAFF', staffPermissions: ['KE_TOAN'] });

    expect(count(res, 'invoicePending')).toBe(3);
    expect(orderCount).toHaveBeenCalledWith({ where: buildAdminOrderWhere({ invoice: 'pending' }) });
  });

  it('CSKH thấy 2 khoá cộng đồng nhưng không thấy VAT (việc của kế toán); không tốn truy vấn cho khoá không thấy', async () => {
    const { svc, postCount, queryRaw } = build({ communityPending: 1, unanswered: 1, invoices: 1 });

    const res = await svc.counts({ role: 'STAFF', staffPermissions: ['CSKH'] });

    const keys = res.items.map((i) => i.key);
    expect(keys).toEqual(expect.arrayContaining(['communityPending', 'communityUnanswered']));
    expect(keys).not.toContain('invoicePending');
    expect(postCount).toHaveBeenCalledTimes(1);
    expect(queryRaw.mock.calls.some((c) => !Array.isArray(c[0]) && (c[0] as { sql: string }).sql.includes('feed_posts'))).toBe(true);
  });

  it('KHO và nhân viên chưa có nhóm không thấy khoá cộng đồng, và các truy vấn đếm không chạy', async () => {
    const { svc, postCount, queryRaw } = build({ communityPending: 1, unanswered: 1 });

    const kho = await svc.counts({ role: 'STAFF', staffPermissions: ['KHO'] });
    const none = await svc.counts({ role: 'STAFF', staffPermissions: [] });

    for (const res of [kho, none]) {
      const keys = res.items.map((i) => i.key);
      expect(keys).not.toContain('communityPending');
      expect(keys).not.toContain('communityUnanswered');
    }
    expect(postCount).not.toHaveBeenCalled();
    expect(queryRaw.mock.calls.some((c) => !Array.isArray(c[0]) && (c[0] as { sql: string }).sql.includes('feed_posts'))).toBe(false);
  });
});

describe('OpsInboxService — externalPoints', () => {
  it('cộng claim chờ duyệt, lần gửi mã quá hạn tự ghép, claim đã cộng mà đơn hoàn một phần claim đã cộng mà đơn đã đóng và claim PENDING không bao giờ tới hạn', async () => {
    const { svc, extAttemptCount, extClaimCount } = build({ extReview: 2, extAttempts: 3, extPartial: 1, extClosed: 4, extStuck: 5 });

    const res = await svc.counts({ role: 'ADMIN' }, new Date('2026-10-20T00:00:00.000Z'));

    expect(res.items.find((i) => i.key === 'externalPoints')?.count).toBe(15);
    expect(extClaimCount).toHaveBeenCalledWith({ where: reviewQueueWhere });
    expect(extClaimCount).toHaveBeenCalledWith({ where: { state: 'CREDITED', externalOrder: { status: { in: ['CANCELLED', 'RETURNED', 'DELETED'] } } } });
    expect(extClaimCount).toHaveBeenCalledWith({ where: partialRefundWhere });
    expect(extAttemptCount).toHaveBeenCalledWith({
      where: {
        result: 'UNMATCHED',
        resolvedAt: null,
        OR: [{ externalOrderId: { not: null } }, { createdAt: { lt: new Date('2026-10-17T00:00:00.000Z') } }],
      },
    });
  });

  it('trả parts từng phần (chờ duyệt, lần gửi mã, hoàn một phần, đã đóng, kẹt) và tổng parts đúng bằng số trên thẻ', async () => {
    const { svc } = build({ extReview: 2, extAttempts: 3, extPartial: 1, extClosed: 4, extStuck: 5 });
    const item = (await svc.counts({ role: 'ADMIN' }, new Date('2026-10-20T00:00:00.000Z'))).items.find((i) => i.key === 'externalPoints');
    expect(item?.parts).toEqual({ review: 2, photos: 0, attempts: 3, partial: 1, closed: 4, stale: 5 });
    expect(Object.values(item?.parts ?? {}).reduce((a, b) => a + b, 0)).toBe(item?.count);
  });

  it('chỉ có ảnh đơn khách gửi chờ duyệt: thẻ vẫn hiện, đếm đúng hàng ảnh đang REVIEW', async () => {
    const { svc, extPhotoCount } = build({ extPhotos: 2 });
    const item = (await svc.counts({ role: 'ADMIN' })).items.find((i) => i.key === 'externalPoints');
    expect(item).toMatchObject({ count: 2, parts: { photos: 2 } });
    expect(extPhotoCount).toHaveBeenCalledWith({ where: { state: 'REVIEW' } });
  });

  it('thẻ rỗng thì không có parts; các thẻ khác không bao giờ có parts', async () => {
    const res = await build({ extReview: 0, extAttempts: 0, extPartial: 0, extClosed: 0, extStuck: 0, refunds: 2 }).svc.counts({ role: 'ADMIN' });
    expect(res.items.find((i) => i.key === 'externalPoints')).toEqual({ key: 'externalPoints', count: 0 });
    expect(res.items.find((i) => i.key === 'customerRefunds')).not.toHaveProperty('parts');
  });

  it('mỗi phần chỉ đếm một lần: count và parts dùng chung một lượt truy vấn', async () => {
    const { svc, extClaimCount, extAttemptCount } = build({ extReview: 1 });
    await svc.counts({ role: 'ADMIN' }, new Date('2026-10-20T00:00:00.000Z'));
    expect(extClaimCount).toHaveBeenCalledTimes(4);
    expect(extAttemptCount).toHaveBeenCalledTimes(1);
  });

  it('KE_TOAN và KHO không thấy khoá này (CSKH và ADMIN xử lý)', async () => {
    for (const perms of [['KE_TOAN'], ['KHO'], []]) {
      const res = await build().svc.counts({ role: 'STAFF', staffPermissions: perms });
      expect(res.items.map((i) => i.key)).not.toContain('externalPoints');
    }
  });
});

describe('OpsInboxService — payoutsToPay', () => {
  const count = (res: { items: { key: string; count: number }[] }, key: string) => res.items.find((i) => i.key === key)?.count;

  it('đếm lệnh rút tiền ADMIN đã duyệt, chờ kế toán bấm "Đã chi"; ADMIN và KE_TOAN thấy, các nhóm khác không', async () => {
    const { svc, withdrawalCount } = build({ toPay: 5 });

    const accountant = await svc.counts({ role: 'STAFF', staffPermissions: ['KE_TOAN'] });
    expect(count(accountant, 'payoutsToPay')).toBe(5);
    expect(withdrawalCount).toHaveBeenCalledWith({ where: { status: 'APPROVED' } });
    expect(count(await svc.counts({ role: 'ADMIN' }), 'payoutsToPay')).toBe(5);

    for (const perms of [['CSKH'], ['KHO'], ['MARKETING'], []]) {
      const res = await build({ toPay: 5 }).svc.counts({ role: 'STAFF', staffPermissions: perms });
      expect(res.items.map((i) => i.key)).not.toContain('payoutsToPay');
    }
  });
});

describe('OpsInboxService — dealerClaimsToPay', () => {
  const count = (res: { items: { key: string; count: number }[] }, key: string) => res.items.find((i) => i.key === key)?.count;

  it('đếm thưởng đại lý ADMIN đã duyệt, chờ kế toán bấm "Đã chi" (mark-paid cho KE_TOAN); ADMIN và KE_TOAN thấy, các nhóm khác không', async () => {
    const { svc, dealerClaimCount } = build({ dealerToPay: 3, dealerPending: 7 });

    const accountant = await svc.counts({ role: 'STAFF', staffPermissions: ['KE_TOAN'] });
    expect(count(accountant, 'dealerClaimsToPay')).toBe(3);
    expect(dealerClaimCount).toHaveBeenCalledWith({ where: { status: 'APPROVED' } });
    expect(count(await svc.counts({ role: 'ADMIN' }), 'dealerClaimsToPay')).toBe(3);

    for (const perms of [['CSKH'], ['KHO'], ['MARKETING'], []]) {
      const res = await build({ dealerToPay: 3 }).svc.counts({ role: 'STAFF', staffPermissions: perms });
      expect(res.items.map((i) => i.key)).not.toContain('dealerClaimsToPay');
    }
  });

  it('khoá dealerClaims (chờ DUYỆT) vẫn chỉ đếm PENDING và chỉ ADMIN thấy; kế toán không thấy việc duyệt', async () => {
    const { svc } = build({ dealerToPay: 3, dealerPending: 7 });

    expect(count(await svc.counts({ role: 'ADMIN' }), 'dealerClaims')).toBe(7);
    const accountant = await svc.counts({ role: 'STAFF', staffPermissions: ['KE_TOAN'] });
    expect(accountant.items.map((i) => i.key)).not.toContain('dealerClaims');
  });
});

describe('OpsInboxService — mỗi nhóm việc chỉ thấy hàng đợi mình xử lý được (D1-05)', () => {
  const keysFor = async (perms: string[]) => (await build().svc.counts({ role: 'STAFF', staffPermissions: perms })).items.map((i) => i.key).sort();

  it('MARKETING: bình luận Cẩm nang, các hàng đợi cộng đồng (cùng CSKH) và hai hàng đợi đổi rác của mọi nhân viên', async () => {
    expect(await keysFor(['MARKETING'])).toEqual(['articleCommentsPending', 'communityPending', 'communityReports', 'communityUnanswered', 'wasteToCount', 'wasteUnmatched']);
  });

  it('KE_TOAN: hoàn tiền khách, thưởng đại lý đã duyệt chờ chi, VAT chờ xuất, gian hàng chờ lập phiếu, phiếu đối soát chờ chuyển, rút tiền đã duyệt chờ chi — không thấy rút tiền chờ DUYỆT (việc của ADMIN)', async () => {
    expect(await keysFor(['KE_TOAN'])).toEqual(['bankTransferToConfirm', 'customerRefunds', 'dealerClaimsToPay', 'dealerCreditReported', 'dealerTransferToConfirm', 'invoicePending', 'merchantPayoutsPending', 'merchantToSettle', 'partnerTransferToConfirm', 'paymentUnlinked', 'payoutsToPay', 'wasteToCount', 'wasteUnmatched']);
  });

  it('CSKH, KHO và nhân viên chưa có nhóm giữ nguyên hàng đợi như trước', async () => {
    expect(await keysFor(['CSKH'])).toEqual(['communityPending', 'communityReports', 'communityUnanswered', 'externalPoints', 'returnsPending', 'supportChatUnforwarded', 'wasteToCount', 'wasteUnmatched']);
    expect(await keysFor(['KHO'])).toEqual(['gomdonAttention', 'ordersToPack', 'pancakeAttention', 'pancakeUnsynced', 'returnsToReceive', 'wasteToCount', 'wasteUnmatched']);
    expect(await keysFor([])).toEqual(['wasteToCount', 'wasteUnmatched']);
  });
});

describe('OpsInboxService — đổi rác (spec 13.2)', () => {
  const now = new Date('2026-10-17T03:00:00Z');
  const keys = (res: { items: { key: string }[] }) => res.items.map((i) => i.key);

  it('ADMIN thấy đủ khoá theo đúng thứ tự, không còn refillPending', async () => {
    const { svc } = build();

    const res = await svc.counts({ role: 'ADMIN' }, now);

    expect(keys(res)).toEqual([
      'ordersToPack', 'pancakeAttention', 'pancakeUnsynced', 'gomdonAttention', 'customerRefunds', 'paymentUnlinked', 'paymentUnlinkedClosed', 'returnsPending', 'returnsToReceive', 'partnerTransferToConfirm', 'bankTransferToConfirm', 'dealerTransferToConfirm', 'storefrontsPending', 'accountDeletionPending', 'shiftsPending', 'productsMissingImage', 'productsUncategorized', 'merchantOverdue', 'merchantProducts',
      'consignmentPending', 'merchantToSettle', 'merchantPayoutsPending', 'dealerApplications', 'b2bInquiries', 'dealerClaims', 'dealerClaimsToPay', 'dealerCreditReported', 'payouts', 'payoutsToPay', 'communityReports', 'communityPending',
      'communityUnanswered', 'invoicePending', 'externalPoints', 'supportChatUnforwarded', 'zaloBridgeDown', 'wasteToCount', 'wasteUnmatched', 'wasteBlockedPending', 'wastePointsPending', 'wastePerksPending',
      'wasteTransitOverdue', 'wasteGiftOverdue', 'wasteOrderMismatch', 'partnerPushFailed', 'articlesInReview', 'articleCommentsPending',
    ]);
  });

  it('nhân viên chưa có nhóm chỉ thấy wasteToCount và wasteUnmatched; không tốn truy vấn điểm nhận hay quà', async () => {
    const { svc, pointCount, giftCount } = build();

    const res = await svc.counts({ role: 'STAFF', staffPermissions: [] }, now);

    expect(keys(res)).toEqual(['wasteToCount', 'wasteUnmatched']);
    expect(pointCount).not.toHaveBeenCalled();
    expect(giftCount).not.toHaveBeenCalled();
  });

  it('CSKH và KHO giữ khoá nhóm mình cộng hai khoá đổi rác của mọi nhân viên', async () => {
    const { svc } = build();

    expect(keys(await svc.counts({ role: 'STAFF', staffPermissions: ['CSKH'] }, now))).toEqual([
      'returnsPending', 'communityReports', 'communityPending', 'communityUnanswered', 'externalPoints', 'supportChatUnforwarded', 'wasteToCount', 'wasteUnmatched',
    ]);
    expect(keys(await svc.counts({ role: 'STAFF', staffPermissions: ['KHO'] }, now))).toEqual([
      'ordersToPack', 'pancakeAttention', 'pancakeUnsynced', 'gomdonAttention', 'returnsToReceive', 'wasteToCount', 'wasteUnmatched',
    ]);
  });

  it('mỗi khoá đếm đúng một hàng đợi bằng bộ lọc dùng chung và số rơi đúng khoá', async () => {
    const { svc, wasteReqCount, unmatchedCount, pointCount, giftCount } = build();
    // Theo điều kiện lọc, không theo thứ tự gọi: hộp việc đếm có giới hạn song song nên thứ tự bắt đầu không cố định.
    const byWhere = new Map<string, number>([
      [JSON.stringify({ where: WASTE_TO_COUNT_WHERE }), 3],
      [JSON.stringify({ where: wasteCustomerBlockedWhere() }), 1],
      [JSON.stringify({ where: wasteOrderMismatchWhere() }), 4],
      [JSON.stringify({ where: wasteTransitOverdueWhere(now, 30) }), 2],
    ]);
    wasteReqCount.mockImplementation(async (args: unknown) => byWhere.get(JSON.stringify(args)) ?? 0);
    pointCount.mockImplementation(async (args: { where: unknown }) => (JSON.stringify(args.where) === JSON.stringify(WASTE_POINTS_PENDING_WHERE) ? 5 : 6));
    unmatchedCount.mockResolvedValueOnce(7);
    giftCount.mockResolvedValueOnce(8);

    const res = await svc.counts({ role: 'ADMIN' }, now);

    expect(wasteReqCount).toHaveBeenCalledWith({ where: WASTE_TO_COUNT_WHERE });
    expect(wasteReqCount).toHaveBeenCalledWith({ where: wasteCustomerBlockedWhere() });
    expect(wasteReqCount).toHaveBeenCalledWith({ where: wasteTransitOverdueWhere(now, 30) });
    expect(wasteReqCount).toHaveBeenCalledWith({ where: wasteOrderMismatchWhere() });
    expect(unmatchedCount).toHaveBeenCalledWith({ where: WASTE_UNMATCHED_OPEN_WHERE });
    expect(pointCount).toHaveBeenCalledWith({ where: WASTE_POINTS_PENDING_WHERE });
    expect(pointCount).toHaveBeenCalledWith({ where: WASTE_PERKS_PENDING_WHERE });
    expect(giftCount).toHaveBeenCalledWith({ where: wasteGiftOverdueWhere(now) });
    expect(res.items).toEqual(
      expect.arrayContaining([
        { key: 'wasteToCount', count: 3 },
        { key: 'wasteUnmatched', count: 7 },
        { key: 'wasteBlockedPending', count: 1 },
        { key: 'wastePointsPending', count: 5 },
        { key: 'wastePerksPending', count: 6 },
        { key: 'wasteTransitOverdue', count: 2 },
        { key: 'wasteGiftOverdue', count: 8 },
        { key: 'wasteOrderMismatch', count: 4 },
      ]),
    );
  });

  it('khoá waste.in_transit_review_days đổi ngưỡng quá hạn đang chuyển', async () => {
    const { svc, config, wasteReqCount } = build({ config: { 'waste.in_transit_review_days': 45 } });

    await svc.counts({ role: 'ADMIN' }, now);

    expect(config.get).toHaveBeenCalledWith('waste.in_transit_review_days', 30);
    expect(wasteReqCount).toHaveBeenCalledWith({ where: wasteTransitOverdueWhere(now, 45) });
  });

  it('dựng với hai đối số (không có SystemConfigService) vẫn dùng ngưỡng 30 ngày', async () => {
    const { svc, wasteReqCount } = build({ noConfig: true });

    await svc.counts({ role: 'ADMIN' }, now);

    expect(wasteReqCount).toHaveBeenCalledWith({ where: wasteTransitOverdueWhere(now, 30) });
  });
});

describe('OpsInboxService — chat CSKH', () => {
  const now = new Date('2026-10-23T03:00:00Z');
  const count = (res: { items: { key: string; count: number }[] }, k: string) => res.items.find((i) => i.key === k)?.count;

  it('supportChatUnforwarded đếm hội thoại theo bộ lọc dùng chung; CSKH thấy, KHO không', async () => {
    const { svc, supportConvCount } = build({ supportUnforwarded: 4 });
    expect(count(await svc.counts({ role: 'STAFF', staffPermissions: ['CSKH'] }, now), 'supportChatUnforwarded')).toBe(4);
    expect((await svc.counts({ role: 'STAFF', staffPermissions: ['KHO'] }, now)).items.map((i) => i.key)).not.toContain('supportChatUnforwarded');
    expect(supportConvCount).toHaveBeenCalledWith({
      where: {
        blockedAt: null,
        OR: [
          { forwards: { some: { status: { in: ['FAILED', 'UNKNOWN'] } } } },
          { forwards: { some: { status: 'PENDING', zaloMsgId: null, updatedAt: { lt: new Date('2026-10-23T02:50:00Z') } } } },
          { messages: { some: { sender: 'CUSTOMER', forwardId: null, createdAt: { lt: new Date('2026-10-23T02:50:00Z') } } } },
        ],
      },
    });
  });

  it('zaloBridgeDown: 1 khi không CONNECTED quá 10 phút, 0 khi mới mất hoặc đang nối; nhân viên không thấy', async () => {
    const since = (min: number) => new Date(now.getTime() - min * 60_000);
    expect(count(await build({ bridge: { state: 'NEED_QR', since: since(11) } }).svc.counts({ role: 'ADMIN' }, now), 'zaloBridgeDown')).toBe(1);
    expect(count(await build({ bridge: { state: 'NEED_QR', since: since(9) } }).svc.counts({ role: 'ADMIN' }, now), 'zaloBridgeDown')).toBe(0);
    expect(count(await build({ bridge: { state: 'CONNECTED', since: since(600) } }).svc.counts({ role: 'ADMIN' }, now), 'zaloBridgeDown')).toBe(0);
    expect(count(await build().svc.counts({ role: 'ADMIN' }, now), 'zaloBridgeDown')).toBe(0);
    expect((await build().svc.counts({ role: 'STAFF', staffPermissions: ['CSKH'] }, now)).items.map((i) => i.key)).not.toContain('zaloBridgeDown');
  });

  it('zaloBridgeDown về 0 khi chưa cấu hình cầu nối hoặc chat đang tắt; supportChatUnforwarded không đổi', async () => {
    const bridge = { state: 'ERROR', since: new Date(now.getTime() - 60 * 60_000) };
    const noUrl = build({ bridge, bridgeUrl: '', supportUnforwarded: 2 });
    const res = await noUrl.svc.counts({ role: 'ADMIN' }, now);
    expect(count(res, 'zaloBridgeDown')).toBe(0);
    expect(count(res, 'supportChatUnforwarded')).toBe(2);
    const off = build({ bridge, config: { 'chat.enabled': false }, supportUnforwarded: 2 });
    const res2 = await off.svc.counts({ role: 'ADMIN' }, now);
    expect(count(res2, 'zaloBridgeDown')).toBe(0);
    expect(count(res2, 'supportChatUnforwarded')).toBe(2);
    expect(count(await build({ bridge }).svc.counts({ role: 'ADMIN' }, now), 'zaloBridgeDown')).toBe(1);
  });
});

describe('OpsInboxService: hàng đợi đã có ở tab nhưng từng thiếu trong hộp việc (R-13, R-73, R-75)', () => {
  const now = new Date('2026-10-28T03:00:00Z');
  const find = (res: { items: { key: string; count: number; hoursLeft?: number }[] }, key: string) => res.items.find((i) => i.key === key);

  // Đơn hoa chuyển khoản trước có hàng đợi riêng nên không nằm trong hàng đơn lẻ chờ tiền.
  const RETAIL_TRANSFER = {
    type: 'RETAIL', status: 'PENDING_PAYMENT', paymentStatus: 'UNPAID', paymentMethod: 'BANK_TRANSFER', NOT: { fulfiller: 'MERCHANT', paymentHoldUntil: { not: null } },
  };

  const withMocks = (over: { bank?: number; oldest?: Date | null; dealerBank?: number; dealerOldest?: Date | null; stores?: number; reports?: number; noImage?: number; uncategorized?: number }) => {
    const base = build({ config: { 'orders.pending_payment_ttl_hours': 24, 'orders.dealer_pending_payment_ttl_hours': 72 } });
    const prisma = (base.svc as unknown as { prisma: Record<string, any> }).prisma;
    prisma.order.count.mockImplementation((a?: { where?: { paymentMethod?: string; type?: string; fulfiller?: string } }) =>
      Promise.resolve(a?.where?.paymentMethod === 'BANK_TRANSFER' && a.where.fulfiller !== 'MERCHANT' ? (a.where.type === 'DEALER' ? (over.dealerBank ?? 0) : (over.bank ?? 0)) : 0),
    );
    const waiting = (a?: { where?: { type?: string } }) => {
      const at = a?.where?.type === 'DEALER' ? over.dealerOldest : over.oldest;
      return at ? [{ createdAt: at, paymentMethod: 'BANK_TRANSFER', paymentHoldUntil: null, fulfiller: 'TUBU' }] : [];
    };
    prisma.order.findFirst.mockImplementation(async (a?: { where?: { type?: string } }) => waiting(a)[0] ?? null);
    prisma.order.findMany.mockImplementation(async (a?: { where?: { type?: string; fulfiller?: string } }) => (a?.where?.fulfiller ? [] : waiting(a)));
    prisma.storefront.count.mockResolvedValue(over.stores ?? 0);
    prisma.communityReport.count.mockResolvedValue(over.reports ?? 0);
    prisma.product.count.mockImplementation((a?: { where?: { images?: unknown; categoryIds?: unknown } }) =>
      Promise.resolve(a?.where?.images ? (over.noImage ?? 0) : a?.where?.categoryIds ? (over.uncategorized ?? 0) : 0),
    );
    return { ...base, prisma };
  };

  it('bankTransferToConfirm: đơn lẻ chuyển khoản chưa thanh toán đang chờ; thẻ ghi số giờ còn lại trước khi tự huỷ; KE_TOAN và ADMIN thấy', async () => {
    const { svc, prisma } = withMocks({ bank: 2, oldest: new Date('2026-10-27T10:00:00Z') });

    const res = await svc.counts({ role: 'ADMIN' }, now);

    expect(find(res, 'bankTransferToConfirm')).toEqual({ key: 'bankTransferToConfirm', count: 2, hoursLeft: 7, oldestAt: '2026-10-27T10:00:00.000Z' });
    expect(prisma.order.count).toHaveBeenCalledWith({ where: RETAIL_TRANSFER });
    const kt = await svc.counts({ role: 'STAFF', staffPermissions: ['KE_TOAN'] }, now);
    expect(find(kt, 'bankTransferToConfirm')?.count).toBe(2);
    const kho = await svc.counts({ role: 'STAFF', staffPermissions: ['KHO'] }, now);
    expect(find(kho, 'bankTransferToConfirm')).toBeUndefined();
  });

  it('ordersToPack: đếm đúng hàng đợi to_pack của màn Đơn hàng, kèm số đơn quá 24 giờ và mốc đơn cũ nhất; KHO và ADMIN thấy, nhóm khác không', async () => {
    const { svc, prisma } = withMocks({});
    const where = JSON.stringify(buildAdminOrderWhere({ queue: 'to_pack' }));
    const late = JSON.stringify({ AND: [buildAdminOrderWhere({ queue: 'to_pack' }), { createdAt: { lt: new Date(now.getTime() - 24 * 3_600_000) } }] });
    prisma.order.count.mockImplementation(async (a: { where: unknown }) => ({ [where]: 5, [late]: 4 })[JSON.stringify(a.where)] ?? 0);
    prisma.order.findFirst.mockImplementation(async (a: { where: unknown }) => (JSON.stringify(a.where) === where ? { createdAt: new Date('2026-10-01T02:00:00Z') } : null));

    expect(find(await svc.counts({ role: 'ADMIN' }, now), 'ordersToPack')).toEqual({ key: 'ordersToPack', count: 5, oldestAt: '2026-10-01T02:00:00.000Z', parts: { over24h: 4 } });
    expect(find(await svc.counts({ role: 'STAFF', staffPermissions: ['KHO'] }, now), 'ordersToPack')?.count).toBe(5);
    expect(find(await svc.counts({ role: 'STAFF', staffPermissions: ['CSKH', 'KE_TOAN', 'MARKETING'] }, now), 'ordersToPack')).toBeUndefined();
  });

  it('bankTransferToConfirm: hạn tự huỷ chỉ tính đơn mà cron có thể huỷ (autoCancelBlockedAt rỗng)', async () => {
    const { svc, prisma } = withMocks({ bank: 2, oldest: new Date('2026-10-27T10:00:00Z') });
    await svc.counts({ role: 'ADMIN' }, now);
    expect(prisma.order.findMany.mock.calls.map((c: any[]) => c[0].where)).toContainEqual({ ...RETAIL_TRANSFER, autoCancelBlockedAt: null });
  });

  it('bankTransferToConfirm: đơn cũ nhất được giữ qua đêm tới 12:00 thì giờ còn lại theo đơn đặt sau nhưng bị huỷ trước', async () => {
    const { svc, prisma } = withMocks({ bank: 2 });
    const row = (createdAt: string) => ({ createdAt: new Date(createdAt), paymentMethod: 'BANK_TRANSFER', paymentHoldUntil: null, fulfiller: 'TUBU' });
    const rows = (...r: object[]) => prisma.order.findMany.mockImplementation(async (a?: any) => (a?.where?.type === 'RETAIL' && !a.where.fulfiller && !a.where.paymentHoldUntil ? r : []));
    // Bây giờ 10:00 giờ Việt Nam ngày 28/10.
    rows(row('2026-10-26T23:00:00+07:00'));
    expect(find(await svc.counts({ role: 'ADMIN' }, now), 'bankTransferToConfirm')?.hoursLeft).toBe(2);
    const later = withMocks({ bank: 2 });
    later.prisma.order.findMany.mockImplementation(async (a?: any) =>
      a?.where?.type === 'RETAIL' && !a.where.fulfiller && !a.where.paymentHoldUntil ? [row('2026-10-26T23:00:00+07:00'), row('2026-10-27T10:30:00+07:00')] : [],
    );
    expect(find(await later.svc.counts({ role: 'ADMIN' }, now), 'bankTransferToConfirm')?.hoursLeft).toBe(1);
  });

  it('bankTransferToConfirm: đơn đã quá hạn chờ thì hoursLeft = 0, không âm; không có đơn thì không có hoursLeft', async () => {
    const late = await withMocks({ bank: 1, oldest: new Date('2026-10-20T00:00:00Z') }).svc.counts({ role: 'ADMIN' }, now);
    expect(find(late, 'bankTransferToConfirm')?.hoursLeft).toBe(0);
    const none = await withMocks({ bank: 0 }).svc.counts({ role: 'ADMIN' }, now);
    expect(find(none, 'bankTransferToConfirm')).toEqual({ key: 'bankTransferToConfirm', count: 0 });
  });

  it('partnerTransferToConfirm: đơn hoa trả trước đếm riêng, kèm mốc tự huỷ của đơn gấp nhất; thẻ chuyển khoản thường không đếm lại', async () => {
    const { svc, prisma } = withMocks({});
    const partner = (w?: any) => w?.fulfiller === 'MERCHANT';
    prisma.order.count.mockImplementation((a?: any) => Promise.resolve(partner(a?.where) ? 2 : 0));
    prisma.order.findFirst.mockImplementation((a?: any) => Promise.resolve(partner(a?.where) ? { createdAt: new Date('2026-10-27T10:00:00Z') } : null));
    const row = (hold: string, over = {}) => ({
      ...RETAIL_TRANSFER, fulfiller: 'MERCHANT', createdAt: new Date('2026-10-27T10:00:00Z'), paymentHoldUntil: new Date(hold), autoCancelBlockedAt: null, paymentUnlinkedAt: null, ...over,
    });
    // Đơn hạn 02:00 đang bị giữ, hệ thống không tự huỷ: không được lấy làm mốc gấp nhất.
    prisma.order.findMany = jest.fn().mockResolvedValue([row('2026-10-28T02:00:00Z', { autoCancelBlockedAt: now }), row('2026-10-28T03:10:00Z')]);
    const res = await svc.counts({ role: 'STAFF', staffPermissions: ['KE_TOAN'] }, now);
    expect(find(res, 'partnerTransferToConfirm')).toEqual({
      key: 'partnerTransferToConfirm', count: 2, hoursLeft: 1, dueAt: '2026-10-28T03:40:00.000Z', oldestAt: '2026-10-27T10:00:00.000Z',
    });
    expect(find(res, 'bankTransferToConfirm')?.count).toBe(0);
    expect(prisma.order.count).toHaveBeenCalledWith({ where: RETAIL_TRANSFER });
    expect(find(await svc.counts({ role: 'STAFF', staffPermissions: ['KHO'] }, now), 'partnerTransferToConfirm')).toBeUndefined();
  });

  it('dealerTransferToConfirm: chỉ đếm đơn đại lý chuyển khoản chưa trả; giờ còn lại theo TTL đại lý (72 giờ), không theo TTL đơn lẻ', async () => {
    const { svc, prisma } = withMocks({ dealerBank: 3, dealerOldest: new Date('2026-10-26T06:00:00Z'), bank: 1, oldest: new Date('2026-10-27T10:00:00Z') });

    const res = await svc.counts({ role: 'ADMIN' }, now);

    expect(prisma.order.count).toHaveBeenCalledWith({ where: { type: 'DEALER', status: 'PENDING_PAYMENT', paymentStatus: 'UNPAID', paymentMethod: 'BANK_TRANSFER' } });
    // 26/10 06:00 + 72h = 29/10 06:00; bây giờ 28/10 03:00 → còn 27 giờ.
    expect(find(res, 'dealerTransferToConfirm')).toEqual({ key: 'dealerTransferToConfirm', count: 3, hoursLeft: 27, oldestAt: '2026-10-26T06:00:00.000Z' });
    expect(find(res, 'bankTransferToConfirm')).toEqual({ key: 'bankTransferToConfirm', count: 1, hoursLeft: 7, oldestAt: '2026-10-27T10:00:00.000Z' });
    expect(prisma.order.findMany.mock.calls.map((c: any[]) => c[0].where)).toContainEqual({ type: 'DEALER', status: 'PENDING_PAYMENT', paymentStatus: 'UNPAID', paymentMethod: 'BANK_TRANSFER', autoCancelBlockedAt: null });
  });

  it('dealerTransferToConfirm: KE_TOAN và ADMIN thấy, KHO và CSKH không; không có đơn thì không có hoursLeft', async () => {
    const { svc, prisma } = withMocks({ dealerBank: 2, dealerOldest: new Date('2026-10-28T00:00:00Z') });

    expect(find(await svc.counts({ role: 'STAFF', staffPermissions: ['KE_TOAN'] }, now), 'dealerTransferToConfirm')?.count).toBe(2);
    expect(find(await svc.counts({ role: 'STAFF', staffPermissions: ['KHO', 'CSKH'] }, now), 'dealerTransferToConfirm')).toBeUndefined();
    const none = await withMocks({ dealerBank: 0 }).svc.counts({ role: 'ADMIN' }, now);
    expect(find(none, 'dealerTransferToConfirm')).toEqual({ key: 'dealerTransferToConfirm', count: 0 });
    expect(prisma.order.count).toHaveBeenCalled();
  });

  it('accountDeletionPending: đếm yêu cầu xoá tài khoản PENDING; chỉ ADMIN thấy, kế toán và CSKH không', async () => {
    const { svc, prisma } = (() => {
      const b = build({ deletions: 3 });
      return { svc: b.svc, prisma: (b.svc as unknown as { prisma: Record<string, any> }).prisma };
    })();

    expect(find(await svc.counts({ role: 'ADMIN' }, now), 'accountDeletionPending')).toEqual({ key: 'accountDeletionPending', count: 3 });
    expect(prisma.accountDeletionRequest.count).toHaveBeenCalledWith({ where: { status: 'PENDING' } });
    for (const perm of ['KE_TOAN', 'CSKH', 'KHO', 'MARKETING']) {
      expect(find(await svc.counts({ role: 'STAFF', staffPermissions: [perm] }, now), 'accountDeletionPending')).toBeUndefined();
    }
  });

  it('shiftsPending: đếm ca PENDING từ hôm nay (giờ VN) trở đi, ca quá khứ không đếm; chỉ ADMIN thấy', async () => {
    const b = build({ shifts: 4 });
    const prisma = (b.svc as unknown as { prisma: Record<string, any> }).prisma;
    // 28/10 22:00Z = 29/10 05:00 giờ VN: "hôm nay" là ngày 29, ngày làm việc lưu dạng 00:00Z của ngày VN.
    const lateNow = new Date('2026-10-28T22:00:00Z');

    expect(find(await b.svc.counts({ role: 'ADMIN' }, lateNow), 'shiftsPending')).toEqual({ key: 'shiftsPending', count: 4 });
    expect(prisma.shift.count).toHaveBeenCalledWith({ where: { status: 'PENDING', workDate: { gte: new Date('2026-10-29T00:00:00Z') } } });
    for (const perm of ['KE_TOAN', 'CSKH', 'KHO']) {
      expect(find(await b.svc.counts({ role: 'STAFF', staffPermissions: [perm] }, lateNow), 'shiftsPending')).toBeUndefined();
    }
  });

  it('dealerCreditReported: đếm báo cáo chuyển khoản trả nợ của đại lý còn REPORTED; KE_TOAN và ADMIN thấy, CSKH không', async () => {
    const b = build({ creditReports: 2 });
    const prisma = (b.svc as unknown as { prisma: Record<string, any> }).prisma;

    expect(find(await b.svc.counts({ role: 'ADMIN' }, now), 'dealerCreditReported')).toEqual({ key: 'dealerCreditReported', count: 2 });
    expect(prisma.dealerCreditPaymentReport.count).toHaveBeenCalledWith({ where: { status: 'REPORTED' } });
    expect(find(await b.svc.counts({ role: 'STAFF', staffPermissions: ['KE_TOAN'] }, now), 'dealerCreditReported')?.count).toBe(2);
    expect(find(await b.svc.counts({ role: 'STAFF', staffPermissions: ['CSKH', 'KHO'] }, now), 'dealerCreditReported')).toBeUndefined();
  });

  it('yêu cầu quà doanh nghiệp chưa gọi: ADMIN thấy số, nhân viên không thấy', async () => {
    const b = build({ b2b: 11 });
    const prisma = (b.svc as unknown as { prisma: Record<string, any> }).prisma;
    expect(find(await b.svc.counts({ role: 'ADMIN' }, now), 'b2bInquiries')).toEqual({ key: 'b2bInquiries', count: 11 });
    expect(prisma.b2bInquiry.count).toHaveBeenCalledWith({ where: { status: 'NEW' } });
    expect(find(await b.svc.counts({ role: 'STAFF', staffPermissions: ['CSKH', 'KE_TOAN'] }, now), 'b2bInquiries')).toBeUndefined();
  });

  it('oldestAt (E-55): thẻ có việc trả mốc của việc cũ nhất, mỗi thẻ một findFirst sắp theo cột thời gian; thẻ rỗng không tốn truy vấn', async () => {
    const b = build({
      stores: 2, storeOldest: new Date('2026-10-26T01:00:00Z'),
      returnsPending: 3, returnsOldest: new Date('2026-10-25T02:00:00Z'),
      deletions: 1, deletionsOldest: new Date('2026-10-24T03:00:00Z'),
      shifts: 4, shiftsOldest: new Date('2026-10-27T04:00:00Z'),
      creditReports: 5, creditOldest: new Date('2026-10-28T01:00:00Z'),
    });
    const prisma = (b.svc as unknown as { prisma: Record<string, any> }).prisma;

    const res = await b.svc.counts({ role: 'ADMIN' }, now);

    const at = (k: string) => (find(res, k) as { oldestAt?: string } | undefined)?.oldestAt;
    expect(at('storefrontsPending')).toBe('2026-10-26T01:00:00.000Z');
    expect(at('returnsPending')).toBe('2026-10-25T02:00:00.000Z');
    expect(at('accountDeletionPending')).toBe('2026-10-24T03:00:00.000Z');
    expect(at('shiftsPending')).toBe('2026-10-27T04:00:00.000Z');
    expect(at('dealerCreditReported')).toBe('2026-10-28T01:00:00.000Z');
    expect(prisma.returnRequest.findFirst).toHaveBeenCalledWith({ where: { status: 'REQUESTED' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } });
    expect(prisma.dealerCreditPaymentReport.findFirst).toHaveBeenCalledWith({ where: { status: 'REPORTED' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } });
    expect(prisma.accountDeletionRequest.findFirst).toHaveBeenCalledWith({ where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } });
    // Hàng đợi rỗng: không có oldestAt và không gọi findFirst.
    expect(at('wasteToCount')).toBeUndefined();
    expect(prisma.order.findFirst).not.toHaveBeenCalled();
  });

  it('oldestAt: thẻ không có việc thì không truy vấn việc cũ nhất', async () => {
    const b = build();
    const prisma = (b.svc as unknown as { prisma: Record<string, any> }).prisma;
    await b.svc.counts({ role: 'ADMIN' }, now);
    for (const t of ['storefront', 'returnRequest', 'accountDeletionRequest', 'shift', 'dealerCreditPaymentReport']) expect(prisma[t].findFirst).not.toHaveBeenCalled();
  });

  it('storefrontsPending: cờ storefront.require_approval tắt thì không có hàng đợi duyệt (gian hàng đã hiện công khai), không truy vấn', async () => {
    const base = build({ config: { 'storefront.require_approval': false } });
    const prisma = (base.svc as unknown as { prisma: Record<string, any> }).prisma;
    prisma.storefront.count.mockResolvedValue(7);
    const res = await base.svc.counts({ role: 'ADMIN' }, now);
    expect(find(res, 'storefrontsPending')?.count ?? 0).toBe(0);
    expect(prisma.storefront.count).not.toHaveBeenCalled();
  });

  it('productsUncategorized: chỉ ADMIN, đếm đúng sản phẩm đang bán chưa có danh mục (cùng điều kiện với màn gán)', async () => {
    const { svc, prisma } = withMocks({ uncategorized: 12 });

    const admin = await svc.counts({ role: 'ADMIN' }, now);
    expect(find(admin, 'productsUncategorized')?.count).toBe(12);
    expect(prisma.product.count).toHaveBeenCalledWith({ where: UNCATEGORIZED_ON_SALE_WHERE });
    expect(UNCATEGORIZED_ON_SALE_WHERE).toEqual({ isActive: true, approvalStatus: 'APPROVED', categoryIds: { isEmpty: true } });
    const cskh = await svc.counts({ role: 'STAFF', staffPermissions: ['CSKH'] }, now);
    expect(find(cskh, 'productsUncategorized')).toBeUndefined();
  });

  it('storefrontsPending, productsMissingImage: chỉ ADMIN; communityReports: người kiểm duyệt cộng đồng', async () => {
    const { svc, prisma } = withMocks({ stores: 1, noImage: 4, reports: 3 });

    const admin = await svc.counts({ role: 'ADMIN' }, now);
    expect(find(admin, 'storefrontsPending')?.count).toBe(1);
    expect(find(admin, 'productsMissingImage')?.count).toBe(4);
    expect(find(admin, 'communityReports')?.count).toBe(3);
    expect(prisma.storefront.count).toHaveBeenCalledWith({ where: { isPublished: true, takenDownAt: null, type: 'CTV', isPartner: false, approvedAt: null } });
    expect(prisma.communityReport.count).toHaveBeenCalledWith({ where: { status: 'OPEN' } });
    expect(prisma.product.count).toHaveBeenCalledWith({ where: { isActive: true, images: { isEmpty: true } } });
    const cskh = await svc.counts({ role: 'STAFF', staffPermissions: ['CSKH'] }, now);
    expect(find(cskh, 'communityReports')?.count).toBe(3);
    expect(find(cskh, 'storefrontsPending')).toBeUndefined();
    expect(find(cskh, 'productsMissingImage')).toBeUndefined();
  });
});

describe('OpsInboxService — khoản Pancake báo đã thanh toán chờ đối chiếu (paymentUnlinked)', () => {
  const OPEN = { paymentUnlinkedAt: { not: null }, paymentStatus: 'UNPAID', status: { notIn: ['CANCELLED', 'RETURNED'] } };
  const CLOSED = { paymentUnlinkedAt: { not: null }, paymentStatus: 'UNPAID', status: { in: ['CANCELLED', 'RETURNED'] } };
  const find = (res: { items: { key: string; count: number; oldestAt?: string }[] }, key: string) => res.items.find((i) => i.key === key);

  const mk = () => {
    const t = build();
    const unlinkedCount = (a?: { where?: Record<string, unknown> }) =>
      JSON.stringify(a?.where) === JSON.stringify(OPEN) ? 2 : JSON.stringify(a?.where) === JSON.stringify(CLOSED) ? 1 : 0;
    t.orderCount.mockImplementation(((a?: { where?: Record<string, unknown> }) => Promise.resolve(unlinkedCount(a))) as never);
    const orderFindFirst = (t.svc as unknown as { prisma: { order: { findFirst: jest.Mock } } }).prisma.order.findFirst;
    orderFindFirst.mockImplementation(async (a?: { where?: Record<string, unknown> }) =>
      JSON.stringify(a?.where) === JSON.stringify(OPEN) ? { paymentUnlinkedFirstAt: new Date('2026-11-04T01:00:00Z'), paymentUnlinkedAt: new Date('2026-11-04T09:00:00Z') } : null,
    );
    return { ...t, orderFindFirst };
  };

  it('KE_TOAN thấy paymentUnlinked (đơn còn mở), không thấy bản đơn đã huỷ/trả', async () => {
    const { svc } = mk();
    const res = await svc.counts({ role: 'STAFF', staffPermissions: ['KE_TOAN'] });
    expect(find(res, 'paymentUnlinked')).toMatchObject({ key: 'paymentUnlinked', count: 2, oldestAt: '2026-11-04T01:00:00.000Z' });
    expect(find(res, 'paymentUnlinkedClosed')).toBeUndefined();
  });

  it('oldest tính theo paymentUnlinkedFirstAt (#A lúc T0, #B đẩy paymentUnlinkedAt lên T1 → vẫn T0)', async () => {
    const { svc, orderFindFirst } = mk();
    await svc.counts({ role: 'ADMIN' });
    expect(orderFindFirst).toHaveBeenCalledWith({ where: OPEN, orderBy: { paymentUnlinkedFirstAt: 'asc' }, select: { paymentUnlinkedFirstAt: true } });
    expect(orderFindFirst).toHaveBeenCalledWith({ where: CLOSED, orderBy: { paymentUnlinkedFirstAt: 'asc' }, select: { paymentUnlinkedFirstAt: true } });
  });

  it('KHO (và CSKH, MARKETING, chưa có nhóm) không thấy cả hai: KHO không đóng được khoản tiền này', async () => {
    const { svc } = mk();
    for (const perms of [['KHO'], ['CSKH'], ['MARKETING'], []]) {
      const keys = (await svc.counts({ role: 'STAFF', staffPermissions: perms })).items.map((i) => i.key);
      expect(keys).not.toContain('paymentUnlinked');
      expect(keys).not.toContain('paymentUnlinkedClosed');
    }
  });

  it('ADMIN thấy cả hai; đếm theo cờ + UNPAID + trạng thái mở/đóng (đơn đã PAID không được đếm)', async () => {
    const { svc, orderCount } = mk();
    const res = await svc.counts({ role: 'ADMIN' });
    expect(find(res, 'paymentUnlinked')?.count).toBe(2);
    expect(find(res, 'paymentUnlinkedClosed')?.count).toBe(1);
    expect(orderCount).toHaveBeenCalledWith({ where: OPEN });
    expect(orderCount).toHaveBeenCalledWith({ where: CLOSED });
  });
});
