import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { endOfVnDay, formatVnDate, startOfVnDay, VN_OFFSET_MS } from '../../common/vn-time';
import { formatVnd } from '../orders/refund-destination';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';

/** Bộ lọc trạng thái của danh sách mã: đang chạy (đã tới ngày bắt đầu), sắp diễn ra (còn bật, chưa tới ngày bắt đầu), đã tắt, đã hết hạn. */
export const COUPON_LIST_STATUSES = ['active', 'upcoming', 'inactive', 'expired'] as const;
export type CouponListStatus = (typeof COUPON_LIST_STATUSES)[number];

/** Mã % từ mức này trở lên bắt buộc có Giảm tối đa: 100% không trần là gõ nhầm hoặc mã lộ ra là mất cả đơn. */
export const COUPON_PERCENT_NEEDS_CAP = 50;

/**
 * Mã ẩn nhận qua thẻ (scope CLAIM, kể cả mã thuộc lô) bắt buộc có tổng lượt: mã chung in trên thẻ bị đăng lên nhóm mạng xã
 * hội mà không có trần thì số lượt nhận, số lượt dùng và tổng tiền giảm đều không giới hạn.
 */
export function assertClaimUsageLimit(coupon: { scope?: string; batch?: string | null }, usageLimit: number | null | undefined): void {
  if (coupon.scope !== 'CLAIM' && !coupon.batch) return;
  if (usageLimit == null || usageLimit < 1) {
    throw new BadRequestException('Mã nhận qua thẻ phải có Tổng lượt nhận từ 1 trở lên: mã lộ ra ngoài mà không có trần thì bị nhận và dùng không giới hạn.');
  }
}

/** Độ dài tối đa của tên hiển thị ở kho mã (vừa một dòng tiêu đề thẻ ở khổ 375). */
export const COUPON_TITLE_MAX = 60;

/**
 * Chỉ mã CLAIM chung mới hiện ở kho mã: mã scope khác đã nằm sẵn trong ví khách đủ điều kiện (nhận là vô nghĩa), còn mã thuộc lô
 * thẻ in là mã riêng từng thẻ, liệt kê công khai thì ai cũng nhận được. Tắt (`false`) hay không nhắc tới thì không chặn, để
 * gỡ khỏi kho luôn làm được. Cặp với CHECK `coupons_listed_claim_only_chk` ở DB.
 */
export function assertListable(coupon: { scope?: string; batch?: string | null }, listed: boolean | undefined): void {
  if (listed !== true) return;
  if (coupon.batch) throw new BadRequestException('Mã thuộc lô thẻ in là mã riêng từng thẻ, không hiện ở mục Nhận mã được.');
  if (coupon.scope !== 'CLAIM') throw new BadRequestException('Chỉ mã nhận qua thẻ (phạm vi CLAIM) mới hiện ở mục Nhận mã; mã loại khác đã nằm sẵn trong ví khách đủ điều kiện.');
}

/** Tên hiển thị: cắt khoảng trắng, rỗng thì bỏ (null). */
export function cleanCouponTitle(title: string | null | undefined): string | null {
  const t = title?.trim();
  return t ? t : null;
}

