import type { ExternalClaimRejectCode } from '@tubutree/shared-types';
import type { ClaimConfig } from './external-claim.config';
import { claimPoints } from './external-points-rate';
import type { OrderPhoneMatch } from './order-phone-match';

const DAY_MS = 864e5;
export const NOT_FOUND_LOCK_THRESHOLD = 5;
/** Đơn chưa có tiền hàng để tính điểm. Lý do tạm: `evaluateReprice` gỡ nó khi đơn có tiền hàng. */
export const GOODS_PENDING_REVIEW_REASON = 'Chưa tính được tiền hàng của đơn';
/** Sàn đã gửi số nhưng không dương: không còn là "đang chờ sàn". Không chứa `GOODS_PENDING_REVIEW_REASON`, để lọc và phễu tách được hai nhóm. */
export const GOODS_NOT_POSITIVE_REVIEW_REASON = 'Sàn gửi tiền hàng bằng 0 hoặc âm, cần nhân viên kiểm';
export const GOODS_RECOVERED_REVIEW_REASON = 'Tiền hàng từng bằng 0 hoặc âm, nay sàn gửi số mới, cần nhân viên duyệt';
export const REOPENED_REVIEW_REASON = 'Mã được nhân viên mở lại, cần người khác duyệt';
export const STAFF_MEMBER_REVIEW_REASON = 'Thành viên là nhân viên Tubu Tree, cần người khác duyệt';
export const PARTIAL_RETURN_REVIEW_REASON = 'Đơn đã hoàn một phần trên sàn, cần nhân viên kiểm';
export const ABOVE_LIMIT_REVIEW_REASON = 'Giá trị đơn vượt ngưỡng tự duyệt';
export const ZERO_POINTS_REVIEW_REASON = 'Giá trị đơn quá nhỏ, quy ra 0 điểm';
export const MONTHLY_CAP_REVIEW_REASON = 'Tính lại điểm thì vượt trần điểm tháng của khách, cần nhân viên kiểm';
/** Đơn sàn không có SĐT (đầy đủ hay che đủ số) để đối chiếu tự động: người kiểm xem đơn trước khi cộng. */
export const NO_PHONE_REVIEW_REASON = 'Đơn sàn không có thông tin SĐT để đối chiếu tự động';
export const PHONE_MISMATCH_REVIEW_REASON = 'SĐT trên đơn sàn không khớp SĐT thành viên';
/** Thành viên chỉ có SĐT liên hệ tự gõ trên Web (`phoneVerifiedAt = null`): luôn có người đối chiếu trước khi cộng (W45). */
export const WEB_UNVERIFIED_PHONE_REVIEW_REASON = 'SĐT đăng ký trên Web chưa xác thực Zalo — chờ CSKH đối chiếu';
const OWN_REPORTABLE = ['PENDING', 'REVIEW', 'HELD_NO_MEMBER', 'CREDITED'];

/** W46: số lần nhập sai 4 số cuối SĐT nhận hàng cho một đơn trong 24 giờ; tới mức này thì khoá xác nhận đơn đó 24 giờ. */
export const PHONE_CONFIRM_MAX_WRONG = 3;
/** Ghi ở sổ claim (và lý do REVIEW khi SĐT chưa xác minh) khi claim được tạo nhờ khách nhập đúng 4 số cuối SĐT người nhận. */
export const PHONE_CONFIRMED_NOTE = 'Xác nhận qua 4 số cuối SĐT nhận hàng';
/**
 * W66 (PO A4): đơn sàn che SĐT tới mức chỉ còn so được ≤ 2 số cuối thì nhập đúng 4 số chỉ chứng minh 2 số (trùng ngẫu nhiên 1/100): claim
 * vào REVIEW thay vì PENDING. Lý do không thuộc nhóm "chỉ vì SĐT" nên khách không tự thử lại để đi PENDING (`phoneRetryableReason` = false).
 */
export const PHONE_CONFIRM_WEAK_DIGITS = 2;
/** Đoạn chung của hai lý do "xác nhận yếu" (4 số cuối W66, 10 số R52): lọc và phễu tìm theo đoạn này nên khớp cả dòng cũ lẫn mới. */
export const PHONE_CONFIRM_WEAK_MARK = 'đơn sàn chỉ hiện 2 số cuối để đối chiếu — chờ CSKH kiểm';
export const PHONE_CONFIRM_WEAK_REVIEW_REASON = `Khách nhập đúng 4 số cuối nhưng ${PHONE_CONFIRM_WEAK_MARK}`;
/**
 * R61 E1 (PO chốt hướng a): gợi ý che lộ đúng các số được so, nên nhập đủ 10 số với đơn chỉ cho so ≤ 2 số không chứng minh gì hơn 4 số cuối:
 * vẫn REVIEW như W66, không tự cộng.
 */
