import type { Logger } from '@nestjs/common';
import { touchCartRow } from '../cart/cart-touch';
import { moveEventWheelRows } from './account-merge-event-wheel';
import { Prisma, type User } from '@prisma/client';
import { isLockBusy, LOCK_BUSY_MESSAGE } from '../../common/lock-busy';
import { applyWalletDelta } from '../wallet/wallet-ledger.service';
import { renameMergedMilestones, revokeReferralRewardForReferee } from '../wallet/referral-reward';
import type { ReferralNotice } from '../wallet/referral-notify';
import { FIRST_ORDER_REVOKE_PREFIX, revokeFirstOrderRewardOnMerge } from '../referral/first-order-reward';

/**
 * Lõi chuyển dữ liệu khi gộp một tài khoản (nguồn) vào tài khoản khác (đích), dùng chung cho hai đường:
 *  - AuthService.mergeGuestInto: phiên khách vãng lai gộp vào tài khoản Zalo lúc đăng nhập;
 *  - AccountMergeService (admin, W81-04): tài khoản Email gộp vào tài khoản Zalo khi khách gắn Zalo đã thuộc tài khoản kia.
 * Mọi hàm chạy trong MỘT interactive transaction của người gọi, theo đúng thứ tự: lockMergeRows → lockSourceBalances →
 * (người gọi kiểm nguồn/đích) → moveAccountRows → moveBalances → retireSource → rewireReferrals. Thứ tự khoá và từng câu SQL
 * giữ nguyên như bản gốc trong mergeGuestInto (các race-spec gộp khách chứng minh), chỉ tách ra để đường admin dùng lại.
 */

type Tx = Prisma.TransactionClient;

/** Khoá advisory theo transaction của mọi lần gộp phiên khách (quy ước pg_advisory_xact_lock(hashtext(...)) của repo). */
export const GUEST_MERGE_LOCK_KEY = 'auth.merge_guest';

/** Số bước tối đa khi dò chuỗi người mời của tài khoản đích lúc gộp (xem bước 10 của mergeGuestInto). */
export const MERGE_ANCESTOR_CAP = 1000;

/**
 * Hạn của tx gộp phía Prisma: maxWait = chờ lấy kết nối pool, timeout = Prisma huỷ tx khi quá hạn. timeout KHÔNG cắt một câu
 * đang chờ khoá (P2028 chỉ tới khi câu đó trả về), nên tx gộp còn tự đặt lock_timeout/statement_timeout ở Postgres
 * (MERGE_LOCK_TIMEOUT, MERGE_STATEMENT_TIMEOUT): lần gộp xếp hàng sau một lần gộp chậm (khoá chung) hay sau một tx giữ dòng lâu
 * bỏ cuộc sau vài giây, trả kết nối pool, client nhận lỗi "đang bận, thử lại". Bình thường một lần gộp mất vài chục ms.
 */
export const MERGE_TX_OPTIONS = { maxWait: 2_000, timeout: 5_000 } as const;
export const MERGE_LOCK_TIMEOUT = '2s';
export const MERGE_STATEMENT_TIMEOUT = '5s';
export const MERGE_BUSY_MESSAGE = LOCK_BUSY_MESSAGE;

/** Lần gộp thua vì tranh khoá, thử lại là qua (tx đã rollback nên không đổi gì). */
export const isMergeBusy = isLockBusy;

/**
 * Thứ tự khoá dòng users khi gộp: người được mời trước người mời (cạnh a → b khi a.referredById = b, cả hai trong tập),
 * cùng chiều mọi đường thưởng/thu hồi giới thiệu (lockReferee rồi lockReferrer). Tập này trước gộp không có vòng (người
 * mời luôn có trước). Hoà thì theo id để hai lần gộp cùng chạm một dòng khoá cùng thứ tự.
 */
export function referralLockOrder(rows: { id: string; referredById: string | null }[]): string[] {
  const ids = new Set(rows.map((r) => r.id));
  const pending = new Map<string, number>([...ids].map((id) => [id, 0]));
  for (const r of rows) {
    if (r.referredById && ids.has(r.referredById) && r.referredById !== r.id) {
      pending.set(r.referredById, (pending.get(r.referredById) ?? 0) + 1);
    }
  }
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out: string[] = [];
  while (pending.size > 0) {
    const ready = [...pending].filter(([, n]) => n === 0).map(([id]) => id).sort();
    const next = ready[0] ?? [...pending.keys()].sort()[0]!;
    pending.delete(next);
    out.push(next);
    const parent = byId.get(next)?.referredById;
    if (parent && pending.has(parent)) pending.set(parent, (pending.get(parent) ?? 1) - 1);
  }
  return out;
}

/**
 * Bước khoá của mọi lần gộp: hạn chờ khoá/câu lệnh, khoá chung xếp các lần gộp nối tiếp, rồi khoá dòng theo đúng thứ tự
 * chống vòng chờ với trả hàng, huỷ đơn, đặt đơn và thưởng. `gid` là tài khoản nguồn, `tid` là tài khoản đích.
 */
