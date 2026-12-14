import { safeErrorText } from '../../common/prisma-log-safe';
import { Injectable, Logger } from '@nestjs/common';
import { mergedFamilies } from '../../common/merged-family';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CRON_TZ } from '../../common/cron-tz';
import { formatPoints } from '../../common/format-points';
import { endOfVnDay, formatVnDate, startOfVnDay, vnDateKey, vnDateParts } from '../../common/vn-time';
import {
  MILESTONE_PREFIX,
  MILESTONE_REVOKE_PREFIX,
  REFERRAL_ORDER2_PARTIAL_REVOKE_PREFIX,
  REFERRAL_ORDER2_PREFIX,
  REFERRAL_ORDER2_REVOKE_PREFIX,
} from '../wallet/referral-reasons';
import { FIRST_ORDER_REFEREE_PREFIX, FIRST_ORDER_REFERRER_PREFIX, FIRST_ORDER_REVOKE_PREFIX } from '../referral/first-order-reasons';
import { TrackCron } from '../../common/cron-run/track-cron';
import { CTV_MILESTONE_REF_TYPE, CTV_MILESTONE_REVOKE_REF_TYPE, ctvMilestoneLotKey } from '../affiliate/ctv-milestone-ref';
import { REFILL_SWAP_REF_TYPE, REFILL_SWAP_REVERSED_REF_TYPE } from './refill-swap-reward.rules';
import { EXPIRING_POINTS_LOTS, POINTS_LOT_BALANCE_COLUMN, type ExpiringPointsLot } from './points-lot-columns';

const DAY = 864e5;
const BATCH = 500; // kích thước mỗi trang candidate.
// Trần số trang — phòng vòng lặp vô tận nếu truy vấn sai (mirror LoyaltyService.RECALC_MAX_PAGES).
// 500 × 2.000 = 1.000.000 user/lượt, đủ cho mọi quy mô thực tế.
const MAX_PAGES = 2_000;
/** Khoá dòng cron_runs của expirePoints: tên việc nền là `Lớp.phươngThức` khi @Cron không có `name` (spec khớp với tên thật). */
export const EXPIRE_POINTS_JOB = 'LoyaltyExpiryService.expirePoints';
// Lùi thêm quanh mốc lần chạy thành công trước để lô hết hạn sát mốc (lượt chạy trễ, lệch đồng hồ) không bị bỏ sót.
const EXPIRY_SCAN_MARGIN_MS = 2 * DAY;

/** Shape tối giản của PointsTransaction mà helper thuần cần. */
export interface PointExpiryTxn {
  id: string;
  delta: number;
  expiresAt: Date | null;
  createdAt: Date;
  reason?: string;
  refType?: string | null;
  refId?: string | null;
}

export interface PointExpiryResult {
  /** Điểm đã hết hạn ngay bây giờ (còn tồn trong các lô hết hạn, chưa bị tiêu). */
  expiredNow: number;
  /** Điểm sắp hết hạn trong cửa sổ nhắc + mốc hết hạn sớm nhất. */
  expiringSoon: { amount: number; earliestExpiresAt: Date | null };
}

/**
 * `reason` của dòng cron trừ điểm hết hạn (xem LoyaltyExpiryService.expireUser).
 *
 * computePointExpiry replay dòng này vào các lô có `expiresAt <= createdAt` của nó, nên `createdAt` PHẢI
 * không sớm hơn `now` mà cron dùng để chọn lô hết hạn. Điều đó đúng nhờ `@default(now())`: client Prisma gán
 * giờ máy ứng dụng lúc INSERT (không phải lúc mở transaction), luôn sau `now` của lượt chạy. Đặt createdAt
 * sớm hơn thì lô vừa hết hạn không bị dòng này ăn, phần trừ rơi vào lô khác và đêm sau cron trừ lần hai.
 */
const EXPIRY_REASON = 'POINTS_EXPIRED';

/**
 * Dòng âm có hai nghĩa khác nhau với sổ lô. TIÊU (dùng điểm cho đơn, đổi voucher, góp quỹ cây, quay thưởng) lấy điểm
 * từ lô cũ nhất. ĐẢO NGƯỢC một khoản cộng cụ thể (thu hồi điểm đã thưởng) phải lấy đúng lô của khoản cộng đó; nếu
 * để FIFO ăn lô cũ nhất thì lô gốc (có hạn) vẫn còn nguyên trong sổ, tới hạn cron trừ lại đúng số điểm đã thu hồi và
 * khách mất điểm hai lần khi còn lô cũ hơn (không hạn, hoặc hết hạn muộn hơn).
 *
 * Mỗi quy tắc dưới đây ghép một dòng cộng với dòng thu hồi nó bằng cùng một khoá. Dòng cộng không có khoá, hoặc dòng
 * âm có khoá nhưng không còn lô cùng khoá, thì đi FIFO như dòng tiêu. Dòng âm không khớp quy tắc nào luôn là dòng tiêu.
 * Khớp theo refType và refId khi sổ cho phép; khi cùng refId có nhiều lô dương hay khi dòng thu hồi mang refId khác
 * dòng thưởng thì khớp thêm theo tiền tố reason, vốn đã là hợp đồng của sổ (partial unique index theo reason).
 */
interface ReversalRule {
  /** Khoá lô mà dòng DƯƠNG này tạo ra; null nếu dòng này không thể bị thu hồi theo quy tắc. */
  lotKey(t: PointExpiryTxn): string | null;
  /** Khoá lô gốc mà dòng ÂM này thu hồi; null nếu dòng âm này là dòng tiêu. */
  reversedLotKey(t: PointExpiryTxn): string | null;
}