export const PHONE_CONFIRM_WEAK_FULL_REVIEW_REASON = `Khách nhập đủ 10 số nhưng ${PHONE_CONFIRM_WEAK_MARK}`;
/**
 * R68 (chủ chốt 13/12, r61-review I): SĐT khách (tài khoản hay vãng lai tự gõ) tự khớp đơn chỉ hiện ≤ 2 số cuối (Shopee) là trùng 1/100, chủ
 * SĐT nào có mã cũng tích được: claim vào REVIEW thay vì PENDING. Mang `PHONE_CONFIRM_WEAK_MARK` nên vào lọc và huy hiệu "Xác nhận yếu".
 */
export const PHONE_MATCH_WEAK_REVIEW_REASON = `SĐT khớp tự động nhưng ${PHONE_CONFIRM_WEAK_MARK}`;
/** `verifiedDigits` (số chữ số trong 4 số cuối thật sự được so với đơn, `recipientLast4VerifiedDigits`) quá ít để tin: cần người kiểm. */
export const isWeakPhoneConfirm = (verifiedDigits: number): boolean => !Number.isFinite(verifiedDigits) || verifiedDigits <= PHONE_CONFIRM_WEAK_DIGITS;
/**
 * R52 (chủ chốt 12/12): khách nhập ĐỦ 10 số SĐT người nhận (thay cho 4 số cuối) sau khi thấy gợi ý đã che. Nhập sai tới lần thứ
 * PHONE_CONFIRM_MAX_WRONG thì không khoá trắng nữa mà tạo claim chờ CSKH kiểm với lý do này.
 */
export const PHONE_CONFIRM_FAILED_REVIEW_REASON = 'Khách nhập sai SĐT người nhận 3 lần — chờ CSKH kiểm';
/**
 * R52: đơn sàn chỉ hiện ≤ 2 số cuối SĐT (Shopee), hoặc claim đang chờ vì người trước nhập sai SĐT 3 lần, mà có người thứ hai cũng qua được bước
 * đối chiếu SĐT: không báo "đã có người tích", đưa claim vào hàng CSKH để chọn người đúng (nút chuyển điểm).
 */
export const CONTEST_REVIEW_REASON = 'Có người khác cũng nhận đơn này — CSKH chọn người nhận đúng';
/** R52: đơn sàn hiện tối đa ngần này số SĐT (Shopee: 2 số cuối) thì người thứ hai qua được bước SĐT đưa claim vào hàng CSKH. */
export const PHONE_CONTEST_MAX_DIGITS = 2;
/** Kết quả lần thử của người nhận đơn thứ hai (R52): mở tới khi CSKH chuyển điểm hoặc bỏ qua. */
export const CONTESTED_RESULT = 'CONTESTED';
/** Kết quả lượt gửi mã (`external_claim_attempts.result`) của luồng xác nhận 4 số cuối. */
export const PHONE_CONFIRM_RESULTS = {
  /** Lượt đầu, chưa nhập 4 số: tính vào khoá 24h như PHONE_MISMATCH cũ, đổi thành CONFIRMED khi khách xác nhận đúng sau đó. */
  required: 'REJECTED_PHONE_CONFIRM_REQUIRED',
  /** Nhập sai: tính vào khoá 24h của khách và vào khoá 3 lần của đơn. */
  wrong: 'REJECTED_PHONE_CONFIRM_WRONG',
  /** Lượt bị chặn vì đơn đang khoá xác nhận: chỉ tính vào trần lần thử/ngày. */
  locked: 'REJECTED_PHONE_CONFIRM_LOCKED',
  /** Lượt REQUIRED cũ của đơn đã được chính khách đó xác nhận đúng: không còn tính vào khoá. */
  confirmed: 'PHONE_CONFIRMED',
} as const;

export interface ClaimOrderFacts {
  source: 'MARKETPLACE' | 'CHAT' | 'UNKNOWN';
  status: 'OPEN' | 'DELIVERED' | 'RETURNING' | 'RETURNED' | 'CANCELLED' | 'PARTIAL_RETURN' | 'DELETED';
  /** `inserted_at` của Pancake, rơi về lần đầu thấy đơn khi payload không có. */
  insertedAt: Date;
  goodsValue: number | null;
  /** Sàn đã gửi tiền hàng bằng 0 hoặc âm (`goodsNotPositive`), nên `goodsValue` trống không phải vì chưa có số. */
  goodsNotPositive?: boolean;
  /** SĐT trên đơn (đầy đủ hoặc đã che, order-phone-match.ts) so với SĐT Zalo của khách gửi mã. */
  phoneMatch: OrderPhoneMatch;
  /** Số chữ số SĐT đơn nhìn thấy khi so (11 = số đầy đủ). Vắng khi nhân viên đã gắn tay thay cho phép so. */
  phoneVisibleDigits?: number;
}

