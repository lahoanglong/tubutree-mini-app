import type { PrismaService } from '../../../prisma/prisma.service';

/** Sự kiện quan tâm / bỏ quan tâm OA trong webhook Zalo: `follower.id` là id người dùng theo OA, `user_id_by_app` trùng User.zaloId. */
const FOLLOW_EVENTS: Record<string, boolean> = { follow: true, unfollow: false };

/** Chuỗi khác rỗng, hoặc số nguyên an toàn (JSON.parse làm tròn số vượt 2^53 thành một id khác). */
function idOf(v: unknown): string | null {
  if (typeof v === 'string') return v.trim() === '' ? null : v;
  if (typeof v === 'number' && Number.isSafeInteger(v)) return String(v);
  return null;
}

/**
 * Ghi trạng thái quan tâm OA mới nhất để nhiệm vụ "Quan tâm Zalo OA" của vòng quay xác minh được khách Mini App (module event-quests).
 * Trả true khi đây là sự kiện follow/unfollow (đã xử lý xong, kể cả khi bỏ qua vì thiếu id), false khi là sự kiện khác.
 */
export async function recordOaFollow(
  prisma: Pick<PrismaService, 'zaloOaFollower'>,
  body: { event_name?: unknown; user_id_by_app?: unknown; follower?: { id?: unknown } | unknown },
): Promise<boolean> {
  if (typeof body.event_name !== 'string' || !Object.hasOwn(FOLLOW_EVENTS, body.event_name)) return false;
  const followed = FOLLOW_EVENTS[body.event_name]!;
  const appUserId = idOf(body.user_id_by_app);
  const follower = body.follower && typeof body.follower === 'object' ? (body.follower as { id?: unknown }) : {};
  const oaUserId = idOf(follower.id);
  if (!appUserId || !oaUserId) return true;
  await prisma.zaloOaFollower.upsert({
    where: { appUserId },
    create: { appUserId, oaUserId, followed },
    update: { oaUserId, followed },
  });
  return true;
}
