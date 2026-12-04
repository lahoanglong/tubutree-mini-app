/** Luật thuần của "hộp định kỳ" (W209). Dịch vụ gọi các hàm này trước khi ghi; không đụng DB. */

export const SUBSCRIPTION_BOX_ENABLED_KEY = 'subscriptions.box_enabled';
/** Tối đa món trong một hộp. */
export const MAX_BOX_ITEMS = 8;
/** Hộp cần ít nhất hai món: một món thì là gói lẻ. */
export const MIN_BOX_ITEMS = 2;

export interface BoxItemInput {
  variationId: string;
  quantity: number;
}

/** Lỗi luật hộp, trả về dạng chữ cho khách; null là hợp lệ. */
export function validateBoxItems(items: BoxItemInput[], opts: { existingCount?: number } = {}): string | null {
  const total = (opts.existingCount ?? 0) + items.length;
  if (items.length === 0) return 'Hộp cần ít nhất một món.';
  if (opts.existingCount === undefined && items.length < MIN_BOX_ITEMS) return `Hộp cần từ ${MIN_BOX_ITEMS} món, một món thì đặt định kỳ lẻ nhé.`;
  if (total > MAX_BOX_ITEMS) return `Một hộp có tối đa ${MAX_BOX_ITEMS} món.`;
  const seen = new Set<string>();
  for (const it of items) {
    if (seen.has(it.variationId)) return 'Mỗi món chỉ có một dòng trong hộp, hãy tăng số lượng thay vì thêm lại.';
    seen.add(it.variationId);
  }
  return null;
}

export interface BoxMemberSchedule {
  userId: string;
  addressId: string;
  intervalWeeks: number;
  paymentMethod: string;
  /** Ngày VN dạng YYYY-MM-DD của nextRunAt. */
  runDay: string;
}

/** Các gói cùng hộp phải trùng chủ, địa chỉ, chu kỳ, cách trả và ngày giao. Trả tên trường lệch đầu tiên, hoặc null. */
export function boxScheduleMismatch(members: BoxMemberSchedule[]): keyof BoxMemberSchedule | null {
  const [first, ...rest] = members;
  if (!first) return null;
  for (const m of rest) {
    for (const k of ['userId', 'addressId', 'intervalWeeks', 'paymentMethod', 'runDay'] as const) {
      if (m[k] !== first[k]) return k;
    }
  }
  return null;
}

export type BoxLineVerdict = 'ship' | 'skip_this_cycle' | 'detach_discontinued' | 'detach_partner';

/** Phân loại một món lúc ra đơn kỳ: giao, bỏ kỳ này (hết hàng, kỳ sau giao lại), hay tách khỏi hộp (ngừng bán / hàng đối tác). */
export function classifyBoxLine(line: { sellable: boolean; partnerOwned: boolean; inStock: boolean }): BoxLineVerdict {
  if (!line.sellable) return 'detach_discontinued';
  if (line.partnerOwned) return 'detach_partner';
  return line.inStock ? 'ship' : 'skip_this_cycle';
}

/**
 * Ngày giao kỳ tới khi bật lại hộp. Cùng luật với `SubscriptionsService.setStatus` của gói lẻ:
 * hẹn từ mai trở đi hoặc hẹn hôm nay mà cron chưa chạy thì giữ; còn ở tương lai (giờ lẻ cũ) thì 0h ngày mai; đã lỡ kỳ thì dời một chu kỳ từ hôm nay.
 */
export function resumeNextRunAt(p: { nextRunAt: Date; intervalWeeks: number; now: Date; todayVn: Date; cronHourVn: number }): Date {
  const tomorrowVn = new Date(p.todayVn.getTime() + 864e5);
  const cronStillToRunToday = p.now.getTime() < p.todayVn.getTime() + p.cronHourVn * 3600e3;
  if (p.nextRunAt >= tomorrowVn || (p.nextRunAt >= p.todayVn && cronStillToRunToday)) return p.nextRunAt;
  if (p.nextRunAt >= p.now) return tomorrowVn;
  const resumed = new Date(p.todayVn.getTime() + p.intervalWeeks * 7 * 864e5);
  return resumed < tomorrowVn ? tomorrowVn : resumed;
}