/** Mọi dữ kiện luật cần, đọc xong trong transaction đã giữ khoá advisory của khách. Hàm luật thuần nên thứ tự được kiểm bằng unit test. */
export interface ClaimFacts {
  now: Date;
  cfg: ClaimConfig;
  /** Khách thật, có SĐT (đã xác minh qua Zalo hoặc SĐT liên hệ tự gõ trên Web), không bị khoá. */
  userOk: boolean;
  /** SĐT đã xác minh qua Zalo (`phoneVerifiedAt`). false = SĐT liên hệ tự gõ trên Web. */
  phoneVerified: boolean;
  /** Có ít nhất một đơn mua trong app đã giao (chỉ cần khi SĐT chưa xác minh). */
  deliveredAppOrder: boolean;
  /** Thành viên là nhân viên hoặc admin: tự tích điểm cho mình thì luôn phải có người khác duyệt. */
  userIsStaff: boolean;
  lockedUntil: Date | null;
  attemptsToday: number;
  isAppOrder: boolean;
  order: ClaimOrderFacts | null;
  /**
   * Claim đã có trên đơn này. `reopenable` = admin đã "Huỷ và mở lại mã" nên nhận lại được. `own` = claim của chính khách đang gửi.
   * `adoptable` = claim khách gửi lúc chưa đăng nhập, chưa có chủ, mang đúng SĐT của tài khoản đang gửi; khi có thì `claimsToday` và
   * `monthPoints` không tính chính claim này. `approved` = nhân viên đã duyệt.
   */
  claim: { id: string; reopenable: boolean; own: boolean; state: string; contestable?: boolean; adoptable?: { points: number; approved: boolean } | null } | null;
  /** Đơn KHÁC (cùng mã vận đơn hoặc mã đơn sàn) đã có claim còn hiệu lực: một mã chỉ tích một lần dù Pancake tách thành nhiều dòng. */
  codeTaken: boolean;
  claimsToday: number;
  /** Tổng điểm các claim còn hiệu lực tạo trong tháng VN này của khách. */
  monthPoints: number;
  /**
   * W46: chỉ có ở lượt khách tự gửi mã. Vắng (cron ghép lại, nhân viên gắn tay) thì SĐT lệch vẫn là PHONE_MISMATCH như W42.
   * `last4` null = khách chưa nhập; `matches` = 4 số khớp SĐT người nhận trên đơn; `wrongTimes` = các lần nhập sai cho đơn này (48 giờ gần nhất).
   * `verifiedDigits` (W66): số chữ số trong 4 số cuối thật sự được so với đơn (`recipientLast4VerifiedDigits`); ≤ 2 thì nhập đúng vẫn vào REVIEW.
   * Bắt buộc: thiếu thì tsc báo. Giá trị hỏng lúc chạy (thiếu, NaN) tính là bằng chứng yếu, không mặc định là so đủ 4 số.
   */
  phoneConfirm?: { last4: string | null; matches: boolean; wrongTimes: readonly Date[]; verifiedDigits: number; full?: boolean };
}

export type ClaimDecision =
  /** `record`: ghi lần thử dù mã thuộc nhóm thường không ghi (UNRECORDED), để từ chối nằm sau bước tra đơn vẫn tính vào trần lần thử/ngày. */
  /**
   * `attemptResult`: kết quả ghi vào lần thử khi khác `REJECTED_<code>` (lần sai thứ 3 trả PHONE_CONFIRM_LOCKED nhưng vẫn là một lần sai).
   * `remainingAttempts`: lần nhập sai 4 số cuối còn được (chỉ PHONE_CONFIRM_*).
   */
  | { kind: 'REJECT'; code: ExternalClaimRejectCode; record?: true; attemptResult?: string; remainingAttempts?: number }
  | { kind: 'UNMATCHED' }
  | { kind: 'UNKNOWN_SOURCE' }
  | { kind: 'OWN_CLAIM'; claimId: string; state: string }
  /** Khách đã đăng nhập gửi lại mã mình quét lúc chưa đăng nhập: gắn claim đó vào tài khoản. `recheck`: về REVIEW, bỏ lượt duyệt cũ. */
  | { kind: 'ADOPT_CLAIM'; claimId: string; recheck: boolean }
  /** R52: người thứ hai qua được bước SĐT cho đơn chỉ đối chiếu được ≤ 2 số (hoặc claim cũ đang chờ vì sai SĐT): claim cũ vào hàng CSKH. */
  | { kind: 'CONTEST'; claimId: string }
  /**
   * `phoneConfirmed`: SĐT tài khoản khác SĐT trên đơn, khách đã nhập đúng 4 số cuối SĐT người nhận (W46). `trustNote` (W59): SĐT web chưa xác minh
   * khớp đơn tới mức nào, ghi vào sổ claim khi claim đi PENDING (không còn nằm ở lý do REVIEW).
   */
  | { kind: 'CLAIM'; state: 'PENDING' | 'REVIEW'; reviewReason: string | null; points: number; phoneConfirmed?: true; trustNote?: string; fullPhone?: true };

