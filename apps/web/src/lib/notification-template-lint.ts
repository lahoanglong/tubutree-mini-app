import type { AdminNotificationTemplate } from '@/lib/admin-client';

export interface TemplateFlagWarning {
  code: string;
  flags: string[];
  text: string;
}

const REFILL_FLAGS = ['retention.refill_21d_reminder_enabled', 'retention.smart_reorder_cycle_enabled'] as const;
const URGENCY_FLAG = 'remarketing.cart_abandon_low_stock_wording_enabled';
const hasVar = (body: string, name: string) => new RegExp(`\\{\\{\\s*${name}\\s*\\}\\}`).test(body);

/**
 * Mẫu tin lệch cờ: chỉ để HIỂN THỊ cảnh báo, không sửa mẫu. `flags` là giá trị cờ đã đọc từ cấu hình (key -> value); cờ chưa đọc được
 * (thiếu quyền, lỗi mạng) thì không cảnh báo gì.
 * - REORDER_REMINDER_REFILL còn chữ cố định "3 tuần" mà không có {{days}} trong khi cờ nhắc Refill bật: khách nhận "3 tuần" dù chai đã dùng số ngày khác.
 * - CART_ABANDONED thiếu {{urgency}} trong khi cờ câu thúc giục theo tồn bật: cờ bật mà tin không bao giờ đổi.
 */
export function templateFlagWarnings(templates: readonly AdminNotificationTemplate[], flags: Readonly<Record<string, unknown>>): TemplateFlagWarning[] {
  const out: TemplateFlagWarning[] = [];
  const byCode = new Map(templates.map((t) => [t.code, t]));
  const refill = byCode.get('REORDER_REMINDER_REFILL');
  const refillOn = REFILL_FLAGS.filter((k) => flags[k] === true);
  if (refill && refillOn.length > 0 && !hasVar(refill.bodyTemplate, 'days') && /\b3 tuần\b/i.test(refill.bodyTemplate)) {
    out.push({
      code: refill.code,
      flags: refillOn,
      text: 'Nội dung còn chữ cố định "3 tuần" và chưa có {{days}}. Khách nhận "3 tuần" dù chai đã dùng số ngày khác. Thay bằng {{days}} ngày.',
    });
  }
  const cart = byCode.get('CART_ABANDONED');
  if (cart && flags[URGENCY_FLAG] === true && !hasVar(cart.bodyTemplate, 'urgency')) {
    out.push({
      code: cart.code,
      flags: [URGENCY_FLAG],
      text: 'Cờ câu thúc giục theo tồn kho đang bật nhưng nội dung chưa có {{urgency}}, nên tin không bao giờ đổi câu. Xoá câu cố định cuối tin và đặt {{urgency}} vào chỗ đó.',
    });
  }
  return out;
}
