import { randomBytes } from 'node:crypto';
import { INCLUDE_DELETED } from '../../prisma/soft-delete';
import { BadRequestException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { formatPoints } from '../../common/format-points';
import { formatVndText as vnd } from '../../common/format-vnd';
import { recordUserAdminEvent } from '../../common/user-admin-events';
import { PrismaService } from '../../prisma/prisma.service';
import { SessionStateService } from '../auth/session-state.service';
import { ImageRegistryStale } from '../catalog/image-registry-stale';
import { applyWalletDelta } from '../wallet/wallet-ledger.service';
import { cartHeldByMssWhere, cartRecoveredRow } from '../integrations/mss/mss-cart-event-body';
import { SystemConfigService } from '../system-config/system-config.service';
import type { SettlementConfig } from '../merchant/merchant-fulfilment.service';
import { ANONYMIZED_NAME, droppedKeys, erasedJsonSql, INVOICE_REQUEST_ERASURE, SHIPPING_ADDRESS_ERASURE } from './order-json-erasure';

/** Mã lỗi ổn định để admin UI nhận diện (message tiếng Việt có thể đổi câu chữ). */
export const ACCOUNT_DELETION_BLOCKED = 'ACCOUNT_DELETION_BLOCKED';
export { ANONYMIZED_NAME };

export type DeletionBlockerCode =
  | 'PRIVILEGED_ROLE'
  | 'WALLET_BALANCE'
  | 'CONVERTED_POINTS'
  | 'CASHBACK_PENDING'
  | 'ORDER_IN_PROGRESS'
  | 'ORDER_RETURN_WINDOW'
  | 'PAYOUT_PENDING'
  | 'RETURN_PENDING'
  | 'CUSTOMER_REFUND_PENDING'
  | 'CUSTOMER_REFUND_UNVERIFIED'
  | 'SUBSCRIPTION_ACTIVE'
  | 'COMMISSION_UNPAID'
  | 'DEALER_CREDIT'
  | 'PARTNER_STORE_OPEN'
  | 'WASTE_REQUEST_OPEN'
  | 'WASTE_UNDER_REVIEW';

export interface DeletionBlocker {
  code: DeletionBlockerCode;
  message: string;
}

/**
 * Cổng tới MerchantFulfilmentService (cùng danh sách vướng mắc với thu hồi đại lý): khai báo ở đây và cấp qua token để service này không
 * import MerchantFulfilmentService (đồ thị import của nó vòng lại hằng ANONYMIZED_NAME bên dưới).
 */
export const PARTNER_STORE_BLOCKERS = Symbol('PARTNER_STORE_BLOCKERS');
export interface PartnerStoreBlockersPort {
  settlementConfig(): Promise<SettlementConfig>;
  lockOwnerStores(tx: Db, ownerUserId: string): Promise<void>;
  ownerPartnerBlockers(db: Db, ownerUserId: string, cfg: SettlementConfig): Promise<string[]>;
}

export const OVERRIDE_REASON_MIN = 10;
export const OVERRIDE_REASON_MAX = 500;
export interface WalletOverride {
  reason: string;
  /** Số dư Ví admin đã thấy và xác nhận trong hộp thoại; lệch với số dư dưới khoá thì không trừ. */
  expectedWalletBalance: number;
}

/** Gạch mềm, ký tự độ rộng 0, BOM: bỏ khỏi lý do trước khi kiểm và lưu, để không chèn vào giữa số điện thoại mà lọt. */
export const INVISIBLE_CHARS = /[\u00AD\u200B-\u200F\u2060\uFEFF]/g;
/**
 * Số điện thoại Việt Nam: 0, 84, +84 hay (+84), đầu số 3/5/7/8/9, rồi 8 chữ số; giữa các nhóm cho phép khoảng trắng, chấm, gạch,
 * gạch dưới, gạch chéo, ngoặc. Bắt cả số dính liền chữ ("sdt0912345678"). Lý do admin không được chứa vì nó không bị ẩn danh.
 */
export const PHONE_LIKE = /(?<!\d)(?:\(?\+?84\)?|0)[\s.\-_/()]*[35789](?:[\s.\-_/()]*\d){8}(?!\d)/u;
/** Phần số ngẫu nhiên của mã đơn (TUBUSUB0912...) có thể trông như số điện thoại: bỏ mã đơn ra trước khi dò. */
const ORDER_CODE = /TUBU[A-Z]*\d+/gi;
export const containsPhone = (s: string) => PHONE_LIKE.test(s.replace(INVISIBLE_CHARS, '').replace(ORDER_CODE, ' '));
export const codePoints = (s: string) => [...s].length;

export type DeletionListStatus = 'PENDING' | 'RESOLVED' | 'ALL';

type Db = Prisma.TransactionClient;

type BlockerUser = {
  id: string;
  role: string;
  walletBalance: number;
  pointsConvertedBalance: number;
  cashbackPending: number;
};

/** "HH:mm ngày dd/MM/yyyy" theo giờ Việt Nam (không dùng toLocale*: định dạng đổi theo bản ICU). */
function vnDateTimeLabel(d: Date): string {
  const v = new Date(d.getTime() + 7 * 3600 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())} ngày ${pad(v.getUTCDate())}/${pad(v.getUTCMonth() + 1)}/${v.getUTCFullYear()}`;
}

const OPEN_ORDER_STATUSES = ['PENDING_PAYMENT', 'CONFIRMED', 'PACKED', 'SHIPPING'] as const;

/** Deadlock (40P01) / tuần tự hoá (40001, Prisma P2034): tx đã rollback, chạy lại an toàn. */
function isRetryableTxError(err: unknown): boolean {
  const e = err as { code?: string; meta?: { code?: string } } | null;
  return e?.code === 'P2034' || e?.code === '40001' || e?.code === '40P01' || e?.meta?.code === '40001' || e?.meta?.code === '40P01';
}

/**
 * C-016 / A1-017: xử lý yêu cầu xoá tài khoản bằng ẨN DANH chứ không xoá cứng — đơn, hoa hồng, sổ Ví,
 * lệnh rút, công nợ đại lý là chứng từ kế toán/thuế phải giữ và đang trỏ khoá ngoại về users. Chỉ thay
 * các trường nhận diện được con người (tên, SĐT, email, ngày sinh, ảnh, zaloId, địa chỉ, CCCD, tài khoản
 * ngân hàng gian hàng) và khoá đăng nhập.
 * Cố ý GIỮ: lệnh rút (Payout.bankInfo) và hoàn tiền đơn (OrderCustomerRefund) vì là chứng từ chi tiền
 * phải đối soát được; MST/tên công ty/địa chỉ trong yêu cầu hoá đơn vì hoá đơn VAT đã/sẽ xuất phải lưu
 * theo luật kế toán (chỉ bỏ email liên hệ).
 * isBlocked làm JwtStrategy từ chối access token đã cấp (trễ tối đa SessionStateService.TTL_MS) và chặn
 * cấp token mới; refresh token bị thu hồi.
 */
@Injectable()
export class AccountDeletionService {
  private readonly logger = new Logger(AccountDeletionService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject(PARTNER_STORE_BLOCKERS) private readonly partnerStores?: PartnerStoreBlockersPort,
    @Optional() private readonly sessions?: SessionStateService,
    @Optional() private readonly config?: SystemConfigService,
    @Optional() @Inject(ImageRegistryStale) private readonly imageStale?: ImageRegistryStale,
  ) {}

  /** `returns.window_days` (cùng khoá, mặc định 7 và cách xử lý giá trị sai như OrdersReturns / LoyaltyService.returnWindowDays). */
  private async returnWindowDays(): Promise<number> {
    const v = Number((await this.config?.get<number>('returns.window_days', 7)) ?? 7);
    return Number.isFinite(v) && v >= 0 ? v : 7;
  }

  async list(status: DeletionListStatus = 'PENDING') {
    const requests = await this.prisma.accountDeletionRequest.findMany({
      where: status === 'ALL' ? {} : { status },
      orderBy: { createdAt: status === 'PENDING' ? 'asc' : 'desc' },
      take: 100,
    });
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(requests.map((r) => r.userId))] } },
      select: {
        id: true,
        fullName: true,
        phone: true,
        role: true,
        walletBalance: true,
        pointsConvertedBalance: true,
        cashbackPending: true,
        createdAt: true,
      },
    });
    const byId = new Map(users.map((u) => [u.id, u]));
    const pendingUsers = users.filter((u) => requests.some((r) => r.userId === u.id && r.status === 'PENDING'));
    const partnerCfg = pendingUsers.length > 0 ? await this.partnerStores?.settlementConfig() : undefined;
    // Yêu cầu PENDING mới nhất của mỗi khách (danh sách đã sắp theo thời gian, nên lấy dòng mới nhất bất kể chiều sắp).
    const latestPending = new Map<string, (typeof requests)[number]>();
    for (const r of requests) {
      if (r.status !== 'PENDING') continue;
      const cur = latestPending.get(r.userId);
      if (!cur || r.createdAt > cur.createdAt) latestPending.set(r.userId, r);
    }
    const consents = new Map([...latestPending].map(([uid, r]) => [uid, r.walletForfeitAmount]));
    const windowDays = pendingUsers.length > 0 ? await this.returnWindowDays() : 7;
    const blockers = pendingUsers.length > 0 ? await this.collectBlockers(this.prisma, pendingUsers, consents, windowDays, partnerCfg) : new Map();
    const actorIds = [...new Set(requests.map((r) => r.walletOverrideBy).filter((x): x is string => !!x))];
    const actors = actorIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, fullName: true } })
      : [];
    const actorName = new Map(actors.map((a) => [a.id, a.fullName]));
    return requests.map((r) => ({
      ...r,
      walletOverrideByName: r.walletOverrideBy ? (actorName.get(r.walletOverrideBy) ?? null) : null,
      user: byId.get(r.userId) ?? null,
      blockers: r.status === 'PENDING' ? (blockers.get(r.userId) ?? []) : [],
    }));
  }

  /**
   * Idempotent: yêu cầu đã RESOLVED thì trả `alreadyProcessed: true`, không chạy lại. Khoá dòng yêu
   * cầu, các đơn của khách, gian hàng của khách (thu hồi/duyệt đại lý cũng khoá gian hàng trước users) rồi dòng user (FOR UPDATE) để 2 admin cùng bấm thì người sau chờ và thấy RESOLVED, còn các ghi
   * tiền vào users (vd cộng Ví) phải chờ lần kiểm số dư này xong.
   * Chạy lại một lần khi gặp deadlock: gộp phiên khách vào chính khách này commit xen giữa (chuyển thêm đơn sang khách sau
   * lúc tx này đã khoá đơn) cùng một lần cộng điểm đang giữ đơn mới đó thì lần ẩn danh đơn có thể chờ vòng (40P01). Lần
   * chạy lại khoá đủ đơn ngay từ đầu.
   */
  async process(requestId: string, adminId: string, adminNote?: string, override?: WalletOverride) {
    let ov: WalletOverride | undefined;
    if (override) {
      const reason = typeof override.reason === 'string' ? override.reason.replace(INVISIBLE_CHARS, '').trim() : '';
      const n = codePoints(reason);
      if (n < OVERRIDE_REASON_MIN || n > OVERRIDE_REASON_MAX) {
        throw new BadRequestException(`Lý do xoá dù còn tiền Ví phải từ ${OVERRIDE_REASON_MIN} đến ${OVERRIDE_REASON_MAX} ký tự.`);
      }
      if (containsPhone(reason)) {
        throw new BadRequestException('Lý do không được chứa số điện thoại của khách (lý do không bị ẩn danh), hãy bỏ đi.');
      }
      if (!Number.isInteger(override.expectedWalletBalance) || override.expectedWalletBalance < 1) {
        throw new BadRequestException('Thiếu số dư Ví đã xác nhận (expectedWalletBalance).');
      }
      ov = { reason, expectedWalletBalance: override.expectedWalletBalance };
    }
    // Ghi chú cũng không bị ẩn danh theo tài khoản nên cùng quy tắc số điện thoại với lý do ghi đè Ví.
    const note = typeof adminNote === 'string' ? adminNote.replace(INVISIBLE_CHARS, '').trim() : undefined;
    if (note && containsPhone(note)) {
      throw new BadRequestException('Ghi chú không được chứa số điện thoại của khách (ghi chú không bị ẩn danh), hãy bỏ đi.');
    }
    let result;
    try {
      result = await this.processOnce(requestId, adminId, note, ov);
    } catch (err) {
      if (!isRetryableTxError(err)) throw err;
      this.logger.warn(`Yêu cầu xoá ${requestId}: xung đột giao dịch (${(err as Error).message}), chạy lại một lần.`);
      result = await this.processOnce(requestId, adminId, note, ov);
    }
    // Bộ nhớ đệm phiên (SessionStateService, TTL 5 giây) còn coi chủ vừa bị ẩn danh là đang đăng nhập: cắt ngay như khoá tài khoản.
    this.sessions?.invalidate(result.userId);
    // Ẩn danh gỡ ảnh đại diện/bìa và ẩn gian hàng của chủ: danh sách ảnh của /img phải thôi giữ ảnh đó (quyền riêng tư), không đợi hết TTL.
    if (!result.alreadyProcessed) this.imageStale?.markStale();
    return result;
  }

  private async processOnce(requestId: string, adminId: string, adminNote?: string, override?: WalletOverride) {
    // Đọc cấu hình đối soát trước khi mở tx (SystemConfigService đọc qua pool, không đọc trong lúc giữ tx), như setUserRole.
    const partnerCfg = await this.partnerStores?.settlementConfig();
    const windowDays = await this.returnWindowDays();
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "account_deletion_requests" WHERE "id" = ${requestId} FOR UPDATE`;
      if (locked.length === 0) throw new NotFoundException('Không tìm thấy yêu cầu xoá tài khoản.');
      const request = await tx.accountDeletionRequest.findUniqueOrThrow({ where: { id: requestId } });
      if (request.status === 'RESOLVED') {
        return { alreadyProcessed: true, requestId, userId: request.userId, reviewedAt: request.reviewedAt };
      }

      // Khoá tư vấn chủ rồi khoá phiếu từng gian hàng của chủ TRƯỚC mọi khoá dòng (cùng thứ tự với thu hồi đại lý): lập phiếu đối soát
      // đang chạy phải xong trước lần kiểm vướng mắc đối tác bên dưới, và không phiếu nào chen vào sau lần kiểm.
      if (this.partnerStores) await this.partnerStores.lockOwnerStores(tx, request.userId);
      // Đơn của khách trước dòng users, cùng chiều với cộng điểm lúc giao / duyệt trả / gộp phiên khách (đơn → users): ẩn danh
      // bên dưới ghi lại các đơn này, khoá users trước thì đợi lần cộng điểm đang giữ đơn trong khi nó đợi users ⇒ 40P01.
      await tx.$queryRaw`SELECT "id" FROM "orders" WHERE "userId" = ${request.userId} ORDER BY "id" FOR NO KEY UPDATE`;
      // Gian hàng của chủ trước dòng users: thu hồi vai trò đại lý khoá gian hàng rồi mới ghi users, khoá ngược chiều thì deadlock (40P01).
      // NO KEY UPDATE (không phải FOR UPDATE): đặt đơn qua slug gian hàng của chính chủ giữ KEY SHARE users rồi KEY SHARE gian hàng
      // (khoá ngoại orders); FOR UPDATE đợi KEY SHARE ấy trong lúc nó đợi users FOR UPDATE ở dưới ⇒ 40P01. Ẩn danh chỉ sửa cột không phải
      // khoá của gian hàng, và NO KEY UPDATE vẫn xung đột với FOR UPDATE/NO KEY UPDATE của thu hồi và duyệt nên thứ tự giữa chúng không đổi.
      await tx.$queryRaw`SELECT "id" FROM "storefronts" WHERE "ownerUserId" = ${request.userId} ORDER BY "id" FOR NO KEY UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${request.userId} FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id: request.userId } });
      const now = new Date();

      if (user) {
        // Ghi đè của admin chỉ bỏ blocker số dư DƯƠNG: coi như "đã đồng ý" đúng số dư vừa đọc dưới khoá FOR UPDATE; Ví âm và mọi blocker khác vẫn chặn.
        const overrideReason = override?.reason;
        const overriding = override !== undefined;
        if (override) {
          // Số dư đọc dưới khoá FOR UPDATE: cộng Ví chen vào giữa lúc admin xem hộp thoại và lúc bấm thì không được trừ số lớn hơn số đã xác nhận.
          if (user.walletBalance !== override.expectedWalletBalance) {
            const message = `Ví vừa đổi từ ${vnd(override.expectedWalletBalance)} thành ${vnd(user.walletBalance)}, tải lại và xác nhận lại`;
            throw new BadRequestException({
              statusCode: 400,
              error: 'Bad Request',
              code: ACCOUNT_DELETION_BLOCKED,
              message,
              blockers: [{ code: 'WALLET_BALANCE', message }],
            });
          }
          if (request.walletForfeitAmount === user.walletBalance) {
            throw new BadRequestException('Khách đã đồng ý bỏ số dư, dùng nút Xử lý.');
          }
        }
        const consents = new Map([[user.id, overriding ? user.walletBalance : request.walletForfeitAmount]]);
        const blockers = (await this.collectBlockers(tx, [user], consents, windowDays, partnerCfg)).get(user.id) ?? [];
        if (blockers.length > 0) {
          throw new BadRequestException({
            statusCode: 400,
            error: 'Bad Request',
            code: ACCOUNT_DELETION_BLOCKED,
            message: `Chưa thể xoá tài khoản: ${blockers.map((b) => b.message).join('; ')}.`,
            blockers,
          });
        }
        if (user.walletBalance > 0) {
          await this.forfeitWallet(tx, user.id, user.walletBalance, request, adminId, overriding ? overrideReason : undefined);
          if (overriding) {
            await tx.accountDeletionRequest.update({
              where: { id: requestId },
              data: { walletOverrideBy: adminId, walletOverrideAt: now, walletOverrideReason: overrideReason, walletOverrideAmount: user.walletBalance },
            });
          }
        }
        await this.anonymize(tx, user.id, requestId, now);
      } else {
        this.logger.warn(`Yêu cầu xoá ${requestId}: không còn user ${request.userId}, chỉ đóng yêu cầu.`);
      }

      const note = adminNote?.trim() || null;
      await tx.accountDeletionRequest.updateMany({
        where: { userId: request.userId, status: 'PENDING' },
        data: { status: 'RESOLVED', reviewedBy: adminId, reviewedAt: now, adminNote: note },
      });
      return { alreadyProcessed: false, requestId, userId: request.userId, reviewedAt: now };
    });
  }

  /** Gom bằng groupBy (cố định 10 truy vấn) thay vì 10 truy vấn × mỗi dòng: danh sách admin tới 100 dòng. */
  private async collectBlockers(
    db: Db,
    users: BlockerUser[],
    consents: Map<string, number | null>,
    windowDays: number,
    partnerCfg?: SettlementConfig,
  ): Promise<Map<string, DeletionBlocker[]>> {
    const ids = users.map((u) => u.id);
    // Chủ gian hàng đối tác (MERCHANT, hoặc CTV có cờ) còn việc dở thì ẩn danh để lại đơn không ai xử lý và đối soát không có tài khoản nhận tiền.
    const partnerOpen = new Map<string, string[]>();
    if (this.partnerStores && partnerCfg) {
      for (const id of ids) {
        const open = await this.partnerStores.ownerPartnerBlockers(db, id, partnerCfg);
        if (open.length) partnerOpen.set(id, open);
      }
    }
    // Đơn đã giao còn trong hạn đổi/trả: Pancake báo RETURNED hay admin duyệt trả vẫn hoàn tiền về Ví khách sau khi tài khoản đã ẩn danh.
    const windowCutoff = new Date(Date.now() - windowDays * 864e5);
    const [orders, payouts, returns, refunds, subs, commissions, cashbackTxns, dealerCredit, wasteOpen, wasteFlags, deliveredInWindow] = await Promise.all([
      db.order.groupBy({
        by: ['userId'],
        where: { userId: { in: ids }, status: { in: [...OPEN_ORDER_STATUSES] }, ...INCLUDE_DELETED },
        _count: { _all: true },
      }),
      db.payout.groupBy({
        by: ['userId'],
        where: { userId: { in: ids }, status: { in: ['REQUESTED', 'APPROVED'] } },
        _count: { _all: true },
      }),
      db.returnRequest.groupBy({
        by: ['userId'],
        where: { userId: { in: ids }, status: 'REQUESTED' },
        _count: { _all: true },
      }),
      db.orderCustomerRefund.findMany({
        where: {
          // UNVERIFIED trả hàng (COD, hoặc đơn trả trước bị giữ chờ Kế toán) là tiền khách còn có thể được hoàn: xoá ẩn danh lúc này làm khoản mất chủ.
          OR: [{ status: { in: ['PENDING', 'PROCESSING'] } }, { status: 'UNVERIFIED', kind: 'RETURN' }],
          AND: [{ OR: [{ customerUserId: { in: ids } }, { order: { userId: { in: ids } } }] }],
        },
        select: { status: true, customerUserId: true, order: { select: { userId: true } } },
      }),
      db.subscription.groupBy({
        by: ['userId'],
        where: { userId: { in: ids }, status: { in: ['ACTIVE', 'PAUSED'] } },
        _count: { _all: true },
      }),
      db.commission.groupBy({
        by: ['affiliateUserId'],
        where: {
          affiliateUserId: { in: ids },
          OR: [{ status: { in: ['PENDING', 'LOCKED'] } }, { status: 'APPROVED', payoutBatchId: null }],
        },
        _count: { _all: true },
      }),
      db.cashbackTransaction.groupBy({
        by: ['userId'],
        where: { userId: { in: ids }, status: { in: ['PENDING', 'CONFIRMED'] } },
        _count: { _all: true },
      }),
      db.dealerCreditLedger.groupBy({ by: ['userId'], where: { userId: { in: ids } }, _sum: { delta: true } }),
      db.wasteRequest.groupBy({
        by: ['userId'],
        where: { userId: { in: ids }, status: { in: ['OPEN', 'IN_TRANSIT', 'RECEIVED'] } },
        _count: { _all: true },
      }),
      db.wasteUserFlags.findMany({
        where: { userId: { in: ids }, OR: [{ blockedAt: { not: null } }, { shipLockedAt: { not: null } }] },
        select: { userId: true },
      }),
      db.order.findMany({
        where: {
          userId: { in: ids },
          status: 'DELIVERED',
          OR: [{ deliveredAt: { gt: windowCutoff } }, { deliveredAt: null, updatedAt: { gt: windowCutoff } }],
          ...INCLUDE_DELETED,
        },
        select: { userId: true, deliveredAt: true, updatedAt: true },
      }),
    ]);
    const returnWindow = new Map<string, { latestExpiry: Date }>();
    for (const o of deliveredInWindow) {
      const expiry = new Date((o.deliveredAt ?? o.updatedAt).getTime() + windowDays * 864e5);
      const cur = returnWindow.get(o.userId);
      returnWindow.set(o.userId, { latestExpiry: cur && cur.latestExpiry > expiry ? cur.latestExpiry : expiry });
    }

    const countBy = <K extends string>(rows: ({ _count: { _all: number } } & Record<K, string>)[], key: K) =>
      new Map(rows.map((r) => [r[key], r._count._all]));
    const orderN = countBy(orders, 'userId');
    const payoutN = countBy(payouts, 'userId');
    const returnN = countBy(returns, 'userId');
    const subN = countBy(subs, 'userId');
    const commissionN = countBy(commissions, 'affiliateUserId');
    const cashbackN = countBy(cashbackTxns, 'userId');
    const wasteOpenN = countBy(wasteOpen, 'userId');
    const wasteReview = new Set(wasteFlags.map((f) => f.userId));
    const creditSum = new Map(dealerCredit.map((r) => [r.userId, r._sum.delta ?? 0]));
    const refundN = new Map<string, number>();
    const unverifiedN = new Map<string, number>();
    for (const r of refunds) {
      const into = r.status === 'UNVERIFIED' ? unverifiedN : refundN;
      for (const uid of new Set([r.customerUserId, r.order.userId])) {
        if (uid && ids.includes(uid)) into.set(uid, (into.get(uid) ?? 0) + 1);
      }
    }

    const result = new Map<string, DeletionBlocker[]>();
    for (const user of users) {
      const out: DeletionBlocker[] = [];
      const add = (code: DeletionBlockerCode, message: string) => out.push({ code, message });
      const n = (m: Map<string, number>) => m.get(user.id) ?? 0;
      if (user.role === 'ADMIN' || user.role === 'STAFF') {
        add('PRIVILEGED_ROLE', 'tài khoản đang có quyền quản trị/nhân viên, cần gỡ quyền trước');
      }
      if (user.walletBalance > 0) {
        const agreed = consents.get(user.id) ?? null;
        if (agreed === null) {
          add('WALLET_BALANCE', `Ví Tubu còn ${vnd(user.walletBalance)} mà khách chưa đồng ý bỏ số dư, khách cần gửi lại yêu cầu xoá và đồng ý`);
        } else if (agreed !== user.walletBalance) {
          add(
            'WALLET_BALANCE',
            `Ví Tubu đã đổi từ ${vnd(agreed)} (số khách đồng ý bỏ) thành ${vnd(user.walletBalance)}, khách cần xác nhận lại khi gửi yêu cầu xoá`,
          );
        }
      }
      if (user.walletBalance < 0) add('WALLET_BALANCE', `Ví Tubu đang âm ${vnd(-user.walletBalance)}, cần đối soát trước`);
      // Q-03a: lô quy đổi là tiền trả trước nhưng không quy ra tiền được, nên không có cách tất toán
      // nào khác ngoài để khách tiêu hết (OQ-14).
      if (user.pointsConvertedBalance > 0) {
        add('CONVERTED_POINTS', `còn ${formatPoints(user.pointsConvertedBalance)} Điểm Xanh không hết hạn chưa dùng`);
      }
      if (user.cashbackPending > 0 || n(cashbackN) > 0) add('CASHBACK_PENDING', 'còn khoản hoàn tiền mua sắm đang chờ');
      if (n(orderN) > 0) add('ORDER_IN_PROGRESS', `còn ${n(orderN)} đơn hàng chưa hoàn tất (chờ thanh toán/đang xử lý/đang giao)`);
      const rw = returnWindow.get(user.id);
      if (rw) {
        add(
          'ORDER_RETURN_WINDOW',
          `khách còn đơn trong hạn đổi/trả, xoá được từ ${vnDateTimeLabel(rw.latestExpiry)}`,
        );
      }
      if (n(payoutN) > 0) add('PAYOUT_PENDING', `còn ${n(payoutN)} yêu cầu rút tiền chờ xử lý`);
      if (n(returnN) > 0) add('RETURN_PENDING', `còn ${n(returnN)} yêu cầu đổi trả chờ duyệt`);
      if (n(refundN) > 0) add('CUSTOMER_REFUND_PENDING', `còn ${n(refundN)} khoản hoàn tiền đơn chưa chuyển`);
      // Người đọc là admin xử lý yêu cầu xoá: việc của Kế toán ở mục "Hoàn tiền khách", không phải khoản đã sẵn sàng chuyển.
      if (n(unverifiedN) > 0) add('CUSTOMER_REFUND_UNVERIFIED', `còn ${n(unverifiedN)} khoản hoàn tiền trả hàng đang chờ Kế toán đối soát (mục "Hoàn tiền khách": xác nhận số hoàn hoặc bỏ qua), quyết xong mới xoá được`);
      if (n(subN) > 0) add('SUBSCRIPTION_ACTIVE', `còn ${n(subN)} gói giao định kỳ đang chạy hoặc tạm dừng`);
      if (n(commissionN) > 0) add('COMMISSION_UNPAID', `còn ${n(commissionN)} khoản hoa hồng chưa chuyển vào Ví Tubu, khách cần chuyển hoa hồng vào Ví trước (khoản đang chờ duyệt thì đợi duyệt xong)`);
      if (n(wasteOpenN) > 0) add('WASTE_REQUEST_OPEN', `còn ${n(wasteOpenN)} yêu cầu Đổi rác chưa xong (đang chờ mang tới, đang gửi hoặc đang chờ đếm)`);
      if (wasteReview.has(user.id)) add('WASTE_UNDER_REVIEW', 'Tài khoản đang được Tubu xem xét, liên hệ CSKH');
      const credit = creditSum.get(user.id) ?? 0;
      const partnerN = partnerOpen.get(user.id);
      if (partnerN) add('PARTNER_STORE_OPEN', `gian hàng đối tác còn vướng: ${partnerN.join('; ')}`);
      if (credit !== 0) add('DEALER_CREDIT', `công nợ đại lý chưa tất toán (${credit < 0 ? '-' : ''}${vnd(Math.abs(credit))})`);
      result.set(user.id, out);
    }
    return result;
  }

  /**
   * Số dư Ví khách đã thấy và đồng ý bỏ (blocker đã đảm bảo bằng đúng số khách đồng ý) bị trừ về 0 bằng một dòng ADJUST ngay trong
   * giao dịch ẩn danh, kèm dòng sổ việc admin; refId = mã yêu cầu nên xử lý lặp không trừ lần hai.
   */
  private async forfeitWallet(
    tx: Db,
    userId: string,
    balance: number,
    request: { id: string; walletForfeitConsentAt: Date | null },
    adminId: string,
    overrideReason?: string,
  ) {
    const consentAt = request.walletForfeitConsentAt?.toISOString() ?? 'không rõ';
    const reason = overrideReason
      ? `Xoá tài khoản: admin xử lý dù khách chưa đồng ý bỏ số dư Ví ${vnd(balance)} (yêu cầu ${request.id}). Lý do admin: ${overrideReason}`
      : `Xoá tài khoản: khách đã đồng ý bỏ số dư Ví ${vnd(balance)} (đồng ý lúc ${consentAt}, yêu cầu ${request.id})`;
    await applyWalletDelta(tx, {
      userId,
      delta: -balance,
      type: 'ADJUST',
      refType: 'ACCOUNT_DELETION',
      refId: request.id,
      reason,
    });
    await recordUserAdminEvent(tx, { userId, kind: 'WALLET_FORFEIT', from: String(balance), to: '0', reason, actorId: adminId });
  }

  private async anonymize(tx: Db, userId: string, requestId: string, now: Date) {
    // Mã giới thiệu TRƯỚC khi bị thay bằng mã xoá bên dưới: gian hàng trống đã gỡ chủ của người này nhận diện bằng slug = mã này.
    const refCode = (await tx.user.findUnique({ where: { id: userId }, select: { referralCode: true } }))?.referralCode;
    // Số để lại lúc chưa đăng nhập (báo hàng về) không gắn userId: xoá theo số trước khi số trên hồ sơ bị bỏ. Chỉ theo số đã xác minh.
    await tx.$executeRaw`DELETE FROM "restock_guest_alerts" WHERE "phone" = (SELECT u."phone" FROM "users" u WHERE u."id" = ${userId} AND u."phoneVerifiedAt" IS NOT NULL)`;
    // Yêu cầu quà doanh nghiệp gửi lúc chưa đăng nhập cũng vậy; dòng có userId xoá ở bước b2bInquiry bên dưới.
    await tx.$executeRaw`UPDATE "b2b_inquiries" SET "companyName" = ${ANONYMIZED_NAME}, "phone" = '', "updatedAt" = ${now} WHERE "userId" IS NULL AND "phone" = (SELECT u."phone" FROM "users" u WHERE u."id" = ${userId} AND u."phoneVerifiedAt" IS NOT NULL)`;
    await tx.user.update({
      where: { id: userId },
      data: {
        fullName: ANONYMIZED_NAME,
        phone: null,
        email: null,
        dob: null,
        avatarUrl: null,
        personalTaxId: null,
        zaloId: null,
        zaloAccessToken: null,
        zaloRefreshToken: null,
        isBlocked: true,
        // Link/mã giới thiệu cũ còn lưu ngoài kia sẽ tiếp tục ghi công (tạo hoa hồng PENDING không ai
        // nhận được) nếu giữ mã; đổi sang mã ngẫu nhiên không đoán được để mọi tra cứu theo mã cũ trượt.
        referralCode: `DEL${randomBytes(8).toString('hex').toUpperCase()}`,
        metadata: { anonymizedAt: now.toISOString(), deletionRequestId: requestId },
      },
    });
    // Tài khoản Email đã gắn Zalo để lại một dòng bí danh giữ khoá đăng nhập `email_<băm>` (AuthService.linkZaloToEmailAccount): nhả khoá
    // đó như zaloId của chính tài khoản, để hộp thư đăng ký lại được và không còn băm nào của hộp thư nằm lại.
    await tx.user.updateMany({ where: { mergedIntoId: userId, zaloId: { startsWith: 'email_' } }, data: { zaloId: null } });
    await tx.referralTouch.updateMany({ where: { referrerUserId: userId, expiresAt: { gt: now } }, data: { expiresAt: now } });
    // Giữ dòng địa chỉ (gói định kỳ đã huỷ vẫn trỏ FK RESTRICT tới) nhưng xoá phần nhận diện; tỉnh/huyện
    // giữ lại vì đơn cũ và thống kê vùng giao còn dùng, một mình chúng không chỉ ra được ai.
    await tx.address.updateMany({ where: { userId }, data: { recipient: ANONYMIZED_NAME, phone: '', street: '' } });
    // Gồm cả người nhận hoa và lời chúc trong `shippingAddress.flower` (người thứ ba): luật từng khoá ở order-json-erasure.ts.
    await tx.$executeRaw`
      UPDATE "orders"
      SET "shippingAddress" = ${erasedJsonSql(Prisma.sql`"shippingAddress"`, SHIPPING_ADDRESS_ERASURE)}
      WHERE "userId" = ${userId} AND jsonb_typeof("shippingAddress") = 'object'`;
    // `note` của kiện hoa là dòng composeFlowerNote: tên, SĐT người nhận và lời chúc.
    await tx.order.updateMany({ where: { userId }, data: { note: null, recyclingNote: null } });
    // Ảnh bó hoa có thể chụp thiệp, kèm lời nhắn của tiệm và góp ý của khách: đơn đã quá hạn đổi trả nên không còn cần làm bằng chứng.
    await tx.orderFlowerProof.deleteMany({ where: { order: { userId } } });
    await tx.subscription.updateMany({ where: { userId, cardMessage: { not: null } }, data: { cardMessage: null } });
    // Ghi chú nội bộ CSKH trên đơn của khách có thể chép SĐT, địa chỉ hay lời khách: xoá cùng lúc với ghi chú của khách.
    await tx.orderStaffNote.deleteMany({ where: { order: { userId } } });
    // Băm của bản sao MSS được dựng từ SĐT/tên/địa chỉ vừa xoá: bỏ để không còn dấu vết suy ra từ chúng (cột và đơn giữ nguyên, bản sao ở MSS không đổi).
    await tx.mssOrderMirrorOutbox.updateMany({ where: { order: { userId } }, data: { syncedBodyHash: null } });
    await tx.$executeRaw`
      UPDATE "orders" SET "invoiceRequest" = "invoiceRequest" - ${droppedKeys(INVOICE_REQUEST_ERASURE)}::text[]
      WHERE "userId" = ${userId} AND jsonb_typeof("invoiceRequest") = 'object'`;
    await tx.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
    // MSS có thể đang giữ một lần nhắc giỏ chưa gửi tới SĐT này: ghi lệnh huỷ (`cart.recovered`, thân chỉ có mã giỏ) cho lượt gửi kế tiếp,
    // rồi xoá hẳn các dòng `cart.abandoned` (thân chứa SĐT), không chờ lượt dọn 30 ngày.
    const heldByMss = await tx.mssCartEvent.findMany({ where: cartHeldByMssWhere(userId, now), select: { cartRef: true, cartId: true, cartUpdatedAt: true } });
    if (heldByMss.length > 0) {
      await tx.mssCartEvent.createMany({ data: heldByMss.map((h) => cartRecoveredRow({ userId, ...h }, now)), skipDuplicates: true });
    }
    await tx.mssCartEvent.deleteMany({ where: { userId, type: 'cart.abandoned' } });
    await tx.dealerApplication.updateMany({
      where: { userId },
      data: { ownerName: ANONYMIZED_NAME, phone: '', address: '', cccdFrontUrl: '', cccdBackUrl: '', storeFrontUrl: null },
    });
    await tx.b2bInquiry.updateMany({ where: { userId }, data: { companyName: ANONYMIZED_NAME, phone: '' } });
    // Gồm gian hàng trống tự tạo đã bị admin GỠ CHỦ khi giao họ gian hàng khác (không chủ, slug = mã giới thiệu của họ): vẫn mang tên, ảnh, kho của người này.
    await tx.storefront.updateMany({
      where: { OR: [{ ownerUserId: userId }, ...(refCode ? [{ ownerUserId: null, slug: { equals: refCode, mode: 'insensitive' as const } }] : [])] },
      data: {
        isPublished: false,
        title: ANONYMIZED_NAME,
        headerNote: null,
        avatarUrl: null,
        coverUrl: null,
        bankName: null,
        bankBin: null,
        bankAccountNo: null,
        bankAccountName: null,
        warehouseAddress: null,
        warehousePhone: null,
      },
    });
    // Đánh giá viết khi chưa đăng nhập còn giữ tên người nhận nếu dòng khách được nâng thẳng thành tài khoản này (không qua bước gộp).
    await tx.$executeRaw`UPDATE "reviews" SET "guestAuthorName" = NULL WHERE "userId" = ${userId} AND "guestAuthorName" IS NOT NULL`;
    // Bình luận bài Cẩm nang: tài khoản không bị xoá cứng nên ON DELETE CASCADE không chạy. Bình luận của người xoá thành REMOVED (hết hiện công khai, lời khách
    // tự gõ có thể chứa tên/địa chỉ); lượt thích và báo cáo của họ xoá hẳn và đếm trên bình luận người khác giảm tương ứng. UPDATE tự khoá dòng bình luận
    // nên không đua với lượt thích đang chạy (cùng khoá FOR UPDATE ở ArticleCommentsService.lockVisible).
    await tx.articleComment.updateMany({ where: { userId, status: { not: 'REMOVED' } }, data: { status: 'REMOVED', isPinned: false } });
    await tx.$executeRaw`
      UPDATE "article_comments" c SET "likeCount" = GREATEST(0, c."likeCount" - 1)
      FROM "article_comment_likes" l WHERE l."userId" = ${userId} AND l."commentId" = c.id`;
    await tx.$executeRaw`
      UPDATE "article_comments" c SET "reportCount" = GREATEST(0, c."reportCount" - 1)
      FROM "article_comment_reports" r WHERE r."userId" = ${userId} AND r."commentId" = c.id`;
    await tx.articleCommentLike.deleteMany({ where: { userId } });
    await tx.articleCommentReport.deleteMany({ where: { userId } });
    // Chat CSKH chứa tin nhắn tự do (SĐT, địa chỉ khách tự gõ) nên xoá hẳn thay vì ẩn danh. Khoá cùng khoá advisory với lượt chuyển tin
    // để một lượt đang nhận tin xong rồi mới xoá; khoá này không đòi dòng users nên không tạo vòng chờ với khoá users ở trên.
    const conv = await tx.supportConversation.findUnique({ where: { userId }, select: { id: true, code: true } });
    if (conv) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`support-chat-forward:${conv.id}`}))`;
      await tx.supportMessage.deleteMany({ where: { conversationId: conv.id } });
      await tx.supportForward.deleteMany({ where: { conversationId: conv.id } });
      // Mã nghỉ: trả lời muộn trong nhóm Zalo cho mã này không được rơi vào khách mới.
      await tx.supportRetiredCode.upsert({ where: { code: conv.code }, create: { code: conv.code }, update: {} });
      await tx.supportConversation.delete({ where: { id: conv.id } });
    }
  }
}