/**
 * Khoá 24h sau 5 lần gửi mã không tìm thấy. Khoá tính từ lần thứ 5 (lần mới nhất trong chuỗi): lúc đó ba lần gần nhất cộng với lần
 * này đã đủ 5 trong cửa sổ 24h. Khi đang khoá thì không ghi thêm lần thử, nên lần mới nhất đứng yên và khoá tự hết sau đúng 24h.
 */
export function lockedUntil(notFoundTimes: readonly Date[], now: Date, threshold: number = NOT_FOUND_LOCK_THRESHOLD): Date | null {
  if (notFoundTimes.length < threshold) return null;
  const sorted = [...notFoundTimes].sort((a, b) => b.getTime() - a.getTime());
  const newest = sorted[0]!.getTime();
  const inWindow = sorted.filter((t) => newest - t.getTime() < DAY_MS).length;
  if (inWindow < threshold) return null;
  const until = new Date(newest + DAY_MS);
  return until.getTime() > now.getTime() ? until : null;
}

/**
 * Thứ tự luật của một lần gửi mã (extpoints-plan, bước 2): cờ và loại khách, khoá 24h, lần thử trong ngày, mã trùng đơn trong
 * app, có đơn không (UNMATCHED), loại đơn (chat từ chối, lạ vào hàng admin), SĐT trên đơn lệch SĐT khách (W42), mốc external_since
 * và tuổi đơn, trạng thái đơn, mã đã được tích, trần claim/ngày, trần điểm/tháng, cuối cùng REVIEW hay PENDING. Luật đứng trước thắng.
 *
 * PHONE_MISMATCH đứng ngay sau loại đơn: người cầm mã của người khác không dò được đơn đó đã huỷ, đã tích hay quá hạn. Claim của chính
 * khách (gửi lại mã đã có) không bị chặn ở đây để khách vẫn xem được trạng thái claim cũ dù đã đổi SĐT.
 *
 * SĐT liên hệ tự gõ trên Web, chưa xác minh qua Zalo (W45): chỉ đi tiếp khi SĐT trên đơn khớp SĐT đó (hoặc khách nhập đúng 4 số cuối), hoặc
 * khách đã có đơn mua trong app giao thành công. Từ W59 khớp SĐT thì PENDING như SĐT Zalo; chỉ lối "đã có đơn app giao" (đơn không có SĐT để so)
 * vào REVIEW. Không thoả thì NOT_ELIGIBLE_USER, có ghi lần thử (đã tra đơn nên phải tính vào trần).
 */
/**
 * SĐT tự gõ trên Web do chính khách chọn, nên MATCH với đơn che còn 2 số cuối chỉ là trùng 1/100: nói rõ đã khớp bao nhiêu số để CSKH không
 * coi đó là bằng chứng chủ đơn.
 */
function unverifiedMatchNote(order: ClaimOrderFacts, phoneConfirmed: boolean): string | null {
  if (phoneConfirmed) return PHONE_CONFIRMED_NOTE;
  if (order.phoneMatch !== 'MATCH' || order.phoneVisibleDigits === undefined) return null;
  return order.phoneVisibleDigits > 10 ? 'SĐT tự nhập khớp số đầy đủ trên đơn sàn' : `SĐT tự nhập chỉ khớp ${order.phoneVisibleDigits}/10 chữ số nhìn thấy trên đơn sàn`;
}

/**
 * W46 (PO A1): SĐT tài khoản lệch SĐT trên đơn thì khách xác nhận bằng 4 số cuối SĐT người nhận thay vì bị chặn hẳn. Trả quyết định từ chối,
 * hoặc null khi khách đã xác nhận đúng (đi tiếp các luật sau như đơn khớp SĐT). Đơn đang khoá (đủ 3 lần sai trong 24 giờ) thì chặn trước
 * mọi thứ, kể cả lần nhập đúng.
 */
function phoneConfirmStep(pc: Omit<NonNullable<ClaimFacts['phoneConfirm']>, 'verifiedDigits'>, now: Date): ClaimDecision | 'FAILED' | null {
  const locked = { kind: 'REJECT' as const, code: 'PHONE_CONFIRM_LOCKED' as const, remainingAttempts: 0 };
  if (lockedUntil(pc.wrongTimes, now, PHONE_CONFIRM_MAX_WRONG)) return { ...locked, attemptResult: PHONE_CONFIRM_RESULTS.locked };
  if (pc.last4 === null) return { kind: 'REJECT', code: 'PHONE_CONFIRM_REQUIRED', attemptResult: PHONE_CONFIRM_RESULTS.required };
  if (pc.matches) return null;
  const used = pc.wrongTimes.filter((t) => now.getTime() - t.getTime() < DAY_MS).length + 1;
  const remainingAttempts = Math.max(0, PHONE_CONFIRM_MAX_WRONG - used);
  // R52: lần sai cuối của lượt nhập đủ 10 số không khoá trắng: claim vào hàng CSKH kiểm (người thật hay nhớ nhầm số người nhà).
  if (remainingAttempts === 0) return pc.full ? 'FAILED' : { ...locked, attemptResult: PHONE_CONFIRM_RESULTS.wrong };
  return { kind: 'REJECT', code: 'PHONE_CONFIRM_WRONG', attemptResult: PHONE_CONFIRM_RESULTS.wrong, remainingAttempts };
}

