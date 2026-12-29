import { createHmac } from 'node:crypto';
import { claimNoticeKey } from './claim-notice-key';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Prisma, type ExternalClaimState } from '@prisma/client';
import type {
  AdminExternalAttemptListResponse,
  AdminExternalAttemptOtherSubmitter,
  AdminExternalClaimAttentionFilter,
  AdminExternalClaimDetail,
  AdminExternalClaimListResponse,
  AdminExternalClaimRow,
  AdminReverseClaimResponse,
  AdminTransferClaimResponse,
  ExternalClaimDailyFunnel,
  ExternalClaimFunnel,
  ExternalClaimFunnelPeriod,
} from '@tubutree/shared-types';
import { formatPoints } from '../../common/format-points';
import { recordUserAdminEvent } from '../../common/user-admin-events';
import { maskPhoneOrNull, maskVnPhonesInText } from '../../common/mask-pii';
import { paginated, skipTake } from '../../common/pagination';
import { parseTypedVnPhone } from '../../common/phone';
import { startOfNextVnMonth, startOfVnMonth, vnDateKey } from '../../common/vn-time';
import { PrismaService } from '../../prisma/prisma.service';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { loadClaimConfig } from './external-claim.config';
import {
  DIRECT_APP_DELIVERED_WHERE,
  isStandingCreditedScan,
  itemSummary,
  RECIPIENT_PAYLOAD_KEY,
  recipientNameMatch,
  STANDING_CREDITED_SCAN_WHERE,
} from './claim-trust-signals';
import { phoneHmacSecret } from '../../common/crypto/phone-hmac';
import { advisoryPhoneLock, chatMonthPoints, tierMultiplierOf } from './external-chat.claim';
import { loadChatConfig, loadStaffMap } from './external-chat.config';
import { MIN_NOTE_CHARS, noteContentLength, stripInvisible } from './external-claim-note';
import { isSameAsPancakeCreator, phoneVerifiedFresh, STALE_APPROVE_MARK } from './external-chat.rules';
import { canonicalUserId, claimIntroducers, recordClaimEvent } from './external-claim-audit';
import { safeErrorText } from '../../common/prisma-log-safe';
import { lockOrderThenClaim, reverseCreditedClaim, reverseCreditedClaimTx, voidNoticeDetail, type VoidNoticeReason } from './external-claim-status';
import { applyPointsDelta } from '../loyalty/points-ledger';
import { pointsExpiryFrom } from '../loyalty/points-expiry-date';
import { photoMemberForPhone } from './external-photo-claim.service';
import { CONTEST_REVIEW_REASON, CONTESTED_RESULT, evaluateClaimRules, heldForNotPositiveGoods, settlePoints } from './external-claim.rules';
import { ExternalClaimFunnelCache, loadExternalClaimFunnel } from './external-claims-funnel';
import { ExternalClaimDailyFunnelCache, loadExternalClaimDailyFunnel } from './external-claims-funnel-daily';
import { guestCapOwners, lockScanMember, lockScanPhone, memberCapOwners, scanMonthPoints } from './external-scan-cap';
import { type CreatedClaim, ExternalClaimService, GUEST_SUBJECT_PREFIX, guestSubject, guestUserRow, LOCK_COUNTED_RESULTS, rejectionOf, STAFF_TEST_RESULT, USER_SELECT } from './external-claim.service';
import {
  closedCreditedWhere,
  isWeakConfirmReview,
  partialRefundWhere,
  reviewQueueWhere,
  stalePendingWhere,
  UNMATCHED_RETRY_DAYS_FOR_ATTENTION,
  weakConfirmReviewWhere,
} from './external-points-attention';
import { normalizeTrackingCode, pancakeCreatorRefs } from './external-order.mapper';
import { orderPhoneMatch } from './order-phone-match';
import { claimCodeLabel, claimPoints, maskClaimCode } from './external-points-rate';

/** Lý do REVIEW khi nhân viên gắn tay một đơn sàn có SĐT khác SĐT thành viên. */
export const ATTACH_PHONE_MISMATCH_REASON = 'SĐT trên đơn sàn không khớp SĐT thành viên, nhân viên gắn tay';

/** Người gửi trùng mã còn được liệt kê cho CSKH trong chừng này ngày, kể cả lượt đã đóng. */
const OTHER_SUBMITTER_DAYS = 30;

const UNPAID: ExternalClaimState[] = ['PENDING', 'REVIEW', 'HELD_NO_MEMBER'];

/** Đúng các cột `rowOf` đọc; `include` cả bản ghi kéo theo `external_orders.lastPayload` (JSON nguyên payload Pancake) cho từng dòng. */
const CLAIM_ROW_SELECT = {
  id: true,
  externalOrderId: true,
  userId: true,
  kind: true,
  state: true,
  points: true,
  holdUntil: true,
  reviewReason: true,
  voidReason: true,
  decidedById: true,
  creditedAt: true,
  createdAt: true,
  externalOrder: {
    select: { id: true, pancakeOrderId: true, channel: true, source: true, trackingCode: true, phone: true, phoneMask: true, goodsValue: true, status: true, deliveredAt: true },
  },
} satisfies Prisma.ExternalPointsClaimSelect;

/**
 * SĐT đã che sẵn của sàn (`098*****26`, `09812345**`): chỉ để lộ tối đa 3 ký tự đầu và 3 ký tự cuối, cùng mức che của `maskPhoneOrNull`,
 * để sàn che ít hơn Tubu thì màn admin cũng không lộ thêm số.
 */
export function displayOrderPhoneMask(mask: string | null | undefined): string | null {
  const s = (mask ?? '').replace(/\s+/g, '');
  if (!s) return null;
  return [...s].map((ch, i) => (i < 3 || i >= s.length - 3 || !/\d/.test(ch) ? ch : '*')).join('');
}

interface MemberInfo {
  name: string | null;
  phone: string | null;
  phoneVerifiedAt: Date | null;
  createdAt: Date;
  deliveredAppOrders: number;
}

/** Tín hiệu thêm của dòng claim SCAN (W45): đọc riêng vì danh sách không kéo `lastPayload`. */
interface ScanSignal {
  /** Claim SCAN đã cộng của thành viên giữ claim, gồm cả chính claim này nếu nó đã cộng. */
  creditedClaims: number;
  items: unknown;
  recipient: unknown;
}

interface ScanSignals {
  creditedByUser: Map<string, number>;
  payloadByOrder: Map<string, { items: unknown; recipient: unknown }>;
}

type ClaimRowSource = Prisma.ExternalPointsClaimGetPayload<{ select: typeof CLAIM_ROW_SELECT }>;

/** Claim đã khoá (FOR UPDATE) kèm đơn, đúng bản `approve` đang xét. */
export type LockedClaim = Prisma.ExternalPointsClaimGetPayload<{ include: { externalOrder: true } }>;

export interface ApproveOptions {
  /** Chạy trong transaction duyệt, sau khi đã khoá SĐT, đơn và claim: trả lý do thì không duyệt (409), null thì duyệt tiếp. */
  guard?: (tx: Prisma.TransactionClient, c: LockedClaim) => Promise<string | null>;
  /** Ghi thêm vào nhật ký APPROVE của claim (vd dấu lượt duyệt nhanh), để sổ sự kiện của từng claim tự nói claim được duyệt theo lượt nào. */
  eventNote?: string;
}

export interface AdminClaimListQuery {
  page: number;
  limit: number;
  state?: ExternalClaimState;
  /** SCAN = đơn sàn khách tự nhập mã; PHONE = đơn chat/điện thoại tự cộng theo SĐT. Bỏ trống = cả hai. */
  kind?: 'SCAN' | 'PHONE';
  /**
   * Lọc đúng các dòng "Cần xử lý" đang đếm: claim đã cộng mà đơn đã đóng hoặc hoàn một phần, hoặc PENDING không tới hạn. `weak_confirm` (W68):
   * claim đang chờ duyệt vì xác nhận yếu.
   */
  attention?: AdminExternalClaimAttentionFilter;
  q?: string;
}

/**
 * Xử lý claim và lần gửi mã của đơn ngoài app. Mọi thao tác ghi nhận `decidedById`; huỷ có lý do bắt buộc. SĐT luôn che, không trả payload.
 * Quyền do controller giữ (CSKH duyệt/huỷ khi chưa cộng; chỉ ADMIN đảo điểm đã cộng).
 */
/** Duyệt khi tháng đã hết trần. Cùng mã với lượt khách gửi, nhưng câu viết cho nhân viên và nói bước tiếp theo. */
const monthCapFullError = () =>
  new ConflictException({
    code: 'MONTHLY_CAP',
    message: 'Khách đã đủ điểm tháng này nên duyệt không cộng thêm được. Huỷ yêu cầu để đóng, hoặc duyệt lại nếu một mã khác trong tháng bị huỷ.',
  });

const ownerMovedError = () => new ConflictException('Yêu cầu này vừa chuyển sang tài khoản khác. Tải lại danh sách rồi duyệt lại.');

