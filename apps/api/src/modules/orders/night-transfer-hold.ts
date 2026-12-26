import type { Prisma } from '@prisma/client';
import { startOfVnDay } from '../../common/vn-time';

/**
 * Chuyển khoản được ghép qua Pancake, lượt đối soát dự phòng chạy 10–15 phút: đơn chuyển khoản chỉ bị huỷ sau hạn giữ hàng cộng
 * chừng này. Khách thấy hạn chưa cộng ân hạn (sớm hơn), nên khoảng ân hạn chỉ làm khách an toàn hơn.
 */
export const FLASH_HOLD_BANK_TRANSFER_GRACE_MS = 30 * 60_000;

/**
 * Tiền chuyển khoản do nhân viên xác nhận, mà từ 21:00 tới 08:00 giờ VN thì không ai trực. Đơn chuyển khoản mà lượt tự huỷ rơi vào lúc đó
 * được giữ tới 12:00 trưa kế tiếp, để người trực buổi sáng kịp xác nhận. Lượt huỷ chạy sau hạn (tối đa bằng khoảng ân hạn), nên khung hạn được
 * giữ bắt đầu sớm hơn 21:00 đúng chừng đó: [20:30, 08:00). Tính từ hạn gốc lúc đọc, không ghi lại vào đơn: đơn đặt trước khi có luật này
 * cũng được giữ, và đơn đổi cách trả thì theo đúng cách trả hiện tại.
 */
const HOUR = 3_600_000;
const STAFF_LEAVE_AT = 21 * HOUR;
const NIGHT_FROM = STAFF_LEAVE_AT - FLASH_HOLD_BANK_TRANSFER_GRACE_MS;
const NIGHT_TO = 8 * HOUR;
const RELEASE_AT = 12 * HOUR;
const DAY = 24 * HOUR;
/** Từ 20:30 tới 12:00 trưa hôm sau. */
export const NIGHT_HOLD_SPAN_MS = DAY - NIGHT_FROM + RELEASE_AT;

/** Hạn gốc `at` (mili-giây) sau khi áp luật giữ qua đêm. */
export function holdPastNight(at: number): number {
  const day = startOfVnDay(new Date(at)).getTime();
  const sinceMidnight = at - day;
  if (sinceMidnight >= NIGHT_FROM) return day + DAY + RELEASE_AT;
  if (sinceMidnight < NIGHT_TO) return day + RELEASE_AT;
  return at;
}

/** Khoảng hạn gốc còn đang được giữ tại `now`: `holdPastNight(hạn) > now` khi hạn ở tương lai hoặc nằm trong khoảng này. Null từ 12:00 tới 20:30. */
export function nightHoldWindow(now: Date): { gte: Date; lt: Date } | null {
  const day = startOfVnDay(now).getTime();
  const sinceMidnight = now.getTime() - day;
  if (sinceMidnight >= RELEASE_AT && sinceMidnight < NIGHT_FROM) return null;
  const evening = sinceMidnight >= NIGHT_FROM ? day : day - DAY;
  return { gte: new Date(evening + NIGHT_FROM), lt: new Date(evening + DAY + NIGHT_TO) };
}

/** Bỏ đơn chuyển khoản có hạn chung (`createdAt` + `ttlHours`) đang được giữ qua đêm tại `now`. Rỗng khi không có gì đang giữ. */
export function ttlNotHeldWhere(now: Date, ttlHours: number): Prisma.OrderWhereInput {
  const w = nightHoldWindow(now);
  if (!w) return {};
  const ttl = ttlHours * HOUR;
  return { NOT: { paymentMethod: 'BANK_TRANSFER', createdAt: { gte: new Date(w.gte.getTime() - ttl), lt: new Date(w.lt.getTime() - ttl) } } };
}

/** Bỏ đơn chuyển khoản có hạn giữ hàng riêng (`paymentHoldUntil`) đang được giữ qua đêm tại `now`. Mảng để trải vào `AND`. */
export function holdUntilNotHeldWhere(now: Date): Prisma.OrderWhereInput[] {
  const w = nightHoldWindow(now);
  if (!w) return [];
  // Không viết bằng NOT: cột này thường NULL, và NOT của một điều kiện NULL loại luôn đơn đó khỏi lượt quét.
  return [{ OR: [{ paymentMethod: { not: 'BANK_TRANSFER' } }, { paymentHoldUntil: null }, { paymentHoldUntil: { lt: w.gte } }, { paymentHoldUntil: { gte: w.lt } }] }];
}