export function evaluateClaimRules(f: ClaimFacts): ClaimDecision {
  const reject = (code: ExternalClaimRejectCode): ClaimDecision => ({ kind: 'REJECT', code });
  if (!f.cfg.enabled) return reject('DISABLED');
  if (!f.userOk) return reject('NOT_ELIGIBLE_USER');
  if (f.lockedUntil && f.lockedUntil.getTime() > f.now.getTime()) return reject('LOCKED');
  if (f.attemptsToday >= f.cfg.dailyAttempts) return reject('DAILY_ATTEMPTS');
  if (f.isAppOrder) return reject('APP_ORDER');
  const order = f.order;
  if (!order) return { kind: 'UNMATCHED' };
  if (order.source === 'CHAT') return reject('CHAT_ORDER');
  if (order.source === 'UNKNOWN') return { kind: 'UNKNOWN_SOURCE' };
  let phoneConfirmed = false;
  let weakPhoneConfirm = false;
  let phoneFailed = false;
  if (order.phoneMatch === 'MISMATCH' && !f.claim?.own) {
    if (!f.phoneConfirm) return reject('PHONE_MISMATCH');
    const step = phoneConfirmStep(f.phoneConfirm, f.now);
    if (step === 'FAILED') phoneFailed = true;
    else if (step) return step;
    else {
      phoneConfirmed = true;
      // W66 + R61 E1: đơn chỉ cho so ≤ 2 số thì cả lượt 4 số cuối lẫn lượt đủ 10 số đều REVIEW: gợi ý che đã lộ đúng các số đó.
      weakPhoneConfirm = isWeakPhoneConfirm(f.phoneConfirm.verifiedDigits);
    }
  }
  const phoneOk = order.phoneMatch === 'MATCH' || phoneConfirmed;
  if (!f.phoneVerified && !phoneOk && !phoneFailed && !f.deliveredAppOrder && !f.claim?.own) return { kind: 'REJECT', code: 'NOT_ELIGIBLE_USER', record: true };

  if (f.cfg.externalSince && order.insertedAt.getTime() < f.cfg.externalSince.getTime()) return reject('BEFORE_SINCE');
  if (f.now.getTime() - order.insertedAt.getTime() > f.cfg.maxAgeDays * DAY_MS) return reject('TOO_OLD');
  if (order.status === 'CANCELLED' || order.status === 'RETURNED' || order.status === 'DELETED') return reject('CLOSED');
  if (f.claim && !f.claim.reopenable) {
    // Gửi lại mã của chính mình chỉ trả trạng thái hiện có, không tính là lần thử. Claim đã đóng (huỷ, đảo) thì vẫn là "đã tích".
    if (f.claim.own && OWN_REPORTABLE.includes(f.claim.state)) return { kind: 'OWN_CLAIM', claimId: f.claim.id, state: f.claim.state };
    // Cùng bằng chứng (SĐT khớp đơn) và cùng hai trần như lượt gửi mới của tài khoản này: quét lúc chưa đăng nhập không phải lối nhận thêm điểm.
    if (f.claim.adoptable && !f.claim.contestable && order.phoneMatch === 'MATCH') {
      if (f.claimsToday >= f.cfg.dailyMax) return reject('DAILY_MAX');
      if (f.monthPoints + f.claim.adoptable.points > f.cfg.monthlyPointsCap) return reject('MONTHLY_CAP');
      // Claim đã duyệt được cộng mà không so lại SĐT; SĐT tự gõ chưa xác minh thì nhân viên phải thấy tài khoản nhận trước khi cộng.
      return { kind: 'ADOPT_CLAIM', claimId: f.claim.id, recheck: f.claim.adoptable.approved && !f.phoneVerified };
    }
    if (f.claim.contestable && phoneOk) return { kind: 'CONTEST', claimId: f.claim.id };
    if (phoneFailed) return { kind: 'REJECT', code: 'PHONE_CONFIRM_LOCKED', attemptResult: PHONE_CONFIRM_RESULTS.wrong, remainingAttempts: 0 };
    return reject('ALREADY_CLAIMED');
  }
  if (phoneFailed && f.codeTaken) return { kind: 'REJECT', code: 'PHONE_CONFIRM_LOCKED', attemptResult: PHONE_CONFIRM_RESULTS.wrong, remainingAttempts: 0 };
  if (f.codeTaken) return reject('ALREADY_CLAIMED');
  if (f.claimsToday >= f.cfg.dailyMax) return reject('DAILY_MAX');

  const points = claimPoints(order.goodsValue, f.cfg.earnPct);
  if (points !== null && points === 0) return reject('ZERO_POINTS');
  if (points !== null && f.monthPoints + points > f.cfg.monthlyPointsCap) return reject('MONTHLY_CAP');

  let reviewReason: string | null = null;
  if (f.claim?.reopenable) reviewReason = REOPENED_REVIEW_REASON;
  else if (f.userIsStaff) reviewReason = STAFF_MEMBER_REVIEW_REASON;
  else if (order.status === 'PARTIAL_RETURN') reviewReason = PARTIAL_RETURN_REVIEW_REASON;
  else if ((order.goodsValue ?? 0) > f.cfg.reviewAboveVnd) reviewReason = ABOVE_LIMIT_REVIEW_REASON;
  else if (order.phoneMatch === 'NO_DATA') reviewReason = NO_PHONE_REVIEW_REASON;
  // Ghi cạnh lý do cần người duyệt đã biết, để khách không được hứa "tự cộng khi có tiền hàng" rồi vẫn phải chờ nhân viên.
  if (points === null) reviewReason = [reviewReason, order.goodsNotPositive ? GOODS_NOT_POSITIVE_REVIEW_REASON : GOODS_PENDING_REVIEW_REASON].filter(Boolean).join('; ');
  // Chỉ claim của chính khách (mã được mở lại) qua được tới đây khi SĐT lệch: người duyệt phải thấy lý do lệch, vì duyệt xong thì lúc
  // cộng không kiểm lại SĐT.
  // Khách đã xác nhận 4 số cuối SĐT người nhận (W46) thì SĐT lệch không còn là lý do chờ duyệt: claim vào PENDING như đơn khớp SĐT.
  if (phoneFailed) reviewReason = [PHONE_CONFIRM_FAILED_REVIEW_REASON, reviewReason].filter(Boolean).join('; ');
  else if (order.phoneMatch === 'MISMATCH' && !phoneConfirmed) reviewReason = [PHONE_MISMATCH_REVIEW_REASON, reviewReason].filter(Boolean).join('; ');
  // W66 (PO A4): khách nhập đúng 4 số nhưng đơn chỉ cho so 2 số cuối: bằng chứng yếu (1/100), người kiểm xem trước khi cộng.
  if (weakPhoneConfirm) {
    reviewReason = [f.phoneConfirm?.full ? PHONE_CONFIRM_WEAK_FULL_REVIEW_REASON : PHONE_CONFIRM_WEAK_REVIEW_REASON, reviewReason].filter(Boolean).join('; ');
  }
  if (!phoneConfirmed && order.phoneMatch === 'MATCH' && order.phoneVisibleDigits !== undefined && order.phoneVisibleDigits <= PHONE_CONFIRM_WEAK_DIGITS) {
    reviewReason = [PHONE_MATCH_WEAK_REVIEW_REASON, reviewReason].filter(Boolean).join('; ');
  }
  // W59 (PO 28/11): SĐT tự gõ trên Web mà khớp SĐT trên đơn (hoặc khách nhập đúng 4 số cuối) đi PENDING như SĐT Zalo; claim REVIEW "chờ CSKH"
  // chỉ còn khi đơn không có SĐT để so (khách đi tiếp nhờ đã có đơn app giao). Mức khớp vẫn ghi vào sổ claim (`trustNote`) cho CSKH tra lại.
  if (!f.phoneVerified && !phoneOk && !phoneFailed) reviewReason = [WEB_UNVERIFIED_PHONE_REVIEW_REASON, reviewReason].filter(Boolean).join('; ');
  const trustNote = !f.phoneVerified && phoneOk ? unverifiedMatchNote(order, phoneConfirmed) : null;
  return {
    kind: 'CLAIM',
    state: reviewReason ? 'REVIEW' : 'PENDING',
    reviewReason,
    points: points ?? 0,
    ...(phoneConfirmed ? { phoneConfirmed: true as const } : {}),
    ...(phoneConfirmed && f.phoneConfirm?.full ? { fullPhone: true as const } : {}),
    ...(trustNote && trustNote !== PHONE_CONFIRMED_NOTE ? { trustNote } : {}),
  };
}