export async function lockMergeRows(tx: Tx, gid: string, tid: string): Promise<void> {
  // Mọi lần gộp chạy nối tiếp nhau. Tập dòng users của hai lần gộp có thể chồng nhau (khách G2 mời khách G1, cả hai gộp
  // vào cùng T) và thứ tự người-được-mời-trước của mỗi lần chỉ nhất quán trong tập của chính nó ⇒ hai lần gộp xen kẽ có
  // thể khoá ngược chiều (40P01). Khoá chung chấp nhận được: gộp chỉ xảy ra một lần mỗi khách lúc đăng nhập Zalo, tx
  // ngắn. Khoá này chỉ xếp các lần gộp với nhau (đường khác không lấy nó); với trả hàng, huỷ đơn, đặt đơn và thưởng, chính
  // thứ tự khoá dòng bên dưới mới chống vòng chờ.
  await tx.$queryRaw`SELECT set_config('lock_timeout', ${MERGE_LOCK_TIMEOUT}, true), set_config('statement_timeout', ${MERGE_STATEMENT_TIMEOUT}, true)`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${GUEST_MERGE_LOCK_KEY}))`;
  // Khoá advisory theo khách của RestockAlertsService.subscribe (restock-sub:<userId>), lấy theo thứ tự id đã sort và TRƯỚC mọi khoá dòng bên dưới:
  // subscribe lấy khoá này rồi mới INSERT restock_alerts (khoá ngoại cần FOR KEY SHARE trên dòng users), nên gộp giữ users FOR UPDATE rồi mới chờ khoá
  // này là chờ ngược chiều (40P01). Giữ cả hai khoá tới hết giao dịch để một lượt đăng ký song song không chen vào giữa lúc kiểm dòng chờ của đích
  // và lúc chuyển ở moveAccountRows (khoá duy nhất một phần vẫn là chốt cuối).
  for (const id of [gid, tid].sort()) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`restock-sub:${id}`}))`;
  // Khoá người dùng của vòng quay (cùng khoá với quay, nhận lượt, trả đơn), theo thứ tự id: một lượt quay đang chạy trên tài khoản nguồn
  // không được chen giữa lúc gộp tính phần lượt chào mừng chưa dùng và lúc chuyển sổ. Lấy trước khoá dòng users, cùng chiều với đường quay (khoá vòng quay rồi mới chạm users).
  // Bỏ qua tài khoản đã gộp xong (đọc sau khoá chung nên thấy mọi lần gộp trước đã commit): lần gộp trùng không làm gì (người gọi dừng khi
  // thấy nguồn đã gộp), mà lần duyệt trả đuổi theo chủ (lockWheelUserOfOwner) có thể đang giữ khoá của chủ cũ và chờ khoá của đích. Lấy cả
  // hai theo thứ tự id là chờ ngược chiều khi đích có id nhỏ hơn (40P01).
  const retired = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "users" WHERE "id" IN (${gid}, ${tid}) AND "mergedIntoId" IS NOT NULL`;
  for (const id of [gid, tid].sort()) {
    if (retired.some((r) => r.id === id)) continue;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`event-wheel:user:${id}`}, 0))`;
  }
  // Thứ tự khoá như đường đảo tiền (yêu cầu trả → đơn → suất giờ vàng → users): khoá dòng khách trước rồi mới chuyển
  // đơn/yêu cầu trả thì đảo chiều với lần duyệt đang giữ yêu cầu + đơn và chờ ví/điểm của khách ⇒ 40P01 (UAT R6-SYNC-2).
  await tx.$queryRaw`SELECT "id" FROM "return_requests" WHERE "userId" = ${gid} ORDER BY "id" FOR NO KEY UPDATE`;
  await tx.$queryRaw`SELECT "id" FROM "orders" WHERE "userId" = ${gid} ORDER BY "id" FOR NO KEY UPDATE`;
  // Khoản hoàn (bước 3 chuyển chủ): sau đơn vì ghi khoản tiền về muộn khoá đơn trước, trước users vì khách chọn nhận về Ví ghi khoản hoàn rồi mới cộng Ví.
  await tx.$queryRaw`SELECT "id" FROM "order_customer_refunds" WHERE "userId" = ${gid} ORDER BY "id" FOR NO KEY UPDATE`;
  // Giỏ của khách (bước 1 xoá) và của target (nhận dòng của khách): đặt đơn khoá giỏ của người đặt trước mọi khoá khác rồi
  // mới chạm users. Gộp khoá users rồi mới xoá giỏ khách là chờ ngược chiều với lần khách đang đặt (40P01). Lần target
  // đang đặt chỉ dọn đúng các dòng nó đã đọc, nhưng bước 1 cộng dồn dòng khách trùng biến thể vào chính dòng đó: không chờ
  // giỏ của target thì phần cộng dồn bị xoá theo (r13-merge-checkout-lock.race-spec). FOR UPDATE: dòng giỏ của khách bị
  // xoá. Đổi lại gộp chờ cả lần target đang đặt (quá lock_timeout ⇒ 503 "đang bận").
  await tx.$queryRaw`SELECT "id" FROM "carts" WHERE "userId" IN (${gid}, ${tid}) ORDER BY "id" FOR UPDATE`;
  // Suất giờ vàng đã mua (bước 6 cộng dồn vào dòng của target): huỷ/trả đơn của target hoàn suất rồi mới ghi users của target,
  // nên gộp khoá users trước rồi mới ghi dòng suất là chờ ngược chiều ⇒ 40P01 (merge-reversal-flash-lock.race-spec). Chỉ khoá
  // đúng các dòng bước 6 ghi (của khách, và của target trùng suất với khách), theo suất rồi khách: cùng chiều với lần
  // hoàn suất của huỷ/trả đơn (khoá theo id suất) và với checkout.
  await tx.$queryRaw`
    SELECT "id" FROM "flash_sale_purchases"
     WHERE "userId" = ${gid}
        OR ("userId" = ${tid}
            AND "flashSaleItemId" IN (SELECT "flashSaleItemId" FROM "flash_sale_purchases" WHERE "userId" = ${gid}))
     ORDER BY "flashSaleItemId", "userId"
     FOR NO KEY UPDATE`;
  // Dòng users: khách, target và những người khách đã mời (đổi referredById ở bước 10), người được mời trước người mời
  // (referralLockOrder). Khoá target còn xếp hàng hai khách khác nhau cùng gộp vào một target để bước kiểm trùng bên
  // dưới thấy dòng của lần gộp trước. Cạnh theo người mời đã quy qua mergedIntoId, như lần cấp thưởng khoá người được
  // mời rồi người mời ĐÃ QUY (khách B còn trỏ khách A đã gộp vào T: cấp thưởng khoá B rồi T, gộp B vào T cũng phải vậy).
  const circle = await tx.$queryRaw<{ id: string; referredById: string | null }[]>`
    SELECT u."id", COALESCE(p."mergedIntoId", u."referredById") AS "referredById"
      FROM "users" u LEFT JOIN "users" p ON p."id" = u."referredById"
     WHERE u."id" IN (${gid}, ${tid}) OR u."referredById" = ${gid}`;
  for (const id of referralLockOrder(circle)) {
    if (id === gid || id === tid) await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${id} FOR UPDATE`;
    else await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${id} FOR NO KEY UPDATE`;
  }
}

/** Số dư và nguồn chạm đầu của tài khoản nguồn, đọc dưới khoá dòng (FOR UPDATE) sau lockMergeRows. */
export interface LockedMergeSource {
  zaloId: string | null;
  pointsBalance: number;
  pointsConvertedBalance: number;
  pointsMarketplaceBalance: number;
  walletBalance: number;
  cashbackPending: number;
  firstTouchSource: string | null;
  firstTouchCampaign: string | null;
  firstTouchAt: Date | null;
}

export async function lockSourceBalances(tx: Tx, gid: string): Promise<LockedMergeSource | undefined> {
  const lockedGuest = await tx.$queryRaw<LockedMergeSource[]>`SELECT "zaloId", "pointsBalance", "pointsConvertedBalance", "pointsMarketplaceBalance", "walletBalance", "cashbackPending",
            "firstTouchSource", "firstTouchCampaign", "firstTouchAt"
      FROM "users" WHERE "id" = ${gid} FOR UPDATE`;
  return lockedGuest[0];
}

