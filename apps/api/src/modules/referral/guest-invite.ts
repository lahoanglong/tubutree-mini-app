import { Prisma } from '@prisma/client';
import { resolveMergedUserId } from '../wallet/referral-reward';
import { GUEST_INVITE_ENABLED_KEY, readViralRules, type ConfigReader } from './viral-config';

export { GUEST_INVITE_ENABLED_KEY };

/**
 * Khách đặt hàng không đăng nhập được mời bạn (cờ referral.guest_invite_enabled, mặc định TẮT; cần growth.referral_viral_enabled). Không có
 * mức thưởng riêng: đơn của bạn đi qua đúng thưởng đơn đầu và đơn thứ hai sẵn có. Khác một điều kiện: người mời từng nhận link khi là khách
 * vãng lai (guest_referral_invites) chỉ được xét thưởng khi tài khoản đang giữ phiên đó có SĐT đã xác minh. Chưa xác minh thì đơn của bạn vào
 * referral_reward_holds và ReferralHoldReleaseCron xét lại.
 *
 * Điều kiện đi theo dấu, không theo cờ: tắt cờ chỉ ngừng cấp link mới, link đã gửi vẫn phải qua bước xác minh.
 */
export interface GuestInviteOffer {
  points: number;
  minOrderAmount: number;
}

/** Lời mời đưa ra được lúc này, hoặc null khi một trong hai cờ tắt hay Admin đặt thưởng hoặc trần tháng bằng 0. */
export async function readGuestInviteOffer(config: ConfigReader): Promise<GuestInviteOffer | null> {
  const [enabled, rules] = await Promise.all([config.get<unknown>(GUEST_INVITE_ENABLED_KEY, false), readViralRules(config)]);
  if (enabled !== true || !rules.enabled || rules.points <= 0 || rules.monthlyCap <= 0) return null;
  return { points: rules.points, minOrderAmount: rules.minOrder };
}

type RawDb = Pick<Prisma.TransactionClient, '$queryRaw'>;

/** `userId`, hoặc một phiên khách đã gộp vào nó (qua bao nhiêu lần gộp cũng tính), đã từng nhận link mời của khách vãng lai. */
export async function invitedAsGuest(db: RawDb, userId: string): Promise<boolean> {
  const rows = await db.$queryRaw<{ marked: boolean }[]>`
    WITH RECURSIVE family AS (
      SELECT ${userId}::text AS id
      UNION
      SELECT u.id FROM users u JOIN family f ON u."mergedIntoId" = f.id
    )
    SELECT EXISTS (SELECT 1 FROM guest_referral_invites i JOIN family f ON f.id = i."userId") AS marked`;
  return rows[0]?.marked === true;
}

export const phoneVerified = (u: { phone: string | null; phoneVerifiedAt: Date | null }): boolean => u.phone !== null && u.phoneVerifiedAt !== null;

/** Thưởng của người mời này đang bị giữ: từng mời khi là khách vãng lai mà chưa xác minh SĐT. Thẻ mời không được hứa điểm. */
export async function inviterRewardHeld(db: RawDb, userId: string, u: { phone: string | null; phoneVerifiedAt: Date | null }): Promise<boolean> {
  return !phoneVerified(u) && (await invitedAsGuest(db, userId));
}

type HoldDb = RawDb & Pick<Prisma.TransactionClient, 'user' | 'referralRewardHold'>;

/**
 * Giữ lại việc xét thưởng của đơn `orderId` khi người mời thuộc diện trên mà chưa xác minh SĐT. Trả true khi đã giữ: nơi gọi không xét thưởng
 * nào. Gọi lặp hay song song chỉ có một dòng theo đơn.
 */
export async function holdForUnverifiedGuestInviter(db: HoldDb, orderId: string, referredById: string): Promise<boolean> {
  const referrerId = await resolveMergedUserId(db as Prisma.TransactionClient, referredById);
  if (!referrerId) return false;
  const referrer = await db.user.findUnique({ where: { id: referrerId }, select: { phone: true, phoneVerifiedAt: true } });
  if (!referrer || !(await inviterRewardHeld(db, referrerId, referrer))) return false;
  await db.referralRewardHold.createMany({ data: [{ orderId }], skipDuplicates: true });
  return true;
}

/**
 * Các đơn đang chờ đã xét được: người mời hiện tại có SĐT xác minh, hoặc bạn được mời không còn người mời (gộp phiên khách tự mời đã cắt liên
 * kết) nên chỉ cần bỏ dòng chờ. Gộp tài khoản luôn trỏ thẳng `referredById` về tài khoản đích nên chỉ cần dò thêm một bậc.
 */
export async function releasableHolds(db: RawDb, limit: number): Promise<string[]> {
  const rows = await db.$queryRaw<{ orderId: string }[]>`
    SELECT h."orderId"
      FROM referral_reward_holds h
      JOIN orders o ON o.id = h."orderId"
      JOIN users friend ON friend.id = o."userId"
      LEFT JOIN users r ON r.id = friend."referredById"
      LEFT JOIN users t ON t.id = r."mergedIntoId"
     WHERE r.id IS NULL
        OR ((CASE WHEN t.id IS NULL THEN r.phone ELSE t.phone END) IS NOT NULL
            AND (CASE WHEN t.id IS NULL THEN r."phoneVerifiedAt" ELSE t."phoneVerifiedAt" END) IS NOT NULL)
     ORDER BY h."triedAt" ASC NULLS FIRST, h."createdAt" ASC, h."orderId" ASC
     LIMIT ${limit}`;
  return rows.map((r) => r.orderId);
}