export const ADOPTED_UNVERIFIED_REVIEW_REASON = 'Yêu cầu đã duyệt lúc khách chưa đăng nhập, nay về tài khoản có SĐT chưa xác minh, cần duyệt lại';

const reasonParts = (reason: string | null): string[] => (reason ?? '').split('; ').map((p) => p.trim()).filter(Boolean);

/** Claim REVIEW chỉ còn chờ tiền hàng của đơn: hệ thống tự gỡ (`evaluateReprice`), khách không phải chờ nhân viên. */
export function waitsForGoodsOnly(c: { state: string; reviewReason: string | null; decidedById: string | null }): boolean {
  const parts = reasonParts(c.reviewReason);
  return c.state === 'REVIEW' && c.decidedById === null && parts.length > 0 && parts.every((p) => p === GOODS_PENDING_REVIEW_REASON);
}

/** Claim chờ người kiểm vì sàn gửi tiền hàng bằng 0 hoặc âm: chưa có gì chắc để báo khách, nên không gửi tin "đang kiểm tra". */
export const heldForNotPositiveGoods = (reviewReason: string | null): boolean => reasonParts(reviewReason).includes(GOODS_NOT_POSITIVE_REVIEW_REASON);

/** Lý do chờ duyệt sau khi sàn gửi 0 hoặc âm: giữ mọi lý do khác, thay các lý do về tiền hàng đã hết đúng. Đã ghi rồi thì trả nguyên. */
export function withNotPositiveGoodsReason(reviewReason: string | null): string {
  if (reviewReason !== null && heldForNotPositiveGoods(reviewReason)) return reviewReason;
  const kept = reasonParts(reviewReason).filter((p) => p !== GOODS_PENDING_REVIEW_REASON && p !== GOODS_RECOVERED_REVIEW_REASON);
  return [...kept, GOODS_NOT_POSITIVE_REVIEW_REASON].join('; ');
}

