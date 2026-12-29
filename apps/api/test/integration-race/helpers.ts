import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { Prisma, type UserRole } from '@prisma/client';
import type { PrismaService } from '../../src/prisma/prisma.service';
import { applyWalletDelta } from '../../src/modules/wallet/wallet-ledger.service';
import { startOfVnDay } from '../../src/common/vn-time';

// Giữ log lỗi/cảnh báo của service (hữu ích khi điều tra), bỏ log/debug ồn ào.
Logger.overrideLogger(['error', 'warn']);

const ALNUM = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Mã ngẫu nhiên in hoa, đủ dài để parseMemberCode chấp nhận (≥ 8). */
export function randCode(len = 10): string {
  const bytes = randomBytes(len);
  let s = '';
  for (const b of bytes) s += ALNUM[b % ALNUM.length];
  return s;
}

export async function createUser(
  prisma: PrismaService,
  data: Partial<Prisma.UserUncheckedCreateInput> & { role?: UserRole } = {},
) {
  return prisma.user.create({
    data: {
      referralCode: randCode(10),
      fullName: `IT ${randCode(4)}`,
      ...(data.phone && data.phoneVerifiedAt === undefined ? { phoneVerifiedAt: new Date('2026-01-01T00:00:00Z') } : {}),
      // Có SĐT mà không truyền zaloId: giữ tài khoản có Zalo, không thì isOtpOnlyAccount (zaloId null + SĐT) chặn mọi ca cấp quyền/đổi vai trò. Ca cần tài khoản chỉ OTP truyền `zaloId: null` rõ.
      ...(data.phone && data.zaloId === undefined ? { zaloId: `zalo_it_${randCode(10)}` } : {}),
      ...data,
    },
  });
}

/** User thật (zaloId Zalo, không phải guest_): cho các ca cần nhận Điểm Xanh từ điểm danh, nhiệm vụ, Season Pass. */
export function createRealUser(prisma: PrismaService, data: Partial<Prisma.UserUncheckedCreateInput> & { role?: UserRole } = {}) {
  return createUser(prisma, { zaloId: `zalo_it_${randCode(10)}`, ...data });
}

/** Đại lý kèm địa chỉ mặc định — đơn đại lý cần người nhận cho kho Pancake (DealerService.placeOrder). */
export async function createDealer(
  prisma: PrismaService,
  data: Partial<Prisma.UserUncheckedCreateInput> = {},
) {
  const user = await createUser(prisma, { role: 'DEALER', ...data });
  await prisma.address.create({
    data: {
      userId: user.id,
      recipient: 'Dai ly IT',
      phone: '0911000000',
      street: '2 Duong IT',
      ward: 'Phuong IT',
      district: '',
      province: 'Ha Noi',
      provinceCode: '84_VN01',
      districtCode: '',
      wardCode: '00001',
      isDefault: true,
    },
  });
  return user;
}

/** Upsert SystemConfig trực tiếp (trước khi service đọc — SystemConfigService cache 60s). */
export async function setConfig(prisma: PrismaService, key: string, value: Prisma.InputJsonValue) {
  const category = key.includes('.') ? key.slice(0, key.indexOf('.')) : 'misc';
  await prisma.systemConfig.upsert({
    where: { key },
    update: { value },
    create: { key, value, category },
  });
}

/**
 * Ghim tạm một khoá cấu hình và trả hàm khôi phục đúng giá trị trước đó (xoá dòng nếu trước đó chưa có). Spec ghim tỉ giá điểm
 * phải khôi phục: DB dùng chung mà để lại loyalty.vnd_per_point_redeem = 1000 thì seed/migration sau đó thấy tỉ giá cũ.
 */
export async function pinConfig(prisma: PrismaService, key: string, value: Prisma.InputJsonValue): Promise<() => Promise<void>> {
  const prev = await prisma.systemConfig.findUnique({ where: { key } });
  await setConfig(prisma, key, value);
  return async () => {
    if (prev) await prisma.systemConfig.update({ where: { key }, data: { value: prev.value as Prisma.InputJsonValue } });
    else await prisma.systemConfig.deleteMany({ where: { key } });
  };
}