/** Khách vãng lai mang SĐT trong id giả `guest:<SĐT>`; chỉ trả ra dạng đã che. */
const phoneOfSubject = (userId: string, memberPhone: string | null | undefined): string | null | undefined =>
  userId.startsWith(GUEST_SUBJECT_PREFIX) ? userId.slice(GUEST_SUBJECT_PREFIX.length) : memberPhone;

/**
 * Id khách trả cho admin: khách vãng lai không lộ SĐT đủ trong id; dùng HMAC ngắn, ổn định để web gom và so được. Khoá dẫn từ bí mật máy chủ sẵn
 * có (`phoneHmacSecret`: PHONE_HMAC_SECRET, thiếu thì suy từ JWT_ACCESS_SECRET) với mục đích riêng: băm không khoá dò ngược ra SĐT được (chỉ
 * ~10^9 số), còn khoá ngẫu nhiên theo tiến trình làm id đổi sau mỗi lần khởi động lại. Id không trùng mã `hmacPhone` lưu trong DB.
 */
export function publicSubjectId(userId: string, secret: string = phoneHmacSecret()): string {
  if (!userId.startsWith(GUEST_SUBJECT_PREFIX)) return userId;
  const key = createHmac('sha256', secret).update('ext-claim-guest-id|v1').digest();
  return `guest#${createHmac('sha256', key).update(userId.slice(GUEST_SUBJECT_PREFIX.length)).digest('hex').slice(0, 12)}`;
}