/** `evaluateReprice` tự xét lại các lý do này theo dữ liệu mới, nên bản ghi lúc quét không được giữ: đơn có thể đã có SĐT, đã có tiền hàng. */
const REPRICE_RECHECKED_REASONS: readonly string[] = [
  GOODS_PENDING_REVIEW_REASON,
  GOODS_NOT_POSITIVE_REVIEW_REASON,
  REOPENED_REVIEW_REASON,
  STAFF_MEMBER_REVIEW_REASON,
  PARTIAL_RETURN_REVIEW_REASON,
  ABOVE_LIMIT_REVIEW_REASON,
  NO_PHONE_REVIEW_REASON,
];

/**
 * Claim vào REVIEW vì thiếu tiền hàng, nay đơn đã có tiền hàng. Lúc gửi mã, lý do thiếu tiền hàng che các luật đứng sau nó (mã mở lại, nhân viên, hoàn
 * một phần, ngưỡng, đơn không có SĐT) và trần tháng, nên xét lại đủ. Lý do khác đã ghi (SĐT, tranh chấp) giữ nguyên cho người kiểm.
 * Claim từng dính tiền hàng 0 hoặc âm được tính điểm theo số mới nhưng luôn chờ người duyệt, không tự sang chờ cộng.
 * null = không phải claim chờ tiền hàng, hoặc đơn vẫn chưa có tiền hàng.
 */
export function evaluateReprice(f: {
  reviewReason: string | null;
  goodsValue: number | null;
  ratePct: number;
  orderStatus: string;
  phoneMatch: OrderPhoneMatch;
  phoneVisibleDigits: number;
  /** Khách đã xác nhận SĐT người nhận (W46): SĐT tài khoản vốn khác SĐT trên đơn. */
  phoneConfirmed?: boolean;
  reopened: boolean;
  userIsStaff: boolean;
  /** Điểm các claim khác của khách trong tháng tạo claim này. */
  otherMonthPoints: number;
  cfg: Pick<ClaimConfig, 'reviewAboveVnd' | 'monthlyPointsCap'>;
}): { state: 'PENDING' | 'REVIEW'; points: number; reviewReason: string | null } | null {
  const parts = reasonParts(f.reviewReason);
  const wasNotPositive = parts.includes(GOODS_NOT_POSITIVE_REVIEW_REASON);
  if (!wasNotPositive && !parts.includes(GOODS_PENDING_REVIEW_REASON)) return null;
  const full = claimPoints(f.goodsValue, f.ratePct);
  if (full === null) return null;
  const points = Math.min(full, Math.max(0, f.cfg.monthlyPointsCap - f.otherMonthPoints));
  const reasons = parts.filter((p) => !REPRICE_RECHECKED_REASONS.includes(p));
  if (wasNotPositive) reasons.push(GOODS_RECOVERED_REVIEW_REASON);
  if (full === 0) reasons.push(ZERO_POINTS_REVIEW_REASON);
  if (f.reopened) reasons.push(REOPENED_REVIEW_REASON);
  if (f.userIsStaff) reasons.push(STAFF_MEMBER_REVIEW_REASON);
  if (f.orderStatus === 'PARTIAL_RETURN') reasons.push(PARTIAL_RETURN_REVIEW_REASON);
  if ((f.goodsValue ?? 0) > f.cfg.reviewAboveVnd) reasons.push(ABOVE_LIMIT_REVIEW_REASON);
  if (f.phoneMatch === 'NO_DATA') reasons.push(NO_PHONE_REVIEW_REASON);
  // Khách nhập sai 3 lần, bằng chứng yếu, tranh chấp: lý do đã ghi tự nói chuyện SĐT, không nhắc thêm.
  const phoneExplained = reasons.some((p) => p === PHONE_CONFIRM_FAILED_REVIEW_REASON || p === CONTEST_REVIEW_REASON || p.includes(PHONE_CONFIRM_WEAK_MARK));
  if (f.phoneMatch === 'MISMATCH' && !f.phoneConfirmed && !phoneExplained) reasons.push(PHONE_MISMATCH_REVIEW_REASON);
  // Claim tạo trước luật R68 chưa mang lý do này; claim đã xác nhận SĐT yếu thì đã có sẵn đoạn chung trong lý do.
  if (f.phoneMatch === 'MATCH' && f.phoneVisibleDigits <= PHONE_CONFIRM_WEAK_DIGITS && !reasons.some((p) => p.includes(PHONE_CONFIRM_WEAK_MARK))) {
    reasons.push(PHONE_MATCH_WEAK_REVIEW_REASON);
  }
  if (points < full) reasons.push(MONTHLY_CAP_REVIEW_REASON);
  const reviewReason = [...new Set(reasons)].join('; ') || null;
  return { state: reviewReason ? 'REVIEW' : 'PENDING', points, reviewReason };
}