/** Khoá lô của điểm đơn giao (ORDER_DELIVERED) và của điểm thưởng đánh giá; luật ghép nằm ở ORDER_RULE, REVIEW_RULE. */
export const orderLotKey = (orderId: string): string => `ORDER:${orderId}`;
export const reviewLotKey = (reviewId: string): string => `REVIEW:${reviewId}`;
export const externalLotKey = (claimId: string): string => `EXTERNAL:${claimId}`;
export const recycleLotKey = (requestId: string): string => `RECYCLE:${requestId}`;

const startsWith = (value: string | undefined, prefix: string): value is string => typeof value === 'string' && value.startsWith(prefix);

/**
 * Huỷ/trả đơn (LoyaltyService.reverseOrderPoints): ORDER_REVERSED:<mã> thu hồi điểm ORDER_DELIVERED:<mã> của cùng đơn
 * (cùng refType ORDER và refId = id đơn). Một đơn còn có dòng hoàn ORDER_REFUND_POINTS (dương) và dòng tiêu
 * ORDER_REDEEM (âm) mang cùng refId, nên chỉ ORDER_DELIVERED mới là lô gốc: dòng hoàn là khoản cộng mới có hạn riêng.
 */
const ORDER_RULE: ReversalRule = {
  lotKey: (t) => (t.refType === 'ORDER' && t.refId && startsWith(t.reason, 'ORDER_DELIVERED:') ? orderLotKey(t.refId) : null),
  reversedLotKey: (t) => (t.refType === 'ORDER' && t.refId && startsWith(t.reason, 'ORDER_REVERSED:') ? orderLotKey(t.refId) : null),
};

/**
 * Trả MỘT PHẦN (OrderReversalService.reversePartialReturn): RETURN_REVERSED:<mã> thu hồi điểm tích của phần trả từ lô
 * ORDER_DELIVERED:<mã> của cùng đơn. Dòng này mang refType RETURN_REQUEST và refId = id yêu cầu trả (không phải id đơn) nên
 * ghép theo mã đơn trong reason; mã đơn là duy nhất. Lô ORDER_DELIVERED vì vậy mang hai khoá (theo id đơn và theo mã đơn), và
 * ORDER_REVERSED của lần trả nốt sau đó chỉ còn ăn được phần lô chưa bị trả một phần lấy. Dòng RETURN_REVERSED không tìm thấy
 * lô cùng mã (dòng cộng cũ) thì FIFO như trước.
 */
const ORDER_PARTIAL_RETURN_RULE: ReversalRule = {
  lotKey: (t) => (startsWith(t.reason, 'ORDER_DELIVERED:') ? `ORDER_CODE:${t.reason.slice('ORDER_DELIVERED:'.length)}` : null),
  reversedLotKey: (t) =>
    t.refType === 'RETURN_REQUEST' && startsWith(t.reason, 'RETURN_REVERSED:') ? `ORDER_CODE:${t.reason.slice('RETURN_REVERSED:'.length)}` : null,
};

/** Xoá đánh giá (ReviewsService.remove): mọi dòng refType REVIEW mang refId = id đánh giá thuộc cùng một cặp. */
const REVIEW_RULE: ReversalRule = {
  lotKey: (t) => (t.refType === 'REVIEW' && t.refId ? reviewLotKey(t.refId) : null),
  reversedLotKey: (t) => (t.refType === 'REVIEW' && t.refId ? reviewLotKey(t.refId) : null),
};

/** Đổi rác (WasteReverseService.reverse): dòng cộng refType RECYCLE và dòng thu hồi refType RECYCLE_REVERSED mang cùng refId = id yêu cầu. */
const RECYCLE_RULE: ReversalRule = {
  lotKey: (t) => (t.refType === 'RECYCLE' && t.refId ? recycleLotKey(t.refId) : null),
  reversedLotKey: (t) => (t.refType === 'RECYCLE_REVERSED' && t.refId ? recycleLotKey(t.refId) : null),
};

/**
 * Thu hồi thưởng đơn thứ hai của người được mời (revokeReferralRewardForOrder): dòng thưởng mang refId "<đơn đầu>:<đơn
 * hai>" còn dòng thu hồi mang refId của đơn bị trả, nên không ghép theo refId được. Hai dòng chung hậu tố reason
 * `<id người được mời>`: REFERRAL_ORDER2:<id> và REFERRAL_ORDER2_REVOKE:<id>. Thu hồi theo tỷ lệ khi trả một phần
 * (REFERRAL_ORDER2_PARTIAL_REVOKE:<id>:<yêu cầu trả>) cũng ăn đúng lô đó.
 */
const REFERRAL_ORDER2_RULE: ReversalRule = {
  lotKey: (t) => (t.refType === 'REFERRAL' && startsWith(t.reason, REFERRAL_ORDER2_PREFIX) ? `REFERRAL_ORDER2:${t.reason.slice(REFERRAL_ORDER2_PREFIX.length)}` : null),
  reversedLotKey: (t) => {
    const reason = t.reason ?? '';
    if (t.refType !== 'REFERRAL') return null;
    if (reason.startsWith(REFERRAL_ORDER2_REVOKE_PREFIX)) return `REFERRAL_ORDER2:${reason.slice(REFERRAL_ORDER2_REVOKE_PREFIX.length)}`;
    if (reason.startsWith(REFERRAL_ORDER2_PARTIAL_REVOKE_PREFIX)) {
      const rest = reason.slice(REFERRAL_ORDER2_PARTIAL_REVOKE_PREFIX.length);
      const sep = rest.indexOf(':');
      return sep > 0 ? `REFERRAL_ORDER2:${rest.slice(0, sep)}` : null;
    }
    return null;
  },
};

