import { claimNoticeKey } from './claim-notice-key';
import { INCLUDE_DELETED } from '../../prisma/soft-delete';
import { BadRequestException, HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { ExternalOrderStatus, Prisma } from '@prisma/client';
import type {
  ExternalClaimPhoneConfirmInfo,
  ExternalClaimRejectCode,
  MyExternalClaimItem,
  MyExternalClaimsResponse,
  MyPhoneRetryAttempt,
  SubmitExternalClaimResponse,
} from '@tubutree/shared-types';
import { formatPoints } from '../../common/format-points';
import { parseTypedVnPhone } from '../../common/phone';
import { paginated, skipTake } from '../../common/pagination';
import { isSignedInUser } from '../../common/real-user';
import { vnDateKey } from '../../common/vn-time';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { GUEST_CLAIM_OFF_MESSAGE, loadClaimConfig, loadGuestClaimEnabled, type ClaimConfig } from './external-claim.config';
import { recordClaimEvent } from './external-claim-audit';
import { recordExtClaimEvent } from './external-claim-events';
import { flagNotPositiveGoods, repriceClaim } from './external-claim-reprice';
import { lockOrderThenClaim } from './external-claim-status';
import { ExternalClaimLookupService } from './external-claim-lookup.service';
import {
  evaluateClaimRules,
  evaluateReviewPhoneRetry,
  isWeakPhoneConfirm,
  lockedUntil,
  PHONE_CONFIRM_RESULTS,
  PHONE_CONFIRM_WEAK_FULL_REVIEW_REASON,
  PHONE_CONFIRM_WEAK_REVIEW_REASON,
  PHONE_MISMATCH_REVIEW_REASON,
  PHONE_CONFIRMED_NOTE,
  PHONE_CONFIRM_FAILED_REVIEW_REASON,
  ADOPTED_UNVERIFIED_REVIEW_REASON,
  CONTEST_REVIEW_REASON,
  CONTESTED_RESULT,
  PHONE_CONTEST_MAX_DIGITS,
  GOODS_NOT_POSITIVE_REVIEW_REASON,
  GOODS_PENDING_REVIEW_REASON,
  heldForNotPositiveGoods,
  phoneRetryableReason,
  rotateBatch,
  waitsForGoodsOnly,
  type ClaimDecision,
  type ClaimFacts,
} from './external-claim.rules';
import { goodsNotPositive, normalizeTrackingCode } from './external-order.mapper';
import { lockPhotoCodes, photoClaimTakesCode, photoCodesOf } from './external-photo-claim.rules';
import { UNMATCHED_RETRY_DAYS_FOR_ATTENTION } from './external-points-attention';
import { maskClaimCode } from './external-points-rate';
import { advisoryUserLock, guestCapOwners, lockScanMember, lockScanPhone, memberCapOwners, scanMonthPoints } from './external-scan-cap';
import {
  orderPhoneMatch,
  orderPhoneVisibleDigits,
  RECIPIENT_FULL_DIGITS,
  recipientLast4MatchesOrder,
  recipientLast4VerifiedDigits,
  recipientPhoneHint,
  recipientPhoneMatchesOrder,
  recipientPhoneVerifiedDigits,
} from './order-phone-match';
import { safeErrorText } from '../../common/prisma-log-safe';

export const REVIEW_NOTICE_FLAG = 'notify.review_notice_enabled';
const DAY_MS = 864e5;
export const UNMATCHED_RETRY_DAYS = UNMATCHED_RETRY_DAYS_FOR_ATTENTION;
const REMATCH_BATCH = 50;
const REPRICE_EVERY_MS = 30 * 60_000;
/** Số claim thiếu tiền hàng được hỏi lại Pancake mỗi lượt cron, và tuổi tối đa còn hỏi: quá tuổi này là việc của nhân viên. */
const GOODS_REFETCH_BATCH = 20;
const GOODS_REFETCH_DAYS = 60;
const REPRICE_BATCH = 50;
const GOODS_PENDING_MESSAGE = 'Tubu Tree đã nhận mã. Tubu Tree chưa tính được điểm của đơn này. Khi có đủ thông tin, Tubu Tree tính lại, bạn không cần quét lại.';

type Tx = Prisma.TransactionClient;

/** Lý do không ghi vào attempt: khách chưa được tính là "đã thử" (cờ tắt, không đủ điều kiện, đang bị khoá, hết lần). */
const UNRECORDED: readonly ExternalClaimRejectCode[] = ['DISABLED', 'NOT_ELIGIBLE_USER', 'LOCKED', 'DAILY_ATTEMPTS'];

/**
 * Kết quả lần thử tính vào khoá 24h (5 lần trong 24 giờ): mã không thấy đơn, và (W42) mã của đơn mang SĐT khác. Đếm lần lệch SĐT để
 * một người không dò được nhiều mã vận đơn của người khác; lần lệch vẫn được ghi như mọi lần thử nên cũng tính vào trần lần thử/ngày.
 * (W45) SĐT tự gõ trên Web mà đơn không đủ căn cứ (REJECTED_NOT_ELIGIBLE_USER sau khi đã thấy đơn) cũng tính, để không dò được mã nào có đơn.
 * (W46) Lượt SĐT lệch giờ hỏi 4 số cuối (REQUIRED, thay chỗ PHONE_MISMATCH) và mỗi lần nhập sai 4 số đều tính; REQUIRED đổi thành
 * PHONE_CONFIRMED (thôi tính) khi chính khách đó xác nhận đúng đơn đó, nên khách đặt hàng bằng SĐT người nhà không bị khoá oan.
 */
/** Kết quả lần thử của nhân viên/admin quét thử: không tạo claim nên không chiếm mã, không cộng điểm, không tính hạng, không tính vào khoá 24h. */
export const STAFF_TEST_RESULT = 'STAFF_TEST';

export const LOCK_COUNTED_RESULTS = [
  'UNMATCHED',
  'NOT_FOUND',
  'REJECTED_PHONE_MISMATCH',
  'REJECTED_NOT_ELIGIBLE_USER',
  PHONE_CONFIRM_RESULTS.required,
  PHONE_CONFIRM_RESULTS.wrong,
] as const;

export const REJECT_HTTP: Record<ExternalClaimRejectCode, { status: HttpStatus; message: string }> = {
  DISABLED: { status: HttpStatus.NOT_FOUND, message: 'Tính năng tích điểm đơn mua ngoài app chưa mở.' },
  NOT_ELIGIBLE_USER: { status: HttpStatus.FORBIDDEN, message: 'Bạn cần đăng nhập Zalo và xác minh số điện thoại qua Zalo để tích điểm đơn mua ngoài app.' },
  INVALID_CODE: { status: HttpStatus.BAD_REQUEST, message: 'Mã không hợp lệ. Hãy nhập mã vận đơn hoặc mã đơn trên sàn (8 đến 30 chữ và số).' },
  LOCKED: { status: HttpStatus.TOO_MANY_REQUESTS, message: 'Bạn đã nhập quá nhiều mã chưa tìm thấy hoặc không khớp số điện thoại. Bạn thử lại sau 24 giờ hoặc liên hệ Tubu Tree nhé.' },
  DAILY_ATTEMPTS: { status: HttpStatus.TOO_MANY_REQUESTS, message: 'Hôm nay bạn đã nhập mã quá số lần cho phép. Hãy thử lại vào ngày mai.' },
  APP_ORDER: { status: HttpStatus.CONFLICT, message: 'Đây là đơn bạn mua trong Mini App, điểm đã được tích tự động khi đơn giao thành công.' },
  CHAT_ORDER: { status: HttpStatus.CONFLICT, message: 'Đơn đặt qua tư vấn viên được cộng điểm tự động theo số điện thoại, bạn không cần nhập mã.' },
  TOO_OLD: { status: HttpStatus.BAD_REQUEST, message: 'Đơn này đã quá thời hạn được tích điểm.' },
  BEFORE_SINCE: { status: HttpStatus.BAD_REQUEST, message: 'Đơn này được đặt trước thời điểm bắt đầu chương trình tích điểm.' },
  CLOSED: { status: HttpStatus.BAD_REQUEST, message: 'Đơn này đã bị huỷ hoặc hoàn nên không được tích điểm.' },
  ALREADY_CLAIMED: { status: HttpStatus.CONFLICT, message: 'Mã này đã được tích điểm.' },
  DAILY_MAX: { status: HttpStatus.TOO_MANY_REQUESTS, message: 'Hôm nay bạn đã tích đủ số đơn cho phép. Hãy quay lại vào ngày mai.' },
  MONTHLY_CAP: { status: HttpStatus.TOO_MANY_REQUESTS, message: 'Bạn đã đạt mức điểm tối đa từ đơn mua ngoài app trong tháng này.' },
  ZERO_POINTS: { status: HttpStatus.BAD_REQUEST, message: 'Giá trị đơn quá nhỏ để quy ra Điểm Xanh.' },
  // Không bao giờ in số nhìn thấy trên đơn: người cầm mã của người khác không được biết thêm gì về chủ đơn.
  PHONE_MISMATCH: {
    status: HttpStatus.FORBIDDEN,
    message:
      'Số điện thoại trên đơn sàn không khớp số điện thoại Zalo bạn đang đăng nhập. Bạn hãy đăng nhập đúng tài khoản Zalo dùng số đã đặt đơn, hoặc liên hệ Tubu Tree nếu bạn đã đổi số.',
  },
  // W46: app bản cũ (chưa có màn nhập 4 số) đọc thẳng câu này.
  PHONE_CONFIRM_REQUIRED: { status: HttpStatus.FORBIDDEN, message: 'Cần xác nhận số điện thoại người nhận trên đơn sàn để tích điểm đơn này.' },
  // W59 (PO 28/11): sai 4 số không tạo claim nào, mã vẫn để trống cho khách quay lại nhập đúng.
  PHONE_CONFIRM_WRONG: { status: HttpStatus.FORBIDDEN, message: 'Số điện thoại nhận hàng chưa khớp — kiểm tra lại số trên phiếu giao hàng rồi thử lại.' },
  PHONE_CONFIRM_LOCKED: {
    status: HttpStatus.TOO_MANY_REQUESTS,
    message: 'Bạn đã nhập sai số điện thoại người nhận 3 lần. Bạn thử lại đơn này sau 24 giờ hoặc liên hệ Tubu Tree nhé.',
  },
};

/**
 * Lỗi từ chối gửi mã. `confirm` (chỉ PHONE_CONFIRM_*) thêm vào thân lỗi tên sàn, số chữ số cần nhập và lượt còn lại; không bao giờ có chữ
 * số nào của SĐT trên đơn.
 */
/** R52: thân lỗi PHONE_CONFIRM_*: khách nhập đủ 10 số, kèm gợi ý đã che (`recipientPhoneHint`, tối đa 2 số đầu và 2 số cuối đơn sàn có). */
export function phoneConfirmInfo(order: { channel: string | null; phone: string | null; phoneMask: string | null } | null, remainingAttempts?: number): ExternalClaimPhoneConfirmInfo {
  return {
    channel: order?.channel ?? null,
    requiredDigits: RECIPIENT_FULL_DIGITS,
    phoneHint: order ? recipientPhoneHint(order) : null,
    ...(remainingAttempts !== undefined ? { remainingAttempts } : {}),
  };
}

export function rejectionOf(code: ExternalClaimRejectCode, confirm?: ExternalClaimPhoneConfirmInfo): HttpException {
  const r = REJECT_HTTP[code];
  return new HttpException({ statusCode: r.status, error: code, code, message: r.message, ...(confirm ?? {}) }, r.status);
}

interface UserRow {
  id: string;
  phone: string | null;
  phoneVerifiedAt: Date | null;
  zaloId: string | null;
  isBlocked: boolean;
  role: 'CUSTOMER' | 'STAFF' | 'ADMIN' | string;
}

export interface ClaimOrderRow {
  id: string;
  pancakeOrderId: string;
  source: 'MARKETPLACE' | 'CHAT' | 'UNKNOWN';
  channel: string | null;
  status: ExternalOrderStatus;
  trackingCode: string | null;
  trackingCodes: string[];
  marketplaceOrderSn: string | null;
  goodsValue: number | null;
  lastPayload?: unknown;
  phone: string | null;
  phoneMask: string | null;
  phoneLast3: string | null;
  pancakeInsertedAt: Date | null;
  firstSeenAt: Date;
  deliveredAt: Date | null;
}

export interface CreatedClaim {
  claimId: string;
  state: 'PENDING' | 'REVIEW';
  points: number;
  channel: string | null;
  maskedCode: string;
  expectedCreditAt: Date | null;
  /** Đầu chu kỳ của claim (`createdAt`, đặt lại khi mở lại claim đã huỷ): khoá chống trùng tin theo chu kỳ. */
  cycleAt: Date;
  /** W46: claim tạo nhờ khách nhập đúng 4 số cuối SĐT người nhận. */
  phoneConfirmed?: true;
  /** Claim REVIEW chỉ còn chờ tiền hàng của đơn: hệ thống tự tính lại. */
  goodsPending?: true;
  /** Claim REVIEW không gửi tin "đang kiểm tra" cho khách, kể cả khi cờ tin đó bật. */
  quietReview?: true;
}

export type Persisted =
  | { kind: 'REJECT'; code: ExternalClaimRejectCode; confirm?: ExternalClaimPhoneConfirmInfo }
  | { kind: 'SEARCHING' }
  /** Mã đang được tài khoản khác chờ tìm đơn: lần gửi này không bao giờ được tìm tiếp. */
  | { kind: 'WAITING_OTHER' }
  | { kind: 'UNKNOWN_SOURCE' }
  /** Nhân viên/admin quét thử một mã qua được mọi luật: chỉ ghi lần thử, không tạo claim. */
  | { kind: 'STAFF_TEST'; channel: string | null }
  | { kind: 'OWN'; own: OwnClaim }
  /** R52: người thứ hai cùng nhận một đơn: claim cũ vào hàng CSKH, lượt này ghi lần thử CONTESTED để CSKH chuyển điểm nếu đúng người. */
  | { kind: 'CONTEST'; channel: string | null }
  | { kind: 'CLAIM'; created: CreatedClaim };

type ClaimVia = 'scan' | 'typed' | 'history';

function submittedProps(out: Persisted, orderChannel: string | null, via?: ClaimVia): Record<string, unknown> {
  const base = { ...(via ? { via } : {}) };
  switch (out.kind) {
    case 'REJECT':
      return { ...base, result: `REJECT_${out.code}`, channel: orderChannel };
    case 'CLAIM':
      return {
        ...base,
        result: out.created.state === 'REVIEW' ? 'REVIEW' : 'CLAIMED',
        channel: out.created.channel,
        points: out.created.points,
        ...(out.created.phoneConfirmed ? { phoneConfirmed: true } : {}),
      };
    case 'OWN':
      return { ...base, result: 'OWN', channel: out.own.channel, points: out.own.points };
    case 'UNKNOWN_SOURCE':
      return { ...base, result: 'REVIEW', channel: orderChannel };
    case 'STAFF_TEST':
      return { ...base, result: STAFF_TEST_RESULT, channel: out.channel };
    case 'WAITING_OTHER':
      return { ...base, result: 'CLAIMED_BY_OTHER' };
    case 'CONTEST':
      return { ...base, result: 'CONTESTED', channel: out.channel };
    default:
      return { ...base, result: 'SEARCHING' };
  }
}

/** W59: dòng lịch sử hết đường thử lại (đã có người duyệt, đã sang trạng thái khác, không còn của khách): 409 để app làm mới lịch sử. */
function retryGone(): HttpException {
  const message = 'Đơn này không còn cần nhập số điện thoại người nhận. Bạn xem trạng thái mới trong lịch sử nhé.';
  return new HttpException({ statusCode: HttpStatus.CONFLICT, error: 'PHONE_RETRY_GONE', code: 'PHONE_RETRY_GONE', message }, HttpStatus.CONFLICT);
}

/** W59: claim REVIEW của khách mà lý do chỉ là SĐT, chưa ai duyệt, có điểm và đơn có SĐT để so 4 số cuối: dòng lịch sử cho khách tự nhập lại. */
function reviewPhoneRetryable(
  c: { kind: string; state: string; reviewReason: string | null; decidedById: string | null; points: number },
  o: { phone: string | null; phoneMask: string | null },
): boolean {
  return c.kind === 'SCAN' && c.state === 'REVIEW' && c.decidedById === null && c.points > 0 && phoneRetryableReason(c.reviewReason) && orderPhoneVisibleDigits(o) > 0;
}

/** Ghi chú dòng CLAIM_CREATED: đã xác nhận 4 số cuối (lúc cộng điểm đọc lại), mức khớp SĐT web chưa xác minh (W59), rồi lý do REVIEW. */
export function claimCreatedNote(reviewReason: string | null, phoneConfirmed: boolean, trustNote?: string, fullPhone?: boolean): string | null {
  // Lượt nhập đủ 10 số (R52) vẫn mang nguyên câu PHONE_CONFIRMED_NOTE: lúc cộng điểm tìm đúng chuỗi này.
  const parts = [phoneConfirmed ? (fullPhone ? `${PHONE_CONFIRMED_NOTE} (nhập đủ 10 số)` : PHONE_CONFIRMED_NOTE) : null, trustNote ?? null, ...(reviewReason ? reviewReason.split('; ') : [])].filter((p): p is string => !!p);
  return parts.length > 0 ? [...new Set(parts)].join('; ') : null;
}

/** W59: lượt hỏi 4 số cuối còn mở để khách quay lại nhập (danh sách "Cần xác nhận SĐT" trong lịch sử). */
export const PHONE_RETRY_DAYS = 7;
const PHONE_RETRY_ATTEMPT_RESULTS = [PHONE_CONFIRM_RESULTS.required, PHONE_CONFIRM_RESULTS.wrong, PHONE_CONFIRM_RESULTS.locked];
/** Từ chối không đổi khi thử lại (đơn quá hạn, trước mốc mở, đã đóng, mã đã có người tích ở dòng khác, 0 điểm): có sau lượt "cần 4 số" thì dòng đó thôi hiện. */
const PHONE_RETRY_SETTLED_RESULTS = (['TOO_OLD', 'BEFORE_SINCE', 'CLOSED', 'ALREADY_CLAIMED', 'ZERO_POINTS', 'APP_ORDER', 'CHAT_ORDER'] as const).map(
  (c) => `REJECTED_${c}`,
);

/** Claim sẵn có của chính khách gửi mã: trả lại trạng thái, không ghi lần thử. */
export interface OwnClaim {
  claimId: string;
  state: string;
  points: number;
  channel: string | null;
  maskedCode: string;
  expectedCreditAt: Date | null;
  goodsPending?: true;
}

/** Tìm đơn ngoài theo mã đã chuẩn hoá: mã vận đơn hoặc mã đơn sàn. Đơn sàn thắng khi một mã khớp nhiều dòng. */
export function findExternalOrderByCode(db: Pick<Tx, 'externalOrder'>, code: string) {
  return db.externalOrder.findFirst({
    where: { OR: [{ trackingCodes: { has: code } }, { marketplaceOrderSn: code }] },
    orderBy: [{ source: 'asc' }, { firstSeenAt: 'desc' }],
  });
}

export { advisoryUserLock };

/** r49: id giả của khách vãng lai trong bảng lần thử (`external_claim_attempts.userId` là chuỗi thường): lần thử, khoá 24h, trần ngày đếm theo SĐT gõ. */
/** Trần lượt gửi một mã của MỌI SĐT gõ tay trong 24 giờ (mã có thật hay không đều tính): đổi SĐT liên tục không né được khoá 3 lần. */
const GUEST_CODE_PROBE_CAP = 12;
/** Tối đa lượt tra Pancake cho khách vãng lai trong cửa sổ này, tính chung mọi SĐT và IP. */
const GUEST_LOOKUP_BUDGET = 120;
const GUEST_LOOKUP_WINDOW_MS = 10 * 60_000;
const GUEST_CONFIRM_INFO: ExternalClaimPhoneConfirmInfo = { channel: null, requiredDigits: RECIPIENT_FULL_DIGITS, phoneHint: null };
/** SĐT khách vãng lai gõ trùng đúng SĐT đầy đủ của đơn (không phải mẫu che): khớp này không dò được bằng cách thử nhiều số. */
export function guestPhoneIsOrderFullPhone(phone: string, order: { phone: string | null; phoneMask?: string | null }): boolean {
  return orderPhoneVisibleDigits(order) > RECIPIENT_FULL_DIGITS && orderPhoneMatch(phone, order) === 'MATCH';
}
export const GUEST_SUBJECT_PREFIX = 'guest:';
export const guestSubject = (phone: string): string => `${GUEST_SUBJECT_PREFIX}${phone}`;
export const GUEST_PHONE_MESSAGE = 'Số điện thoại chưa đúng. Bạn nhập đủ 10 số bắt đầu bằng 0, hoặc dạng +84 nhé.';
export const guestUserRow = (phone: string, staffPhone = false): UserRow => ({ id: guestSubject(phone), phone, phoneVerifiedAt: null, zaloId: null, isBlocked: false, role: staffPhone ? 'STAFF' : 'CUSTOMER' });

export const USER_SELECT = { id: true, phone: true, phoneVerifiedAt: true, zaloId: true, isBlocked: true, role: true } as const;

@Injectable()
export class ExternalClaimService {
  private readonly logger = new Logger(ExternalClaimService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly lookup: ExternalClaimLookupService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Khách gửi mã. Toàn bộ luật chạy trong một transaction giữ khoá advisory theo khách nên gửi song song nhiều mã không vượt trần.
   * `recipientPhoneLast4` (W46): 4 số cuối SĐT người nhận, chỉ dùng khi SĐT tài khoản lệch SĐT trên đơn.
   */
  /** `via` 'history' chỉ do `retryPhone` truyền (khách nhập 4 số từ dòng lịch sử), để phễu tách khỏi lượt quét/gõ mã. */
  async submit(userId: string, rawCode: unknown, via?: ClaimVia, recipientPhoneLast4?: string | null, recipientPhone?: string | null): Promise<SubmitExternalClaimResponse> {
    const cfg = await loadClaimConfig(this.config);
    if (!cfg.enabled) throw rejectionOf('DISABLED');
    const code = normalizeTrackingCode(rawCode);
    if (!code) throw rejectionOf('INVALID_CODE');
    const now = new Date();

    // Tra Pancake nằm NGOÀI transaction (tối đa 5 giây, không giữ khoá DB) và chỉ khi khách còn được phép thử.
    if (!(await findExternalOrderByCode(this.prisma, code)) && (await this.mayTry(userId, cfg, now))) {
      await this.lookup.lookupAndIngest(code, now);
    }

    const persisted = await this.prisma.$transaction(
      async (tx) => {
        // Cùng thứ tự khoá với lượt vãng lai (SĐT trước, khách sau): quét đăng nhập và quét vãng lai cùng SĐT xếp hàng, thấy claim của nhau khi đếm trần.
        await lockScanMember(tx, userId);
        const user = await tx.user.findUnique({ where: { id: userId }, select: USER_SELECT });
        const g = await this.gatherFacts(tx, user, code, cfg, now, { recipientPhoneLast4: recipientPhoneLast4 ?? null, recipientPhone: recipientPhone ?? null });
        const decision = evaluateClaimRules(g.facts);
        // Lượt REQUIRED cũ của đơn này thôi tính vào khoá 24h CHỈ khi lần này thật sự tạo claim nhờ 4 số đúng. Lật sớm hơn (trước các luật
        // khoá, trần lần thử) thì khách đang bị khoá dò được 4 số: lần sai không được ghi, lần đúng mở khoá.
        if (g.order && decision.kind === 'CLAIM' && decision.phoneConfirmed) {
          await tx.externalClaimAttempt.updateMany({
            where: { userId, externalOrderId: g.order.id, result: PHONE_CONFIRM_RESULTS.required },
            data: { result: PHONE_CONFIRM_RESULTS.confirmed, resolvedAt: now, note: PHONE_CONFIRMED_NOTE },
          });
        }
        // Nhân viên/admin quét thử: không tạo claim (claim chiếm unique theo đơn và chặn khách thật quét lại mã), chỉ ghi lần thử.
        const out: Persisted =
          (decision.kind === 'CLAIM' || decision.kind === 'CONTEST') && g.facts.userIsStaff && g.order
            ? await this.persistStaffTest(tx, { userId, code, now, order: g.order })
            : await this.persist(tx, { userId, code, cfg, now, decision, order: g.order, existingClaimId: g.existingClaimId, existingClaimOwnerId: g.existingClaimOwnerId, attemptId: null });
        await recordExtClaimEvent(tx, { name: 'ext_claim_submitted', userId, at: now, props: submittedProps(out, g.order?.channel ?? null, via) });
        return out;
      },
      { timeout: 15_000, maxWait: 10_000 },
    );

    const res = this.toResponse(persisted, code, cfg);
    if (persisted.kind === 'CLAIM') await this.notifyPending(userId, persisted.created);
    return res;
  }

  /** Thân phản hồi chung của lượt gửi mã (đăng nhập hay vãng lai). Từ chối thì ném. */
  private toResponse(persisted: Persisted, code: string, cfg: ClaimConfig): SubmitExternalClaimResponse {
    if (persisted.kind === 'REJECT') throw rejectionOf(persisted.code, persisted.confirm);
    const masked = maskClaimCode(code);
    if (persisted.kind === 'WAITING_OTHER') {
      return {
        status: 'CLAIMED_BY_OTHER',
        claimId: null,
        channel: null,
        maskedCode: masked,
        points: null,
        expectedCreditAt: null,
        message: 'Mã này đang được một tài khoản khác dùng để tích điểm. Nếu đây là đơn của bạn, liên hệ CSKH.',
      };
    }
    if (persisted.kind === 'SEARCHING') {
      return {
        status: 'SEARCHING',
        claimId: null,
        channel: null,
        maskedCode: masked,
        points: null,
        expectedCreditAt: null,
        message: 'Chưa thấy đơn này. Đơn sàn có thể mất vài giờ để về hệ thống, Tubu Tree sẽ tự tìm lại trong 3 ngày và báo bạn khi thấy.',
      };
    }
    if (persisted.kind === 'STAFF_TEST') {
      return {
        status: 'REVIEW',
        claimId: null,
        channel: persisted.channel,
        maskedCode: masked,
        points: null,
        expectedCreditAt: null,
        message: 'Đây là lượt quét thử của tài khoản nhân viên: không cộng điểm và không giữ mã, khách thật vẫn quét được mã này.',
        test: true,
      };
    }
    if (persisted.kind === 'UNKNOWN_SOURCE') {
      return {
        status: 'REVIEW',
        claimId: null,
        channel: null,
        maskedCode: masked,
        points: null,
        expectedCreditAt: null,
        message: 'Đơn này cần nhân viên Tubu Tree kiểm tra trước khi tích điểm. Bạn không cần làm gì thêm.',
      };
    }
    if (persisted.kind === 'OWN') return this.toOwnResponse(persisted.own);
    if (persisted.kind === 'CONTEST') {
      // Không nói "đã có người tích" (chủ chốt 12/12): người nhận thật có thể là người đến sau. CSKH chọn người đúng rồi báo kết quả.
      return {
        status: 'REVIEW',
        claimId: null,
        channel: persisted.channel,
        maskedCode: masked,
        points: null,
        expectedCreditAt: null,
        message: `Tubu Tree đã nhận mã ${masked}. Đơn này cần nhân viên kiểm tra trước khi tích điểm, bạn không cần làm gì thêm. Khi có kết quả, Tubu Tree sẽ báo bạn 🌿`,
      };
    }
    return this.toSubmitResponse(persisted.created, cfg);
  }

  /**
   * r49: khách KHÔNG đăng nhập gửi mã vận đơn kèm SĐT. Cùng bộ luật với khách đăng nhập, nhưng SĐT gõ tay chưa xác minh nên phải khớp SĐT trên
   * đơn sàn (hoặc nhập đúng 4 số cuối SĐT người nhận), mọi lần thử đếm theo SĐT gõ chứ không theo thành viên thật (người lạ gõ SĐT của bạn không
   * khoá được bạn). Có thành viên đã xác minh SĐT này thì claim gắn thẳng vào họ; chưa có thì claim chưa có chủ (`userId` null, mang SĐT ở `orderPhone`)
   * và được gắn khi chủ SĐT đăng nhập (`linkScanClaimsByPhone`), hết hạn giữ thì LAPSED. Tài khoản nhân viên/admin không bao giờ là chủ.
   */
  async submitGuest(input: { code: unknown; phone: unknown; via?: ClaimVia; recipientPhoneLast4?: string | null; recipientPhone?: string | null }): Promise<SubmitExternalClaimResponse> {
    const cfg = await loadClaimConfig(this.config);
    if (!cfg.enabled) throw rejectionOf('DISABLED');
    if (!(await loadGuestClaimEnabled(this.config))) throw new NotFoundException(GUEST_CLAIM_OFF_MESSAGE);
    const code = normalizeTrackingCode(input.code);
    if (!code) throw rejectionOf('INVALID_CODE');
    const phone = typeof input.phone === 'string' ? parseTypedVnPhone(input.phone) : null;
    if (!phone) throw new BadRequestException(GUEST_PHONE_MESSAGE);
    const subject = guestSubject(phone);
    const now = new Date();
    if (!(await findExternalOrderByCode(this.prisma, code)) && (await this.mayTry(subject, cfg, now)) && (await this.guestLookupBudgetLeft(now))) {
      await this.lookup.lookupAndIngest(code, now);
    }
    const run = await this.prisma.$transaction(
      async (tx) => {
        // Thứ tự khoá: SĐT (cùng khoá với liên kết và cộng điểm claim chưa có chủ), rồi khách, rồi đơn và claim (trong gatherFacts).
        const ownerId = await lockScanPhone(tx, phone, (t, p) => this.guestOwnerId(t, p));
        await advisoryUserLock(tx, subject);
        const probes = await tx.externalClaimAttempt.count({
          where: {
            code,
            userId: { startsWith: GUEST_SUBJECT_PREFIX },
            result: { in: [PHONE_CONFIRM_RESULTS.required, PHONE_CONFIRM_RESULTS.wrong, PHONE_CONFIRM_RESULTS.locked, 'UNMATCHED', 'NOT_FOUND'] },
            createdAt: { gte: new Date(now.getTime() - DAY_MS) },
          },
        });
        const guest = { phone, ownerId };
        const staffPhone = await this.guestPhoneIsStaff(tx, phone);
        const g = await this.gatherFacts(tx, guestUserRow(phone, staffPhone), code, cfg, now, { recipientPhoneLast4: input.recipientPhoneLast4 ?? null, recipientPhone: input.recipientPhone ?? null, guest });
        // R61 A5: người có mã gửi 12 SĐT bất kỳ là khoá mã với mọi khách vãng lai 24 giờ. SĐT gõ trùng đúng SĐT đầy đủ trên đơn vẫn qua: dò
        // đúng 10 số không vét được, nên trần không che gì thêm ở đây, còn người nhận thật không bị khoá oan. Đơn che số (so vài số cuối) giữ trần.
        if (probes >= GUEST_CODE_PROBE_CAP && !(g.order && guestPhoneIsOrderFullPhone(phone, g.order))) throw rejectionOf('PHONE_CONFIRM_LOCKED', GUEST_CONFIRM_INFO);
        const decision = evaluateClaimRules(g.facts);
        if (g.order && decision.kind === 'CLAIM' && decision.phoneConfirmed) {
          await tx.externalClaimAttempt.updateMany({
            where: { userId: subject, externalOrderId: g.order.id, result: PHONE_CONFIRM_RESULTS.required },
            data: { result: PHONE_CONFIRM_RESULTS.confirmed, resolvedAt: now, note: PHONE_CONFIRMED_NOTE },
          });
        }
        const out =
          (decision.kind === 'CLAIM' || decision.kind === 'CONTEST') && staffPhone && g.order
            ? await this.persistStaffTest(tx, { userId: subject, code, now, order: g.order })
            : await this.persist(tx, { userId: subject, code, cfg, now, decision, order: g.order, existingClaimId: g.existingClaimId, existingClaimOwnerId: g.existingClaimOwnerId, attemptId: null, guest });
        await recordExtClaimEvent(tx, { name: 'ext_claim_submitted', userId: ownerId, at: now, props: { ...submittedProps(out, g.order?.channel ?? null, input.via), guest: true } });
        return { out, ownerId };
      },
      { timeout: 15_000, maxWait: 10_000 },
    );
    this.concealGuestLookup(run.out, input.recipientPhone ?? input.recipientPhoneLast4 ?? null);
    // R61 A4: chữ "quét thử của tài khoản nhân viên" cho biết SĐT gõ là của nhân viên. Lượt vãng lai chỉ có SĐT gõ tay nên trả lời như một đơn
    // vào hàng kiểm tra (cùng câu lượt tranh chấp); chỉ lượt đăng nhập của nhân viên mới thấy chữ quét thử. Dòng lần thử vẫn ghi STAFF_TEST.
    const shown: Persisted = run.out.kind === 'STAFF_TEST' ? { kind: 'CONTEST', channel: run.out.channel } : run.out;
    const res = this.toResponse(shown, code, cfg);
    if (run.out.kind === 'CLAIM') await this.notifyGuestClaim(phone, run.ownerId, run.out.created);
    return res;
  }

  /** Hạn mức chung toàn hệ thống cho lượt tra Pancake do khách vãng lai kích hoạt: đổi SĐT/IP không làm cạn hạn mức API dùng chung với luồng đồng bộ đơn. */
  private async guestLookupBudgetLeft(now: Date): Promise<boolean> {
    const recent = await this.prisma.externalClaimAttempt.count({
      where: { userId: { startsWith: GUEST_SUBJECT_PREFIX }, result: { in: ['UNMATCHED', 'NOT_FOUND'] }, createdAt: { gte: new Date(now.getTime() - GUEST_LOOKUP_WINDOW_MS) } },
    });
    return recent < GUEST_LOOKUP_BUDGET;
  }

  /**
   * Khách vãng lai chưa chứng minh được SĐT thì phản hồi KHÔNG tiết lộ mã có thật hay không: chưa thấy đơn, đơn nguồn lạ, mã đang chờ người khác
   * và đơn không có SĐT để so đều giống đơn lệch SĐT (hỏi 4 số cuối; nhập rồi vẫn "chưa khớp"). Lượt đã ghi vẫn nằm ở hàng chờ tìm lại.
   */
  private concealGuestLookup(out: Persisted, entered: unknown): void {
    if (out.kind === 'REJECT' && out.confirm) {
      const { remainingAttempts: _kept, ...rest } = out.confirm;
      out.confirm = out.code === 'PHONE_CONFIRM_LOCKED' ? { ...rest, channel: null, phoneHint: null, remainingAttempts: 0 } : { ...rest, channel: null, phoneHint: null };
    }
    const hidden = out.kind === 'SEARCHING' || out.kind === 'WAITING_OTHER' || out.kind === 'UNKNOWN_SOURCE' || (out.kind === 'REJECT' && out.code === 'NOT_ELIGIBLE_USER');
    if (!hidden) return;
    if (entered === null || entered === undefined || entered === '') throw rejectionOf('PHONE_CONFIRM_REQUIRED', GUEST_CONFIRM_INFO);
    throw rejectionOf('PHONE_CONFIRM_WRONG', GUEST_CONFIRM_INFO);
  }

  /**
   * SĐT gõ trùng SĐT của tài khoản nhân viên/admin: coi là quét thử (nhân viên đăng xuất để thử màn khách vãng lai), không tạo claim, không giữ mã.
   * Khác lượt quét đăng nhập: ở đây chỉ có SĐT để nhận ra nhân viên.
   */
  async guestPhoneIsStaff(tx: Tx, phone: string): Promise<boolean> {
    const s = await tx.user.findFirst({ where: { phone, role: { in: ['STAFF', 'ADMIN'] }, isBlocked: false }, select: { id: true } });
    return !!s;
  }

  /** Thành viên đủ điều kiện nhận điểm của SĐT này: SĐT đã xác minh qua Zalo, tài khoản thật, không khoá, không gộp, không phải nhân viên/admin. */
  async guestOwnerId(tx: Tx, phone: string): Promise<string | null> {
    const m = await tx.user.findFirst({
      where: { phone, phoneVerifiedAt: { not: null }, isBlocked: false, mergedIntoId: null, role: 'CUSTOMER', zaloId: { not: null }, NOT: { zaloId: { startsWith: 'guest_' } } },
      select: { id: true },
    });
    return m?.id ?? null;
  }

  /**
   * Báo khách vãng lai sau khi nhập SĐT: có thành viên thì như khách đăng nhập (tin trong app + Zalo), chưa có thì chỉ gửi Zalo theo SĐT. Mọi
   * kênh nằm sau cờ sẵn có (`mss.external_points_zalo_enabled`, tin REVIEW còn `notify.review_notice_enabled`), cờ tắt thì không gửi gì.
   */
  async notifyGuestClaim(phone: string, ownerId: string | null, c: CreatedClaim): Promise<void> {
    if (ownerId) return this.notifyPending(ownerId, c);
    try {
      if (c.state === 'REVIEW') {
        if (c.quietReview) return;
        if ((await this.config.get<unknown>(REVIEW_NOTICE_FLAG, false)) !== true) return;
        await this.notifications.forwardPointsByPhone(phone, 'EXTERNAL_POINTS_REVIEW', { code: c.maskedCode }, { dedupeKey: claimNoticeKey('ext-review', c.claimId, c.cycleAt) });
      } else if (c.state === 'PENDING') {
        await this.notifications.forwardPointsByPhone(phone, 'EXTERNAL_POINTS_PENDING', { points: formatPoints(c.points), code: c.maskedCode }, { dedupeKey: claimNoticeKey('ext-pending', c.claimId, c.cycleAt), expectedDate: c.expectedCreditAt });
      }
    } catch (err) {
      this.logger.warn(`Gửi tin khách vãng lai lỗi claim=${c.claimId}: ${safeErrorText(err)}`);
    }
  }

  private toOwnResponse(o: OwnClaim): SubmitExternalClaimResponse {
    const review = o.state === 'REVIEW';
    const message =
      o.state === 'CREDITED'
        ? 'Mã này đã được tích điểm cho bạn rồi.'
        : o.goodsPending
          ? GOODS_PENDING_MESSAGE
          : review
            ? 'Mã này đang được nhân viên Tubu Tree kiểm tra. Bạn không cần gửi lại.'
            : 'Mã này bạn đã gửi rồi, điểm đang chờ cộng.';
    return {
      status: review ? 'REVIEW' : 'CLAIMED',
      claimId: o.claimId,
      channel: o.channel,
      maskedCode: o.maskedCode,
      points: !review && o.points > 0 ? o.points : null,
      expectedCreditAt: o.expectedCreditAt?.toISOString() ?? null,
      message,
      ...(o.goodsPending ? { goodsPending: true as const } : {}),
    };
  }

  /** "Đơn ngoài app của bạn": không trả SĐT hay payload, mã che bớt. */
  async listMine(userId: string, page: number, limit: number, kind: 'SCAN' | 'PHONE' = 'SCAN', now: Date = new Date()): Promise<MyExternalClaimsResponse> {
    const cfg = await loadClaimConfig(this.config);
    const where: Prisma.ExternalPointsClaimWhereInput = { userId, kind };
    const firstScanPage = page === 1 && kind === 'SCAN';
    const [rows, total, attempts, needsPhone] = await Promise.all([
      this.prisma.externalPointsClaim.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...skipTake(page, limit),
        include: { externalOrder: { select: { channel: true, trackingCode: true, status: true, deliveredAt: true, phone: true, phoneMask: true } } },
      }),
      this.prisma.externalPointsClaim.count({ where }),
      firstScanPage
        ? this.prisma.externalClaimAttempt.findMany({
            where: { userId, result: 'UNMATCHED', resolvedAt: null },
            orderBy: { createdAt: 'desc' },
            take: 20,
            select: { code: true, createdAt: true },
          })
        : Promise.resolve([] as { code: string; createdAt: Date }[]),
      firstScanPage ? this.openPhoneRetries(userId, now) : Promise.resolve([]),
    ]);
    const data: MyExternalClaimItem[] = rows.map((r) => {
      const open = r.state === 'PENDING' || r.state === 'REVIEW';
      const o = r.externalOrder;
      return {
        id: r.id,
        kind: r.kind,
        channel: o.channel,
        maskedCode: maskClaimCode(o.trackingCode || r.claimedCode),
        state: r.state,
        // REVIEW chưa có quyết định: không trả điểm (khách không được hứa số điểm trước khi nhân viên duyệt).
        points: r.state === 'REVIEW' ? null : r.points,
        expectedCreditAt: open && o.status === 'DELIVERED' && o.deliveredAt ? new Date(o.deliveredAt.getTime() + cfg.pendingDays * DAY_MS).toISOString() : null,
        creditedAt: r.creditedAt?.toISOString() ?? null,
        holdUntil: r.holdUntil?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
        ...(waitsForGoodsOnly(r) ? { goodsPending: true as const } : {}),
        ...(reviewPhoneRetryable(r, o) ? { phoneRetry: true as const } : {}),
      };
    });
    return {
      ...paginated(data, page, limit, total),
      searching: attempts.map((a) => ({ maskedCode: maskClaimCode(a.code), createdAt: a.createdAt.toISOString() })),
      needsPhone,
    };
  }

  /**
   * W59: mã khách đã quét mà dừng ở bước 4 số cuối (chưa nhập, nhập sai, đang khoá) trong 7 ngày, đơn chưa ai tích: một dòng mỗi đơn, mới nhất trước.
   * Không có claim nào được tạo cho các lượt này nên chúng không vào hàng CSKH; khách chạm dòng để nhập lại 4 số.
   */
  private async openPhoneRetries(userId: string, now: Date): Promise<MyPhoneRetryAttempt[]> {
    const rows = await this.prisma.externalClaimAttempt.findMany({
      where: { userId, result: { in: PHONE_RETRY_ATTEMPT_RESULTS }, externalOrderId: { not: null }, createdAt: { gte: new Date(now.getTime() - PHONE_RETRY_DAYS * DAY_MS) } },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { id: true, code: true, externalOrderId: true, createdAt: true },
    });
    const latest = new Map<string, (typeof rows)[number]>();
    for (const r of rows) if (r.externalOrderId && !latest.has(r.externalOrderId)) latest.set(r.externalOrderId, r);
    if (latest.size === 0) return [];
    const ids = [...latest.keys()];
    const oldest = rows.reduce((min, r) => (r.createdAt < min ? r.createdAt : min), now);
    const [taken, orders, settledRows] = await Promise.all([
      this.prisma.externalPointsClaim.findMany({ where: { externalOrderId: { in: ids }, state: { not: 'VOIDED' } }, select: { externalOrderId: true } }),
      this.prisma.externalOrder.findMany({ where: { id: { in: ids } }, select: { id: true, channel: true, status: true } }),
      this.prisma.externalClaimAttempt.findMany({
        where: { userId, externalOrderId: { in: ids }, result: { in: PHONE_RETRY_SETTLED_RESULTS }, createdAt: { gte: oldest } },
        select: { externalOrderId: true, createdAt: true },
      }),
    ]);
    const takenIds = new Set(taken.map((t) => t.externalOrderId));
    const settled = new Set(
      settledRows.filter((s) => s.externalOrderId && s.createdAt > (latest.get(s.externalOrderId)?.createdAt ?? now)).map((s) => s.externalOrderId),
    );
    const orderById = new Map(orders.map((o) => [o.id, o]));
    const out: MyPhoneRetryAttempt[] = [];
    for (const [orderId, a] of latest) {
      const o = orderById.get(orderId);
      if (!o || takenIds.has(orderId) || settled.has(orderId) || o.status === 'CANCELLED' || o.status === 'RETURNED' || o.status === 'DELETED') continue;
      out.push({ attemptId: a.id, channel: o.channel, maskedCode: maskClaimCode(a.code), createdAt: a.createdAt.toISOString() });
      if (out.length >= 10) break;
    }
    return out;
  }

  /**
   * W59: khách nhập 4 số cuối SĐT người nhận từ một dòng lịch sử, không phải quét lại. `attemptId`: lượt dừng ở bước 4 số (chạy lại đúng luồng gửi
   * mã với mã đã lưu). `claimId`: claim REVIEW của chính khách mà lý do chỉ là SĐT (W45/W42): đúng 4 số thì sang PENDING (W66: đơn chỉ so được 2 số cuối thì ở lại REVIEW), sai thì ghi một lần sai
   * (tính vào khoá 3 lần của đơn và khoá 24h của khách), claim giữ nguyên.
   */
  async retryPhone(userId: string, target: { claimId?: string; attemptId?: string }, entered: string): Promise<SubmitExternalClaimResponse> {
    // R52: web gửi đủ 10 số SĐT người nhận; Mini App cũ vẫn gửi 4 số cuối.
    const full = entered.length === RECIPIENT_FULL_DIGITS;
    const last4 = entered;
    const cfg = await loadClaimConfig(this.config);
    if (!cfg.enabled) throw rejectionOf('DISABLED');
    const now = new Date();
    if (target.attemptId) {
      const attempt = await this.prisma.externalClaimAttempt.findFirst({
        where: { id: target.attemptId, userId, result: { in: PHONE_RETRY_ATTEMPT_RESULTS }, createdAt: { gte: new Date(now.getTime() - PHONE_RETRY_DAYS * DAY_MS) } },
        select: { code: true },
      });
      if (!attempt) throw retryGone();
      return full ? this.submit(userId, attempt.code, 'history', null, entered) : this.submit(userId, attempt.code, 'history', entered);
    }
    if (!target.claimId) throw retryGone();
    const claimId = target.claimId;

    const out = await this.prisma.$transaction(
      async (tx): Promise<{ kind: 'REJECT'; code: ExternalClaimRejectCode; confirm?: ExternalClaimPhoneConfirmInfo } | { kind: 'GONE' } | { kind: 'DONE'; created: CreatedClaim }> => {
        await advisoryUserLock(tx, userId);
        if (!(await lockOrderThenClaim(tx, claimId))) return { kind: 'GONE' };
        const [claim] = await tx.$queryRaw<{ id: string; userId: string | null; kind: string; state: string; reviewReason: string | null; decidedById: string | null; points: number; externalOrderId: string; releaseAt: Date | null; claimedCode: string | null; createdAt: Date }[]>`
          SELECT "id", "userId", "kind"::text AS "kind", "state"::text AS "state", "reviewReason", "decidedById", "points", "externalOrderId", "releaseAt", "claimedCode", "createdAt"
            FROM "external_points_claims" WHERE "id" = ${claimId} FOR UPDATE`;
        if (!claim || claim.userId !== userId || claim.kind !== 'SCAN' || claim.state !== 'REVIEW' || claim.decidedById !== null || claim.points <= 0) return { kind: 'GONE' };
        if (!phoneRetryableReason(claim.reviewReason)) return { kind: 'GONE' };
        const order = await tx.externalOrder.findUniqueOrThrow({ where: { id: claim.externalOrderId }, select: { channel: true, phone: true, phoneMask: true, trackingCode: true } });
        const matches = full ? recipientPhoneMatchesOrder(entered, order) : recipientLast4MatchesOrder(last4, order);
        if (orderPhoneVisibleDigits(order) === 0) return { kind: 'GONE' };
        const since = new Date(now.getTime() - 2 * DAY_MS);
        const [counted, attemptsToday, wrong] = await Promise.all([
          tx.externalClaimAttempt.findMany({ where: { userId, result: { in: [...LOCK_COUNTED_RESULTS] }, createdAt: { gte: since } }, select: { createdAt: true } }),
          tx.externalClaimAttempt.count({ where: { userId, dayKey: vnDateKey(now) } }),
          tx.externalClaimAttempt.findMany({ where: { userId, externalOrderId: claim.externalOrderId, result: PHONE_CONFIRM_RESULTS.wrong, createdAt: { gte: since } }, select: { createdAt: true } }),
        ]);
        const code = claim.claimedCode ?? normalizeTrackingCode(order.trackingCode) ?? '';
        const decision = evaluateReviewPhoneRetry({
          now,
          lockedUntil: lockedUntil(counted.map((c) => c.createdAt), now),
          attemptsToday,
          dailyAttempts: cfg.dailyAttempts,
          phoneConfirm: { last4, matches, wrongTimes: wrong.map((w) => w.createdAt), full },
        });
        if (decision) {
          if (decision.attemptResult) {
            await tx.externalClaimAttempt.create({ data: { userId, code, result: decision.attemptResult, dayKey: vnDateKey(now), externalOrderId: claim.externalOrderId, note: full ? 'Nhập SĐT người nhận từ lịch sử' : 'Nhập 4 số cuối từ lịch sử' } });
          }
          const confirm: ExternalClaimPhoneConfirmInfo | undefined = decision.code.startsWith('PHONE_CONFIRM_')
            ? phoneConfirmInfo(order, decision.remainingAttempts)
            : undefined;
          return { kind: 'REJECT', code: decision.code, confirm };
        }
        // W66 (PO A4): SĐT tài khoản lệch đơn mà đơn chỉ cho so 2 số cuối thì nhập đúng 4 số vẫn chưa đủ tin: claim ở lại REVIEW với lý do mới (không
        // còn là lý do "chỉ vì SĐT" nên dòng lịch sử thôi mời nhập lại), người kiểm duyệt. Chỉ xét khi SĐT lệch, như lượt gửi mã: claim cũ của SĐT
        // web khớp đơn thì nhập đúng 4 số vẫn sang PENDING (W59). Lượt đúng vẫn là lượt xác nhận: REQUIRED cũ thôi tính vào khoá 24h.
        // Lý do đã lưu cũng tính: claim tạo lúc SĐT lệch mà sau đó tài khoản đổi SĐT (bị thu hồi rồi gõ số mới trùng 2 số cuối, hay để trống) thì
        // SĐT hiện tại không còn "lệch" nhưng bằng chứng vẫn chỉ là 2 số.
        const member = await tx.user.findUnique({ where: { id: userId }, select: { phone: true } });
        const createdOnMismatch = (claim.reviewReason ?? '').split('; ').map((p) => p.trim()).includes(PHONE_MISMATCH_REVIEW_REASON);
        // R61 E1: lượt đủ 10 số cũng tính số chữ số đơn cho so; ≤ 2 số thì ở lại REVIEW như lượt 4 số.
        const weak =
          (createdOnMismatch || orderPhoneMatch(member?.phone ?? null, order) === 'MISMATCH') &&
          isWeakPhoneConfirm(full ? recipientPhoneVerifiedDigits(order) : recipientLast4VerifiedDigits(order));
        const weakReason = full ? PHONE_CONFIRM_WEAK_FULL_REVIEW_REASON : PHONE_CONFIRM_WEAK_REVIEW_REASON;
        const state = weak ? ('REVIEW' as const) : ('PENDING' as const);
        const moved = await tx.externalPointsClaim.updateMany({
          where: { id: claim.id, userId, state: 'REVIEW', decidedById: null },
          data: weak ? { reviewReason: weakReason } : { state, reviewReason: null },
        });
        if (moved.count !== 1) return { kind: 'GONE' };
        await recordClaimEvent(tx, {
          claimId: claim.id,
          action: 'PHONE_CONFIRMED',
          actorId: userId,
          fromState: 'REVIEW',
          toState: state,
          userIdBefore: userId,
          userIdAfter: userId,
          note: weak ? claimCreatedNote(weakReason, true) : claimCreatedNote(null, true, undefined, full),
        });
        await tx.externalClaimAttempt.updateMany({
          where: { userId, externalOrderId: claim.externalOrderId, result: PHONE_CONFIRM_RESULTS.required },
          data: { result: PHONE_CONFIRM_RESULTS.confirmed, resolvedAt: now, note: PHONE_CONFIRMED_NOTE },
        });
        await recordExtClaimEvent(tx, { name: 'ext_claim_submitted', userId, at: now, props: { via: 'history', result: weak ? 'REVIEW' : 'CLAIMED', channel: order.channel, points: claim.points, phoneConfirmed: true } });
        return {
          kind: 'DONE',
          created: { claimId: claim.id, state, points: claim.points, channel: order.channel, maskedCode: maskClaimCode(code), expectedCreditAt: claim.releaseAt, cycleAt: claim.createdAt, phoneConfirmed: true },
        };
      },
      { timeout: 15_000, maxWait: 10_000 },
    );
    if (out.kind === 'GONE') throw retryGone();
    if (out.kind === 'REJECT') throw rejectionOf(out.code, out.confirm);
    await this.notifyPending(userId, out.created);
    return this.toSubmitResponse(out.created, cfg);
  }

  /** Đọc không khoá để biết có nên tốn một lượt tra Pancake không. Quyết định thật vẫn nằm trong transaction. */
  private async mayTry(userId: string, cfg: ClaimConfig, now: Date): Promise<boolean> {
    const [times, today] = await Promise.all([
      this.prisma.externalClaimAttempt.findMany({
        where: { userId, result: { in: [...LOCK_COUNTED_RESULTS] }, createdAt: { gte: new Date(now.getTime() - 2 * DAY_MS) } },
        select: { createdAt: true },
      }),
      this.prisma.externalClaimAttempt.count({ where: { userId, dayKey: vnDateKey(now) } }),
    ]);
    return lockedUntil(times.map((t) => t.createdAt), now) === null && today < cfg.dailyAttempts;
  }

  /** Mọi dữ kiện luật cần. Khoá dòng đơn ngoài (nếu có) TRƯỚC khi đọc claim để hai khách gửi cùng mã xếp hàng ở đây. */
  async gatherFacts(
    tx: Tx,
    user: UserRow | null,
    code: string,
    cfg: ClaimConfig,
    now: Date,
    /**
     * `recipientPhoneLast4`: có mặt (kể cả null) = lượt khách tự gửi mã, SĐT lệch thì hỏi 4 số cuối (W46); vắng = cron hay nhân viên, SĐT
     * lệch vẫn là PHONE_MISMATCH.
     */
    opts: {
      skipAttemptLimits?: boolean;
      orderId?: string;
      recipientPhoneLast4?: string | null;
      /**
       * r49: khách vãng lai (chưa đăng nhập) gửi mã kèm SĐT. `user` là người giả mang `guest:<SĐT>` làm id (lần thử, khoá 24h đếm theo SĐT gõ,
       * không theo thành viên thật: người lạ gõ SĐT của bạn không được khoá bạn). `ownerId` = thành viên đã xác minh SĐT này (null: chưa có).
       * Trần ngày/tháng đếm theo chủ claim hoặc SĐT gõ; SĐT gõ chưa xác minh nên luôn phải khớp đơn hoặc có 4 số cuối đúng.
       */
      guest?: { phone: string; ownerId: string | null };
      /** R52: SĐT người nhận khách nhập đủ 10 số (thay `recipientPhoneLast4`). */
      recipientPhone?: string | null;
    } = {},
  ): Promise<{ facts: ClaimFacts; order: ClaimOrderRow | null; existingClaimId: string | null; existingClaimOwnerId: string | null }> {
    const userId = user?.id ?? '';
    const sinceNotFound = new Date(now.getTime() - 2 * DAY_MS);
    const phoneVerified = !!user?.phoneVerifiedAt;
    const [notFound, attemptsToday, appOrder, found, deliveredAppOrders] = await Promise.all([
      opts.skipAttemptLimits
        ? Promise.resolve([] as { createdAt: Date }[])
        : tx.externalClaimAttempt.findMany({ where: { userId, result: { in: [...LOCK_COUNTED_RESULTS] }, createdAt: { gte: sinceNotFound } }, select: { createdAt: true } }),
      opts.skipAttemptLimits ? Promise.resolve(0) : tx.externalClaimAttempt.count({ where: { userId, dayKey: vnDateKey(now) } }),
      tx.order.findFirst({
        where: { OR: [{ shippingCode: { equals: code, mode: 'insensitive' } }, { gomdonPartnerCode: { equals: code, mode: 'insensitive' } }], ...INCLUDE_DELETED },
        select: { id: true },
      }),
      opts.orderId ? tx.externalOrder.findUnique({ where: { id: opts.orderId } }) : findExternalOrderByCode(tx, code),
      // SĐT chưa xác minh qua Zalo: đã mua trong app và nhận hàng thì SĐT đáng tin hơn (luật W45). SĐT đã xác minh không cần đếm.
      user && user.phone && !phoneVerified && !opts.guest ? tx.order.count({ where: { userId: user.id, status: 'DELIVERED' }, take: 1 }) : Promise.resolve(0),
    ]);

    let order: ClaimOrderRow | null = null;
    let claim: { id: string; reopenable: boolean; own: boolean; state: string; ownerId: string | null; contestable: boolean; adoptable: { points: number; approved: boolean; createdAt: Date } | null } | null = null;
    let codeTaken = false;
    let photoCodes: string[] = [];
    if (found) {
      // R52: khoá mọi mã của đơn trước khoá dòng đơn, cùng khoá mà bước duyệt ảnh lấy: duyệt ảnh và claim tự động không cùng lúc cộng một đơn.
      photoCodes = photoCodesOf(code, found);
      await lockPhotoCodes(tx, photoCodes);
      await tx.$queryRaw`SELECT "id" FROM "external_orders" WHERE "id" = ${found.id} FOR UPDATE`;
      order = (await tx.externalOrder.findUniqueOrThrow({ where: { id: found.id } })) as ClaimOrderRow;
      const existing = await tx.externalPointsClaim.findUnique({
        where: { externalOrderId: found.id },
        select: { id: true, kind: true, state: true, claimedCode: true, decidedById: true, userId: true, orderPhone: true, reviewReason: true, holdUntil: true, points: true, createdAt: true },
      });
      if (existing) {
        claim = {
          id: existing.id,
          reopenable: existing.state === 'VOIDED' && existing.claimedCode === null && existing.decidedById !== null,
          own: opts.guest ? (!!opts.guest.ownerId && existing.userId === opts.guest.ownerId) || existing.orderPhone === opts.guest.phone : !!user && existing.userId === user.id,
          state: existing.state,
          ownerId: existing.userId,
          // R52 (chủ chốt 12/12): đơn chỉ đối chiếu được ≤ 2 số cuối SĐT, hoặc claim cũ đang chờ vì người trước nhập sai SĐT 3 lần: người thứ hai
          // qua được bước SĐT thì cả hai vào hàng CSKH thay vì "đã có người tích".
          contestable:
            ['PENDING', 'REVIEW', 'HELD_NO_MEMBER', 'CREDITED'].includes(existing.state) &&
            (orderPhoneVisibleDigits(order) <= PHONE_CONTEST_MAX_DIGITS || (existing.reviewReason ?? '').includes(PHONE_CONFIRM_FAILED_REVIEW_REASON)),
          // Chỉ lượt khách đang đăng nhập tự gửi mã; cron ghép lại và nhân viên gắn tay không gắn claim vãng lai theo SĐT chưa xác minh.
          // Claim đang tranh chấp thì CSKH chọn người, không tự gắn.
          adoptable:
            !opts.guest &&
            opts.recipientPhoneLast4 !== undefined &&
            user?.role === 'CUSTOMER' &&
            !!user.phone &&
            existing.kind === 'SCAN' &&
            existing.userId === null &&
            existing.orderPhone === user.phone &&
            !(existing.reviewReason ?? '').includes(CONTEST_REVIEW_REASON) &&
            (existing.state === 'PENDING' || existing.state === 'REVIEW' || (existing.state === 'HELD_NO_MEMBER' && !!existing.holdUntil && existing.holdUntil > now))
              ? { points: existing.points, approved: existing.decidedById !== null, createdAt: existing.createdAt }
              : null,
        };
      }
      // Pancake đôi khi tách một vận đơn thành nhiều dòng: một mã chỉ được tích một lần dù khác externalOrderId.
      // Chỉ so mã khách gửi. Hai đơn sàn khác order_sn dùng chung một vận đơn là hai đơn thật, không chặn nhau.
      const sn = order.marketplaceOrderSn;
      const others = await tx.externalPointsClaim.findMany({
        where: {
          state: { not: 'VOIDED' },
          externalOrderId: { not: order.id },
          externalOrder: { OR: [{ trackingCodes: { has: code } }, ...(sn ? [{ marketplaceOrderSn: sn }] : [])] },
        },
        select: { externalOrder: { select: { marketplaceOrderSn: true } } },
      });
      codeTaken = others.some((o) => !(sn && o.externalOrder.marketplaceOrderSn && o.externalOrder.marketplaceOrderSn !== sn));
      // R52: mã đã được cộng (hoặc giữ điểm) qua yêu cầu ảnh lúc sàn chưa nối Pancake: đơn về Pancake sau đó không được tích lần nữa.
      if (!codeTaken && claim === null) codeTaken = await photoClaimTakesCode(tx, photoCodes);
    }

    const phoneMatch = order ? orderPhoneMatch(user?.phone ?? null, order) : null;
    let phoneConfirm: ClaimFacts['phoneConfirm'];
    if (order && phoneMatch === 'MISMATCH' && (opts.recipientPhoneLast4 !== undefined || opts.recipientPhone !== undefined)) {
      const fullPhone = opts.recipientPhone ?? null;
      const last4 = fullPhone ?? opts.recipientPhoneLast4 ?? null;
      const wrong = await tx.externalClaimAttempt.findMany({
        where: { userId, externalOrderId: order.id, result: PHONE_CONFIRM_RESULTS.wrong, createdAt: { gte: sinceNotFound } },
        select: { createdAt: true },
      });
      // R52: lượt đầu (chưa nhập gì) cũng tính là lượt 10 số: web mới hỏi đủ 10 số; Mini App cũ gửi 4 số thì `full` false.
      const full = fullPhone !== null || opts.recipientPhoneLast4 == null;
      phoneConfirm = {
        last4,
        matches: fullPhone !== null ? recipientPhoneMatchesOrder(fullPhone, order) : last4 !== null && recipientLast4MatchesOrder(last4, order),
        wrongTimes: wrong.map((w) => w.createdAt),
        verifiedDigits: fullPhone !== null ? recipientPhoneVerifiedDigits(order) : recipientLast4VerifiedDigits(order),
        full,
      };
    }

    const owners = opts.guest ? guestCapOwners(opts.guest.phone, opts.guest.ownerId) : memberCapOwners(userId, user?.phone ?? null);
    // Trần tháng tính theo tháng tạo claim, nên claim gắn lại được so với tháng của chính nó.
    const adopting = claim?.adoptable ? { id: claim.id, monthOf: claim.adoptable.createdAt } : null;
    // Gắn lại thì chỉ so với claim đã thuộc tài khoản, như lúc nối: claim cùng SĐT chưa có chủ sẽ tự kiểm khi tới lượt, đếm cả thì chúng chặn lẫn nhau.
    const capOwners = adopting ? [{ userId }] : owners;
    const [claimsToday, monthPoints] = await Promise.all([
      tx.externalPointsClaim.count({ where: { OR: owners, ...(adopting ? { id: { not: adopting.id } } : {}), kind: 'SCAN', dayKey: vnDateKey(now) } }),
      scanMonthPoints(tx, { owners: capOwners, month: adopting?.monthOf ?? now, now, excludeId: adopting?.id }),
    ]);

    const facts: ClaimFacts = {
      now,
      cfg,
      // Điểm của đơn đã mua, không phải quà khuyến mãi (chủ chốt 30/11, W71): tài khoản Email có SĐT tự gõ vẫn gửi mã; SĐT chưa xác minh qua
      // Zalo đi đường khớp SĐT trên đơn hoặc chờ CSKH (W45) như mọi SĐT web khác. `isRealUser` sẽ chặn hẳn vì tài khoản Email chưa xác minh được SĐT.
      userOk: opts.guest ? true : !!user && isSignedInUser(user) && !!user.phone && !user.isBlocked,
      phoneVerified,
      deliveredAppOrder: deliveredAppOrders > 0,
      userIsStaff: user?.role === 'STAFF' || user?.role === 'ADMIN',
      lockedUntil: lockedUntil(notFound.map((n) => n.createdAt), now),
      attemptsToday,
      isAppOrder: !!appOrder,
      order: order
        ? {
            source: order.source,
            status: order.status,
            insertedAt: order.pancakeInsertedAt ?? order.firstSeenAt,
            goodsValue: order.goodsValue,
            goodsNotPositive: order.goodsValue === null && goodsNotPositive(order.lastPayload),
            phoneMatch: phoneMatch ?? 'NO_DATA',
            phoneVisibleDigits: orderPhoneVisibleDigits(order),
          }
        : null,
      claim: claim ? { id: claim.id, reopenable: claim.reopenable, own: claim.own, state: claim.state, contestable: claim.contestable, adoptable: claim.adoptable } : null,
      codeTaken,
      claimsToday,
      monthPoints,
      ...(phoneConfirm ? { phoneConfirm } : {}),
    };
    return { facts, order, existingClaimId: claim?.reopenable ? claim.id : null, existingClaimOwnerId: claim?.reopenable ? claim.ownerId : null };
  }

  /**
   * R52: người thứ hai cùng nhận một đơn (đơn chỉ đối chiếu được ≤ 2 số cuối, hoặc claim cũ chờ vì sai SĐT). Claim cũ chưa cộng thì về REVIEW
   * (cron không cộng nữa); đã cộng thì giữ CREDITED nhưng gắn lý do (hiện ở "Cần xử lý", ADMIN chuyển điểm). Người đến sau có một lần thử
   * CONTESTED mở (mỗi người một dòng) để CSKH bấm "Chuyển điểm sang người này". Không báo gì cho người đang giữ claim lúc này.
   */
  private async markContested(
    tx: Tx,
    a: { claimId: string; contender: string; code: string; now: Date; orderId: string; guestPhone: string | null; attemptId: string | null },
  ): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "external_points_claims" WHERE "id" = ${a.claimId} FOR UPDATE`;
    const c = await tx.externalPointsClaim.findUniqueOrThrow({ where: { id: a.claimId }, select: { state: true, reviewReason: true, userId: true } });
    const reason = [CONTEST_REVIEW_REASON, ...(c.reviewReason ? c.reviewReason.split('; ').filter((p) => p !== CONTEST_REVIEW_REASON) : [])].join('; ');
    const toReview = c.state === 'PENDING' || c.state === 'HELD_NO_MEMBER';
    if (c.reviewReason !== reason || toReview) {
      await tx.externalPointsClaim.update({ where: { id: a.claimId }, data: { reviewReason: reason, ...(toReview ? { state: 'REVIEW' as const } : {}) } });
      await recordClaimEvent(tx, {
        claimId: a.claimId,
        action: 'CONTESTED',
        actorId: a.guestPhone ? null : a.contender,
        fromState: c.state,
        toState: toReview ? 'REVIEW' : c.state,
        userIdBefore: c.userId,
        userIdAfter: c.userId,
        note: CONTEST_REVIEW_REASON,
      });
    }
    const open = await tx.externalClaimAttempt.findFirst({ where: { userId: a.contender, externalOrderId: a.orderId, result: CONTESTED_RESULT, resolvedAt: null }, select: { id: true } });
    if (open) return;
    if (a.attemptId) {
      await tx.externalClaimAttempt.updateMany({ where: { id: a.attemptId, resolvedAt: null }, data: { result: CONTESTED_RESULT, externalOrderId: a.orderId, note: CONTEST_REVIEW_REASON } });
      return;
    }
    await tx.externalClaimAttempt.create({ data: { userId: a.contender, code: a.code, result: CONTESTED_RESULT, dayKey: vnDateKey(a.now), externalOrderId: a.orderId, note: CONTEST_REVIEW_REASON } });
  }

  /** Lượt quét thử của nhân viên/admin: một dòng lần thử, không claim, không điểm. */
  private async persistStaffTest(tx: Tx, a: { userId: string; code: string; now: Date; order: ClaimOrderRow }): Promise<Persisted> {
    await tx.externalClaimAttempt.create({
      data: { userId: a.userId, code: a.code, result: STAFF_TEST_RESULT, dayKey: vnDateKey(a.now), externalOrderId: a.order.id, note: 'Nhân viên quét thử, không tạo yêu cầu' },
    });
    return { kind: 'STAFF_TEST', channel: a.order.channel };
  }

  /** Ghi kết quả quyết định (attempt, claim). Không ném trong transaction: lỗi nghiệp vụ trả về để commit attempt rồi mới ném ra ngoài. */
  async persist(
    tx: Tx,
    a: {
      userId: string;
      code: string;
      cfg: ClaimConfig;
      now: Date;
      decision: ClaimDecision;
      order: ClaimOrderRow | null;
      existingClaimId: string | null;
      existingClaimOwnerId?: string | null;
      /** Rematch: attempt UNMATCHED đã có, cập nhật thay vì thêm dòng mới. */
      attemptId: string | null;
      /** r49: lượt vãng lai. `userId` ở trên là `guest:<SĐT>` (chỉ cho lần thử); claim thuộc `ownerId` (null: chưa có thành viên) và mang SĐT gõ ở `orderPhone`. */
      guest?: { phone: string; ownerId: string | null };
    },
  ): Promise<Persisted> {
    const { userId, code, now, decision, order } = a;
    const dayKey = vnDateKey(now);
    const addAttempt = async (result: string, extra: { externalOrderId?: string | null; note?: string | null } = {}): Promise<void> => {
      if (a.attemptId) return;
      await tx.externalClaimAttempt.create({ data: { userId, code, result, dayKey, externalOrderId: extra.externalOrderId ?? null, note: extra.note ?? null } });
    };

    if (decision.kind === 'REJECT') {
      if (decision.record || !UNRECORDED.includes(decision.code)) {
        await addAttempt(decision.attemptResult ?? `REJECTED_${decision.code}`, { externalOrderId: order?.id ?? null });
      }
      if (decision.code.startsWith('PHONE_CONFIRM_')) {
        return { kind: 'REJECT', code: decision.code, confirm: phoneConfirmInfo(order, decision.remainingAttempts) };
      }
      return { kind: 'REJECT', code: decision.code };
    }
    if (decision.kind === 'OWN_CLAIM') {
      const own = await tx.externalPointsClaim.findUniqueOrThrow({ where: { id: decision.claimId }, select: { points: true, releaseAt: true, state: true, reviewReason: true, decidedById: true } });
      if (a.attemptId) {
        await tx.externalClaimAttempt.updateMany({
          where: { id: a.attemptId, resolvedAt: null },
          data: { result: 'MATCHED', resolvedAt: now, externalOrderId: order?.id ?? null, note: 'Khách đã có yêu cầu cho mã này' },
        });
      }
      return {
        kind: 'OWN',
        own: {
          claimId: decision.claimId,
          state: decision.state,
          points: own.points,
          channel: order?.channel ?? null,
          maskedCode: maskClaimCode(code),
          expectedCreditAt: own.releaseAt,
          ...(waitsForGoodsOnly(own) ? { goodsPending: true as const } : {}),
        },
      };
    }
    if (decision.kind === 'ADOPT_CLAIM') {
      await tx.$queryRaw`SELECT "id" FROM "external_points_claims" WHERE "id" = ${decision.claimId} FOR UPDATE`;
      const before = await tx.externalPointsClaim.findUniqueOrThrow({ where: { id: decision.claimId }, select: { state: true, reviewReason: true, points: true, releaseAt: true, decidedById: true } });
      const state = decision.recheck ? ('REVIEW' as const) : before.state === 'HELD_NO_MEMBER' ? (before.reviewReason ? ('REVIEW' as const) : ('PENDING' as const)) : before.state;
      const moved = await tx.externalPointsClaim.updateMany({
        where: { id: decision.claimId, userId: null, state: before.state },
        // dayKey là hôm nay để lượt gắn này chiếm một suất trong trần ngày.
        data: { userId, state, holdUntil: null, dayKey, ...(decision.recheck ? { decidedById: null, reviewReason: ADOPTED_UNVERIFIED_REVIEW_REASON } : {}) },
      });
      if (moved.count !== 1) return { kind: 'REJECT', code: 'ALREADY_CLAIMED' };
      await recordClaimEvent(tx, {
        claimId: decision.claimId,
        action: 'LINK_PHONE',
        actorId: userId,
        fromState: before.state,
        toState: state,
        userIdBefore: null,
        userIdAfter: userId,
        note: 'Khách đăng nhập rồi gửi lại mã đã quét lúc chưa đăng nhập, SĐT tài khoản khớp SĐT trên đơn',
      });
      await addAttempt('MATCHED', { externalOrderId: order?.id ?? null });
      return {
        kind: 'OWN',
        own: { claimId: decision.claimId, state, points: before.points, channel: order?.channel ?? null, maskedCode: maskClaimCode(code), expectedCreditAt: before.releaseAt && before.releaseAt > now ? before.releaseAt : null, ...(!decision.recheck && waitsForGoodsOnly(before) ? { goodsPending: true as const, expectedCreditAt: before.releaseAt } : {}) },
      };
    }
    if (decision.kind === 'CONTEST') {
      if (!order) throw new Error('persist: CONTEST nhưng không có đơn');
      await this.markContested(tx, { claimId: decision.claimId, contender: userId, code, now, orderId: order.id, guestPhone: a.guest?.phone ?? null, attemptId: a.attemptId });
      return { kind: 'CONTEST', channel: order.channel };
    }
    if (decision.kind === 'UNMATCHED' || decision.kind === 'UNKNOWN_SOURCE') {
      const unknown = decision.kind === 'UNKNOWN_SOURCE';
      const externalOrderId = unknown ? (order?.id ?? null) : null;
      const note = unknown ? 'Nguồn đơn chưa xác định' : null;
      let waitingOther = false;
      if (a.attemptId) {
        if (unknown) await tx.externalClaimAttempt.updateMany({ where: { id: a.attemptId, resolvedAt: null }, data: { externalOrderId, note } });
      } else {
        // Lượt chờ của CHÍNH khách này đã quá hạn tìm lại (cron chỉ quét 3 ngày): đóng để mở lượt mới, đừng hứa "sẽ tự tìm" bằng lượt chết.
        // Lượt của người khác không bao giờ bị đóng ở đây (người gửi sau không được chiếm mã): họ nhận CLAIMED_BY_OTHER, lượt quá hạn
        // vẫn nằm ở "Cần xử lý" cho CSKH quyết. Chỉ lượt chưa thấy đơn; lượt đã thấy đơn (nguồn UNKNOWN) chờ CSKH nên không đóng.
        await tx.externalClaimAttempt.updateMany({
          where: { userId, code, result: 'UNMATCHED', resolvedAt: null, externalOrderId: null, createdAt: { lt: new Date(now.getTime() - UNMATCHED_RETRY_DAYS * DAY_MS) } },
          data: { resolvedAt: now, note: 'Quá hạn tìm lại, khách gửi lại nên mở lượt chờ mới' },
        });
        // createMany skipDuplicates: unique một phần theo mã (một lần chờ mỗi mã). Trùng thì ghi NOT_FOUND mà không làm hỏng transaction (25P02).
        const row = { userId, code, result: 'UNMATCHED', dayKey, externalOrderId, note };
        let res = await tx.externalClaimAttempt.createMany({ data: [row], skipDuplicates: true });
        let waiting: { userId: string } | null = null;
        if (res.count === 0) {
          waiting = await tx.externalClaimAttempt.findFirst({ where: { code, result: 'UNMATCHED', resolvedAt: null }, select: { userId: true } });
          // Lượt chờ vừa bị đóng (cron ghép được đơn) giữa createMany và findFirst: thử ghi lại đúng một lần.
          if (!waiting) {
            res = await tx.externalClaimAttempt.createMany({ data: [row], skipDuplicates: true });
            if (res.count === 0) waiting = await tx.externalClaimAttempt.findFirst({ where: { code, result: 'UNMATCHED', resolvedAt: null }, select: { userId: true } });
          }
        }
        if (res.count === 0 && waiting?.userId !== userId) {
          // Mã đang chờ của khách này (gửi lại) thì không ghi NOT_FOUND để không tính vào khoá 24h. Lượt chờ là của người khác (hoặc vẫn
          // không ghi được): lượt của khách này ghi NOT_FOUND và không được tìm tiếp; CSKH thấy qua `otherSubmitters` ở dòng chờ của người kia.
          await addAttempt('NOT_FOUND', { externalOrderId, note });
          waitingOther = true;
        }
      }
      if (waitingOther) return { kind: 'WAITING_OTHER' };
      return unknown ? { kind: 'UNKNOWN_SOURCE' } : { kind: 'SEARCHING' };
    }

    if (!order) throw new Error('persist: quyết định CLAIM nhưng không có đơn');
    const releaseAt = order.status === 'DELIVERED' && order.deliveredAt ? new Date(order.deliveredAt.getTime() + a.cfg.pendingDays * DAY_MS) : null;
    const claimOwnerId = a.guest ? a.guest.ownerId : userId;
    const data = {
      userId: claimOwnerId,
      ...(a.guest ? { orderPhone: a.guest.phone } : {}),
      kind: 'SCAN' as const,
      state: decision.state,
      ratePct: a.cfg.earnPct,
      multiplier: 1,
      points: decision.points,
      countsForTier: false,
      claimedCode: code,
      releaseAt,
      reviewReason: decision.reviewReason,
      voidReason: null,
      decidedById: null,
      dayKey,
    };
    let claimId: string | null = null;
    if (a.existingClaimId) {
      const res = await tx.externalPointsClaim.updateMany({
        where: { id: a.existingClaimId, state: 'VOIDED', claimedCode: null },
        data: { ...data, createdAt: now, creditedAt: null, pointsTxId: null },
      });
      if (res.count === 1) claimId = a.existingClaimId;
    } else {
      const rows = await tx.externalPointsClaim.createManyAndReturn({ data: [{ ...data, externalOrderId: order.id, createdAt: now }], skipDuplicates: true, select: { id: true } });
      claimId = rows[0]?.id ?? null;
    }
    if (!claimId) {
      await addAttempt('REJECTED_ALREADY_CLAIMED', { externalOrderId: order.id });
      return { kind: 'REJECT', code: 'ALREADY_CLAIMED' };
    }
    const phoneConfirmed = decision.phoneConfirmed === true;
    const fullPhoneConfirm = phoneConfirmed && decision.fullPhone === true;
    await recordClaimEvent(tx, {
      claimId,
      action: a.existingClaimId ? 'REOPEN_CLAIM' : 'CLAIM_CREATED',
      actorId: a.guest ? null : userId,
      fromState: a.existingClaimId ? 'VOIDED' : null,
      toState: decision.state,
      userIdBefore: a.existingClaimId ? (a.existingClaimOwnerId ?? null) : null,
      userIdAfter: claimOwnerId,
      // Sổ claim phải nói claim qua được bằng 4 số cuối SĐT người nhận: lúc cộng điểm đọc dòng này để không đưa claim về REVIEW vì SĐT lệch.
      note: claimCreatedNote(decision.reviewReason, phoneConfirmed, decision.trustNote, fullPhoneConfirm),
    });
    if (a.attemptId) {
      await tx.externalClaimAttempt.updateMany({
        where: { id: a.attemptId, resolvedAt: null },
        data: { result: 'MATCHED', resolvedAt: now, externalOrderId: order.id, note: 'Ghép tự động' },
      });
    } else {
      await addAttempt('MATCHED', { externalOrderId: order.id, note: phoneConfirmed ? PHONE_CONFIRMED_NOTE : null });
    }
    return {
      kind: 'CLAIM',
      created: {
        claimId,
        state: decision.state,
        points: decision.points,
        channel: order.channel,
        maskedCode: maskClaimCode(code),
        expectedCreditAt: releaseAt,
        cycleAt: now,
        ...(phoneConfirmed ? { phoneConfirmed: true as const } : {}),
        ...(waitsForGoodsOnly(data) ? { goodsPending: true as const } : {}),
        ...(heldForNotPositiveGoods(decision.reviewReason) ? { quietReview: true as const } : {}),
      },
    };
  }

  private toSubmitResponse(c: CreatedClaim, cfg: ClaimConfig): SubmitExternalClaimResponse {
    const review = c.state === 'REVIEW';
    return {
      status: review ? 'REVIEW' : 'CLAIMED',
      claimId: c.claimId,
      channel: c.channel,
      maskedCode: c.maskedCode,
      points: !review && c.points > 0 ? c.points : null,
      expectedCreditAt: c.expectedCreditAt?.toISOString() ?? null,
      ...(c.goodsPending ? { goodsPending: true as const } : {}),
      message: c.goodsPending
        ? GOODS_PENDING_MESSAGE
        : review
          ? `Tubu Tree đã nhận mã ${c.maskedCode}. Đơn này cần nhân viên kiểm tra trước khi tích điểm, bạn không cần làm gì thêm. Khi có kết quả, Tubu Tree sẽ báo bạn trong ứng dụng 🌿`
          : `Đã ghi nhận ${formatPoints(c.points)} Điểm Xanh chờ cộng. Điểm được cộng sau khi đơn giao thành công ${cfg.pendingDays} ngày.`,
    };
  }

  async notifyPending(userId: string, c: CreatedClaim): Promise<void> {
    if (c.state === 'REVIEW') return this.notifyReview(userId, c);
    if (c.state !== 'PENDING') return;
    try {
      await this.notifications.notify(userId, 'EXTERNAL_POINTS_PENDING', { points: formatPoints(c.points), code: c.maskedCode }, { dedupeKey: claimNoticeKey('ext-pending', c.claimId, c.cycleAt), card: { expectedDate: c.expectedCreditAt } });
    } catch (err) {
      this.logger.warn(`Gửi EXTERNAL_POINTS_PENDING lỗi claim=${c.claimId}: ${safeErrorText(err)}`);
    }
  }

  /**
   * TB-55: mã quét chuyển sang chờ nhân viên kiểm tra. Cờ notify.review_notice_enabled (mặc định TẮT, đọc lỗi = tắt) bật thì khách nhận một tin
   * xác nhận đã nhận mã; khoá ext-review:<claim>:<chu kỳ> nên gửi lại hay nhập lại 4 số cuối vẫn chỉ một tin. Lỗi gửi không làm hỏng lượt gửi mã.
   */
  private async notifyReview(userId: string, c: CreatedClaim): Promise<void> {
    if (c.quietReview) return;
    try {
      if ((await this.config.get<unknown>(REVIEW_NOTICE_FLAG, false)) !== true) return;
      await this.notifications.notify(userId, 'EXTERNAL_POINTS_REVIEW', { code: c.maskedCode }, { dedupeKey: claimNoticeKey('ext-review', c.claimId, c.cycleAt) });
    } catch (err) {
      this.logger.warn(`Gửi EXTERNAL_POINTS_REVIEW lỗi claim=${c.claimId}: ${safeErrorText(err)}`);
    }
  }

  /**
   * Cron 30 phút: thử ghép lại các lần gửi mã chưa thấy đơn, tối đa 50 mỗi lượt, trong 3 ngày. Hết 3 ngày không ghép được thì ngừng thử
   * và nằm ở "Cần xử lý" của admin (gắn tay hoặc từ chối).
   */
  async rematchUnmatched(now: Date = new Date()): Promise<{ matched: number; resolved: number }> {
    const cfg = await loadClaimConfig(this.config);
    if (!cfg.enabled) return { matched: 0, resolved: 0 };
    const attempts = await this.prisma.externalClaimAttempt.findMany({
      where: { result: 'UNMATCHED', resolvedAt: null, externalOrderId: null, createdAt: { gte: new Date(now.getTime() - UNMATCHED_RETRY_DAYS * DAY_MS) } },
      orderBy: { createdAt: 'asc' },
      take: REMATCH_BATCH,
      select: { id: true },
    });
    let matched = 0;
    let resolved = 0;
    for (const { id } of attempts) {
      try {
        const res = await this.rematchOne(id, cfg, now);
        if (res === 'MATCHED') matched++;
        if (res === 'MATCHED' || res === 'RESOLVED') resolved++;
      } catch (err) {
        this.logger.error(`rematch attempt=${id} lỗi: ${safeErrorText(err)}`);
      }
    }
    return { matched, resolved };
  }

  /**
   * Cron 30 phút: claim REVIEW vì đơn thiếu tiền hàng. Đơn vẫn thiếu thì hỏi lại Pancake (nạp lại cũng tính lại tiền hàng theo công thức hiện hành); đơn
   * đã có thì xét lại claim. Chỉ đổi claim, không ghi sổ điểm: điểm vẫn chỉ cộng qua `releaseClaim`. Sàn gửi 0 hoặc âm thì claim mang lý do riêng cho nhân
   * viên, ở mọi tuổi claim: quá hạn hỏi lại Pancake vẫn phải có người thấy.
   */
  async repriceGoodsPending(now: Date = new Date()): Promise<{ pending: number; review: number }> {
    const cfg = await loadClaimConfig(this.config);
    if (!cfg.enabled) return { pending: 0, review: 0 };
    const waiting: Prisma.ExternalPointsClaimWhereInput = { kind: 'SCAN', state: 'REVIEW', decidedById: null, OR: [GOODS_PENDING_REVIEW_REASON, GOODS_NOT_POSITIVE_REVIEW_REASON].map((r) => ({ reviewReason: { contains: r } })) };
    const missing = await this.prisma.externalPointsClaim.findMany({
      where: { ...waiting, createdAt: { gte: new Date(now.getTime() - GOODS_REFETCH_DAYS * DAY_MS) }, externalOrder: { goodsValue: null } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { claimedCode: true, externalOrder: { select: { trackingCode: true } } },
    });
    for (const m of rotateBatch(missing, GOODS_REFETCH_BATCH, Math.floor(now.getTime() / REPRICE_EVERY_MS))) {
      const code = m.claimedCode ?? normalizeTrackingCode(m.externalOrder.trackingCode);
      if (code) await this.lookup.lookupAndIngest(code, now);
    }
    const unpriced = await this.prisma.externalPointsClaim.findMany({
      where: {
        kind: 'SCAN',
        state: { in: ['REVIEW', 'HELD_NO_MEMBER'] },
        // SQL bỏ qua dòng có lý do null khi chỉ dùng NOT ... contains.
        OR: [{ reviewReason: null }, { NOT: { reviewReason: { contains: GOODS_NOT_POSITIVE_REVIEW_REASON } } }],
        externalOrder: { goodsValue: null, status: { notIn: ['CANCELLED', 'RETURNED', 'DELETED'] } },
      },
      select: { id: true, externalOrder: { select: { lastPayload: true } } },
    });
    for (const c of unpriced) {
      if (!goodsNotPositive(c.externalOrder.lastPayload)) continue;
      try {
        await flagNotPositiveGoods(this.prisma, c.id);
      } catch (err) {
        this.logger.error(`flagNotPositiveGoods claim=${c.id} lỗi: ${safeErrorText(err)}`);
      }
    }
    const ready = await this.prisma.externalPointsClaim.findMany({
      where: { ...waiting, externalOrder: { goodsValue: { not: null }, status: { notIn: ['CANCELLED', 'RETURNED', 'DELETED'] } } },
      orderBy: { createdAt: 'asc' },
      take: REPRICE_BATCH,
      select: { id: true },
    });
    let pending = 0;
    let review = 0;
    for (const { id } of ready) {
      try {
        const out = await repriceClaim(this.prisma, id, cfg, {
          guestOwnerId: (tx, phone) => this.guestOwnerId(tx, phone),
          guestPhoneIsStaff: (tx, phone) => this.guestPhoneIsStaff(tx, phone),
        });
        if (!out) continue;
        if (out.created.state === 'REVIEW') {
          review++;
          continue;
        }
        pending++;
        // Đã tới hạn thì lượt cộng ngay sau đây gửi tin "đã cộng": không gửi thêm tin "chờ cộng". Khách chưa đăng nhập không có tin "đã cộng" nên vẫn báo.
        if (out.userId && out.created.expectedCreditAt && out.created.expectedCreditAt <= now) continue;
        if (out.userId) await this.notifyPending(out.userId, out.created);
        else if (out.guestPhone) await this.notifyGuestClaim(out.guestPhone, null, out.created);
      } catch (err) {
        this.logger.error(`reprice claim=${id} lỗi: ${safeErrorText(err)}`);
      }
    }
    return { pending, review };
  }

  private async rematchOne(attemptId: string, cfg: ClaimConfig, now: Date): Promise<'NONE' | 'MATCHED' | 'RESOLVED'> {
    const out = await this.prisma.$transaction(async (tx) => {
      const attempt = await tx.externalClaimAttempt.findUnique({ where: { id: attemptId } });
      if (!attempt || attempt.resolvedAt || attempt.result !== 'UNMATCHED' || attempt.externalOrderId) return null;
      // r49: lượt chờ của khách vãng lai (id giả `guest:<SĐT>`): cùng thứ tự khoá như lúc gửi (SĐT trước, khách sau).
      const guestPhone = attempt.userId.startsWith(GUEST_SUBJECT_PREFIX) ? attempt.userId.slice(GUEST_SUBJECT_PREFIX.length) : null;
      if (guestPhone) await lockScanPhone(tx, guestPhone, (t, p) => this.guestOwnerId(t, p));
      await lockScanMember(tx, attempt.userId);
      const again = await tx.externalClaimAttempt.findUnique({ where: { id: attemptId }, select: { resolvedAt: true } });
      if (again?.resolvedAt) return null;
      if (!(await findExternalOrderByCode(tx, attempt.code))) return null;
      const guest = guestPhone ? { phone: guestPhone, ownerId: await this.guestOwnerId(tx, guestPhone) } : undefined;
      const user = guest ? guestUserRow(guest.phone, await this.guestPhoneIsStaff(tx, guest.phone)) : await tx.user.findUnique({ where: { id: attempt.userId }, select: USER_SELECT });
      const g = await this.gatherFacts(tx, user, attempt.code, cfg, now, { skipAttemptLimits: true, ...(guest ? { guest } : {}) });
      const decision = evaluateClaimRules(g.facts);
      if ((decision.kind === 'CLAIM' || decision.kind === 'CONTEST') && g.facts.userIsStaff && g.order) {
        // Nhân viên quét thử một mã chưa có đơn, nay đã ghép được: đóng lượt chờ, không tạo claim (không chiếm mã của khách thật).
        await tx.externalClaimAttempt.updateMany({
          where: { id: attemptId, resolvedAt: null },
          data: { result: STAFF_TEST_RESULT, resolvedAt: now, externalOrderId: g.order.id, note: 'Nhân viên quét thử, không tạo yêu cầu' },
        });
        return { persisted: { kind: 'STAFF_TEST', channel: g.order.channel } as Persisted, userId: attempt.userId, code: attempt.code, ownClaim: false, guest: undefined };
      }
      const persisted = await this.persist(tx, {
        userId: attempt.userId,
        code: attempt.code,
        cfg,
        now,
        decision,
        order: g.order,
        existingClaimId: g.existingClaimId,
        existingClaimOwnerId: g.existingClaimOwnerId,
        attemptId,
        ...(guest ? { guest } : {}),
      });
      if (persisted.kind === 'REJECT') {
        await tx.externalClaimAttempt.updateMany({
          where: { id: attemptId, resolvedAt: null },
          data: { result: `REJECTED_${persisted.code}`, resolvedAt: now, externalOrderId: g.order?.id ?? null, note: 'Ghép tự động nhưng không đủ điều kiện' },
        });
      }
      return { persisted, userId: attempt.userId, code: attempt.code, ownClaim: g.facts.claim?.own === true, guest };
    });
    if (!out) return 'NONE';
    if (out.persisted.kind === 'CLAIM') {
      if (out.guest) await this.notifyGuestClaim(out.guest.phone, out.guest.ownerId, out.persisted.created);
      else await this.notifyPending(out.userId, out.persisted.created);
      return 'MATCHED';
    }
    if (out.persisted.kind === 'STAFF_TEST') return 'RESOLVED';
    if (out.persisted.kind === 'OWN' || (out.persisted.kind === 'REJECT' && out.persisted.code === 'ALREADY_CLAIMED' && out.ownClaim)) return 'RESOLVED';
    // Khách vãng lai không có tài khoản để nhận tin "không tìm thấy" trong app: lượt chờ chỉ được đóng.
    if (out.persisted.kind === 'REJECT' && out.guest) return 'RESOLVED';
    if (out.persisted.kind === 'REJECT') {
      const detail = REJECT_HTTP[out.persisted.code].message.replace(/\.$/, '');
      await this.notifications
        .notify(out.userId, 'EXTERNAL_POINTS_CLAIM_NOT_FOUND', { code: maskClaimCode(out.code), detail }, { dedupeKey: `ext-nf:${attemptId}` })
        .catch((e: unknown) => this.logger.warn(`Gửi CLAIM_NOT_FOUND lỗi attempt=${attemptId}: ${safeErrorText(e)}`));
      return 'RESOLVED';
    }
    return 'NONE';
  }
}