/**
 * Ngày giờ admin nhập → mốc UTC theo giờ Việt Nam. `IsDateString` nhận cả '2026-12-12' lẫn '2026-12-12T23:59:59' (không múi giờ),
 * mà `new Date()` trần hiểu ngày thuần là 00:00 UTC (= 07:00 VN: mã "hết hạn 12/12" chết lúc 7 giờ sáng, mã "12/12 đến 12/12" bị
 * báo kết thúc trước bắt đầu) và giờ không múi giờ theo TZ máy chủ. Chuỗi có múi giờ (form web gửi +07:00) giữ nguyên thời điểm.
 * Chỉ ngày thuần: bắt đầu = 00:00 VN, hết hạn = 23:59:59.999 VN của ngày đó.
 */
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const LOCAL_DATETIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/;
/** 'YYYY-MM-DD' có phải ngày lịch có thật (đọc xuôi rồi in ngược ra đúng chuỗi cũ). */
function isRealCalendarDate(ymd: string): boolean {
  const t = new Date(`${ymd}T00:00:00.000Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === ymd;
}

export function parseCouponInstant(input: string, edge: 'start' | 'end'): Date {
  const s = input.trim();
  let d: Date;
  // V8 đọc lỏng ngày cuối tháng ('2026-02-30' thành 02/03): mã hết hạn lệch vài ngày mà không báo lỗi. Ngày phải là ngày lịch có thật.
  if (/^\d{4}-\d{2}-\d{2}/.test(s) && !isRealCalendarDate(s.slice(0, 10))) {
    throw new BadRequestException('Ngày giờ không đọc được. Nhập theo dạng 2026-12-12 hoặc 2026-12-12T23:59:59+07:00.');
  }
  if (DATE_ONLY.test(s)) {
    const dayStart = new Date(`${s}T00:00:00.000Z`);
    d = new Date(dayStart.getTime() - VN_OFFSET_MS);
    if (edge === 'end' && !Number.isNaN(d.getTime())) d = endOfVnDay(d);
  } else if (LOCAL_DATETIME.test(s)) {
    d = new Date(`${s.replace(' ', 'T')}${s.length === 16 ? ':00' : ''}+07:00`);
  } else {
    d = new Date(s);
  }
  if (Number.isNaN(d.getTime())) throw new BadRequestException('Ngày giờ không đọc được. Nhập theo dạng 2026-12-12 hoặc 2026-12-12T23:59:59+07:00.');
  return d;
}

/** Luật tiền và ngày chung cho mọi mã admin tạo (từng mã ở tab Voucher, lô mã thẻ hộp hàng). */
export function assertCouponInput(data: {
  type: 'PERCENT' | 'AMOUNT' | 'FREESHIP';
  value: number;
  minOrder?: number;
  maxDiscount?: number;
  startAt: Date;
  endAt: Date;
  scope?: string;
  usageLimit?: number | null;
}): void {
  assertClaimUsageLimit({ scope: data.scope }, data.usageLimit);
  const now = new Date();
  // Form để trống "Bắt đầu" thì web gửi giờ tạo: ngày kết thúc đã qua phải nói "đã qua", không nói "sau ngày bắt đầu".
  if (data.startAt <= now && data.endAt <= now) throw new BadRequestException('Ngày hết hạn đã qua — mã tạo ra sẽ không dùng được. Chọn ngày hết hạn từ hôm nay trở đi.');
  if (data.endAt <= data.startAt) throw new BadRequestException('Ngày kết thúc phải sau ngày bắt đầu.');
  if (data.type !== 'FREESHIP' && data.value <= 0) throw new BadRequestException('Mức giảm phải lớn hơn 0.');
  if (data.type === 'PERCENT' && data.value >= COUPON_PERCENT_NEEDS_CAP && !data.maxDiscount) {
    throw new BadRequestException(`Mã giảm từ ${COUPON_PERCENT_NEEDS_CAP}% phải đặt Giảm tối đa (đ) để một đơn lớn không được giảm gần hết.`);
  }
  if (data.type === 'AMOUNT' && data.minOrder && data.value >= data.minOrder) {
    throw new BadRequestException(
      `Mức giảm ${formatVnd(data.value)} phải nhỏ hơn đơn tối thiểu ${formatVnd(data.minOrder)} — không thì đơn ở mức tối thiểu được giảm hết tiền hàng. ` +
        'Kiểm tra lại số 0 của hai ô.',
    );
  }
}

/** Người bấm tạo/sửa mã: nhân viên (STAFF) hay quản trị viên; `system` khi gọi từ job/seed. */
export interface CouponActor {
  id: string;
  staff: boolean;
}
export const SYSTEM_ACTOR: CouponActor = { id: 'system', staff: false };

export const actorLabel = (actor: CouponActor) => `${actor.staff ? 'Nhân viên' : 'Admin'} ${actor.id}`;

/** Nhân viên Marketing tạo mã cho khách, không tự cấp hay gia hạn mã cá nhân của chính mình. */
export function assertNotOwnCoupon(actor: CouponActor, ownerId: string | undefined): void {
  if (actor.staff && ownerId && ownerId === actor.id) {
    throw new ForbiddenException('Không tạo hay sửa mã giảm giá cá nhân của chính mình — nhờ quản trị viên.');
  }
}

/** Id ghi vào createdById / updatedById: lời gọi từ job (SYSTEM_ACTOR) không có người. */
export const actorUserId = (actor: CouponActor): string | null => (actor === SYSTEM_ACTOR ? null : actor.id);

export const STAFF_COUPON_MAX_PERCENT_KEY = 'coupon.staff_max_percent';
export const STAFF_COUPON_MAX_PERCENT_DEFAULT = 30;
export const STAFF_COUPON_MAX_AMOUNT_KEY = 'coupon.staff_max_amount_vnd';
export const STAFF_COUPON_MAX_AMOUNT_DEFAULT = 100_000;
export const STAFF_COUPON_MAX_USAGE_KEY = 'coupon.staff_max_usage';
export const STAFF_COUPON_MAX_USAGE_DEFAULT = 1000;
export const STAFF_COUPON_DAILY_BUDGET_KEY = 'coupon.staff_daily_budget_vnd';
export const STAFF_COUPON_DAILY_BUDGET_DEFAULT = 10_000_000;

export interface StaffCouponCaps {
  maxPercent: number;
  maxAmount: number;
  maxUsage: number;
  dailyBudget: number;
}

/** Giá trị cấu hình hỏng (không phải số dương) thì dùng mặc định: trần không bao giờ tự mở. */
export async function loadStaffCouponCaps(config: Pick<SystemConfigService, 'get'>): Promise<StaffCouponCaps> {
  const [pct, amount, usage, budget] = await Promise.all([
    config.get<unknown>(STAFF_COUPON_MAX_PERCENT_KEY, STAFF_COUPON_MAX_PERCENT_DEFAULT),
    config.get<unknown>(STAFF_COUPON_MAX_AMOUNT_KEY, STAFF_COUPON_MAX_AMOUNT_DEFAULT),
    config.get<unknown>(STAFF_COUPON_MAX_USAGE_KEY, STAFF_COUPON_MAX_USAGE_DEFAULT),
    config.get<unknown>(STAFF_COUPON_DAILY_BUDGET_KEY, STAFF_COUPON_DAILY_BUDGET_DEFAULT),
  ]);
  const num = (v: unknown, fb: number, min: number) => (typeof v === 'number' && Number.isFinite(v) && v >= min ? v : fb);
  return {
    maxPercent: Math.min(num(pct, STAFF_COUPON_MAX_PERCENT_DEFAULT, Number.MIN_VALUE), 100),
    maxAmount: num(amount, STAFF_COUPON_MAX_AMOUNT_DEFAULT, Number.MIN_VALUE),
    maxUsage: Math.floor(num(usage, STAFF_COUPON_MAX_USAGE_DEFAULT, 1)),
    dailyBudget: num(budget, STAFF_COUPON_DAILY_BUDGET_DEFAULT, 0),
  };
}

/**
 * Mã nhân viên tạo hoặc sửa (kể cả từng mã của lô thẻ): mức giảm trong trần cấu hình và bắt buộc có tổng lượt dùng — mã
 * lộ ra ngoài mà không có trần là mất tiền không giới hạn.
 */
export function assertStaffCouponCaps(
  c: { type: string; value: number; maxDiscount?: number | null; usageLimit?: number | null },
  caps: StaffCouponCaps,
): void {
  const amount = formatVnd(caps.maxAmount);
  const deny = (msg: string) => new ForbiddenException(`${msg} Cần mức cao hơn thì nhờ quản trị viên tạo mã.`);
  if (c.type === 'PERCENT') {
    if (c.value > caps.maxPercent) throw deny(`Nhân viên tạo mã giảm tối đa ${caps.maxPercent}%.`);
    if (!c.maxDiscount) throw deny(`Mã giảm % do nhân viên tạo phải có Giảm tối đa (không quá ${amount}).`);
    if (c.maxDiscount > caps.maxAmount) throw deny(`Giảm tối đa của mã do nhân viên tạo không quá ${amount}.`);
  }
  if (c.type === 'AMOUNT' && c.value > caps.maxAmount) throw deny(`Nhân viên tạo mã giảm tối đa ${amount}.`);
  if (c.usageLimit == null || c.usageLimit < 1) throw deny('Mã do nhân viên tạo phải có Tổng lượt dùng.');
  if (c.usageLimit > caps.maxUsage) {
    throw deny(`Tổng lượt dùng của mã do nhân viên tạo không quá ${caps.maxUsage.toLocaleString('vi-VN')} lượt.`);
  }
}

/** Mức giảm tối đa của một lượt dùng: giảm tiền = giá trị, giảm % = Giảm tối đa, freeship = trần tiền của nhân viên. */
export function staffCouponPerUse(c: { type: string; value: number; maxDiscount?: number | null }, caps: StaffCouponCaps): number {
  if (c.type === 'AMOUNT') return c.value;
  if (c.type === 'PERCENT') return c.maxDiscount ?? caps.maxAmount;
  return caps.maxAmount;
}

/** Số tiền tối đa một mã có thể giảm ra ngoài: mức giảm một lượt × tổng lượt (thiếu tổng lượt thì tính bằng trần lượt). */
export function staffCouponExposure(
  c: { type: string; value: number; maxDiscount?: number | null; usageLimit?: number | null },
  caps: StaffCouponCaps,
): number {
  return staffCouponPerUse(c, caps) * (c.usageLimit ?? caps.maxUsage);
}

/**
 * Ngân sách khuyến mãi của mỗi nhân viên theo ngày VN: tổng số tiền tối đa có thể giảm của mọi mã người đó tạo trong ngày (kể
 * cả mã trong lô, mã đã tắt) và mọi item flash sale trong đợt người đó tạo trong ngày, cộng phần thêm, không vượt
 * `coupon.staff_daily_budget_vnd`. Phần thêm của lần sửa tính vào ngày tạo mã, nên sửa mã cũ cũng không vượt được ngân sách
 * của ngày đó. Gọi trong transaction ghi: khoá theo người tạo để hai yêu cầu song song không cùng lọt.
 */
export async function assertStaffDailyBudget(
  tx: Pick<Prisma.TransactionClient, '$executeRaw' | '$queryRaw'>,
  creatorId: string,
  day: Date,
  added: number,
  caps: StaffCouponCaps,
): Promise<void> {
  if (added <= 0) return;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`coupon.staff_budget:${creatorId}`}))`;
  const from = startOfVnDay(day);
  const to = new Date(from.getTime() + 24 * 60 * 60 * 1000);
  const rows = await tx.$queryRaw<{ used: bigint | number | null }[]>`
    SELECT ((
      SELECT COALESCE(SUM(
        (CASE "type" WHEN 'AMOUNT' THEN "value" WHEN 'PERCENT' THEN COALESCE("maxDiscount", ${caps.maxAmount}) ELSE ${caps.maxAmount} END)::bigint
        * COALESCE("usageLimit", ${caps.maxUsage})
      ), 0)
      FROM "coupons"
      WHERE "createdById" = ${creatorId} AND "createdAt" >= ${from} AND "createdAt" < ${to}
    ) + (
      -- Item flash không có ngày riêng: tính vào ngày tạo đợt, như phần thêm của lần sửa mã tính vào ngày tạo mã.
      SELECT COALESCE(SUM(GREATEST(COALESCE(v."salePrice", v."retailPrice") - fsi."flashPrice", 0)::bigint * fsi."quota"), 0)
      FROM "flash_sale_items" fsi
      JOIN "flash_sales" fs ON fs."id" = fsi."flashSaleId"
      JOIN "variations" v ON v."id" = fsi."variationId"
      WHERE fs."createdBy" = ${creatorId} AND fs."createdAt" >= ${from} AND fs."createdAt" < ${to}
    ))::bigint AS used`;
  const used = Number(rows[0]?.used ?? 0);
  if (used + added > caps.dailyBudget) {
    throw new BadRequestException(
      `Vượt ngân sách mã giảm giá và flash sale của nhân viên ngày ${formatVnDate(from)} (${formatVnd(caps.dailyBudget)}/người/ngày): ` +
        `phần này có thể giảm tới ${formatVnd(added)}, còn ${formatVnd(Math.max(caps.dailyBudget - used, 0))}. ` +
        'Cần hơn thì nhờ quản trị viên tạo.',
    );
  }
}

/**
 * Nhân viên chỉ sửa mã do nhân viên tạo. Mã quản trị viên tạo, mã hệ thống hay mã cũ (không rõ người tạo) giữ cho quản trị
 * viên: nhân viên không bật lại hay bỏ trần lượt của mã quản trị viên đã tắt.
 */
export async function assertStaffCreatedCoupons(
  prisma: Pick<PrismaService, 'user'>,
  creatorIds: readonly (string | null)[],
): Promise<void> {
  const deny = () => new ForbiddenException('Mã do quản trị viên hoặc hệ thống tạo — nhân viên không sửa được, nhờ quản trị viên.');
  if (creatorIds.length === 0 || creatorIds.some((id) => !id)) throw deny();
  const ids = [...new Set(creatorIds as string[])];
  const creators = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, role: true } });
  if (creators.length !== ids.length || creators.some((u) => u.role !== 'STAFF')) throw deny();
}

/**
 * Nhân viên không bật lại mã/lô mà quản trị viên đã tắt: người sửa cuối (`updatedById`) của mã đang tắt là ADMIN thì chỉ ADMIN ghi được mã đó.
 * Nhân viên tự tắt thì người sửa cuối là chính nhân viên nên vẫn tự bật được; `updatedById` rỗng giữ như trước.
 */
export async function assertNotDisabledByAdmin(
  prisma: Pick<PrismaService, 'user'>,
  updaterIds: readonly (string | null | undefined)[],
  noun: 'mã' | 'lô',
): Promise<void> {
  const ids = [...new Set(updaterIds.filter((id): id is string => !!id))];
  if (ids.length === 0) return;
  const users = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, role: true } });
  if (users.some((u) => u.role === 'ADMIN')) throw new ForbiddenException(`Quản trị viên đã tắt ${noun} này, nhờ quản trị viên bật lại.`);
}