/** Đời 0 không có hậu tố `#<đời>` ở dòng thưởng nhưng dòng thu hồi luôn có, nên cả hai quy về `<mốc>#<đời>`. */
function milestoneKey(rest: string): string | null {
  const [mark, generation, ...extra] = rest.split('#');
  const gen = generation === undefined || generation === '' ? 0 : Number(generation);
  if (!mark || extra.length > 0 || !Number.isInteger(gen) || gen < 0) return null;
  return `REFERRAL_MILESTONE:${mark}#${gen}`;
}

/**
 * Mốc thưởng thêm của người mời: thưởng REFERRAL_MILESTONE:<người mời>:<mốc>[#<đời>] (đời 0 không có hậu tố), thu hồi
 * REFERRAL_MILESTONE_REVOKE:<người mời>:<mốc>#<đời> (luôn có hậu tố). Cùng một mốc có thể đạt lại ở đời sau nên khoá
 * gồm cả đời; thu hồi đời n chỉ ăn lô của đời n. Tiền tố import từ referral-reward.ts để hai phía không lệch nhau.
 */
const REFERRAL_MILESTONE_RULE: ReversalRule = {
  lotKey: (t) => (t.refType === 'REFERRAL' && startsWith(t.reason, MILESTONE_PREFIX) ? milestoneKey(t.reason.slice(MILESTONE_PREFIX.length)) : null),
  reversedLotKey: (t) =>
    t.refType === 'REFERRAL' && startsWith(t.reason, MILESTONE_REVOKE_PREFIX) ? milestoneKey(t.reason.slice(MILESTONE_REVOKE_PREFIX.length)) : null,
};

/**
 * Điểm đơn ngoài app (external-points): dòng cộng MARKETPLACE_ORDER:<id Pancake> hay PANCAKE_CHAT_ORDER:<id Pancake> và dòng đảo
 * cùng tên có hậu tố _REVERSED, đều mang refType EXTERNAL_ORDER và refId = id claim. Thiếu luật này thì dòng đảo đi FIFO, lô gốc
 * còn nguyên trong sổ và tới hạn cron trừ lại đúng số điểm đã thu hồi.
 */
const EXTERNAL_PREFIXES = ['MARKETPLACE_ORDER', 'PANCAKE_CHAT_ORDER'] as const;
const EXTERNAL_RULE: ReversalRule = {
  lotKey: (t) =>
    t.refType === 'EXTERNAL_ORDER' && t.refId && EXTERNAL_PREFIXES.some((p) => startsWith(t.reason, `${p}:`)) ? externalLotKey(t.refId) : null,
  reversedLotKey: (t) =>
    t.refType === 'EXTERNAL_ORDER' && t.refId && EXTERNAL_PREFIXES.some((p) => startsWith(t.reason, `${p}_REVERSED:`)) ? externalLotKey(t.refId) : null,
};

/**
 * Thưởng mốc doanh số CTV (AffiliateService.claimMilestone) và thu hồi nó khi đảo hoa hồng (revokeLostCtvMilestones): cả hai mang
 * refId = id claim, refType AFFILIATE_MILESTONE và AFFILIATE_MILESTONE_REVOKE. Thiếu luật này thì dòng thu hồi đi FIFO, lô thưởng
 * còn nguyên trong sổ và tới hạn cron trừ lại đúng số điểm đã thu hồi.
 */
const CTV_MILESTONE_RULE: ReversalRule = {
  lotKey: (t) => (t.refType === CTV_MILESTONE_REF_TYPE && t.refId ? ctvMilestoneLotKey(t.refId) : null),
  reversedLotKey: (t) => (t.refType === CTV_MILESTONE_REVOKE_REF_TYPE && t.refId ? ctvMilestoneLotKey(t.refId) : null),
};

/**
 * Thưởng đơn đầu (referral/first-order-reward.ts) và lần thu hồi khi gộp phiên khách tự mời (revokeFirstOrderRewardOnMerge): mỗi phía một lô,
 * REFERRAL_FIRST_ORDER_<REFERRER|REFEREE>:<id người được mời>, thu hồi REFERRAL_FIRST_ORDER_REVOKE:<REFERRER|REFEREE>:<id>. Hai phía có thể
 * cùng nằm ở một tài khoản (tự mời) nên khoá gồm cả phía.
 */
export const firstOrderLotKey = (side: string, refereeId: string): string => `REFERRAL_FIRST_ORDER:${side}:${refereeId}`;
const REFERRAL_FIRST_ORDER_RULE: ReversalRule = {
  lotKey: (t) => {
    if (t.refType !== 'REFERRAL') return null;
    for (const [side, prefix] of [['REFERRER', FIRST_ORDER_REFERRER_PREFIX], ['REFEREE', FIRST_ORDER_REFEREE_PREFIX]] as const) {
      if (startsWith(t.reason, prefix)) return firstOrderLotKey(side, t.reason.slice(prefix.length));
    }
    return null;
  },
  reversedLotKey: (t) => {
    if (t.refType !== 'REFERRAL' || !startsWith(t.reason, FIRST_ORDER_REVOKE_PREFIX)) return null;
    const rest = t.reason.slice(FIRST_ORDER_REVOKE_PREFIX.length);
    const sep = rest.indexOf(':');
    return sep > 0 ? firstOrderLotKey(rest.slice(0, sep), rest.slice(sep + 1)) : null;
  },
};

