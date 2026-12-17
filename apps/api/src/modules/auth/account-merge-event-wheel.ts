import type { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/**
 * Vòng quay sự kiện khi gộp tài khoản: lượt, lần quay và quà trúng đi theo người về tài khoản đích (đơn đã sang đích, nên quà
 * trong đơn huỷ sau này cũng về đích). Lượt chào mừng một lần cho mỗi khách: đích đã có thì phần chào mừng chưa quay của nguồn bỏ đi, không cộng trùng.
 * Rương mốc trùng (cùng sự kiện, cùng mốc) ở lại nguồn vì khoá duy nhất (sự kiện, khách, mốc) không cho hai dòng ở đích.
 */
export async function moveEventWheelRows(tx: Tx, gid: string, tid: string): Promise<void> {
  // Chỉ bỏ phần lượt chào mừng của nguồn còn chưa quay (số dư của nguồn trong sự kiện đó): phần đã quay giữ lại để tổng sau gộp
  // vẫn bằng đích + nguồn trừ phần chào mừng trùng, không làm mất lượt đích đã có.
  await tx.$executeRaw`
    UPDATE "seasonal_event_ticket_ledger" g
       SET delta = g.delta - LEAST(g.delta, GREATEST((SELECT COALESCE(SUM(delta), 0) FROM "seasonal_event_ticket_ledger" s
                                                       WHERE s."userId" = ${gid} AND s."eventId" = g."eventId"), 0))
     WHERE g."userId" = ${gid} AND g.reason = 'LOGIN_BONUS'
       AND EXISTS (SELECT 1 FROM "seasonal_event_ticket_ledger" t
                    WHERE t."userId" = ${tid} AND t."eventId" = g."eventId" AND t.reason = 'LOGIN_BONUS')`;
  await tx.$executeRaw`DELETE FROM "seasonal_event_ticket_ledger" WHERE "userId" = ${gid} AND reason = 'LOGIN_BONUS' AND delta = 0`;
  await tx.$executeRaw`UPDATE "seasonal_event_ticket_ledger" SET "userId" = ${tid} WHERE "userId" = ${gid}`;
  await tx.$executeRaw`
    UPDATE "seasonal_event_spins" g SET "userId" = ${tid}
     WHERE g."userId" = ${gid}
       AND NOT (g."milestoneAt" IS NOT NULL AND EXISTS (SELECT 1 FROM "seasonal_event_spins" t
                 WHERE t."userId" = ${tid} AND t."eventId" = g."eventId" AND t."milestoneAt" = g."milestoneAt"))`;
  await tx.$executeRaw`UPDATE "seasonal_event_gift_claims" SET "userId" = ${tid} WHERE "userId" = ${gid}`;
}
