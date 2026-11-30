import { createHash } from 'node:crypto';
import type { Prisma, UserRole } from '@prisma/client';
import { isAnonymized } from '../wallet/referral-reward';
import { GUEST_ORDER_AWAITING_PAYMENT_WHERE } from './guest-commission-settlement';
import { vnMonthBounds, type VnMonth } from './ctv-milestones';

/**
 * Bảng xếp hạng CTV theo tháng (roadmap §2.3 mục 4, wave tubu-w76-02).
 *
 * "Đơn đã giao trong tháng" = số đơn có hoa hồng của CTV mà đơn giao (Commission.lockedAt) trong tháng VN, hoa hồng còn hiệu lực
 * (LOCKED/APPROVED/PAID) và lớn hơn 0. Mỗi đơn đếm một lần vì (orderId, affiliateUserId) là duy nhất. Không đếm:
 * - đơn bị trả hay bị đảo hoa hồng (REJECTED): đơn trả muộn làm CTV tụt hạng ngay;
 * - đơn khách vãng lai giao rồi mà chưa thu tiền (LOCKED + GUEST_ORDER_AWAITING_PAYMENT_WHERE), như dòng "đang chờ chốt" của mốc thưởng.
 *
 * Thưởng là Điểm Xanh, CHỈ HIỂN THỊ: wave này không cộng điểm. Trao thưởng là thao tác admin riêng sau khi chốt tháng.
 * Tên thật chỉ hiện khi CTV tự bật (users.metadata.ctvLeaderboard.optIn); còn lại hiện "CTV #<4 số>" suy từ mã tài khoản.
 */

/** Thưởng Điểm Xanh theo hạng (1 điểm = 1đ khi đổi). Đổi số ở đây; chưa có luồng nào cộng các khoản này. */
export const CTV_LEADERBOARD_PRIZES: readonly { fromRank: number; toRank: number; points: number }[] = [
  { fromRank: 1, toRank: 1, points: 300_000 },
  { fromRank: 2, toRank: 2, points: 200_000 },
  { fromRank: 3, toRank: 3, points: 100_000 },
  { fromRank: 4, toRank: 10, points: 30_000 },
];
export const CTV_LEADERBOARD_SIZE = 10;
export const CTV_LEADERBOARD_PERIODS = ['current', 'previous'] as const;
export type CtvLeaderboardPeriod = (typeof CTV_LEADERBOARD_PERIODS)[number];

/** Vai trò được xếp hạng: CTV, và đại lý từng là CTV còn hưởng hoa hồng (D3-03). Admin, nhân viên, khách không vào bảng. */
const RANKED_ROLES: readonly UserRole[] = ['AFFILIATE', 'DEALER'];
const NAME_MAX = 40;

export function prizeForRank(rank: number): number {
  return CTV_LEADERBOARD_PRIZES.find((p) => rank >= p.fromRank && rank <= p.toRank)?.points ?? 0;
}

export function monthOf(period: CtvLeaderboardPeriod, now: Date): VnMonth {
  return vnMonthBounds(now, period === 'previous' ? -1 : 0);
}

/** "CTV #0421": 4 số cố định cho mỗi tài khoản, không lộ mã tài khoản hay mã giới thiệu. */
export function anonLabel(userId: string): string {
  const n = createHash('sha256').update(`ctv-rank:${userId}`).digest().readUInt16BE(0) % 10_000;
  return `CTV #${String(n).padStart(4, '0')}`;
}

/**
 * Tên hiện công khai khi CTV bật: họ tên trong hồ sơ, gộp khoảng trắng, tối đa 40 ký tự. Tên có từ 9 chữ số trở lên (khách hay gõ SĐT vào ô tên)
 * thì không hiện để không lộ số điện thoại.
 */