/** Thưởng Refill (refType REFILL_SWAP) và dòng thu hồi khi khách trả chai sau đó (refType REFILL_SWAP_REVERSED): cùng refId = id đơn đã thưởng. */
export const refillSwapLotKey = (orderId: string): string => `REFILL_SWAP:${orderId}`;
const REFILL_SWAP_RULE: ReversalRule = {
  lotKey: (t) => (t.refType === REFILL_SWAP_REF_TYPE && t.refId ? refillSwapLotKey(t.refId) : null),
  reversedLotKey: (t) => (t.refType === REFILL_SWAP_REVERSED_REF_TYPE && t.refId ? refillSwapLotKey(t.refId) : null),
};

const REVERSAL_RULES: readonly ReversalRule[] = [
  ORDER_RULE,
  ORDER_PARTIAL_RETURN_RULE,
  REVIEW_RULE,
  REFERRAL_ORDER2_RULE,
  REFERRAL_MILESTONE_RULE,
  REFERRAL_FIRST_ORDER_RULE,
  EXTERNAL_RULE,
  RECYCLE_RULE,
  CTV_MILESTONE_RULE,
  REFILL_SWAP_RULE,
];

function firstKey(t: PointExpiryTxn, pick: (rule: ReversalRule) => (t: PointExpiryTxn) => string | null): string | null {
  for (const rule of REVERSAL_RULES) {
    const key = pick(rule)(t);
    if (key) return key;
  }
  return null;
}

/** Mọi khoá lô mà dòng dương này tạo ra (một lô có thể bị thu hồi theo nhiều quy tắc, vd ORDER_RULE và trả một phần). */
function lotKeys(t: PointExpiryTxn): string[] {
  return REVERSAL_RULES.map((rule) => rule.lotKey(t)).filter((k): k is string => Boolean(k));
}

interface ExpiryLot {
  initial: number;
  remaining: number;
  /** Phần của lô cron hết hạn đã trừ (chỉ POINTS_EXPIRED). Chi tiêu FIFO và dòng thu hồi không tính vào đây: dòng thu hồi tính riêng theo khoá, xem lotRecoverable. */
  expiredLost: number;
  expiresAt: Date | null;
  /** Khoá cặp của khoản cộng đã tạo lô (xem ReversalRule); rỗng nếu khoản cộng không thể bị thu hồi. */
  keys: string[];
}

/** Trừ `amount` từ các lô theo thứ tự mảng; trả phần chưa trừ được. `asExpired`: phần trừ được ghi vào `expiredLost` của lô (cron hết hạn). */
function consumeFifo(lots: ExpiryLot[], amount: number, asExpired = false): number {
  let left = amount;
  for (const lot of lots) {
    if (left <= 0) break;
    const take = Math.min(lot.remaining, left);
    lot.remaining -= take;
    if (asExpired) lot.expiredLost += take;
    left -= take;
  }
  return left;
}

/**
 * Replay sổ lô STANDARD (HÀM THUẦN, tất định): mỗi delta DƯƠNG là một lô, mỗi delta ÂM tiêu dần từ các lô theo luật
 * của computePointExpiry. Trả các lô theo thứ tự tạo, kèm phần còn lại sau mọi dòng âm.
 */