/** `size` phần tử của lượt thứ `turn`, nối vòng: đơn không bao giờ có tiền hàng không chiếm mãi chỗ của đơn khác. `items` phải có thứ tự ổn định. */
export function rotateBatch<T>(items: readonly T[], size: number, turn: number): T[] {
  if (items.length <= size) return [...items];
  const start = (turn * size) % items.length;
  return [...items.slice(start), ...items.slice(0, start)].slice(0, size);
}

/** Phần lý do REVIEW chỉ nói về SĐT (W45 SĐT web chưa xác minh, W42 SĐT lệch): khách tự gỡ được bằng 4 số cuối SĐT người nhận. */
const PHONE_ONLY_REASON = [
  WEB_UNVERIFIED_PHONE_REVIEW_REASON,
  PHONE_MISMATCH_REVIEW_REASON,
  PHONE_CONFIRMED_NOTE,
  'SĐT tự nhập khớp số đầy đủ trên đơn sàn',
  /^SĐT tự nhập chỉ khớp \d+\/10 chữ số nhìn thấy trên đơn sàn$/,
] as const;
const isPhoneOnlyPart = (part: string) => PHONE_ONLY_REASON.some((p) => (typeof p === 'string' ? p === part : p.test(part)));

/**
 * W59: claim REVIEW mà mọi lý do chỉ là SĐT (SĐT web chưa xác minh, SĐT lệch): khách chạm dòng lịch sử, nhập đúng 4 số cuối SĐT người nhận là
 * claim sang PENDING, không cần CSKH. Có thêm lý do khác (tiền hàng, nhân viên, vượt ngưỡng, hoàn một phần, thiếu SĐT trên đơn...) thì vẫn chờ người.
 */
export function phoneRetryableReason(reviewReason: string | null): boolean {
  if (!reviewReason) return false;
  const parts = reviewReason.split('; ').map((p) => p.trim()).filter(Boolean);
  return parts.length > 0 && parts.every(isPhoneOnlyPart) && (parts.includes(WEB_UNVERIFIED_PHONE_REVIEW_REASON) || parts.includes(PHONE_MISMATCH_REVIEW_REASON));
}

/**
 * W59: luật cho lượt khách nhập 4 số cuối từ một claim REVIEW (chỉ vì SĐT) trong lịch sử. Cùng trần chống dò như lượt gửi mã: khoá 24h của khách,
 * lần thử/ngày, khoá 3 lần sai của đơn. Đúng 4 số thì trả null (claim sang PENDING).
 */
export function evaluateReviewPhoneRetry(f: {
  now: Date;
  lockedUntil: Date | null;
  attemptsToday: number;
  dailyAttempts: number;
  phoneConfirm: { last4: string; matches: boolean; wrongTimes: readonly Date[]; full?: boolean };
}): Extract<ClaimDecision, { kind: 'REJECT' }> | null {
  if (f.lockedUntil && f.lockedUntil.getTime() > f.now.getTime()) return { kind: 'REJECT', code: 'LOCKED' };
  if (f.attemptsToday >= f.dailyAttempts) return { kind: 'REJECT', code: 'DAILY_ATTEMPTS' };
  const step = phoneConfirmStep(f.phoneConfirm, f.now);
  if (step === 'FAILED') return { kind: 'REJECT', code: 'PHONE_CONFIRM_LOCKED', attemptResult: PHONE_CONFIRM_RESULTS.wrong, remainingAttempts: 0 };
  return step && step.kind === 'REJECT' ? step : null;
}

/**
 * Điểm chốt khi tiền hàng tăng làm điểm tính lại vượt trần tháng: không bao giờ thấp hơn điểm đã qua kiểm, không vượt điểm mới, và
 * không vượt phần trần còn lại. `others` là điểm các claim khác trong tháng (không gồm claim này, để không trừ hai lần).
 */
export function settlePoints(a: { newPoints: number; checkedPoints: number; others: number; cap: number }): number {
  return Math.min(a.newPoints, Math.max(a.checkedPoints, a.cap - a.others));
}