export function publicName(fullName: string | null | undefined): string | null {
  const s = (fullName ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if ((s.match(/\d/g) ?? []).length >= 9) return null;
  return s.length > NAME_MAX ? `${s.slice(0, NAME_MAX - 1).trimEnd()}…` : s;
}

export function optInOf(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return false;
  const v = (metadata as { ctvLeaderboard?: unknown }).ctvLeaderboard;
  return !!v && typeof v === 'object' && (v as { optIn?: unknown }).optIn === true;
}

/** Gộp lựa chọn vào metadata đọc từ dòng đã khoá; giữ nguyên các khoá khác (dealerTierId, dealerInvoice, sampleStorefront…). */
export function withOptIn(metadata: unknown, optIn: boolean, now: Date): Prisma.InputJsonObject {
  const base = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? (metadata as Record<string, unknown>) : {};
  return { ...base, ctvLeaderboard: { optIn, at: now.toISOString() } } as Prisma.InputJsonObject;
}

export interface RankCandidate {
  userId: string;
  deliveredOrders: number;
  /** Lúc giao đơn cuối cùng được đếm: bằng số đơn thì ai đạt số đó sớm hơn đứng trên. */
  lastDeliveredAt: Date;
}

export interface RankUser {
  id: string;
  role: UserRole;
  isBlocked: boolean;
  affiliateRevokedAt: Date | null;
  metadata: unknown;
  fullName: string | null;
}

const sampleOwner = (metadata: unknown): boolean => (metadata as { sampleStorefront?: unknown } | null)?.sampleStorefront === true;

/** Người được xếp hạng: đúng vai trò, không bị khoá, không bị thu hồi quyền CTV, không phải gian hàng mẫu hay tài khoản đã xoá. */
export function isRankable(u: RankUser): boolean {
  return RANKED_ROLES.includes(u.role) && !u.isBlocked && !u.affiliateRevokedAt && !sampleOwner(u.metadata) && !isAnonymized(u.metadata);
}

/** Nhiều đơn hơn đứng trên; bằng đơn thì ai đạt sớm hơn đứng trên; cuối cùng theo mã để thứ tự luôn cố định. Hạng không trùng nhau vì thưởng theo hạng. */
export function sortCandidates(rows: readonly RankCandidate[]): RankCandidate[] {
  return [...rows].sort(
    (a, b) =>
      b.deliveredOrders - a.deliveredOrders ||
      a.lastDeliveredAt.getTime() - b.lastDeliveredAt.getTime() ||
      (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0),
  );
}

/** Số đơn còn thiếu để vào nhóm dẫn đầu (0 khi đã ở trong). Bằng số đơn với người hạng 10 vẫn đứng dưới (đạt muộn hơn) nên cần hơn một đơn. */
export function ordersToEnter(ranked: readonly RankCandidate[], myRank: number | null, myOrders: number): number {
  if (myRank !== null && myRank <= CTV_LEADERBOARD_SIZE) return 0;
  const last = ranked[CTV_LEADERBOARD_SIZE - 1];
  if (!last) return 1;
  return last.deliveredOrders - myOrders + 1;
}

export interface CtvLeaderboardRow {
  rank: number;
  label: string;
  /** true: CTV đã bật hiện tên. */
  named: boolean;
  deliveredOrders: number;
  prizePoints: number;
  isMe: boolean;
}

export interface CtvLeaderboardView {
  period: CtvLeaderboardPeriod;
  /** Tháng VN 'YYYY-MM'. */
  monthKey: string;
  /** Tổng số CTV có đơn giao trong tháng. */
  totalRanked: number;
  rows: CtvLeaderboardRow[];
  me: {
    rank: number | null;
    deliveredOrders: number;
    prizePoints: number;
    /** Số đơn còn thiếu để vào nhóm 10 người dẫn đầu; null ở tháng trước (đã hết tháng). */
    ordersToEnter: number | null;
    optIn: boolean;
    /** Tên sẽ hiện nếu bật; null khi hồ sơ chưa có tên dùng được (bảng vẫn hiện "CTV #…"). */
    publicName: string | null;
    anonLabel: string;
  };
  prizes: { fromRank: number; toRank: number; points: number }[];
}

/** Điều kiện đơn được đếm. */
export function deliveredCommissionWhere(month: VnMonth): Prisma.CommissionWhereInput {
  return {
    status: { in: ['LOCKED', 'APPROVED', 'PAID'] },
    lockedAt: { gte: month.start, lt: month.end },
    amount: { gt: 0 },
    NOT: { status: 'LOCKED', order: GUEST_ORDER_AWAITING_PAYMENT_WHERE },
  };
}

export function buildLeaderboard(input: {
  period: CtvLeaderboardPeriod;
  month: VnMonth;
  candidates: readonly RankCandidate[];
  users: ReadonlyMap<string, RankUser>;
  viewer: RankUser;
}): CtvLeaderboardView {
  const { period, month, users, viewer } = input;
  const ranked = sortCandidates(
    input.candidates.filter((c) => {
      const u = users.get(c.userId);
      return !!u && isRankable(u);
    }),
  );
  const myIndex = ranked.findIndex((c) => c.userId === viewer.id);
  const myRank = myIndex >= 0 ? myIndex + 1 : null;
  const myOrders = myIndex >= 0 ? ranked[myIndex]!.deliveredOrders : 0;
  const rows = ranked.slice(0, CTV_LEADERBOARD_SIZE).map((c, i): CtvLeaderboardRow => {
    const u = users.get(c.userId)!;
    const name = optInOf(u.metadata) ? publicName(u.fullName) : null;
    return {
      rank: i + 1,
      label: name ?? anonLabel(c.userId),
      named: name !== null,
      deliveredOrders: c.deliveredOrders,
      prizePoints: prizeForRank(i + 1),
      isMe: c.userId === viewer.id,
    };
  });
  return {
    period,
    monthKey: month.key,
    totalRanked: ranked.length,
    rows,
    me: {
      rank: myRank,
      deliveredOrders: myOrders,
      prizePoints: myRank ? prizeForRank(myRank) : 0,
      ordersToEnter: period === 'current' ? ordersToEnter(ranked, myRank, myOrders) : null,
      optIn: optInOf(viewer.metadata),
      publicName: publicName(viewer.fullName),
      anonLabel: anonLabel(viewer.id),
    },
    prizes: CTV_LEADERBOARD_PRIZES.map((p) => ({ ...p })),
  };
}