function replayLots(txns: PointExpiryTxn[]): ExpiryLot[] {
  // Tất định: sort createdAt asc, tiebreak id asc (không phụ thuộc thứ tự đầu vào).
  const sorted = [...txns].sort((a, b) => {
    const t = a.createdAt.getTime() - b.createdAt.getTime();
    if (t !== 0) return t;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const lots: ExpiryLot[] = [];
  for (const t of sorted) {
    if (t.delta > 0) {
      lots.push({ initial: t.delta, remaining: t.delta, expiredLost: 0, expiresAt: t.expiresAt, keys: lotKeys(t) });
    } else if (t.delta < 0) {
      let toConsume = -t.delta;
      if (t.reason === EXPIRY_REASON) {
        const expiredAtThatTime = lots.filter((l) => l.expiresAt != null && l.expiresAt.getTime() <= t.createdAt.getTime());
        toConsume = consumeFifo(expiredAtThatTime, toConsume, true);
      } else {
        const reversed = firstKey(t, (rule) => rule.reversedLotKey);
        if (reversed) toConsume = consumeFifo(lots.filter((l) => l.keys.includes(reversed)), toConsume);
      }
      // Nếu còn dư (toConsume>0): lô đã cạn — bất biến vỡ, bỏ qua (không tạo remaining âm).
      consumeFifo(lots, toConsume);
    }
  }
  return lots;
}

/**
 * Phần của lô mang khoá `key` (orderLotKey, reviewLotKey) còn thu hồi được: điểm đã cộng trừ phần cron đã trừ vì hết hạn
 * (POINTS_EXPIRED) và phần các dòng thu hồi đã ghi lấy. null nếu sổ không có lô nào mang khoá đó (dòng cộng cũ thiếu
 * refType/refId): caller không có căn cứ để thu hẹp số điểm thu hồi.
 *
 * Cố ý KHÔNG trừ điểm đã bị tiêu theo FIFO. Replay FIFO gán chi tiêu cho lô cũ nhất, mà lô đơn/đánh giá thường là lô cũ
 * nhất khi khách tiêu điểm từ lô khác (thưởng game, điểm danh): mọi đường khách tiêu Điểm Xanh thường (checkout, đổi
 * voucher, góp quỹ cây, vòng quay) chỉ tiêu phần số dư vượt lockedOrderPoints, tức không đường chi tiêu nào tiêu thẳng
 * điểm đơn còn trong cửa sổ đổi/trả. Coi phần FIFO đó là "đã tiêu từ lô đơn" thì khách giữ trọn điểm của đơn bị trả dù
 * phần điểm đơn vẫn còn nằm trong số dư. Caller chặn thêm bằng số dư hiện có: đó là lưới an toàn cuối, không phải bảo
 * đảm đủ điểm. Thu hồi đánh giá và thu hồi thưởng giới thiệu cũng chặn theo số dư chứ không theo phần dùng được, nên ăn
 * được vào điểm đơn đang khoá khi khách đã tiêu điểm của lô bị thu hồi (xoá đánh giá đã bị tiêu mất rồi trả đơn thì
 * ORDER_REVERSED hụt phần đã tiêu đó); khi số dư thấp hơn thì thu hồi ít đi thay vì làm số dư âm.
 */
export function lotRecoverable(txns: PointExpiryTxn[], key: string): number | null {
  const matching = replayLots(txns).filter((l) => l.keys.includes(key));
  if (matching.length === 0) return null;
  // Phần đã thu hồi tính theo TỔNG -delta của mọi dòng thu hồi cùng khoá, KHÔNG theo phần dòng đó ăn được ở lô này: khi lô đã bị chi tiêu FIFO ăn
  // trước thì dòng thu hồi (vd thu từng phần) ăn sang lô khác, `expiredLost` của lô không tăng và trần không giảm, nên lần thu cả khoản sau đó lấy thêm cả
  // phần đã hết hạn. Chi tiêu FIFO thường vẫn không tính (xem trên); chỉ cron hết hạn (expiredLost) và các dòng thu hồi cùng khoá.
  // Một lô có thể mang nhiều khoá (ORDER_RULE và trả một phần): dòng thu hồi nào có khoá thu hồi thuộc tập khoá của lô thì tính, mỗi dòng một lần.
  const lotKeysOfMatching = new Set(matching.flatMap((l) => l.keys));
  const revoked = txns.reduce((sum, t) => {
    if (t.delta >= 0 || t.reason === EXPIRY_REASON) return sum;
    const rk = firstKey(t, (rule) => rule.reversedLotKey);
    return rk !== null && lotKeysOfMatching.has(rk) ? sum - t.delta : sum;
  }, 0);
  return Math.max(0, matching.reduce((sum, l) => sum + l.initial - l.expiredLost, 0) - revoked);
}

/**
 * Tính điểm hết hạn theo FIFO (lô cũ tiêu trước) — HÀM THUẦN, không đụng DB, tất định.
 *
 * Bất biến: cột số dư của lô == SUM(delta) của lô đó; caller chỉ đưa vào dòng của MỘT lô có hạn (STANDARD hoặc MARKETPLACE). Mỗi delta DƯƠNG là một "lô" điểm (có/không expiresAt),
 * mỗi delta ÂM (tiêu/đổi/hoàn) tiêu dần từ lô CŨ NHẤT; riêng POINTS_EXPIRED kỳ trước tiêu lô đã hết hạn trước,
 * và dòng âm đảo ngược một khoản cộng cụ thể (huỷ/trả đơn, xoá đánh giá, thu hồi thưởng giới thiệu) tiêu lô của đúng
 * khoản cộng đó trước, phần dư mới FIFO (xem ReversalRule).
 *
 * Idempotent: dòng POINTS_EXPIRED âm do cron tạo, ở lần chạy sau được replay tiêu đúng các lô đã
 * hết hạn tại thời điểm nó được ghi (xem EXPIRY_REASON) → expiredNow về 0 → chạy lại KHÔNG trừ đôi.
 * Replay FIFO thuần không đủ: lô hết hạn chỉ là lô CŨ NHẤT khi mọi lô cùng thời hạn; lô không hạn
 * (thưởng game, review, giới thiệu) hay lô có hạn dài hơn nằm trước nó thì dòng POINTS_EXPIRED bị
 * replay vào các lô đó, lô hết hạn trông còn nguyên và đêm sau cron trừ lần nữa.
 *
 * KHÔNG bao giờ "đòi lại" điểm đã tiêu: điểm đã bị delta âm tiêu thì lô giảm remaining, phần
 * đã tiêu không còn nằm trong lô hết hạn.
 *
 * @param reminderWindowMs độ dài cửa sổ "sắp hết hạn" tính từ now (ms).
 */
export function computePointExpiry(
  txns: PointExpiryTxn[],
  now: Date,
  reminderWindowMs: number,
): PointExpiryResult {
  const lots = replayLots(txns);

  const nowMs = now.getTime();
  const windowEnd = nowMs + reminderWindowMs;
  let expiredNow = 0;
  let soonAmount = 0;
  let earliest: Date | null = null;
  for (const lot of lots) {
    if (lot.remaining <= 0 || lot.expiresAt == null) continue; // null = không bao giờ hết hạn
    const expMs = lot.expiresAt.getTime();
    if (expMs <= nowMs) {
      expiredNow += lot.remaining;
    } else if (expMs <= windowEnd) {
      soonAmount += lot.remaining;
      if (earliest == null || expMs < earliest.getTime()) earliest = lot.expiresAt;
    }
  }

  return { expiredNow, expiringSoon: { amount: soonAmount, earliestExpiresAt: earliest } };
}

/**
 * Điểm sắp hết hạn gần nhất của lô thường để trang Điểm Xanh báo trước cho khách (không giới hạn trong cửa sổ nhắc):
 * mốc hết hạn sớm nhất còn tương lai, cộng phần còn tồn của mọi lô cùng ngày hết hạn (giờ VN) với mốc đó. null nếu
 * không còn lô có hạn nào. Lô đã quá hạn không tính: cron trừ chúng, không phải điểm "sắp" hết hạn.
 */
export function nextPointExpiry(txns: PointExpiryTxn[], now: Date): { amount: number; expiresAt: Date } | null {
  const live = replayLots(txns).filter((l) => l.remaining > 0 && l.expiresAt != null && l.expiresAt.getTime() > now.getTime());
  if (live.length === 0) return null;
  const earliest = live.reduce((min, l) => (l.expiresAt!.getTime() < min.getTime() ? l.expiresAt! : min), live[0]!.expiresAt!);
  const day = vnDateKey(earliest);
  const amount = live.filter((l) => vnDateKey(l.expiresAt!) === day).reduce((sum, l) => sum + l.remaining, 0);
  return { amount, expiresAt: earliest };
}

/**
 * Sổ MỘT lô có hạn của một user để đưa vào computePointExpiry / lotRecoverable, mặc định lô STANDARD. Mỗi lô replay riêng (PD-3):
 * dòng lô CONVERTED (quy từ xu, không hạn) mà lọt vào FIFO thì dòng tiêu điểm thường ăn nhầm lô quy đổi cũ hơn, lô thường đã tiêu
 * trông "còn nguyên" và cron trừ quá tay; ngược lại dòng tiêu lô quy đổi ăn lô thường cũ và cron trừ thiếu. Lô MARKETPLACE (W42)
 * cũng có hạn và cũng replay riêng: dòng tiêu điểm sàn ở thanh toán chỉ ăn lô sàn.
 */
export function loadPointExpiryTxns(
  db: Pick<Prisma.TransactionClient, 'pointsTransaction'>,
  userId: string,
  lot: ExpiringPointsLot = 'STANDARD',
): Promise<PointExpiryTxn[]> {
  return db.pointsTransaction.findMany({
    where: { userId, lot },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, delta: true, expiresAt: true, createdAt: true, reason: true, refType: true, refId: true },
  });
}

/**
 * Trừ điểm Xanh hết hạn theo FIFO + nhắc điểm sắp hết hạn (bổ sung vào loyalty §6.6).
 * KHÔNG thay đổi cách cộng/tiêu điểm ở nơi khác — chỉ THÊM 2 cron.
 */
@Injectable()
export class LoyaltyExpiryService {
  private readonly logger = new Logger(LoyaltyExpiryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly notifications: NotificationsService,
  ) {}

  private loadTxns(
    userId: string,
    db: Pick<Prisma.TransactionClient, 'pointsTransaction'> = this.prisma,
    lot: ExpiringPointsLot = 'STANDARD',
  ): Promise<PointExpiryTxn[]> {
    return loadPointExpiryTxns(db, userId, lot);
  }

  /**
   * Cron 00:00:30 giờ VN: trừ điểm đã hết hạn. Hạn lô điểm là 23:59:59.999 của ngày D (endOfVnDay), nên chạy ngay sau nửa đêm để lô ngày D
   * không bị tiêu thêm trong khoảng đã hết hạn nhưng chưa bị trừ (đường tiêu điểm chỉ chặn bằng số dư, không xét hạn từng lô). Ứng viên = user có ÍT NHẤT 1 lô (delta>0) đã tới hạn;
   * với mỗi user tính lại FIFO từ TOÀN BỘ sổ cái → chỉ trừ phần còn tồn trong lô hết hạn.
   *
   * Chỉ xét lô hết hạn sau (mốc lần chạy thành công trước − 2 ngày): lô cũ hơn đã được các đêm trước xử lý, và lô đã trừ rồi
   * vẫn là ứng viên mãi mãi nếu không chặn dưới. Lượt có log error (ERRORS) không đẩy mốc lên nên khách lỗi được thử lại đêm
   * sau; chưa có mốc (hoặc đọc mốc lỗi) thì quét đủ như trước, và ngày 1 hằng tháng cũng quét đủ để khách lỗi kéo dài tự lành. Lô tạo
   * ra với hạn đã nằm trước mốc (nhập số liệu cũ) chỉ được nhặt ở lượt quét đủ; mọi đường cấp điểm hiện tại đều đặt hạn ở tương lai.
   *
   * Phân trang bằng keyset (`userId > cursor` + `orderBy: userId asc`) thay vì lấy đúng BATCH
   * candidate đầu tiên mỗi lần. Trước đây `distinct(userId)` + `take: BATCH` KHÔNG orderBy/cursor:
   * Postgres không đảm bảo cùng 500 user cũ ở đầu kết quả lặp lại y hệt mỗi đêm, nhưng trong thực
   * tế thường trả theo thứ tự vật lý gần cố định — khi số candidate vượt 500, một nhóm user "chiếm
   * chỗ" vĩnh viễn ở top-500 (giống lỗi welcomeVouchers) và điểm hết hạn của user mới hơn có thể
   * không bao giờ được trừ. Không dùng cursor built-in của Prisma (`cursor: { userId }`) vì userId
   * không phải @unique trên PointsTransaction — dùng where `userId: { gt: cursor }` thay thế, cùng
   * tinh thần với LoyaltyService.recalcAllTiers().
   *
   * Toàn thân bọc try/catch: @Cron không tự bắt lỗi — findMany lỗi giữa lúc phân trang ném ra
   * ngoài là unhandledRejection, Node 20 mặc định crash cả process. Lỗi xử lý từng user đã được
   * expireUser().catch() cô lập.
   */
  @Cron('30 0 0 * * *', { timeZone: CRON_TZ })
  @TrackCron()
  async expirePoints(): Promise<void> {
    try {
      const now = new Date();
      const floor = await this.expiryScanFloor(now);
      let totalExpired = 0;
      let affected = 0;
      // Mỗi lô có hạn quét và trừ riêng (cột số dư riêng, FIFO riêng): lô MARKETPLACE (điểm đơn sàn) hết hạn như điểm thường.
      for (const lot of EXPIRING_POINTS_LOTS) {
        let cursor: string | undefined;
        for (let page = 0; page < MAX_PAGES; page++) {
          const candidates = await this.candidateUserIds({ gt: floor, lte: now }, cursor, [lot]);
          if (candidates.length === 0) break;
          cursor = candidates[candidates.length - 1]!.userId;
          for (const c of candidates) {
            const expired = await this.expireUser(c.userId, now, lot).catch((e) => {
              this.logger.error(`expirePoints lỗi user=${c.userId} lô=${lot}: ${safeErrorText(e)}`);
              return 0;
            });
            if (expired > 0) {
              totalExpired += expired;
              affected++;
            }
          }
          if (candidates.length < BATCH) break;
        }
      }
      if (affected) this.logger.log(`Điểm hết hạn: trừ ${totalExpired} điểm của ${affected} user.`);
    } catch (err) {
      this.logger.error(`expirePoints lỗi: ${safeErrorText(err)}`);
    }
  }

  /**
   * Một trang khách có dòng cộng của các lô `lots` hết hạn trong (gt, lte], tăng dần theo userId, sau `cursor`.
   * Viết bằng SQL thẳng: `findMany({ distinct, take })` của Prisma (không bật nativeDistinct) bỏ LIMIT khỏi câu SQL và
   * kéo mọi dòng sổ trong cửa sổ về bộ nhớ rồi mới cắt trang.
   */
  private candidateUserIds(
    range: { gt?: Date; lte: Date },
    cursor: string | undefined,
    lots: readonly ExpiringPointsLot[],
  ): Promise<{ userId: string }[]> {
    // Tên lô là hằng trong mã (EXPIRING_POINTS_LOTS), không phải dữ liệu khách: ghép thẳng để so được với cột enum.
    const lotList = Prisma.raw(lots.map((l) => `'${l}'`).join(', '));
    return this.prisma.$queryRaw<{ userId: string }[]>(Prisma.sql`
      SELECT DISTINCT "userId" FROM "points_transactions"
      WHERE "lot" IN (${lotList}) AND "delta" > 0
        ${range.gt ? Prisma.sql`AND "expiresAt" > ${range.gt}` : Prisma.empty}
        AND "expiresAt" <= ${range.lte}
        ${cursor ? Prisma.sql`AND "userId" > ${cursor}` : Prisma.empty}
      ORDER BY "userId"
      LIMIT ${BATCH}`);
  }

  /**
   * Mốc dưới của ứng viên; undefined = quét đủ (chưa có lần thành công nào, không đọc được cron_runs, hoặc ngày 1 hằng tháng giờ VN).
   * Quét đủ định kỳ là đường tự lành cho khách lỗi kéo dài mà lô hết hạn đã nằm trước mốc (mốc nhích qua trong lúc lỗi): không có nó
   * khách đó không còn là ứng viên của lượt nào khác.
   */
  private async expiryScanFloor(now: Date): Promise<Date | undefined> {
    if (vnDateParts(now).day === 1) return undefined;
    try {
      const run = await this.prisma.cronRun.findUnique({ where: { job: EXPIRE_POINTS_JOB }, select: { lastSuccessAt: true } });
      return run?.lastSuccessAt ? new Date(run.lastSuccessAt.getTime() - EXPIRY_SCAN_MARGIN_MS) : undefined;
    } catch (err) {
      this.logger.warn(`expirePoints không đọc được mốc lần chạy trước, quét đủ: ${safeErrorText(err)}`);
      return undefined;
    }
  }

  /**
   * Trừ điểm hết hạn cho 1 user (cặp atomic: decrement có guard + tạo txn âm). Trả về số điểm đã trừ.
   *
   * Tính expiredNow lần đầu KHÔNG khoá để bỏ nhanh phần lớn ứng viên (lô hết hạn đã xử lý ở các đêm trước
   * vẫn là ứng viên mãi mãi). Khi thật sự phải trừ thì khoá dòng user rồi tính lại trong transaction: hai
   * lượt chạy đồng thời (nhiều instance, chạy tay lúc cron) cùng thấy expiredNow trước khi bên kia commit
   * sẽ cùng trừ, guard gte chỉ chặn số dư âm chứ không chặn trừ đôi, và khách mất điểm chưa hết hạn.
   */
  private async expireUser(userId: string, now: Date, lot: ExpiringPointsLot = 'STANDARD'): Promise<number> {
    const { expiredNow: preview } = computePointExpiry(await this.loadTxns(userId, this.prisma, lot), now, 0);
    if (preview <= 0) return 0;
    const column = POINTS_LOT_BALANCE_COLUMN[lot];

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${userId} FOR UPDATE`;
      const { expiredNow } = computePointExpiry(await this.loadTxns(userId, tx, lot), now, 0);
      if (expiredNow <= 0) return { expiredNow: 0, applied: true };

      // Guard gte trên cột của ĐÚNG lô: chỉ trừ khi số dư lô đủ → cột KHÔNG bao giờ âm. Nếu count=0
      // (bất biến vỡ: balance < expiredNow) → KHÔNG tạo txn âm, giữ ledger nhất quán.
      const res = await tx.user.updateMany({
        where: { id: userId, [column]: { gte: expiredNow } },
        data: { [column]: { decrement: expiredNow } },
      });
      if (res.count === 0) return { expiredNow, applied: false };
      // Không đặt createdAt tay: xem EXPIRY_REASON.
      await tx.pointsTransaction.create({
        data: { userId, delta: -expiredNow, reason: EXPIRY_REASON, refType: 'EXPIRE', lot },
      });
      return { expiredNow, applied: true };
    });

    if (!result.applied) {
      this.logger.error(
        `expirePoints bỏ qua user=${userId} lô=${lot}: số dư < expiredNow=${result.expiredNow} (guard gte)`,
      );
      return 0;
    }
    return result.expiredNow;
  }

  /**
   * Cron 8h sáng: nhắc user có điểm sắp hết hạn trong cửa sổ (config point_expiry_reminder_days).
   * Dedup qua NotificationLog: mỗi người nhận POINTS_EXPIRING tối đa một lần trong reminderDays ngày VN liên tiếp (mặc định 7 = mỗi tuần).
   *
   * Cùng lỗi thiếu orderBy/cursor như expirePoints() (candidate cũ chiếm chỗ vĩnh viễn khi vượt
   * BATCH) — phân trang bằng keyset y hệt cho nhất quán trong cùng file.
   *
   * Toàn thân bọc try/catch: @Cron không tự bắt lỗi — findMany lỗi giữa lúc phân trang ném ra
   * ngoài là unhandledRejection, Node 20 mặc định crash cả process. Lỗi nhắc từng user đã được
   * remindUser().catch() cô lập.
   */
  @Cron('0 8 * * *', { timeZone: CRON_TZ })
  @TrackCron()
  async remindExpiringPoints(): Promise<void> {
    try {
      const reminderDays = await this.config.get<number>('loyalty.point_expiry_reminder_days', 7);
      if (!(reminderDays > 0)) return;
      const now = new Date();
      // "Trong N ngày tới" gồm trọn ngày VN thứ N: lô hết hạn chiều ngày thứ 7 được nhắc từ tuần trước, và cron 8h chạy trễ
      // vài giờ không để lọt lô hết hạn giữa 8h với giờ chạy thật (tin tuần trước đã phủ tới hết ngày đó).
      const windowEnd = endOfVnDay(new Date(now.getTime() + reminderDays * DAY));
      const windowMs = windowEnd.getTime() - now.getTime();

      let sent = 0;
      let cursor: string | undefined;
      for (let page = 0; page < MAX_PAGES; page++) {
        const candidates = await this.candidateUserIds({ gt: now, lte: windowEnd }, cursor, EXPIRING_POINTS_LOTS);
        if (candidates.length === 0) break;
        cursor = candidates[candidates.length - 1]!.userId;
        for (const c of candidates) {
          const ok = await this.remindUser(c.userId, now, windowMs, reminderDays).catch((e) => {
            this.logger.warn(`remindExpiringPoints lỗi user=${c.userId}: ${safeErrorText(e)}`);
            return false;
          });
          if (ok) sent++;
        }
        if (candidates.length < BATCH) break;
      }
      if (sent) this.logger.log(`Nhắc điểm sắp hết hạn: ${sent} user.`);
    } catch (err) {
      this.logger.error(`remindExpiringPoints lỗi: ${safeErrorText(err)}`);
    }
  }

  private async remindUser(
    userId: string,
    now: Date,
    windowMs: number,
    reminderDays: number,
  ): Promise<boolean> {
    // Dedup theo ngày VN: đã nhắc trong (reminderDays - 1) ngày trước hôm nay hoặc hôm nay thì bỏ qua. Mốc `now - reminderDays*DAY`
    // trượt vài giây so với lúc ghi log tin trước, khiến tin kế dời sang ngày thứ reminderDays+1 và bỏ sót lô hết hạn trong ngày đó.
    const since = new Date(startOfVnDay(now).getTime() - (reminderDays - 1) * DAY);
    // Tin nhắc đã gửi cho tài khoản nguồn trước khi gộp nằm lại ở id nguồn: tra cả họ đã gộp về khách này.
    const family = (await mergedFamilies(this.prisma, [userId])).family.get(userId)!;
    const recent = await this.prisma.notificationLog.findFirst({
      where: { userId: family.length > 1 ? { in: family } : family[0], templateCode: 'POINTS_EXPIRING', sentAt: { gte: since } },
      select: { id: true },
    });
    if (recent) return false;

    // Kiểm nhắc trước, nạp sổ sau: khách đã nhắc trong kỳ không phải đọc cả sổ điểm. Một tin cho cả hai lô có hạn: tổng điểm sắp
    // hết hạn, ngày sớm nhất.
    let amount = 0;
    let earliest: Date | null = null;
    for (const lot of EXPIRING_POINTS_LOTS) {
      const { expiringSoon } = computePointExpiry(await this.loadTxns(userId, this.prisma, lot), now, windowMs);
      if (expiringSoon.amount <= 0 || !expiringSoon.earliestExpiresAt) continue;
      amount += expiringSoon.amount;
      if (!earliest || expiringSoon.earliestExpiresAt.getTime() < earliest.getTime()) earliest = expiringSoon.earliestExpiresAt;
    }
    const expiringSoon = { amount, earliestExpiresAt: earliest };
    if (expiringSoon.amount <= 0 || !expiringSoon.earliestExpiresAt) return false;

    await this.notifications
      .notifySafe(userId, 'POINTS_EXPIRING', {
        points: formatPoints(expiringSoon.amount),
        days: String(reminderDays),
        date: formatVnDate(expiringSoon.earliestExpiresAt),
      }); // gửi lỗi không chặn lô (notify tự nuốt lỗi ZNS)
    return true;
  }
}