/**
 * Bước 1–7: chuyển dòng của nguồn sang đích (giỏ, địa chỉ, đơn, sổ điểm, giới hạn lượt, đổi rác, game). Dòng trùng khoá
 * unique với đích được xử lý TRƯỚC bằng câu SQL tập hợp (cộng dồn, đổi khoá, hoặc để lại ở nguồn).
 */
export async function moveAccountRows(tx: Tx, gid: string, tid: string): Promise<void> {
  const mergedPrefix = `MERGED:${gid}:`;

  // 1) Giỏ hàng — dòng không trùng biến thể được REPARENT (giữ nguyên id, vì màn thanh toán
  //    có thể đã chọn sẵn `itemIds` trước khi ensurePhone() chạy); dòng trùng biến thể cộng dồn
  //    vào dòng của target rồi xoá dòng khách (unique [cartId, variationId]).
  const guestCart = await tx.cart.findUnique({ where: { userId: gid }, select: { id: true } });
  if (guestCart) {
    const targetCart = await tx.cart.upsert({ where: { userId: tid }, create: { userId: tid }, update: {} });
    const summed = await tx.$executeRaw`
      UPDATE "cart_items" t SET "quantity" = t."quantity" + g."quantity"
        FROM "cart_items" g
       WHERE t."cartId" = ${targetCart.id} AND g."cartId" = ${guestCart.id} AND g."variationId" = t."variationId"`;
    await tx.$executeRaw`
      DELETE FROM "cart_items" g
       WHERE g."cartId" = ${guestCart.id}
         AND EXISTS (SELECT 1 FROM "cart_items" t WHERE t."cartId" = ${targetCart.id} AND t."variationId" = g."variationId")`;
    const moved = await tx.cartItem.updateMany({ where: { cartId: guestCart.id }, data: { cartId: targetCart.id } });
    if (summed > 0 || moved.count > 0) await touchCartRow(tx, targetCart.id, false);
    await tx.cart.delete({ where: { id: guestCart.id } });
  }

  // 2) Sổ địa chỉ — target đã có địa chỉ mặc định thì bỏ cờ mặc định của địa chỉ chuyển sang.
  const targetHasDefault = (await tx.address.count({ where: { userId: tid, isDefault: true } })) > 0;
  await tx.address.updateMany({
    where: { userId: gid },
    data: targetHasDefault ? { userId: tid, isDefault: false } : { userId: tid },
  });

  // 3) Đơn, yêu cầu đổi trả, cashback, lượt dùng coupon: không có unique theo userId.
  //    Chuyển lượt dùng coupon để perUserLimit tính cả lượt đã dùng ở phiên khách.
  await tx.order.updateMany({ where: { userId: gid }, data: { userId: tid } });
  // Khoản hoàn đi theo đơn: chủ mới phải thấy và chọn được nơi nhận, nếu không đơn hiện "Đã hoàn tiền" khi tiền chưa chuyển.
  await tx.orderCustomerRefund.updateMany({ where: { userId: gid }, data: { userId: tid } });
  await tx.returnRequest.updateMany({ where: { userId: gid }, data: { userId: tid } });
  await tx.cashbackClick.updateMany({ where: { userId: gid }, data: { userId: tid } });
  await tx.cashbackTransaction.updateMany({ where: { userId: gid }, data: { userId: tid } });
  await tx.couponRedemption.updateMany({ where: { userId: gid }, data: { userId: tid } });
  // Mã thẻ hộp hàng đã nhận (unique couponId + userId): đi theo lượt dùng ở trên; trùng mã thì giữ dòng của target.
  await tx.$executeRaw`
    UPDATE "coupon_claims" g SET "userId" = ${tid} WHERE g."userId" = ${gid}
       AND NOT EXISTS (SELECT 1 FROM "coupon_claims" t WHERE t."userId" = ${tid} AND t."couponId" = g."couponId")`;
  // Gói định kỳ phải theo địa chỉ đã chuyển ở bước 2 (subscriptions.service tạm dừng gói khi
  // address.userId !== sub.userId); lệnh rút bị từ chối hoàn tiền về payout.userId.
  await tx.subscription.updateMany({ where: { userId: gid }, data: { userId: tid } });
  // Hộp định kỳ (W209) đi cùng các món của nó: để hàng hộp ở khách cũ thì xoá khách đó (CASCADE) sẽ xoá hộp và SET NULL các món, thành gói lẻ giao tách đơn.
  await tx.subscriptionBox.updateMany({ where: { userId: gid }, data: { userId: tid } });
  await tx.payout.updateMany({ where: { userId: gid }, data: { userId: tid } });

  // 4) Điểm danh. Chuỗi hiển thị lấy từ hồ sơ Vườn của target (không đổi ở bước này); dòng loyalty_check_ins chỉ là
  //    sổ chốt chặn trùng ngày. Giữ nguyên luật cũ: chỉ chuyển ngày CŨ HƠN lần điểm danh gần nhất của target (target chưa từng điểm danh thì chuyển
  //    hết) — target không thừa hưởng chuỗi của khách. Ngày trùng/mới hơn ở lại khách (dayKey
  //    phải giữ định dạng ngày, không gắn tiền tố MERGED được).
  const movedCheckInDays = (
    await tx.$queryRaw<{ dayKey: string }[]>`
      UPDATE "loyalty_check_ins" g SET "userId" = ${tid}
       WHERE g."userId" = ${gid}
         AND NOT EXISTS (SELECT 1 FROM "loyalty_check_ins" t WHERE t."userId" = ${tid} AND t."dayKey" = g."dayKey")
         AND g."dayKey" < COALESCE((SELECT max(t."dayKey") FROM "loyalty_check_ins" t WHERE t."userId" = ${tid}), '9999-12-31')
      RETURNING g."dayKey"`
  ).map((r) => r.dayKey);

  // 5) Sổ điểm và sổ xu cũ (chỉ còn lịch sử, xu đã quy sang Điểm Xanh). Partial unique theo userId: điểm danh (userId, refId=ngày) WHERE
  //    refType='CHECKIN' và nhiệm vụ (userId, reason) WHERE refType='QUEST'. Dòng sổ CHECKIN
  //    chỉ giữ khoá ngày khi dòng điểm danh cùng ngày đã sang target ở bước 4; ngày ở lại khách
  //    thì dòng sổ đổi khoá thành MERGED:<guestId>:<ngày>. Nếu không, target có dòng sổ ngày D
  //    mà không có dòng điểm danh ngày D: màn điểm danh báo "chưa điểm danh" nhưng mọi lần bấm
  //    đều đụng unique sổ. Dòng QUEST trùng với target cũng đổi khoá như vậy. Giữ cả hai lượt
  //    đã cộng (Q-11), số dư bước 8 vẫn khớp tổng sổ.
  await tx.$executeRaw`
    UPDATE "points_transactions" g SET "refId" = ${mergedPrefix}::text || g."refId"
     WHERE g."userId" = ${gid} AND g."refType" = 'CHECKIN' AND g."refId" IS NOT NULL
       AND (g."refId" <> ALL(${movedCheckInDays}::text[])
            OR EXISTS (SELECT 1 FROM "points_transactions" t
                        WHERE t."userId" = ${tid} AND t."refType" = 'CHECKIN' AND t."refId" = g."refId"))`;
  await tx.$executeRaw`
    UPDATE "coin_transactions" g SET "reason" = ${mergedPrefix}::text || g."reason"
     WHERE g."userId" = ${gid} AND g."refType" = 'QUEST'
       AND EXISTS (SELECT 1 FROM "coin_transactions" t
                    WHERE t."userId" = ${tid} AND t."refType" = 'QUEST' AND t."reason" = g."reason")`;
  // PD-3: sổ điểm cũng có partial unique (userId, reason) WHERE refType='QUEST'.
  await tx.$executeRaw`
    UPDATE "points_transactions" g SET "reason" = ${mergedPrefix}::text || g."reason"
     WHERE g."userId" = ${gid} AND g."refType" = 'QUEST'
       AND EXISTS (SELECT 1 FROM "points_transactions" t
                    WHERE t."userId" = ${tid} AND t."refType" = 'QUEST' AND t."reason" = g."reason")`;
  await tx.pointsTransaction.updateMany({ where: { userId: gid }, data: { userId: tid } });
  await tx.coinTransaction.updateMany({ where: { userId: gid }, data: { userId: tid } });
  await renameMergedMilestones(tx, gid, tid);

  // 6) Bảng giới hạn lượt theo user. Flash sale: cộng dồn số đã mua để perUserLimit tính cả
  //    hai bên. Đánh giá: mỗi lần mua (đơn) một đánh giá và đơn của khách đã sang target ở trên, nên đánh giá đi theo
  //    đơn của nó; trùng khoá (target, SP, đơn) thì giữ của target.
  await tx.$executeRaw`
    UPDATE "flash_sale_purchases" t SET "quantity" = t."quantity" + g."quantity", "updatedAt" = now()
      FROM "flash_sale_purchases" g
     WHERE t."userId" = ${tid} AND g."userId" = ${gid} AND g."flashSaleItemId" = t."flashSaleItemId"`;
  await tx.$executeRaw`
    DELETE FROM "flash_sale_purchases" g
     WHERE g."userId" = ${gid}
       AND EXISTS (SELECT 1 FROM "flash_sale_purchases" t WHERE t."userId" = ${tid} AND t."flashSaleItemId" = g."flashSaleItemId")`;
  await tx.flashSalePurchase.updateMany({ where: { userId: gid }, data: { userId: tid } });
  await tx.$executeRaw`
    UPDATE "reviews" g SET "userId" = ${tid}, "guestAuthorName" = NULL
     WHERE g."userId" = ${gid}
       AND NOT EXISTS (SELECT 1 FROM "reviews" t
                        WHERE t."userId" = ${tid} AND t."productId" = g."productId" AND t."orderId" = g."orderId")`;

  // Danh sách theo dõi/nhắc: unique (userId, khoá), trùng thì giữ dòng của target.
  await tx.$executeRaw`
    UPDATE "wishlists" g SET "userId" = ${tid} WHERE g."userId" = ${gid}
       AND NOT EXISTS (SELECT 1 FROM "wishlists" t WHERE t."userId" = ${tid} AND t."productId" = g."productId")`;
  await tx.$executeRaw`
    UPDATE "flash_sale_reminders" g SET "userId" = ${tid} WHERE g."userId" = ${gid}
       AND NOT EXISTS (SELECT 1 FROM "flash_sale_reminders" t
                        WHERE t."userId" = ${tid} AND t."flashSaleItemId" = g."flashSaleItemId")`;
  await tx.$executeRaw`
    UPDATE "brand_follows" g SET "userId" = ${tid} WHERE g."userId" = ${gid}
       AND NOT EXISTS (SELECT 1 FROM "brand_follows" t WHERE t."userId" = ${tid} AND t."brandId" = g."brandId")`;
  await tx.$executeRaw`
    UPDATE "reorder_reminders" g SET "userId" = ${tid} WHERE g."userId" = ${gid}
       AND NOT EXISTS (SELECT 1 FROM "reorder_reminders" t
                        WHERE t."userId" = ${tid} AND t."variationId" = g."variationId")`;
  // Báo có hàng (khoá advisory restock-sub đã lấy ở lockMergeRows): khoá duy nhất MỘT PHẦN (userId, variationId) WHERE notifiedAt IS NULL (một đăng ký đang chờ cho mỗi khách và biến thể). Dòng đã báo
  // (notifiedAt có giá trị) không vướng khoá nên chuyển hết; dòng đang chờ chuyển khi đích chưa có dòng chờ cùng biến thể. Dòng chờ còn lại của nguồn
  // là bản trùng của dòng đích: bỏ đi, nếu để lại thì cron báo hàng gửi tin vào tài khoản đã gộp và khách không nhận.
  // Dòng ĐÃ BÁO mà tin THẬT SỰ đã gửi (nguồn có log INAPP restock:<id>) chuyển sang đích với roundId = NULL; dòng đã nhận mà cron chết trước khi gửi (không có log) GIỮ roundId để recoverStale gửi nốt cho đích. Lý do: nhật ký tin (notification_logs, dedupeKey restock:<id>) ở lại tài khoản nguồn, nên dòng mang
  // roundId ở đích bị recoverStale coi là "đã nhận mà chưa gửi" và báo lại khách một lần nữa. Dòng chờ không có roundId nên không đổi.
  // Số đăng ký chờ của đích có thể vượt RESTOCK_MAX_PENDING_PER_USER (20) sau gộp: chấp nhận (chỉ chặn đăng ký MỚI, không xoá đăng ký có sẵn của khách).
  await tx.$executeRaw`
    UPDATE "restock_alerts" g SET "userId" = ${tid},
           "roundId" = CASE WHEN g."notifiedAt" IS NOT NULL
                             AND EXISTS (SELECT 1 FROM "notification_logs" nl
                                          WHERE nl."userId" = ${gid} AND nl."channel" = 'INAPP' AND nl."templateCode" = 'RESTOCK_AVAILABLE'
                                            AND nl."payload"->>'dedupeKey' = 'restock:' || g."id")
                            THEN NULL ELSE g."roundId" END
     WHERE g."userId" = ${gid}
       AND (g."notifiedAt" IS NOT NULL
            OR NOT EXISTS (SELECT 1 FROM "restock_alerts" t
                            WHERE t."userId" = ${tid} AND t."variationId" = g."variationId" AND t."notifiedAt" IS NULL))`;
  await tx.$executeRaw`
    DELETE FROM "restock_alerts" g WHERE g."userId" = ${gid} AND g."notifiedAt" IS NULL
       AND EXISTS (SELECT 1 FROM "restock_alerts" t
                    WHERE t."userId" = ${tid} AND t."variationId" = g."variationId" AND t."notifiedAt" IS NULL)`;

  // Mua chung: CHỈ nhóm còn MỞ. Thành viên (unique (groupBuyId, userId)) chuyển sang đích; nhóm mà cả nguồn lẫn đích đã vào (một người hai tài khoản) giữ dòng đích,
  // bỏ dòng nguồn và trừ currentSize để số chỗ khớp số thành viên. Nhóm đã SUCCESS/FAILED để dòng nguồn YÊN: mã thưởng đã cấp là mã thật theo (nhóm, id nguồn)
  // và moveVouchers đã chuyển coupon USER_GROUP sang đích; chuyển dòng thì toView hiện mã GBUY-...-<id đích> không tồn tại (Mini tự áp mã đó thì lỗi) và cron
  // reconcileSuccessfulGroups có thể cấp mã THỨ HAI cho đích (nhân đôi tiền giảm).
  // Khoá hàng các nhóm OPEN có dòng của nguồn (hoặc do nguồn mở), theo thứ tự id: lượt UPDATE status/currentSize của nhóm (chốt đủ người, hết hạn) sẽ đợi giao dịch này xong,
  // nên bước dưới không đọc 'OPEN' cũ rồi chuyển/xoá dòng của nhóm vừa chốt. Dùng FOR NO KEY UPDATE: INSERT group_buy_members (khoá ngoại) lấy FOR KEY SHARE trên hàng nhóm,
  // FOR UPDATE sẽ xung đột với nó và gây deadlock khi khách vào đúng nhóm lúc đang gộp; NO KEY UPDATE vẫn chặn đổi status/currentSize mà không chặn thêm thành viên.
  // Phạm vi: chỉ khoá cửa sổ trong giao dịch gộp. Mã GBUY được cấp ở ngoài giao dịch (onSuccess/reconcile) nên một nhóm chốt ngay trước giao dịch này mà chưa cấp
  // xong mã vẫn có thể cấp theo dòng thành viên cũ; trường hợp đó nhóm đã SUCCESS nên dòng được để yên (xem trên).
  await tx.$queryRaw`
    SELECT gb."id" FROM "group_buys" gb
     WHERE gb."status" = 'OPEN'
       AND (gb."initiatorId" = ${gid} OR gb."id" IN (SELECT m."groupBuyId" FROM "group_buy_members" m WHERE m."userId" = ${gid}))
     ORDER BY gb."id" FOR NO KEY UPDATE`;
  await tx.$executeRaw`
    UPDATE "group_buy_members" g SET "userId" = ${tid} WHERE g."userId" = ${gid}
       AND EXISTS (SELECT 1 FROM "group_buys" gb WHERE gb."id" = g."groupBuyId" AND gb."status" = 'OPEN')
       AND NOT EXISTS (SELECT 1 FROM "group_buy_members" t WHERE t."userId" = ${tid} AND t."groupBuyId" = g."groupBuyId")`;
  await tx.$executeRaw`
    UPDATE "group_buys" gb SET "currentSize" = GREATEST(gb."currentSize" - 1, 0)
     WHERE gb."status" = 'OPEN' AND gb."id" IN (SELECT m."groupBuyId" FROM "group_buy_members" m WHERE m."userId" = ${gid})`;
  await tx.$executeRaw`
    DELETE FROM "group_buy_members" m WHERE m."userId" = ${gid}
       AND EXISTS (SELECT 1 FROM "group_buys" gb WHERE gb."id" = m."groupBuyId" AND gb."status" = 'OPEN')`;
  // Nhóm đã SUCCESS/FAILED giữ initiatorId cũ: nhóm đã chốt, không còn gì phụ thuộc người mở (cờ isOwner chỉ có nghĩa với nhóm còn mở).
  await tx.$executeRaw`UPDATE "group_buys" SET "initiatorId" = ${tid} WHERE "initiatorId" = ${gid} AND "status" = 'OPEN'`;

  // Sổ nhắc mua lại (refill_reminders): khoá duy nhất chỉ theo orderId nên chuyển hết, không trùng. Đơn đã chuyển sang đích; dòng SENT của nguồn mà ở lại
  // thì luật "mỗi khách một nhắc trong cửa sổ" (refill-reminder.service.ts, userGapSince) không thấy nhắc vừa gửi và khách có thể bị nhắc dồn.
  await tx.$executeRaw`UPDATE "refill_reminders" SET "userId" = ${tid} WHERE "userId" = ${gid}`;

  // 6b) Đổi rác lấy quà. Khoá users của cả hai bên đã giữ từ trên nên không cần khoá thêm. Khoá duy nhất (userId, idempotencyKey):
  //     đổi tên khoá của dòng khách trùng khoá với target TRƯỚC khi chuyển, một updateMany đụng khoá duy nhất sẽ huỷ cả tx và
  //     chặn mọi lần đăng nhập sau của khách.
  await tx.$executeRaw`
    UPDATE "waste_requests" g SET "idempotencyKey" = ${mergedPrefix}::text || g."idempotencyKey", "updatedAt" = now()
     WHERE g."userId" = ${gid}
       AND EXISTS (SELECT 1 FROM "waste_requests" t WHERE t."userId" = ${tid} AND t."idempotencyKey" = g."idempotencyKey")`;
  await tx.$executeRaw`
    UPDATE "waste_gift_redemptions" g SET "idempotencyKey" = ${mergedPrefix}::text || g."idempotencyKey"
     WHERE g."userId" = ${gid}
       AND EXISTS (SELECT 1 FROM "waste_gift_redemptions" t WHERE t."userId" = ${tid} AND t."idempotencyKey" = g."idempotencyKey")`;
  await tx.wasteRequest.updateMany({ where: { userId: gid }, data: { userId: tid } });
  await tx.wasteGiftRedemption.updateMany({ where: { userId: gid }, data: { userId: tid } });
  // Cờ: khoá/chặn sớm nhất thắng, mở khoá muộn nhất thắng (LEAST/GREATEST bỏ qua NULL).
  await tx.$executeRaw`
    INSERT INTO "waste_user_flags" ("userId", "shipLockedAt", "shipUnlockedAt", "blockedAt", "reason", "setByUserId", "updatedAt")
    SELECT ${tid}, g."shipLockedAt", g."shipUnlockedAt", g."blockedAt", g."reason", g."setByUserId", now()
      FROM "waste_user_flags" g WHERE g."userId" = ${gid}
    ON CONFLICT ("userId") DO UPDATE SET
      "shipLockedAt" = LEAST("waste_user_flags"."shipLockedAt", EXCLUDED."shipLockedAt"),
      "blockedAt" = LEAST("waste_user_flags"."blockedAt", EXCLUDED."blockedAt"),
      "shipUnlockedAt" = GREATEST("waste_user_flags"."shipUnlockedAt", EXCLUDED."shipUnlockedAt"),
      "reason" = COALESCE("waste_user_flags"."reason", EXCLUDED."reason"),
      "setByUserId" = COALESCE("waste_user_flags"."setByUserId", EXCLUDED."setByUserId"),
      "updatedAt" = now()`;
  await tx.$executeRaw`DELETE FROM "waste_user_flags" WHERE "userId" = ${gid}`;
  // Nhân viên điểm nhận: chuyển dòng ở điểm target chưa có dòng; dòng trùng điểm thì xoá, và nếu dòng xoá là OWNER đang hoạt động
  // thì nâng dòng của target lên OWNER SAU khi xoá để chỉ mục "một chủ mỗi điểm" (waste_point_staff_one_owner_key) luôn đúng.
  await tx.$executeRaw`
    UPDATE "waste_point_staff" g SET "userId" = ${tid}, "updatedAt" = now()
     WHERE g."userId" = ${gid}
       AND NOT EXISTS (SELECT 1 FROM "waste_point_staff" t WHERE t."userId" = ${tid} AND t."pointId" = g."pointId")`;
  const droppedStaff = await tx.$queryRaw<{ pointId: string; role: string; isActive: boolean }[]>`
    DELETE FROM "waste_point_staff" WHERE "userId" = ${gid} RETURNING "pointId", "role"::text AS "role", "isActive"`;
  for (const row of droppedStaff) {
    if (row.role !== 'OWNER' || !row.isActive) continue;
    await tx.$executeRaw`
      UPDATE "waste_point_staff" SET "role" = 'OWNER', "isActive" = true, "updatedAt" = now()
       WHERE "userId" = ${tid} AND "pointId" = ${row.pointId}`;
  }

  // 7) Game: chỉ chuyển nguyên cụm khi target chưa chơi (không có GameProfile, hoặc chỉ có hồ sơ rỗng). Cả hai
  //    cùng chơi thì giữ game của target, cụm của khách ở lại — ghép hai khu vườn (ô đất,
  //    cấp cây, chuỗi tưới) cần quyết định riêng.
  // Sổ nước thưởng đơn hàng đi theo đơn (đơn đã chuyển sang target ở trên), nên chuyển luôn dù hồ sơ game có chuyển hay không.
  await tx.gameWaterEvent.updateMany({ where: { userId: gid }, data: { userId: tid } });
  // Kỷ lục arcade đi theo người chơi chứ không theo khu vườn, nên gộp luôn dù hồ sơ game có chuyển hay không. Khoá duy nhất
  // (userId, gameId): game hai bên cùng có thì giữ điểm cao hơn và cộng số ván, game chỉ khách có thì chuyển nguyên dòng.
  await tx.$executeRaw`
    UPDATE "game_arcade_scores" t
       SET "bestScore" = GREATEST(t."bestScore", g."bestScore"), "plays" = t."plays" + g."plays",
           "lastRunAt" = GREATEST(t."lastRunAt", g."lastRunAt"), "updatedAt" = now()
      FROM "game_arcade_scores" g
     WHERE t."userId" = ${tid} AND g."userId" = ${gid} AND g."gameId" = t."gameId"`;
  await tx.$executeRaw`
    DELETE FROM "game_arcade_scores" g
     WHERE g."userId" = ${gid}
       AND EXISTS (SELECT 1 FROM "game_arcade_scores" t WHERE t."userId" = ${tid} AND t."gameId" = g."gameId")`;
  await tx.$executeRaw`UPDATE "game_arcade_scores" SET "userId" = ${tid}, "updatedAt" = now() WHERE "userId" = ${gid}`;
  // Hồ sơ game rỗng của target (do nước theo đơn hay Đổi rác tạo, chưa điểm danh/tưới/thu hoạch/mở lô) không phải "đã chơi":
  // thay bằng hồ sơ khách và cộng số giọt nước của nó vào, để khách không mất vườn chơi thử.
  const targetProfile = await tx.gameProfile.findUnique({ where: { userId: tid } });
  let targetPlays = targetProfile !== null;
  if (targetProfile && !targetProfile.lastCheckInAt && !targetProfile.lastWateredAt) {
    const treesPlanted = Number((targetProfile.ecoImpact as { treesPlanted?: unknown } | null)?.treesPlanted ?? 0);
    const [trees, plots, guestProfile] = await Promise.all([
      tx.plantedTree.count({ where: { userId: tid } }),
      tx.gardenPlot.count({ where: { userId: tid } }),
      tx.gameProfile.findUnique({ where: { userId: gid }, select: { userId: true } }),
    ]);
    if (treesPlanted === 0 && trees === 0 && plots === 0 && guestProfile) {
      await tx.gameProfile.delete({ where: { userId: tid } });
      // Vé giữ chuỗi khách đã mua bằng giọt và lượt quay tặng (thưởng giới thiệu) của hồ sơ đích đi theo sang hồ sơ khách, không mất.
      await tx.gameProfile.update({
        where: { userId: gid },
        data: {
          totalSeeds: { increment: targetProfile.totalSeeds },
          streakFreezes: { increment: targetProfile.streakFreezes },
          bonusSpins: { increment: targetProfile.bonusSpins },
        },
      });
      targetPlays = false;
    }
  }
  if (targetPlays) {
    // Hồ sơ khách ở lại khách (đích đã chơi), nhưng lượt quay tặng là của người: dồn sang đích rồi xoá ở khách để không quay được hai lần.
    await tx.$executeRaw`
      UPDATE "game_profiles" t SET "bonusSpins" = t."bonusSpins" + g."bonusSpins"
        FROM "game_profiles" g
       WHERE t."userId" = ${tid} AND g."userId" = ${gid} AND g."bonusSpins" > 0`;
    await tx.$executeRaw`UPDATE "game_profiles" SET "bonusSpins" = 0 WHERE "userId" = ${gid} AND "bonusSpins" > 0`;
  }
  if (!targetPlays) {
    await tx.gameProfile.updateMany({ where: { userId: gid }, data: { userId: tid } });
    await tx.plantedTree.updateMany({ where: { userId: gid }, data: { userId: tid } });
    await tx.gameSpin.updateMany({ where: { userId: gid }, data: { userId: tid } });
    await tx.$executeRaw`
      UPDATE "user_species" g SET "userId" = ${tid} WHERE g."userId" = ${gid}
         AND NOT EXISTS (SELECT 1 FROM "user_species" t WHERE t."userId" = ${tid} AND t."speciesId" = g."speciesId")`;
    await tx.$executeRaw`
      UPDATE "garden_plots" g SET "userId" = ${tid} WHERE g."userId" = ${gid}
         AND NOT EXISTS (SELECT 1 FROM "garden_plots" t WHERE t."userId" = ${tid} AND t."slot" = g."slot")`;
    await tx.$executeRaw`
      UPDATE "game_quiz_attempts" g SET "userId" = ${tid} WHERE g."userId" = ${gid}
         AND NOT EXISTS (SELECT 1 FROM "game_quiz_attempts" t
                          WHERE t."userId" = ${tid} AND t."quizId" = g."quizId" AND t."dayKey" IS NOT DISTINCT FROM g."dayKey")`;
    await tx.$executeRaw`
      UPDATE "mission_progress" g SET "userId" = ${tid} WHERE g."userId" = ${gid}
         AND NOT EXISTS (SELECT 1 FROM "mission_progress" t
                          WHERE t."userId" = ${tid} AND t."missionId" = g."missionId" AND t."cycleKey" = g."cycleKey")`;
    await tx.$executeRaw`
      UPDATE "user_season_passes" g SET "userId" = ${tid} WHERE g."userId" = ${gid}
         AND NOT EXISTS (SELECT 1 FROM "user_season_passes" t WHERE t."userId" = ${tid} AND t."seasonId" = g."seasonId")`;
  }
  // 8) Vòng quay sự kiện: đi theo người, dù hai bên có chơi game hay không.
  await moveEventWheelRows(tx, gid, tid);
}