/**
 * Tắt luật đơn sỉ (tối thiểu 3 triệu, phí giao dưới 5 triệu, khoá mua chịu quá hạn) cho spec không kiểm luật đó nhưng đặt
 * đơn đại lý vài trăm nghìn để thử kho, hạn mức, khoá. Trả hàm khôi phục như pinConfig.
 */
export async function pinDealerOrderRulesOff(prisma: PrismaService): Promise<() => Promise<void>> {
  const restores = [
    await pinConfig(prisma, 'dealer.min_order_value_vnd', 0),
    await pinConfig(prisma, 'dealer.shipping_fee_below_threshold_vnd', 0),
    await pinConfig(prisma, 'dealer.block_credit_when_overdue', false),
  ];
  return async () => {
    for (const restore of restores.reverse()) await restore();
  };
}

/**
 * Đơn dựng thẳng ở DELIVERED mặc định đã xong việc sau giao (có mốc deliveredEffectsAt), như đơn đi qua setStatus thật: nếu không,
 * DB dùng chung đầy đơn "giao mà chưa xong việc" và cron chạy lại / Sức khoẻ hệ thống của spec khác thấy chúng. Ca cần đơn chưa
 * xong thì truyền `deliveredEffectsAt: null`.
 */
export async function createOrder(
  prisma: PrismaService,
  data: Partial<Prisma.OrderUncheckedCreateInput> & { userId: string },
) {
  const total = data.total ?? 100_000;
  const effectsDone =
    data.status === 'DELIVERED' && data.deliveredEffectsAt === undefined ? { deliveredEffectsAt: data.deliveredAt ?? new Date() } : {};
  // Đơn dựng thẳng ở CANCELLED/RETURNED cũng đã xong phần đảo sau commit (như đơn qua setStatus thật); ca cần đơn chưa xong truyền
  // `reversalEffectsAt: null`.
  const reversalDone =
    (data.status === 'CANCELLED' || data.status === 'RETURNED') && data.reversalEffectsAt === undefined ? { reversalEffectsAt: new Date() } : {};
  return prisma.order.create({
    data: {
      code: `IT${Date.now()}${randCode(5)}`,
      type: 'RETAIL',
      status: 'CONFIRMED',
      subtotal: total,
      total,
      paymentMethod: 'COD',
      paymentStatus: 'UNPAID',
      shippingAddress: {
        recipient: 'Khach IT',
        phone: '0900000000',
        street: '1 Duong IT',
        ward: 'Phuong IT',
        district: '',
        province: 'Ha Noi',
        provinceCode: '84_VN01',
        districtCode: '',
        wardCode: '00001',
      },
      ...effectsDone,
      ...reversalDone,
      ...data,
    },
  });
}

/**
 * Đánh dấu xong việc sau giao cho mọi đơn DELIVERED còn thiếu mốc (đơn spec khác lật thẳng bằng prisma.order.update hoặc giao
 * qua setStatus với việc sau giao giả lập lỗi). Spec đọc Sức khoẻ hệ thống gọi trước mỗi ca để chỉ thấy sự cố của chính nó.
 */
export async function markDeliveredEffectsDone(prisma: PrismaService) {
  await prisma.$executeRaw`
    UPDATE "orders" SET "deliveredEffectsAt" = COALESCE("deliveredAt", now())
     WHERE "status" = 'DELIVERED' AND "deliveredEffectsAt" IS NULL`;
}

/** Như markDeliveredEffectsDone cho đơn CANCELLED/RETURNED còn thiếu mốc reversalEffectsAt (cron chạy lại phần đảo của spec khác). */
export async function markReversalEffectsDone(prisma: PrismaService) {
  await prisma.$executeRaw`
    UPDATE "orders" SET "reversalEffectsAt" = now()
     WHERE "status" IN ('CANCELLED', 'RETURNED') AND "reversalEffectsAt" IS NULL`;
}

/** Tóm tắt Promise.allSettled: số fulfilled/rejected + message các lỗi (để in khi assert fail). */
export function summarize<T>(results: PromiseSettledResult<T>[]) {
  const fulfilled = results.filter((r): r is PromiseFulfilledResult<T> => r.status === 'fulfilled');
  const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  return {
    fulfilled,
    rejected,
    errors: rejected.map((r) => {
      const e = r.reason as { name?: string; message?: string; code?: string };
      return `${e?.name ?? 'Error'}${e?.code ? `[${e.code}]` : ''}: ${e?.message ?? String(r.reason)}`;
    }),
  };
}