@Injectable()
export class ExternalClaimsAdminService {
  private readonly logger = new Logger(ExternalClaimsAdminService.name);
  private readonly funnelCache = new ExternalClaimFunnelCache();
  private readonly dailyFunnelCache = new ExternalClaimDailyFunnelCache();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly notifications: NotificationsService,
    private readonly claims: ExternalClaimService,
    // Đơn chat tính vào xét hạng: đảo điểm xong thì tính lại hạng. Thiếu thì chỉ cron đêm tính lại.
    @Optional() private readonly loyalty?: LoyaltyService,
  ) {}

  /**
   * Claim quét chờ duyệt với 0 điểm mà tháng của nó đã hết trần: `approve` chắc chắn từ chối, màn nhân viên phải nói trước. Đếm đúng như `approve`; claim có
   * sẵn điểm thì không xét vì điểm đó là mức sàn khi duyệt. Đơn chưa có tiền hàng cũng không xét: mã còn chờ tính điểm, không được gợi ý huỷ.
   */
  private async monthCapFullIds(rows: readonly ClaimRowSource[], users: ReadonlyMap<string, MemberInfo>, now: Date): Promise<Set<string>> {
    const zero = rows.filter((r) => r.kind === 'SCAN' && r.state === 'REVIEW' && r.points === 0 && r.externalOrder.goodsValue !== null);
    const full = new Set<string>();
    if (zero.length === 0) return full;
    const { monthlyPointsCap } = await loadClaimConfig(this.config);
    const ownerless = zero.filter((r) => !r.userId).map((r) => r.id);
    const phones = new Map(
      ownerless.length ? (await this.prisma.externalPointsClaim.findMany({ where: { id: { in: ownerless } }, select: { id: true, orderPhone: true } })).map((r) => [r.id, r.orderPhone]) : [],
    );
    const usedByKey = new Map<string, number>();
    for (const r of zero) {
      const phone = phones.get(r.id) ?? null;
      if (!r.userId && !phone) continue;
      const key = `${r.userId ?? phone}:${vnDateKey(r.createdAt).slice(0, 7)}`;
      let used = usedByKey.get(key);
      if (used === undefined) {
        const owners = r.userId ? memberCapOwners(r.userId, users.get(r.userId)?.phone ?? null) : guestCapOwners(phone!, await this.claims.guestOwnerId(this.prisma, phone!));
        used = await scanMonthPoints(this.prisma, { owners, month: r.createdAt, now });
        usedByKey.set(key, used);
      }
      if (used >= monthlyPointsCap) full.add(r.id);
    }
    return full;
  }

  private rowOf(c: ClaimRowSource, user: MemberInfo | null, staleAfterMs: number, now: Date, scan: ScanSignal | null, monthCapFull: boolean): AdminExternalClaimRow {
    const o = c.externalOrder;
    const scanMember = c.kind === 'SCAN' && !!c.userId && !!user;
    return {
      id: c.id,
      externalOrderId: o.id,
      pancakeOrderId: o.pancakeOrderId,
      channel: o.channel,
      source: o.source,
      maskedCode: maskClaimCode(o.trackingCode),
      userId: c.userId,
      userName: user?.name ?? null,
      userPhoneMasked: maskPhoneOrNull(user?.phone),
      orderPhoneMasked: maskPhoneOrNull(o.phone) ?? displayOrderPhoneMask(o.phoneMask),
      // Đơn sàn khách tự gửi mã: kết luận đối chiếu SĐT Zalo hiện tại của khách với SĐT (đầy đủ hoặc che) trên đơn (W42).
      phoneMatch: c.kind === 'SCAN' && c.userId ? orderPhoneMatch(user?.phone, o) : null,
      goodsValue: o.goodsValue,
      points: c.points,
      kind: c.kind,
      state: c.state,
      holdUntil: c.holdUntil?.toISOString() ?? null,
      orderStatus: o.status,
      reviewReason: c.reviewReason,
      voidReason: c.voidReason,
      decidedById: c.decidedById,
      deliveredAt: o.deliveredAt?.toISOString() ?? null,
      creditedAt: c.creditedAt?.toISOString() ?? null,
      createdAt: c.createdAt.toISOString(),
      // Claim đã có thành viên (PHONE và, từ W45, SCAN): người kiểm đối chiếu người nhận với lý do REVIEW (SĐT cũ, đơn sàn thiếu SĐT...).
      // Mốc "SĐT cũ" chỉ là luật của đơn chat: nút Duyệt đòi ghi chú theo cờ này, nên SCAN luôn false.
      memberPhoneVerifiedAt: user ? (user.phoneVerifiedAt?.toISOString() ?? null) : null,
      memberPhoneStale: c.kind === 'PHONE' && !!user && (!user.phoneVerifiedAt || now.getTime() - user.phoneVerifiedAt.getTime() > staleAfterMs),
      memberCreatedAt: user ? user.createdAt.toISOString() : null,
      memberDeliveredAppOrders: user ? user.deliveredAppOrders : null,
      memberCreditedMarketplaceClaims: scanMember
        ? Math.max(0, (scan?.creditedClaims ?? 0) - (isStandingCreditedScan({ kind: c.kind, state: c.state, reviewReason: c.reviewReason, orderStatus: o.status }) ? 1 : 0))
        : null,
      itemSummary: c.kind === 'SCAN' ? itemSummary(scan?.items) : null,
      recipientNameMatch: scanMember ? recipientNameMatch(scan?.recipient, user?.name) : null,
      weakPhoneConfirm: isWeakConfirmReview(c),
      monthCapFull,
    };
  }

  /**
   * Tín hiệu duyệt claim SCAN (W45): số claim đơn sàn đã cộng của từng thành viên, và hai phần nhỏ của `lastPayload` (giỏ hàng chỉ có số,
   * dấu vân tay tên người nhận) đọc bằng toán tử JSON ngay trong DB để danh sách không kéo cả payload về.
   */
  private async scanSignals(rows: readonly ClaimRowSource[]): Promise<ScanSignals> {
    const scan = rows.filter((r) => r.kind === 'SCAN');
    if (scan.length === 0) return { creditedByUser: new Map(), payloadByOrder: new Map() };
    const userIds = [...new Set(scan.map((r) => r.userId).filter((u): u is string => !!u))];
    const orderIds = [...new Set(scan.map((r) => r.externalOrder.id))];
    const [credited, payload] = await Promise.all([
      userIds.length
        ? this.prisma.externalPointsClaim.groupBy({ by: ['userId'], where: { userId: { in: userIds }, ...STANDING_CREDITED_SCAN_WHERE }, _count: { _all: true } })
        : Promise.resolve([]),
      // Tham số khoá JSON phải ép `::text`: không ép thì Postgres không chọn được giữa jsonb -> text và jsonb -> int.
      this.prisma.$queryRaw<{ id: string; items: unknown; recipient: unknown }[]>`
        SELECT o.id, o."lastPayload"->'items' AS items, o."lastPayload"->(${RECIPIENT_PAYLOAD_KEY}::text) AS recipient
          FROM "external_orders" o
         WHERE o.id IN (${Prisma.join(orderIds)})`,
    ]);
    return {
      creditedByUser: new Map(credited.map((g) => [g.userId ?? '', g._count._all])),
      payloadByOrder: new Map(payload.map((p) => [p.id, { items: p.items, recipient: p.recipient }])),
    };
  }

  private scanSignalOf(c: ClaimRowSource, s: ScanSignals): ScanSignal | null {
    if (c.kind !== 'SCAN') return null;
    const p = s.payloadByOrder.get(c.externalOrder.id);
    return { creditedClaims: c.userId ? (s.creditedByUser.get(c.userId) ?? 0) : 0, items: p?.items ?? null, recipient: p?.recipient ?? null };
  }

  private async usersById(ids: (string | null)[]): Promise<Map<string, MemberInfo>> {
    const unique = [...new Set(ids.filter((i): i is string => !!i))];
    if (unique.length === 0) return new Map();
    const [users, delivered] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, fullName: true, phone: true, phoneVerifiedAt: true, createdAt: true } }),
      // Đơn app chính thành viên đặt, đã giao (cùng cách đếm của hai lượt duyệt nhanh): thành viên đã nhận hàng thật thì SĐT đáng tin hơn.
      this.prisma.order.groupBy({ by: ['userId'], where: { userId: { in: unique }, ...DIRECT_APP_DELIVERED_WHERE }, _count: { _all: true } }),
    ]);
    const counts = new Map(delivered.map((d) => [d.userId, d._count._all]));
    return new Map(
      users.map((u) => [u.id, { name: u.fullName, phone: u.phone, phoneVerifiedAt: u.phoneVerifiedAt, createdAt: u.createdAt, deliveredAppOrders: counts.get(u.id) ?? 0 }]),
    );
  }

  /** Phễu đơn sàn → điểm → mua lại trên app (chỉ đọc, chỉ số đếm); mỗi kỳ giữ 60 giây trong bộ nhớ. */
  funnel(period: ExternalClaimFunnelPeriod = '30d', now: Date = new Date()): Promise<ExternalClaimFunnel> {
    return this.funnelCache.get(period, now, () => loadExternalClaimFunnel(this.prisma, period, now));
  }

  /** Phễu theo ngày 14 ngày gần nhất (chỉ số đếm); giữ 60 giây trong bộ nhớ. */
  dailyFunnel(now: Date = new Date()): Promise<ExternalClaimDailyFunnel> {
    return this.dailyFunnelCache.get(now, () => loadExternalClaimDailyFunnel(this.prisma, now));
  }

  async list(q: AdminClaimListQuery): Promise<AdminExternalClaimListResponse> {
    const and: Prisma.ExternalPointsClaimWhereInput[] = [];
    if (q.attention === 'closed_credited') and.push(closedCreditedWhere);
    if (q.attention === 'stale') and.push(stalePendingWhere(new Date()));
    if (q.attention === 'partial_refund') and.push(partialRefundWhere);
    if (q.attention === 'weak_confirm') and.push(weakConfirmReviewWhere);
    // R52: lọc "Đang kiểm duyệt" gồm cả claim đã cộng đang tranh chấp (ADMIN chuyển điểm sang người đúng).
    if (q.state === 'REVIEW') and.push(reviewQueueWhere);
    const where: Prisma.ExternalPointsClaimWhereInput = {
      ...(q.state && q.state !== 'REVIEW' ? { state: q.state } : {}),
      ...(q.kind ? { kind: q.kind } : {}),
      ...(and.length ? { AND: and } : {}),
    };
    const text = q.q?.trim();
    if (text) {
      const code = normalizeTrackingCode(text);
      const phone = parseTypedVnPhone(text);
      const or: Prisma.ExternalPointsClaimWhereInput[] = [{ id: text }, { externalOrder: { pancakeOrderId: text } }];
      if (code) or.push({ claimedCode: code }, { externalOrder: { trackingCodes: { has: code } } });
      if (phone) or.push({ externalOrder: { phone } });
      where.OR = or;
      if (phone) {
        const u = await this.prisma.user.findUnique({ where: { phone }, select: { id: true } });
        if (u) or.push({ userId: u.id });
      }
    }
    const [rows, total] = await Promise.all([
      this.prisma.externalPointsClaim.findMany({ where, select: CLAIM_ROW_SELECT, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...skipTake(q.page, q.limit) }),
      this.prisma.externalPointsClaim.count({ where }),
    ]);
    const [users, signals] = await Promise.all([this.usersById(rows.map((r) => r.userId)), this.scanSignals(rows)]);
    const staleAfterMs = (await loadChatConfig(this.config)).phoneVerifiedMaxDays * 864e5;
    const now = new Date();
    const capFull = await this.monthCapFullIds(rows, users, now);
    return paginated(rows.map((r) => this.rowOf(r, users.get(r.userId ?? '') ?? null, staleAfterMs, now, this.scanSignalOf(r, signals), capFull.has(r.id))), q.page, q.limit, total);
  }

  async detail(id: string): Promise<AdminExternalClaimDetail> {
    const c = await this.prisma.externalPointsClaim.findUnique({ where: { id }, select: CLAIM_ROW_SELECT });
    if (!c) throw new NotFoundException('Không tìm thấy claim.');
    const [users, events, signals, contested] = await Promise.all([
      this.usersById([c.userId]),
      this.prisma.externalClaimEvent.findMany({ where: { claimId: id }, orderBy: { createdAt: 'asc' } }),
      this.scanSignals([c]),
      this.prisma.externalClaimAttempt.findMany({
        where: { externalOrderId: c.externalOrderId, result: CONTESTED_RESULT, resolvedAt: null },
        orderBy: { createdAt: 'asc' },
        take: 10,
        select: { id: true, userId: true, createdAt: true },
      }),
    ]);
    const contenders = await this.usersById(contested.filter((a) => !a.userId.startsWith(GUEST_SUBJECT_PREFIX)).map((a) => a.userId));
    const staleAfterMs = (await loadChatConfig(this.config)).phoneVerifiedMaxDays * 864e5;
    const now = new Date();
    const capFull = await this.monthCapFullIds([c], users, now);
    return {
      ...this.rowOf(c, users.get(c.userId ?? '') ?? null, staleAfterMs, now, this.scanSignalOf(c, signals), capFull.has(c.id)),
      events: events.map((e) => ({
        id: e.id,
        action: e.action,
        actorId: e.actorId,
        fromState: e.fromState,
        toState: e.toState,
        userIdBefore: e.userIdBefore,
        userIdAfter: e.userIdAfter,
        note: e.note,
        orderStatus: e.orderStatus,
        createdAt: e.createdAt.toISOString(),
      })),
      contests: contested.map((a) => {
        const guest = a.userId.startsWith(GUEST_SUBJECT_PREFIX);
        const m = guest ? null : (contenders.get(a.userId) ?? null);
        return {
          attemptId: a.id,
          name: m?.name ?? null,
          phoneMasked: maskPhoneOrNull(guest ? a.userId.slice(GUEST_SUBJECT_PREFIX.length) : (m?.phone ?? null)),
          guest,
          createdAt: a.createdAt.toISOString(),
        };
      }),
    };
  }

  /** Lần gửi mã cần người xử lý: đã hết 3 ngày tự ghép mà chưa thấy đơn, hoặc đơn thấy được nhưng nguồn chưa xác định. */
  async listAttempts(page: number, limit: number, now: Date = new Date()): Promise<AdminExternalAttemptListResponse> {
    const where: Prisma.ExternalClaimAttemptWhereInput = {
      result: 'UNMATCHED',
      resolvedAt: null,
      OR: [{ externalOrderId: { not: null } }, { createdAt: { lt: new Date(now.getTime() - UNMATCHED_RETRY_DAYS_FOR_ATTENTION * 864e5) } }],
    };
    const [rows, total] = await Promise.all([
      this.prisma.externalClaimAttempt.findMany({ where, orderBy: { createdAt: 'asc' }, ...skipTake(page, limit) }),
      this.prisma.externalClaimAttempt.count({ where }),
    ]);
    // Người khác cùng gửi mã (lượt NOT_FOUND của họ không nằm trong hàng đợi): hiện ở dòng chờ của người gửi đầu để CSKH biết gắn cho ai.
    // Lượt bị từ chối vì SĐT lệch (W42) cũng hiện, kèm nhãn: người cầm mã của người khác là dấu hiệu CSKH cần thấy trước khi gắn.
    const since = new Date(now.getTime() - OTHER_SUBMITTER_DAYS * 864e5);
    const others = rows.length
      ? await this.prisma.externalClaimAttempt.findMany({
          where: { code: { in: [...new Set(rows.map((r) => r.code))] }, result: { in: [...LOCK_COUNTED_RESULTS] }, createdAt: { gte: since } },
          orderBy: { createdAt: 'desc' },
          select: { code: true, userId: true, createdAt: true, result: true },
        })
      : [];
    const users = await this.usersById([...rows.map((r) => r.userId), ...others.map((o) => o.userId)]);
    const otherOf = (r: (typeof rows)[number]) => {
      const seen = new Set<string>();
      const list: AdminExternalAttemptOtherSubmitter[] = [];
      for (const o of others) {
        if (o.code !== r.code || o.userId === r.userId || seen.has(o.userId)) continue;
        seen.add(o.userId);
        list.push({
          userId: publicSubjectId(o.userId),
          userName: users.get(o.userId)?.name ?? null,
          userPhoneMasked: maskPhoneOrNull(phoneOfSubject(o.userId, users.get(o.userId)?.phone)),
          createdAt: o.createdAt.toISOString(),
          result: o.result,
        });
      }
      return list;
    };
    return paginated(
      rows.map((r) => {
        const list = otherOf(r);
        return {
          id: r.id,
          userId: publicSubjectId(r.userId),
          userName: users.get(r.userId)?.name ?? null,
          userPhoneMasked: maskPhoneOrNull(phoneOfSubject(r.userId, users.get(r.userId)?.phone)),
          maskedCode: maskClaimCode(r.code),
          result: r.result,
          externalOrderId: r.externalOrderId,
          note: r.note,
          createdAt: r.createdAt.toISOString(),
          otherSubmittersCount: list.length,
          otherSubmitters: list.slice(0, 10),
        };
      }),
      page,
      limit,
      total,
    );
  }

  /** So hai phía sau khi quy về user gốc (`mergedIntoId`): người làm là tài khoản đã gộp của chủ claim cũng bị chặn. */
  private async forbidSelf(actorId: string, ownerId: string | null, db: Pick<Prisma.TransactionClient, 'user'> = this.prisma): Promise<void> {
    if (!ownerId) return;
    if (ownerId === actorId || (await canonicalUserId(db, ownerId)) === (await canonicalUserId(db, actorId))) throw new ForbiddenException({ code: 'SELF_ACTION', message: 'Bạn không được xử lý claim hay lần gửi mã của chính mình.' });
  }

  /** Lượt gửi mã của chính người xử lý: cùng tài khoản (kể cả đã gộp), hoặc lượt vãng lai `guest:<SĐT>` mang SĐT tài khoản người xử lý. */
  private async forbidSelfSubject(actorId: string, subject: string): Promise<void> {
    if (!subject.startsWith(GUEST_SUBJECT_PREFIX)) return this.forbidSelf(actorId, subject);
    const me = await this.prisma.user.findUnique({ where: { id: actorId }, select: { phone: true } });
    const mine = me?.phone ? parseTypedVnPhone(me.phone) : null;
    if (mine && mine === subject.slice(GUEST_SUBJECT_PREFIX.length)) {
      throw new ForbiddenException({ code: 'SELF_ACTION', message: 'Bạn không được xử lý claim hay lần gửi mã của chính mình.' });
    }
  }

  /**
   * Người tạo hoặc phụ trách đơn trên Pancake không được duyệt điểm cho đơn đó. Chắc chắn khi chủ shop khai báo `pancake.staff_map`
   * (id tài khoản Pancake → userId); chưa khai báo thì chỉ so tên đã bỏ dấu với người tạo trong payload. Payload không có người tạo thì
   * không chặn được (giới hạn, xem tài liệu chatpts).
   */
  private async forbidPancakeCreator(tx: Pick<Prisma.TransactionClient, 'user'>, actorId: string, payload: Prisma.JsonValue): Promise<void> {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
    const refs = pancakeCreatorRefs(payload as Record<string, unknown>);
    if (refs.length === 0) return;
    const actor = await tx.user.findUnique({ where: { id: actorId }, select: { id: true, fullName: true } });
    if (actor && isSameAsPancakeCreator(actor, refs, await loadStaffMap(this.config))) {
      throw new ForbiddenException({ code: 'PANCAKE_CREATOR_SELF', message: 'Người tạo hoặc phụ trách đơn trên Pancake không được tự duyệt điểm của đơn đó.' });
    }
  }

  /**
   * REVIEW sang PENDING. Người duyệt không được là chủ claim, người gắn đơn hay người đã đưa claim vào REVIEW. Điểm tính lại theo tiền
   * hàng mới nhất và kiểm lại trần tháng; đơn hoàn một phần được duyệt thì đặt mốc cộng = bây giờ + hạn giữ để cron cộng được.
   */
  async approve(id: string, actorId: string, now: Date = new Date(), note?: string, opts: ApproveOptions = {}): Promise<{ id: string; state: 'PENDING' }> {
    const cfg = await loadClaimConfig(this.config);
    const chatCfg = await loadChatConfig(this.config);
    const head = await this.prisma.externalPointsClaim.findUnique({ where: { id }, select: { userId: true, kind: true, orderPhone: true, externalOrder: { select: { phone: true } } } });
    if (!head) throw new NotFoundException('Không tìm thấy claim.');
    await this.forbidSelf(actorId, head.userId);
    const out = await this.prisma.$transaction(async (tx) => {
      // Claim chat khoá theo SĐT (trần tháng tính theo SĐT), claim đơn sàn khoá SĐT rồi khách.
      let scanMemberId: string | null = null;
      if (head.kind === 'PHONE') {
        const lockPhone = head.orderPhone ?? head.externalOrder.phone;
        if (lockPhone) await advisoryPhoneLock(tx, lockPhone);
      } else if (head.userId) {
        await lockScanMember(tx, head.userId);
      } else if (head.orderPhone) {
        // R61 A6: claim quét chưa có chủ (khách vãng lai) khoá theo SĐT gõ, cùng khoá với lượt quét vãng lai và liên kết, để trần tháng đếm đúng.
        scanMemberId = await lockScanPhone(tx, head.orderPhone, (t, p) => this.claims.guestOwnerId(t, p));
      }
      if (!(await lockOrderThenClaim(tx, id))) throw new NotFoundException('Không tìm thấy claim.');
      await tx.$queryRaw`SELECT "id" FROM "external_points_claims" WHERE "id" = ${id} FOR UPDATE`;
      const c = await tx.externalPointsClaim.findUniqueOrThrow({ where: { id }, include: { externalOrder: true } });
      if (c.state !== 'REVIEW') throw new ConflictException('Claim không ở trạng thái chờ duyệt.');
      // Claim vừa theo lần gộp sang tài khoản khác: khoá đang giữ là của chủ cũ nên trần tháng đếm không chắc.
      if (c.kind === 'SCAN' && head.userId && c.userId !== head.userId) throw ownerMovedError();
      // Liên kết và releaseClaim chỉ đọc orderPhone của claim, không đọc SĐT hiện trên đơn (webhook đầy đủ có thể ghi lại SĐT đơn sau khi
      // retention đã xoá): claim chưa có chủ mà orderPhone đã mất thì không ai liên kết được, cron đưa về REVIEW mỗi lần và duyệt chỉ lặp vô ích.
      if (c.kind === 'PHONE' && !c.userId && !c.orderPhone) {
        throw new BadRequestException('Claim chưa có chủ và không còn SĐT để liên kết nên không có ai để cộng điểm. Hãy huỷ claim.');
      }
      await this.forbidSelf(actorId, c.userId, tx);
      const actorRoot = await canonicalUserId(tx, actorId);
      let introduced = false;
      for (const i of await claimIntroducers(tx, id)) if (i === actorId || (await canonicalUserId(tx, i)) === actorRoot) introduced = true;
      if (introduced) throw new ForbiddenException({ code: 'SAME_INTRODUCER', message: 'Người gắn đơn hoặc đưa claim vào chờ duyệt không được tự duyệt claim đó.' });
      const o = c.externalOrder;
      if (['RETURNED', 'CANCELLED', 'DELETED'].includes(o.status)) throw new BadRequestException('Đơn đã bị huỷ hoặc hoàn trên sàn nên không duyệt được.');
      if (c.kind === 'PHONE') await this.forbidPancakeCreator(tx, actorId, o.lastPayload);
      // Duyệt nhanh hàng loạt: luật riêng của lượt đó xét lại dưới cùng các khoá (SĐT, đơn, claim) trước khi tính điểm.
      if (opts.guard) {
        const block = await opts.guard(tx, c);
        if (block) throw new ConflictException({ code: 'APPROVE_GUARD', message: block });
      }
      // Duyệt là một lần kiểm: điểm tính lại theo tiền hàng và hạng HIỆN TẠI, rồi lưu cả hai làm mốc đã kiểm để releaseClaim cộng đúng
      // số này (không tính lại lên). Claim chưa có chủ giữ hệ số cũ.
      let multiplier = Number(c.multiplier);
      let staleNote: string | null = null;
      if (c.kind === 'PHONE' && c.userId) {
        const m = await tx.user.findUnique({ where: { id: c.userId }, select: { phoneVerifiedAt: true, tier: { select: { pointMultiplier: true } } } });
        if (m) {
          multiplier = tierMultiplierOf(m);
          // Mốc xác minh vẫn cũ lúc duyệt (bất kể lý do REVIEW): người duyệt phải ghi đã xác nhận người nhận bằng cách nào (Mini App không tự
          // xin lại số), nếu không claim đã duyệt vẫn bị kiểm lại SĐT lúc cộng. Ký tự vô hình không tính; SĐT đầy đủ trong ghi chú bị che.
          if (!phoneVerifiedFresh(m.phoneVerifiedAt, { now, maxDays: chatCfg.phoneVerifiedMaxDays })) {
            const clean = stripInvisible(note ?? '').trim();
            if (noteContentLength(clean) < MIN_NOTE_CHARS) throw new BadRequestException({ code: 'NOTE_REQUIRED', message: 'SĐT xác minh của thành viên đã cũ: cần ghi chú cách bạn đã xác nhận người nhận.' });
            staleNote = `${STALE_APPROVE_MARK}: ${maskVnPhonesInText(clean)}`;
          }
        }
      }
      const fullPoints = claimPoints(o.goodsValue, Number(c.ratePct), multiplier);
      if (fullPoints === null || fullPoints <= 0) throw new BadRequestException('Đơn chưa có tiền hàng hợp lệ để tính điểm.');
      let points = fullPoints;
      if (c.kind === 'PHONE') {
        // Trần tháng theo SĐT. Không có SĐT (đã xoá khỏi đơn) thì không còn gì để cộng dồn: duyệt nguyên điểm.
        const capPhone = c.orderPhone ?? o.phone;
        if (capPhone) {
          const others = await chatMonthPoints(tx, { phone: capPhone, userId: c.userId, since: startOfVnMonth(c.createdAt), until: startOfNextVnMonth(c.createdAt), excludeClaimId: id });
          points = settlePoints({ newPoints: fullPoints, checkedPoints: c.points, others, cap: chatCfg.monthlyPointsCap });
          if (points <= 0) throw monthCapFullError();
        }
      } else if (c.userId || c.orderPhone) {
        // R61 A6: claim quét chưa có chủ cũng kiểm trần tháng, đếm như lượt quét vãng lai (`gatherFacts`).
        const owners = c.userId
          ? memberCapOwners(c.userId, (await tx.user.findUnique({ where: { id: c.userId }, select: { phone: true } }))?.phone ?? null)
          : guestCapOwners(c.orderPhone!, scanMemberId);
        const others = await scanMonthPoints(tx, { owners, month: c.createdAt, now, excludeId: id });
        // Duyệt ở mức chốt thay vì ném lỗi: khách không mất phần điểm hợp lệ. Hết chỗ trần (chốt = 0) thì mới từ chối.
        points = settlePoints({ newPoints: fullPoints, checkedPoints: c.points, others, cap: cfg.monthlyPointsCap });
        if (points <= 0) throw monthCapFullError();
      }
      const releaseAt =
        o.status === 'DELIVERED' && o.deliveredAt ? new Date(o.deliveredAt.getTime() + cfg.pendingDays * 864e5) : o.status === 'PARTIAL_RETURN' ? new Date(now.getTime() + cfg.pendingDays * 864e5) : null;
      const res = await tx.externalPointsClaim.updateMany({ where: { id, state: 'REVIEW' }, data: { state: 'PENDING', points, releaseAt, decidedById: actorId, reviewReason: null, creditedGoodsValue: o.goodsValue, ...(c.kind === 'PHONE' ? { multiplier } : {}) } });
      if (res.count !== 1) throw new ConflictException('Claim vừa được xử lý bởi người khác.');
      await recordClaimEvent(tx, { claimId: id, action: 'APPROVE', actorId, orderStatus: o.status, fromState: 'REVIEW', toState: 'PENDING', userIdBefore: c.userId, userIdAfter: c.userId, note: [points < fullPoints ? `Chốt theo trần tháng: ${points} thay vì ${fullPoints} điểm` : `${points} điểm`, staleNote, opts.eventNote].filter(Boolean).join(' | ') });
      return { userId: c.userId, points, channel: o.channel, trackingCode: o.trackingCode, releaseAt, kind: c.kind, cycleAt: c.createdAt };
    });
    // Đơn chat không có chuyện báo "điểm chờ" ở bước duyệt: khách chỉ được báo khi điểm đã cộng (hoặc lúc liên kết SĐT).
    if (out.userId && out.kind === 'SCAN') {
      await this.claims.notifyPending(out.userId, { claimId: id, state: 'PENDING', points: out.points, channel: out.channel, maskedCode: maskClaimCode(out.trackingCode), expectedCreditAt: out.releaseAt, cycleAt: out.cycleAt } satisfies CreatedClaim);
    }
    return { id, state: 'PENDING' };
  }

  /** Huỷ claim chưa cộng. `reopen`: giải phóng mã để đơn được tích lại; claim giữ userId cũ làm dấu vết, nhật ký ghi ai huỷ và (sau này) ai nhận lại. */
  async voidClaim(id: string, actorId: string, reason: string, reopen: boolean, noticeReason?: VoidNoticeReason): Promise<{ id: string; state: 'VOIDED' }> {
    const head = await this.prisma.externalPointsClaim.findUnique({ where: { id }, select: { userId: true } });
    if (!head) throw new NotFoundException('Không tìm thấy claim.');
    await this.forbidSelf(actorId, head.userId);
    const c = await this.prisma.$transaction(async (tx) => {
      if (!(await lockOrderThenClaim(tx, id))) throw new NotFoundException('Không tìm thấy claim.');
      await tx.$queryRaw`SELECT "id" FROM "external_points_claims" WHERE "id" = ${id} FOR UPDATE`;
      const cur = await tx.externalPointsClaim.findUniqueOrThrow({ where: { id }, include: { externalOrder: { select: { trackingCode: true } } } });
      if (cur.state === 'CREDITED') throw new ConflictException('Claim đã cộng điểm, hãy dùng "Đảo điểm" (chỉ ADMIN).');
      if (!UNPAID.includes(cur.state)) throw new ConflictException('Claim không còn ở trạng thái chưa cộng.');
      await this.forbidSelf(actorId, cur.userId, tx);
      const res = await tx.externalPointsClaim.updateMany({
        where: { id, state: { in: UNPAID } },
        data: { state: 'VOIDED', voidReason: reopen ? `Huỷ và mở lại mã: ${reason}` : reason, decidedById: actorId, ...(reopen ? { claimedCode: null } : {}) },
      });
      if (res.count !== 1) throw new ConflictException('Claim vừa được xử lý bởi người khác.');
      await recordClaimEvent(tx, { claimId: id, action: reopen ? 'VOID_REOPEN' : 'VOID', actorId, fromState: cur.state, toState: 'VOIDED', userIdBefore: cur.userId, userIdAfter: cur.userId, note: reason });
      return cur;
    });
    if (c.userId) {
      await this.notifications
        .notify(c.userId, 'EXTERNAL_POINTS_VOIDED', { code: claimCodeLabel(c.externalOrder.trackingCode, c.kind), detail: voidNoticeDetail(noticeReason) }, { dedupeKey: claimNoticeKey('ext-void', id, c.createdAt) })
        .catch((e: unknown) => this.logger.warn(`Gửi EXTERNAL_POINTS_VOIDED lỗi claim=${id}: ${e instanceof Error ? e.message : e}`));
    }
    return { id, state: 'VOIDED' };
  }

  /** Chỉ ADMIN (controller): thu hồi điểm đã cộng theo min(điểm, phần lô còn, số dư). */
  async reverse(id: string, actorId: string, reason: string): Promise<AdminReverseClaimResponse> {
    const head = await this.prisma.externalPointsClaim.findUnique({ where: { id }, select: { userId: true, kind: true } });
    if (!head) throw new NotFoundException('Không tìm thấy claim.');
    await this.forbidSelf(actorId, head.userId);
    const res = await reverseCreditedClaim(this.prisma, id, { reason, actorId });
    if (!res) throw new ConflictException('Claim không còn ở trạng thái đã cộng điểm.');
    if (head.kind === 'PHONE' && head.userId && this.loyalty) {
      await this.loyalty.recalcTier(head.userId).catch((e: unknown) => this.logger.warn(`recalcTier sau đảo điểm chat lỗi claim=${id}: ${e instanceof Error ? e.message : e}`));
    }
    const c = await this.prisma.externalPointsClaim.findUnique({ where: { id }, include: { externalOrder: { select: { trackingCode: true } } } });
    if (c?.userId) {
      await this.notifications
        .notify(
          c.userId,
          'EXTERNAL_POINTS_VOIDED',
          { code: claimCodeLabel(c.externalOrder.trackingCode, c.kind), detail: res.reversedPoints > 0 ? `${formatPoints(res.reversedPoints)} Điểm Xanh đã cộng được thu hồi` : 'điểm đã cộng không còn gì để thu hồi' },
          { dedupeKey: claimNoticeKey('ext-reverse', id, c.createdAt) },
        )
        .catch((e: unknown) => this.logger.warn(`Gửi EXTERNAL_POINTS_VOIDED lỗi claim=${id}: ${e instanceof Error ? e.message : e}`));
    }
    return res;
  }

  /** Chỉ ADMIN (controller): đơn đã cộng bị hoàn một phần, giữ nguyên điểm và gỡ cờ "Cần xử lý". Không thu hồi một phần. */
  async keepPoints(id: string, actorId: string, note: string): Promise<{ id: string }> {
    const head = await this.prisma.externalPointsClaim.findUnique({ where: { id }, select: { userId: true } });
    if (!head) throw new NotFoundException('Không tìm thấy claim.');
    await this.forbidSelf(actorId, head.userId);
    await this.prisma.$transaction(async (tx) => {
      if (!(await lockOrderThenClaim(tx, id))) throw new NotFoundException('Không tìm thấy claim.');
      await tx.$queryRaw`SELECT "id" FROM "external_points_claims" WHERE "id" = ${id} FOR UPDATE`;
      const res = await tx.externalPointsClaim.updateMany({ where: { id, state: 'CREDITED', reviewReason: { not: null } }, data: { reviewReason: null } });
      if (res.count !== 1) throw new ConflictException({ code: 'NOT_FLAGGED', message: 'Claim không có cờ cần xử lý (đã cộng, đơn hoàn một phần).' });
      await recordClaimEvent(tx, { claimId: id, action: 'KEEP_POINTS', actorId, fromState: 'CREDITED', toState: 'CREDITED', userIdBefore: head.userId, userIdAfter: head.userId, note });
    });
    return { id };
  }

  /**
   * Gắn lần gửi mã chưa thấy đơn vào một đơn Pancake. Chạy đủ luật của một lần gửi mã (tuổi đơn, external_since, trần ngày/tháng,
   * ngưỡng REVIEW, đối chiếu SĐT) trừ giới hạn lần thử/ngày. Mã của lần gửi phải trùng mã của đơn; không trùng, hoặc đơn nguồn UNKNOWN,
   * thì chỉ ADMIN và phải có ghi chú. SĐT trên đơn lệch SĐT thành viên (W42) thì phải có ghi chú và claim luôn vào REVIEW. REVIEW vẫn là
   * REVIEW: người gắn không tự duyệt được.
   */
  async attach(attemptId: string, pancakeOrderId: string, actor: { id: string; role: string }, note: string | undefined, now: Date = new Date()): Promise<{ claimId: string; state: 'PENDING' | 'REVIEW' }> {
    const cfg = await loadClaimConfig(this.config);
    const reason = note?.trim() || null;
    const isAdmin = actor.role === 'ADMIN';
    const out = await this.prisma.$transaction(async (tx) => {
      const attempt = await tx.externalClaimAttempt.findUnique({ where: { id: attemptId } });
      if (!attempt) throw new NotFoundException('Không tìm thấy lần gửi mã.');
      // Khách vãng lai (id giả `guest:<SĐT>`): khoá SĐT trước khách (cùng thứ tự với gửi mã và ghép tự động); tự gắn lượt của chính số mình cũng bị chặn.
      const guestPhone = attempt.userId.startsWith(GUEST_SUBJECT_PREFIX) ? attempt.userId.slice(GUEST_SUBJECT_PREFIX.length) : null;
      if (guestPhone) {
        const me = await tx.user.findUnique({ where: { id: actor.id }, select: { phone: true } });
        if (me?.phone && me.phone === guestPhone) throw new ForbiddenException({ code: 'SELF_ACTION', message: 'Bạn không được xử lý claim hay lần gửi mã của chính mình.' });
        await lockScanPhone(tx, guestPhone, (t, p) => this.claims.guestOwnerId(t, p));
      } else {
        await this.forbidSelf(actor.id, attempt.userId, tx);
      }
      await lockScanMember(tx, attempt.userId);
      const fresh = await tx.externalClaimAttempt.findUnique({ where: { id: attemptId } });
      if (!fresh || fresh.resolvedAt || fresh.result !== 'UNMATCHED') throw new ConflictException('Lần gửi mã này đã được xử lý.');
      const found = await tx.externalOrder.findUnique({ where: { pancakeOrderId }, select: { id: true } });
      if (!found) throw new NotFoundException('Không tìm thấy đơn Pancake này trong "Đơn ngoài app".');
      const guest = guestPhone ? { phone: guestPhone, ownerId: await this.claims.guestOwnerId(tx, guestPhone) } : undefined;
      const user = guest ? guestUserRow(guest.phone, await this.claims.guestPhoneIsStaff(tx, guest.phone)) : await tx.user.findUnique({ where: { id: attempt.userId }, select: USER_SELECT });
      const g = await this.claims.gatherFacts(tx, user, attempt.code, cfg, now, { skipAttemptLimits: true, orderId: found.id, ...(guest ? { guest } : {}) });
      const order = g.order;
      if (!order || !g.facts.order) throw new NotFoundException('Không tìm thấy đơn Pancake này trong "Đơn ngoài app".');
      if (g.facts.userIsStaff) {
        // Lượt quét thử của nhân viên (SĐT nhân viên/admin): đóng lượt như hai đường kia, không tạo claim (claim không chủ sẽ chiếm mã của khách thật).
        await tx.externalClaimAttempt.updateMany({
          where: { id: attemptId, resolvedAt: null },
          data: { result: STAFF_TEST_RESULT, resolvedAt: now, resolvedById: actor.id, externalOrderId: order.id, note: 'Nhân viên quét thử, không tạo yêu cầu' },
        });
        return { staffTest: true as const };
      }

      const orderCodes = [...order.trackingCodes, order.trackingCode, order.marketplaceOrderSn].map((c) => normalizeTrackingCode(c)).filter((c): c is string => !!c);
      const needsAdmin: string[] = [];
      if (!orderCodes.includes(attempt.code)) needsAdmin.push('mã khách gửi không trùng mã trên đơn');
      if (order.source === 'UNKNOWN') needsAdmin.push('nguồn đơn chưa xác định');
      if (needsAdmin.length > 0) {
        if (!isAdmin) throw new ForbiddenException({ code: 'ATTACH_ADMIN_ONLY', message: `Chỉ ADMIN được gắn khi ${needsAdmin.join(' và ')}.` });
        if (!reason) throw new BadRequestException({ code: 'NOTE_REQUIRED', message: `Cần ghi chú lý do khi ${needsAdmin.join(' và ')}.` });
      }
      // Nguồn UNKNOWN đã được ADMIN xác nhận bằng ghi chú; chỉ đổi cách luật nhìn đơn, không sửa dòng đơn.
      if (g.facts.order.source === 'UNKNOWN') g.facts.order = { ...g.facts.order, source: 'MARKETPLACE' };
      // SĐT lệch: nhân viên gắn tay được (khách đổi số, đơn quà) nhưng phải ghi lý do, và claim chờ người khác duyệt.
      const phoneMismatch = g.facts.order.phoneMatch === 'MISMATCH';
      if (phoneMismatch) {
        if (!reason) throw new BadRequestException({ code: 'NOTE_REQUIRED', message: 'Cần ghi chú lý do khi SĐT trên đơn sàn không khớp SĐT thành viên.' });
        g.facts.order = { ...g.facts.order, phoneMatch: 'MATCH', phoneVisibleDigits: undefined };
      }
      const ruled = evaluateClaimRules(g.facts);
      if (ruled.kind === 'REJECT') throw rejectionOf(ruled.code);
      if (ruled.kind !== 'CLAIM') throw new ConflictException('Khách đã có yêu cầu cho mã này.');
      const decision = phoneMismatch
        ? { ...ruled, state: 'REVIEW' as const, reviewReason: [ATTACH_PHONE_MISMATCH_REASON, ruled.reviewReason].filter(Boolean).join('; ') }
        : ruled;

      const releaseAt = order.status === 'DELIVERED' && order.deliveredAt ? new Date(order.deliveredAt.getTime() + cfg.pendingDays * 864e5) : null;
      const data = {
        userId: guest ? guest.ownerId : attempt.userId,
        ...(guest ? { orderPhone: guest.phone } : {}),
        kind: 'SCAN' as const,
        state: decision.state,
        ratePct: cfg.earnPct,
        multiplier: 1,
        points: decision.points,
        countsForTier: false,
        claimedCode: attempt.code,
        releaseAt,
        reviewReason: decision.reviewReason,
        voidReason: null,
        // REVIEW chưa có người duyệt: decidedById chỉ đặt khi claim vào thẳng PENDING.
        decidedById: decision.state === 'PENDING' ? actor.id : null,
        dayKey: vnDateKey(now),
      };
      let claimId: string | null = null;
      if (g.existingClaimId) {
        const r = await tx.externalPointsClaim.updateMany({ where: { id: g.existingClaimId, state: 'VOIDED', claimedCode: null }, data: { ...data, createdAt: now, creditedAt: null, pointsTxId: null } });
        if (r.count === 1) claimId = g.existingClaimId;
      } else {
        const rows = await tx.externalPointsClaim.createManyAndReturn({ data: [{ ...data, externalOrderId: order.id, createdAt: now }], skipDuplicates: true, select: { id: true } });
        claimId = rows[0]?.id ?? null;
      }
      if (!claimId) throw new ConflictException('Mã này đã được tích cho đơn khác.');
      await recordClaimEvent(tx, {
        claimId,
        action: 'ATTACH',
        actorId: actor.id,
        orderStatus: order.status,
        fromState: g.existingClaimId ? 'VOIDED' : null,
        toState: decision.state,
        userIdBefore: g.existingClaimId ? g.existingClaimOwnerId : null,
        userIdAfter: guest ? guest.ownerId : attempt.userId,
        note: [reason, decision.reviewReason].filter(Boolean).join(' | ') || null,
      });
      await tx.externalClaimAttempt.updateMany({
        where: { id: attemptId, resolvedAt: null },
        data: { result: 'MATCHED', resolvedAt: now, resolvedById: actor.id, externalOrderId: order.id, note: reason ? `Nhân viên gắn đơn: ${reason}` : 'Nhân viên gắn đơn' },
      });
      return { claimId, state: decision.state, userId: attempt.userId, guest, points: decision.points, channel: order.channel, trackingCode: order.trackingCode, submittedCode: attempt.code, releaseAt, cycleAt: now, quietReview: heldForNotPositiveGoods(decision.reviewReason) };
    });
    if ('staffTest' in out) throw new ConflictException({ code: 'STAFF_TEST', message: 'SĐT này là của nhân viên, đây là lượt quét thử nên không tạo yêu cầu. Lượt đã được đóng.' });
    const created = {
      claimId: out.claimId,
      state: out.state,
      points: out.points,
      channel: out.channel,
      maskedCode: maskClaimCode(out.trackingCode || out.submittedCode),
      cycleAt: out.cycleAt,
      expectedCreditAt: out.releaseAt,
      ...(out.quietReview ? { quietReview: true as const } : {}),
    };
    if (out.guest) await this.claims.notifyGuestClaim(out.guest.phone, out.guest.ownerId, created);
    else await this.claims.notifyPending(out.userId, created);
    return { claimId: out.claimId, state: out.state };
  }

  /** Từ chối lần gửi mã: báo khách "chưa tìm thấy đơn". */
  async rejectAttempt(attemptId: string, actorId: string, note: string | undefined, now: Date = new Date()): Promise<{ id: string }> {
    const attempt = await this.prisma.externalClaimAttempt.findUnique({ where: { id: attemptId } });
    if (!attempt) throw new NotFoundException('Không tìm thấy lần gửi mã.');
    const res = await this.prisma.externalClaimAttempt.updateMany({
      where: { id: attemptId, result: 'UNMATCHED', resolvedAt: null },
      data: { result: 'REJECTED_ADMIN', resolvedAt: now, resolvedById: actorId, note: note?.trim() || 'Nhân viên từ chối' },
    });
    if (res.count !== 1) throw new ConflictException('Lần gửi mã này đã được xử lý.');
    // Khách vãng lai không có tài khoản để nhận tin trong app: chỉ đóng lượt.
    if (attempt.userId.startsWith(GUEST_SUBJECT_PREFIX)) return { id: attemptId };
    await this.notifications
      .notify(attempt.userId, 'EXTERNAL_POINTS_CLAIM_NOT_FOUND', { code: maskClaimCode(attempt.code), detail: 'Tubu Tree chưa tìm thấy đơn tương ứng' }, { dedupeKey: `ext-nf:${attemptId}` })
      .catch((e: unknown) => this.logger.warn(`Gửi CLAIM_NOT_FOUND lỗi attempt=${attemptId}: ${e instanceof Error ? e.message : e}`));
    return { id: attemptId };
  }

  /**
   * R52 (chủ chốt 12/12): chuyển claim đang tranh chấp sang người nhận đúng (một lượt CONTESTED). Người cũ thành một lượt CONTESTED mới để chuyển
   * ngược được. Claim chưa cộng: đổi người nhận rồi duyệt như nút Duyệt (đủ luật trần tháng, tự duyệt). Claim đã cộng: chỉ ADMIN, thu hồi điểm
   * người trước (`reverseCreditedClaimTx`, không làm âm số dư) rồi cộng cho người mới, chốt theo phần trần tháng còn lại của họ
   * (hết trần thì từ chối); người mới phải có tài khoản. Mọi bước có nhật ký.
   * R61 E2: phần thu hồi ít hơn phần cộng cho người mới thì Tubu Tree mất phần chênh: lần đầu trả 409 TRANSFER_LOSS_CONFIRM kèm số điểm thất
   * thoát (cả giao dịch quay lại), ADMIN bấm xác nhận lần hai (`confirmLoss`) mới chuyển và ghi sự kiện TRANSFER_LOSS ở claim. Người trước đã
   * dùng bớt điểm thì luôn có dấu POINTS_TRANSFER_LOSS ở sổ admin của họ, kể cả khi người mới bị cắt trần nên Tubu Tree không mất gì.
   */
  async transfer(
    claimId: string,
    attemptId: string,
    actor: { id: string; role: string },
    now: Date = new Date(),
    opts: { confirmLoss?: boolean } = {},
  ): Promise<AdminTransferClaimResponse> {
    const attempt = await this.prisma.externalClaimAttempt.findUnique({ where: { id: attemptId } });
    if (!attempt || attempt.result !== CONTESTED_RESULT || attempt.resolvedAt) throw new ConflictException('Lượt nhận đơn này đã được xử lý.');
    const head = await this.prisma.externalPointsClaim.findUnique({ where: { id: claimId }, select: { userId: true, externalOrderId: true, kind: true } });
    if (!head || head.kind !== 'SCAN' || head.externalOrderId !== attempt.externalOrderId) throw new NotFoundException('Không tìm thấy claim của đơn này.');
    const guestPhone = attempt.userId.startsWith(GUEST_SUBJECT_PREFIX) ? attempt.userId.slice(GUEST_SUBJECT_PREFIX.length) : null;
    await this.forbidSelf(actor.id, head.userId);
    await this.forbidSelfSubject(actor.id, attempt.userId);
    const expiryMonths = await this.config.get<unknown>('loyalty.point_expire_months', 12);
    const cfg = await loadClaimConfig(this.config);

    const out = await this.prisma.$transaction(
      async (tx) => {
        // Khoá người nhận trước dòng đơn và claim, cùng thứ tự với `approve`: không lượt nào chen vào giữa lúc đếm trần tháng của họ và lúc cộng.
        const newOwner = guestPhone ? await lockScanPhone(tx, guestPhone, photoMemberForPhone) : await canonicalUserId(tx, attempt.userId);
        if (!guestPhone && newOwner) {
          await lockScanMember(tx, newOwner);
          if ((await canonicalUserId(tx, attempt.userId)) !== newOwner) throw ownerMovedError();
        }
        if (!(await lockOrderThenClaim(tx, claimId))) throw new NotFoundException('Không tìm thấy claim.');
        await tx.$queryRaw`SELECT "id" FROM "external_points_claims" WHERE "id" = ${claimId} FOR UPDATE`;
        const c = await tx.externalPointsClaim.findUniqueOrThrow({ where: { id: claimId }, include: { externalOrder: { select: { pancakeOrderId: true, trackingCode: true } } } });
        if (!['PENDING', 'REVIEW', 'HELD_NO_MEMBER', 'CREDITED'].includes(c.state)) throw new ConflictException('Claim không còn ở trạng thái chuyển được.');
        const done = await tx.externalClaimAttempt.updateMany({
          where: { id: attemptId, result: CONTESTED_RESULT, resolvedAt: null },
          data: { result: 'CONTEST_TRANSFERRED', resolvedAt: now, resolvedById: actor.id, note: 'Nhân viên chuyển điểm sang người này' },
        });
        if (done.count !== 1) throw new ConflictException('Lượt nhận đơn này vừa được xử lý.');
        // Người đang giữ claim thành một lượt tranh chấp mới: CSKH chọn nhầm thì chuyển ngược được, vẫn có nhật ký.
        const prevSubject = c.userId ?? (c.orderPhone ? guestSubject(c.orderPhone) : null);
        if (prevSubject) {
          await tx.externalClaimAttempt.create({
            data: { userId: prevSubject, code: c.claimedCode ?? attempt.code, result: CONTESTED_RESULT, dayKey: vnDateKey(now), externalOrderId: c.externalOrderId, note: 'Người giữ claim trước khi chuyển' },
          });
        }
        const base = { userIdBefore: c.userId, userIdAfter: newOwner, actorId: actor.id, claimId };
        if (c.state === 'CREDITED') {
          if (actor.role !== 'ADMIN') throw new ForbiddenException({ code: 'ADMIN_ONLY', message: 'Claim đã cộng điểm: chỉ ADMIN chuyển được (phải thu hồi điểm người trước).' });
          if (!newOwner) throw new BadRequestException('Người nhận này chưa có tài khoản Tubu Tree (SĐT đã xác minh): nhờ khách đăng nhập bằng SĐT đó rồi chuyển.');
          const prior = await tx.externalClaimEvent.findFirst({ where: { claimId, action: 'TRANSFER', fromState: 'CREDITED' }, select: { id: true } });
          if (prior) throw new ConflictException('Claim này đã chuyển điểm một lần sau khi cộng: dùng "Đảo điểm" rồi xử lý tay.');
          const phone = (await tx.user.findUnique({ where: { id: newOwner }, select: { phone: true } }))?.phone ?? null;
          const others = await scanMonthPoints(tx, { owners: memberCapOwners(newOwner, phone), month: c.createdAt, now, excludeId: claimId });
          // Người giữ và người nhận đã gộp thành một tài khoản thì điểm vẫn của chính họ: điểm đã cộng không bị cắt.
          const points = settlePoints({ newPoints: c.points, checkedPoints: c.userId === newOwner ? c.points : 0, others, cap: cfg.monthlyPointsCap });
          if (points <= 0) throw monthCapFullError();
          const rev = await reverseCreditedClaimTx(tx, claimId, { reason: 'Chuyển điểm sang người nhận đúng', actorId: actor.id });
          if (!rev) throw new ConflictException('Claim không còn ở trạng thái đã cộng điểm.');
          const unrecovered = Math.max(0, c.points - rev.reversedPoints);
          // Tubu Tree chỉ mất phần cộng cho người nhận vượt phần thu hồi được: người nhận bị cắt trần thì ít hơn phần người trước đã dùng.
          const lossPoints = Math.max(0, points - rev.reversedPoints);
          if (lossPoints > 0 && !opts.confirmLoss) {
            throw new ConflictException({
              code: 'TRANSFER_LOSS_CONFIRM',
              lossPoints,
              reversedPoints: rev.reversedPoints,
              points: c.points,
              message: `Người trước đã dùng ${formatPoints(unrecovered)} điểm: chỉ thu hồi được ${formatPoints(rev.reversedPoints)}/${formatPoints(c.points)} điểm. Chuyển tiếp thì Tubu Tree mất ${formatPoints(lossPoints)} điểm.`,
            });
          }
          const res = await applyPointsDelta(tx, {
            userId: newOwner,
            delta: points,
            lot: 'MARKETPLACE',
            reason: `MARKETPLACE_ORDER:${c.externalOrder.pancakeOrderId}:chuyen-${attemptId}`,
            refType: 'EXTERNAL_ORDER',
            refId: claimId,
            expiresAt: pointsExpiryFrom(now, expiryMonths),
            skipDuplicates: true,
          });
          if (!res.applied || !res.entryId) throw new Error(`transfer ${claimId}: đã có dòng sổ chuyển điểm`);
          await tx.externalPointsClaim.update({
            where: { id: claimId },
            data: { state: 'CREDITED', points, userId: newOwner, orderPhone: guestPhone ?? null, pointsTxId: res.entryId, creditedAt: now, reviewReason: null, voidReason: null, decidedById: actor.id },
          });
          const moved = `Chuyển ${points} điểm sang người nhận đúng (thu hồi ${rev.reversedPoints} điểm của người trước)`;
          const note = points < c.points ? `${moved} | Chốt theo trần tháng: ${points} thay vì ${c.points} điểm` : moved;
          await recordClaimEvent(tx, { ...base, action: 'TRANSFER', fromState: 'CREDITED', toState: 'CREDITED', note });
          if (lossPoints > 0) {
            await recordClaimEvent(tx, {
              ...base,
              action: 'TRANSFER_LOSS',
              fromState: 'CREDITED',
              toState: 'CREDITED',
              note: `Thất thoát ${lossPoints} điểm: người trước đã dùng, ADMIN xác nhận vẫn chuyển`,
            });
          }
          const flagged = unrecovered > 0 && !!c.userId;
          if (flagged && c.userId) {
            await recordUserAdminEvent(tx, {
              userId: c.userId,
              kind: 'POINTS_TRANSFER_LOSS',
              from: String(c.points),
              to: String(rev.reversedPoints),
              reason: `Đơn sàn ${maskClaimCode(c.externalOrder.trackingCode ?? c.claimedCode)} xác nhận thuộc người khác; đã dùng ${unrecovered} điểm không thu hồi được`,
              actorId: actor.id,
            });
          }
          return { kind: 'CREDITED' as const, prevOwner: c.userId, prevPhone: c.orderPhone, newOwner, points, reversed: rev.reversedPoints, loss: lossPoints, flagged, code: c.externalOrder.trackingCode ?? c.claimedCode, createdAt: c.createdAt };
        }
        const reasons = (c.reviewReason ?? '').split('; ').filter((p) => p && p !== CONTEST_REVIEW_REASON);
        await tx.externalPointsClaim.update({
          where: { id: claimId },
          data: { state: 'REVIEW', userId: newOwner, orderPhone: guestPhone ?? null, reviewReason: ['Đã chuyển sang người nhận đúng', ...reasons].join('; '), decidedById: null },
        });
        await recordClaimEvent(tx, { ...base, action: 'TRANSFER', fromState: c.state, toState: 'REVIEW', note: 'Chuyển yêu cầu sang người nhận đúng' });
        return { kind: 'MOVED' as const, prevOwner: c.userId, prevPhone: c.orderPhone, newOwner, points: c.points, reversed: 0, loss: 0, code: c.externalOrder.trackingCode ?? c.claimedCode, createdAt: c.createdAt };
      },
      { timeout: 15_000, maxWait: 10_000 },
    );

    const masked = maskClaimCode(out.code);
    const detail = 'đơn được xác nhận thuộc người nhận khác';
    if (out.prevOwner) {
      await this.notifications
        .notify(out.prevOwner, 'EXTERNAL_POINTS_VOIDED', { code: masked, detail }, { dedupeKey: `ext-transfer-out:${claimId}:${attemptId}` })
        .catch((e: unknown) => this.logger.warn(`Gửi tin chuyển điểm (người trước) lỗi claim=${claimId}: ${safeErrorText(e)}`));
    } else if (out.prevPhone) {
      await this.notifications.forwardPointsByPhone(out.prevPhone, 'EXTERNAL_POINTS_VOIDED', { code: masked, detail }, { dedupeKey: `ext-transfer-out:${claimId}:${attemptId}` });
    }
    if (out.kind === 'CREDITED') {
      await this.notifications
        .notify(out.newOwner!, 'EXTERNAL_POINTS_CREDITED', { points: formatPoints(out.points), code: masked }, { dedupeKey: `ext-transfer-in:${claimId}:${attemptId}` })
        .catch((e: unknown) => this.logger.warn(`Gửi tin chuyển điểm (người mới) lỗi claim=${claimId}: ${safeErrorText(e)}`));
      const lossText =
        (out.loss > 0 ? ` Thất thoát ${formatPoints(out.loss)} điểm.` : '') + (out.flagged ? ' Đã đánh dấu tài khoản người trước.' : '');
      return {
        id: claimId,
        state: 'CREDITED',
        reversedPoints: out.reversed,
        ...(out.loss > 0 ? { lossPoints: out.loss } : {}),
        message: `Đã chuyển ${formatPoints(out.points)} điểm sang người nhận đúng, thu hồi ${formatPoints(out.reversed)} điểm của người trước.${lossText}`,
      };
    }
    try {
      await this.approve(claimId, actor.id, now, undefined, { eventNote: 'Duyệt ngay sau khi chuyển người nhận' });
      return { id: claimId, state: 'PENDING', message: 'Đã chuyển sang người nhận đúng và duyệt: điểm chờ cộng theo đơn.' };
    } catch (e) {
      const why = e instanceof HttpException ? e.message : 'không duyệt được';
      return { id: claimId, state: 'REVIEW', message: `Đã chuyển sang người nhận đúng nhưng chưa duyệt được (${why}). Claim ở lại Đang kiểm duyệt.` };
    }
  }

  /** R52: bỏ qua một lượt tranh chấp (người này không phải người nhận đúng). Claim giữ nguyên người nhận; còn lý do tranh chấp thì CSKH duyệt như thường. */
  async dismissContest(attemptId: string, actorId: string, now: Date = new Date()): Promise<{ id: string }> {
    const attempt = await this.prisma.externalClaimAttempt.findUnique({ where: { id: attemptId }, select: { userId: true } });
    if (!attempt) throw new NotFoundException('Không tìm thấy lượt nhận đơn.');
    // R61 E5: lượt vãng lai mang SĐT của chính nhân viên cũng là lượt của mình.
    await this.forbidSelfSubject(actorId, attempt.userId);
    const res = await this.prisma.externalClaimAttempt.updateMany({
      where: { id: attemptId, result: CONTESTED_RESULT, resolvedAt: null },
      data: { result: 'CONTEST_DISMISSED', resolvedAt: now, resolvedById: actorId, note: 'Nhân viên xác định không phải người nhận' },
    });
    if (res.count !== 1) throw new ConflictException('Lượt nhận đơn này đã được xử lý.');
    return { id: attemptId };
  }
}