/**
 * Bước 8. `targetProfile`: cột hồ sơ người gọi điền thêm cho đích (Zalo ID, tên, ảnh...), áp cùng câu UPDATE cộng số dư.
 * `walletReason`: lời ghi hai dòng sổ ví MERGE_OUT (nguồn) và MERGE_IN (đích).
 */
export async function moveBalances(
  tx: Tx,
  g: LockedMergeSource,
  gid: string,
  tid: string,
  opts: {
    lockedTarget: { firstTouchSource: string | null };
    walletReason: { out: string; in: string };
    targetProfile: Prisma.UserUpdateInput;
  },
): Promise<User> {
  const { lockedTarget } = opts;
  // 8) Số dư — cộng số dư đọc từ dòng khách ĐÃ KHOÁ ở trên; đồng bộ zaloId/tên/SĐT nếu target
  //    còn thiếu. Nhánh gộp theo SĐT (target là user web cũ, chưa có zaloId) cần gắn ĐÚNG
  //    zaloId vừa xác thực. Ví tiền đi qua sổ cái: một dòng MERGE_OUT ở khách, một dòng
  //    MERGE_IN ở target. Ví khách lỡ âm (dữ liệu cũ) giữ nguyên ở dòng khách: chuyển khoản
  //    âm sang target có thể bị chặn "không đủ" và làm hỏng cả lần đăng nhập.
  if (g.walletBalance > 0) {
    await applyWalletDelta(tx, {
      userId: gid,
      delta: -g.walletBalance,
      type: 'MERGE_OUT',
      refType: 'USER',
      refId: tid,
      reason: opts.walletReason.out,
    });
    await applyWalletDelta(tx, {
      userId: tid,
      delta: g.walletBalance,
      type: 'MERGE_IN',
      refType: 'USER',
      refId: gid,
      reason: opts.walletReason.in,
    });
  }
  const merged = await tx.user.update({
    where: { id: tid },
    data: {
      pointsBalance: { increment: g.pointsBalance },
      // Dòng sổ lô CONVERTED đã theo pointsTransaction.updateMany ở bước 5, nên số dư lô đi cùng.
      pointsConvertedBalance: { increment: g.pointsConvertedBalance },
      // Lô MARKETPLACE cũng theo sổ ở bước 5 (khách vãng lai không gửi mã đơn sàn được, nên thường là 0).
      pointsMarketplaceBalance: { increment: g.pointsMarketplaceBalance },
      // Xu đã quy sang Điểm Xanh và bị khoá ở DB (users_coins_frozen): không chuyển cột xu.
      cashbackPending: { increment: g.cashbackPending },
      ...opts.targetProfile,
      // Nguồn chạm đầu của khách sang đích chỉ khi đích còn trống (cả hai dòng đang bị khoá FOR UPDATE nên không ai
      // chen ngang); dòng khách giữ nguyên bản ghi của nó.
      ...(!lockedTarget.firstTouchSource && g.firstTouchSource
        ? { firstTouchSource: g.firstTouchSource, firstTouchCampaign: g.firstTouchCampaign, firstTouchAt: g.firstTouchAt }
        : {}),
    },
  });
  return merged;
}