/**
 * Tách các lời gọi `notify` giả của một đơn: `customer` là mã tin gửi khách, `staff` là người nhận tin đơn mới cho nhân viên. DB dùng chung còn
 * ADMIN của spec khác nên số tin nhân viên không cố định; ca chống trùng kiểm mỗi người không quá một tin.
 */
export function orderNotices(calls: unknown[][], code: string): { customer: string[]; staff: string[] } {
  const mine = calls.filter((c) => (c[2] as { order_code?: string } | undefined)?.order_code === code);
  return {
    customer: mine.filter((c) => c[1] !== 'OPS_ORDER_NEW').map((c) => String(c[1])),
    staff: mine.filter((c) => c[1] === 'OPS_ORDER_NEW').map((c) => String(c[0])),
  };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Đóng băng riêng `Date` (timer vẫn thật) ở 12:00 hôm nay giờ VN, để dữ liệu của spec và service tự đọc đồng hồ cùng rơi vào một
 * ngày. Lấy hôm nay chứ không một ngày cố định: now() của DB và createdAt do Prisma sinh vẫn là giờ thật. Trả lại bằng `jest.useRealTimers()`.
 */
export const pinVnNoon = () =>
  jest.useFakeTimers({
    now: startOfVnDay().getTime() + 12 * 3_600_000,
    doNotFake: [
      'hrtime',
      'nextTick',
      'performance',
      'queueMicrotask',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'requestIdleCallback',
      'cancelIdleCallback',
      'setImmediate',
      'clearImmediate',
      'setInterval',
      'clearInterval',
      'setTimeout',
      'clearTimeout',
    ],
  });

/**
 * Rào chắn tất định cho pre-check "đọc ngoài tx": N lần gọi ĐẦU TIÊN của `obj[method]` chạy query
 * THẬT, nhưng KHÔNG ai nhận kết quả cho tới khi cả N query đã xong. Vì không caller nào qua được
 * pre-check trước khi mọi pre-check đã đọc DB, tất cả đều thấy "chưa có" và lao vào bước ghi →
 * chứng minh chính ràng buộc DB (unique/guard) chặn kẻ thua, chứ không phải pre-check may mắn tuần
 * tự hoá (vd pool nguội: 1 caller chạy hết trên kết nối ấm trước khi các kết nối mới kịp mở).
 * Các lần gọi sau N đi thẳng (vd re-read sau P2002). Trả về spy (mockRestore khi xong).
 */
export function barrierOnFirstCalls<T extends object, K extends keyof T>(obj: T, method: K, n: number) {
  const original = (obj[method] as unknown as (...a: unknown[]) => unknown).bind(obj);
  let calls = 0;
  let done = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return jest.spyOn(obj as any, method as any).mockImplementation(async (...args: unknown[]) => {
    const idx = calls++;
    let result: unknown;
    let error: unknown;
    let failed = false;
    try {
      result = await original(...args);
    } catch (e) {
      failed = true;
      error = e;
    }
    if (idx < n) {
      done += 1;
      if (done === n) release();
      await gate;
    }
    if (failed) throw error;
    return result;
  });
}

/**
 * Mở sẵn nhiều kết nối trong pool Prisma để các request "đồng thời" thật sự chạy song song ở DB.
 * Mở mới quá ~20 kết nối cùng lúc qua Docker Desktop có thể treo hàng giây (P2028 ở tx đầu), nên khởi động trước đủ.
 */
export async function warmPool(prisma: PrismaService, connections = 20) {
  await Promise.all(Array.from({ length: connections }, () => prisma.$queryRaw`SELECT pg_sleep(0.05)::text AS s`));
}

/**
 * Xoá dữ liệu một spec đã tạo (khách và mọi dòng của họ, sản phẩm/biến thể, đợt giờ vàng), theo thứ tự khoá ngoại RESTRICT: đợt
 * giờ vàng còn hiệu lực hay đơn/sổ của khách thử ở lại DB dùng chung làm sai các spec sau liệt kê giờ vàng hay quét đơn.
 */
export async function deleteItData(
  prisma: PrismaService,
  ids: { userIds?: string[]; productIds?: string[]; flashSaleIds?: string[] },
) {
  const userIds = ids.userIds ?? [];
  const productIds = ids.productIds ?? [];
  const flashSaleIds = ids.flashSaleIds ?? [];
  const orders = Prisma.sql`SELECT "id" FROM "orders" WHERE "userId" = ANY(${userIds}::text[])`;
  const variations = Prisma.sql`SELECT "id" FROM "variations" WHERE "productId" = ANY(${productIds}::text[])`;
  // Hội thoại chat CSKH trỏ users bằng RESTRICT; tin và lượt chuyển theo hội thoại, xoá con trước cha.
  const supportConvs = Prisma.sql`SELECT "id" FROM "support_conversations" WHERE "userId" = ANY(${userIds}::text[])`;
  await prisma.$executeRaw`DELETE FROM "support_messages" WHERE "conversationId" IN (${supportConvs})`;
  await prisma.$executeRaw`DELETE FROM "support_forwards" WHERE "conversationId" IN (${supportConvs})`;
  await prisma.$executeRaw`DELETE FROM "support_conversations" WHERE "userId" = ANY(${userIds}::text[])`;
  await prisma.$executeRaw`DELETE FROM "return_requests" WHERE "userId" = ANY(${userIds}::text[])`;
  await prisma.$executeRaw`
    DELETE FROM "waste_events"
    WHERE "actorUserId" = ANY(${userIds}::text[])
       OR "requestId" IN (SELECT "id" FROM "waste_requests" WHERE "userId" = ANY(${userIds}::text[]))
       OR "giftRedemptionId" IN (SELECT "id" FROM "waste_gift_redemptions" WHERE "userId" = ANY(${userIds}::text[]))`;
  // Mọi bảng tham chiếu users/đơn/sản phẩm/biến thể bằng khoá ngoại RESTRICT (ON DELETE CASCADE/SET NULL tự dọn theo).
  for (const table of [
    'waste_gift_redemptions',
    'waste_requests',
    'waste_point_staff',
    'waste_user_flags',
    'points_transactions',
    'wallet_transactions',
    'coin_transactions',
    'flash_sale_purchases',
    'affiliate_links',
    'cashback_clicks',
    'cashback_transactions',
    'ctv_milestone_claims',
    'dealer_applications',
    'dealer_order_templates',
    'payouts',
    'xu_points_conversions',
  ]) {
    await prisma.$executeRaw`DELETE FROM ${Prisma.raw(`"${table}"`)} WHERE "userId" = ANY(${userIds}::text[])`;
  }
  await prisma.$executeRaw`
    DELETE FROM "pos_point_credits" WHERE "memberId" = ANY(${userIds}::text[]) OR "staffUserId" = ANY(${userIds}::text[])`;
  await prisma.$executeRaw`
    DELETE FROM "reviews" WHERE "userId" = ANY(${userIds}::text[]) OR "productId" = ANY(${productIds}::text[])`;
  await prisma.$executeRaw`DELETE FROM "order_customer_refunds" WHERE "orderId" IN (${orders})`;
  await prisma.$executeRaw`DELETE FROM "merchant_payout_lines" WHERE "orderId" IN (${orders})`;
  await prisma.$executeRaw`DELETE FROM "commissions" WHERE "affiliateUserId" = ANY(${userIds}::text[]) OR "orderId" IN (${orders})`;
  await prisma.$executeRaw`DELETE FROM "orders" WHERE "userId" = ANY(${userIds}::text[])`;
  await prisma.$executeRaw`DELETE FROM "flash_sales" WHERE "id" = ANY(${flashSaleIds}::text[])`;
  await prisma.$executeRaw`DELETE FROM "flash_sale_items" WHERE "variationId" IN (${variations})`;
  await prisma.$executeRaw`DELETE FROM "cart_items" WHERE "variationId" IN (${variations})`;
  await prisma.$executeRaw`
    DELETE FROM "merchant_pancake_links" WHERE "productId" = ANY(${productIds}::text[]) OR "variationId" IN (${variations})`;
  await prisma.$executeRaw`DELETE FROM "storefront_items" WHERE "productId" = ANY(${productIds}::text[])`;
  await prisma.$executeRaw`DELETE FROM "users" WHERE "id" = ANY(${userIds}::text[])`;
  await prisma.$executeRaw`DELETE FROM "products" WHERE "id" = ANY(${productIds}::text[])`;
}

/** Dựng lại lệnh rút ngân hàng REQUESTED như dữ liệu cũ trước khi bỏ rút tiền (trừ ví gross, Payout net + phí 3.000đ). */
export async function legacyBankWithdraw(prisma: PrismaService, userId: string, amount: number) {
  const fee = 3_000;
  return prisma.$transaction(async (tx) => {
    const created = await tx.payout.create({
      data: { userId, amount: amount - fee, fee, method: 'BANK', bankInfo: { bank: 'VCB' }, status: 'REQUESTED' },
    });
    await applyWalletDelta(tx, {
      userId,
      delta: -amount,
      type: 'WITHDRAW',
      refType: 'PAYOUT',
      refId: created.id,
      reason: `Rút về ngân hàng (phí ${fee}đ)`,
    });
    return { payoutId: created.id };
  });
}

/**
 * Dựng lại lệnh rút hoa hồng về ngân hàng REQUESTED như dữ liệu cũ (API rút đã bỏ): cùng khoá tháng, cùng cách tính thuế cộng dồn và
 * cùng cách gán lô như nhánh BANK từng có trong requestPayout, để test từ chối/duyệt lệnh cũ và thuế cộng dồn vẫn chạm đường thật.
 */
export async function legacyBankCommissionPayout(
  prisma: PrismaService,
  affiliate: Pick<import('../../src/modules/affiliate/affiliate.service').AffiliateService, 'lockPitMonth' | 'personalIncomeTax'>,
  userId: string,
  taxId?: string,
) {
  return prisma.$transaction(async (tx) => {
    const now = new Date();
    await affiliate.lockPitMonth(tx, userId, now);
    const rows = await tx.commission.findMany({ where: { affiliateUserId: userId, status: 'APPROVED', payoutBatchId: null }, select: { id: true, amount: true } });
    const total = rows.reduce((s, c) => s + c.amount, 0);
    if (total <= 0) throw new Error('Không có hoa hồng khả dụng');
    const taxWithheld = await affiliate.personalIncomeTax(tx, userId, total, now);
    if (taxId) await tx.user.update({ where: { id: userId }, data: { personalTaxId: taxId } });
    const payout = await tx.payout.create({
      data: {
        userId,
        amount: total - taxWithheld,
        grossAmount: total,
        taxWithheld,
        taxId: taxId ?? null,
        method: 'BANK',
        bankInfo: { bankName: 'VCB', accountNumber: '0123456789', accountName: 'CTV IT' },
        status: 'REQUESTED',
        requestedAt: now,
      },
    });
    const marked = await tx.commission.updateMany({ where: { id: { in: rows.map((r) => r.id) }, status: 'APPROVED', payoutBatchId: null }, data: { payoutBatchId: payout.id } });
    if (marked.count !== rows.length) throw new Error('Dữ liệu hoa hồng đã thay đổi');
    return payout;
  });
}

let phoneSeq = Math.floor(Math.random() * 1e8);
/**
 * Số điện thoại duy nhất cho khách thử (`users.phone` là khoá duy nhất). Đếm tăng từ một mốc ngẫu nhiên mỗi lần nạp file thay vì theo
 * đồng hồ: hai lần tạo trong cùng một mili giây không đụng nhau. `prefix` là đầu số (hai chữ số) để một ca cần nhiều khách khác dạng.
 */
export function uniquePhone(prefix = '09'): string {
  return `${prefix}${String(phoneSeq++ % 1e8).padStart(8, '0')}`;
}

/** Thêm tham số kết nối vào DATABASE_URL dù URL gốc đã có `?` hay chưa (CI có `?schema=public`, máy cục bộ có thể không). */
export function withDbUrlParams(url: string, params: Record<string, string>): string {
  const u = new URL(url);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u.toString();
}