/**
 * Bước 9: khoá dòng nguồn. `zaloId`: khoá đăng nhập mới của dòng nguồn (gộp khách đổi tên để giải phóng khoá thiết bị),
 * undefined thì giữ nguyên (gộp admin: khoá Email ở lại dòng nguồn để mã email đi theo mergedIntoId vào đích).
 */
export async function retireSource(tx: Tx, gid: string, tid: string, opts: { zaloId?: string }): Promise<void> {
  // 9) Khoá phiên khách: thu hồi refresh token còn sống, đổi zaloId để giải phóng
  //    "guest_h_<băm deviceId>" (thiết bị cần fallback khách lần sau sẽ tạo dòng MỚI) và đưa số dư
  //    về 0. zaloId mới cũng là dấu hiệu "đã gộp" cho request song song ở trên.
  await tx.refreshToken.updateMany({ where: { userId: gid, revokedAt: null }, data: { revokedAt: new Date() } });
  await tx.user.update({
    where: { id: gid },
    data: {
      ...(opts.zaloId !== undefined ? { zaloId: opts.zaloId } : {}),
      mergedIntoId: tid,
      // Refresh token vừa xoay trước lúc gộp còn trong khoảng ân hạn: chốt mốc để refresh() không cấp lại phiên cho khách.
      sessionsRevokedAt: new Date(),
      pointsBalance: 0,
      pointsConvertedBalance: 0,
      pointsMarketplaceBalance: 0,
      cashbackPending: 0,
    },
  });
}

/**
 * Bước 10: người nguồn đã mời chuyển sang đích; liên kết tự mời hay tạo vòng bị cắt và thưởng của nó bị thu. Trả tin báo người
 * mời cần gửi sau commit và danh sách người được mời bị cắt liên kết.
 */
export async function rewireReferrals(
  tx: Tx,
  gid: string,
  tid: string,
  logger: Pick<Logger, 'warn'>,
): Promise<{ notices: ReferralNotice[]; cut: string[] }> {
  const referralNotices: ReferralNotice[] = [];
  // 10) Danh tính giới thiệu (UAT R6 "khách là người mời"): người khách đã mời chuyển sang target, mã của khách quy về
  //     target qua mergedIntoId (bước 9), dòng thưởng/mốc đã theo sổ ở bước 5. Liên kết làm target tự mời mình hoặc tạo
  //     vòng (khách mời X, ..., X là tổ tiên giới thiệu của target) bị cắt và thưởng đã cấp cho nó bị thu ngay: vòng
  //     người được mời ↔ người mời làm hai lần trả hàng khoá ngược chiều nhau (40P01), tự mời thì người mời tự nhận
  //     thưởng. Khách được chính target mời (target tạo khách bằng mã của mình) cũng vậy. Khách được người khác mời: giữ
  //     nguyên (G6). So theo danh tính: dòng khách đã gộp trước đó là chính tài khoản đích của nó (mergedIntoId), nên khách
  //     G mời khách B rồi B gộp vào T trước G thì B cũng là T. Đọc lại sau khi đã khoá (người được mời, người mời của G).
  const identity = (row: { id: string; mergedIntoId: string | null }) => row.mergedIntoId ?? row.id;
  //     Chuỗi tổ tiên của target đọc bằng MỘT truy vấn đệ quy (tx đang giữ khoá gộp chung, không đi từng bước một), dừng
  //     ở MERGE_ANCESTOR_CAP bước. Khách đã mang mergedIntoId = target (bước 9) nên khi khách là tổ tiên của target chuỗi
  //     quay về target: CYCLE dừng ở đó và mọi danh tính trên vòng nằm trong `ancestors` (chỉ người được mời có danh tính
  //     trên vòng bị cắt). Chạm trần mà KHÔNG gặp vòng thì chuỗi tổ tiên dài hơn 1000 người, chỉ dựng được bằng hàng loạt
  //     phiên khách giả: coi là nghi vòng và cắt mọi người khách đã mời, vì không chứng minh được ai nằm ngoài chuỗi.
  const chain = await tx.$queryRaw<{ id: string; truncated: boolean }[]>`
    WITH RECURSIVE "chain"("id", "depth") AS (
      SELECT ${tid}::text, 0
      UNION ALL
      SELECT COALESCE(p."mergedIntoId", p."id"), c."depth" + 1
        FROM "chain" c
        JOIN "users" u ON u."id" = c."id"
        JOIN "users" p ON p."id" = u."referredById"
       WHERE c."depth" < ${MERGE_ANCESTOR_CAP}::int
    ) CYCLE "id" SET "isCycle" USING "path"
    SELECT c."id", (c."depth" = ${MERGE_ANCESTOR_CAP}::int AND NOT c."isCycle" AND u."referredById" IS NOT NULL) AS "truncated"
      FROM "chain" c JOIN "users" u ON u."id" = c."id"`;
  const ancestors = new Set(chain.map((c) => c.id));
  const truncated = chain.some((c) => c.truncated);
  const referees = await tx.$queryRaw<{ id: string; mergedIntoId: string | null }[]>`
    SELECT "id", "mergedIntoId" FROM "users" WHERE "referredById" = ${gid} ORDER BY "id" FOR NO KEY UPDATE`;
  const cyclic = referees.filter((r) => truncated || ancestors.has(identity(r))).map((r) => r.id);
  await tx.user.updateMany({
    where: { referredById: gid, ...(cyclic.length > 0 ? { id: { notIn: cyclic } } : {}) },
    data: { referredById: tid },
  });
  const [guestReferrer] = await tx.$queryRaw<{ id: string; mergedIntoId: string | null }[]>`
    SELECT p."id", p."mergedIntoId" FROM "users" u JOIN "users" p ON p."id" = u."referredById" WHERE u."id" = ${gid}`;
  const selfReferred = guestReferrer !== undefined && identity(guestReferrer) === tid;
  const cut = [...cyclic, ...(selfReferred ? [gid] : [])];
  // Tự mời: người được mời là chính T hoặc phiên khách của T, không có "bạn" nào để nêu tên.
  const hideFor = (refereeId: string) => (n: ReferralNotice): ReferralNotice =>
    n.kind === 'REVOKED' && (refereeId === gid || refereeId === tid) ? { ...n, hideFriend: true } : n;
  // Thưởng đơn đầu của liên kết bị cắt (cả phần phiên khách đã theo sổ sang T ở bước 5): tự mời không được giữ 100 + 100 điểm.
  const revokeFirstOrder = async (refereeId: string) => {
    const firstOrder = await revokeFirstOrderRewardOnMerge(tx, { refereeId, targetId: tid, refId: `MERGE:${gid}` });
    if (!firstOrder) return;
    referralNotices.push(...firstOrder.notices.map(hideFor(refereeId)));
    logger.warn(
      `Gộp ${gid} vào ${tid}: thu hồi thưởng đơn đầu của liên kết giới thiệu bị cắt (người được mời ${refereeId}), trừ ${firstOrder.revoked} điểm, nợ ${firstOrder.shortfall}.`,
    );
  };
  if (cut.length > 0) {
    await tx.user.updateMany({ where: { id: { in: cut } }, data: { referredById: null } });
    for (const refereeId of cut) {
      const revoked = await revokeReferralRewardForReferee(tx, refereeId, `MERGE:${gid}`);
      if (revoked) referralNotices.push(...revoked.notices.map(hideFor(refereeId)));
      await revokeFirstOrder(refereeId);
    }
  }
  // Liên kết của chính khách đã bị cắt ở một lần gộp TRƯỚC vào T (khách nằm trên vòng, lúc đó còn là phiên riêng nên giữ phần người
  // được mời như một người bạn thật). Nay sổ của khách sang T ở bước 5: khách cũng là T, thu nốt phần đó. Dấu: T giữ dòng thu hồi phía
  // người mời của khách (chỉ lần gộp vào T mới ghi dòng đó lên T).
  if (
    !cut.includes(gid) &&
    (await tx.pointsTransaction.findFirst({ where: { userId: tid, refType: 'REFERRAL', reason: `${FIRST_ORDER_REVOKE_PREFIX}REFERRER:${gid}` }, select: { id: true } }))
  ) {
    await revokeFirstOrder(gid);
  }

  return { notices: referralNotices, cut };
}
