import { describe, expect, it } from 'vitest';
import type { AdminNotificationTemplate } from '@/lib/admin-client';
import { templateFlagWarnings } from './notification-template-lint';

const tpl = (code: string, bodyTemplate: string) => ({ id: code, code, channel: 'INAPP', zaloTemplateId: null, bodyTemplate, delivery: 'INAPP', sent30d: { INAPP: 0, ZNS: 0 }, variables: null }) as unknown as AdminNotificationTemplate;
const REFILL_OLD = tpl('REORDER_REMINDER_REFILL', 'Sau 3 tuần, châm lại {{product}} nhé');
const CART_OLD = tpl('CART_ABANDONED', 'Giỏ còn {{item_count}} món. Hoàn tất đơn ngay trước khi hết hàng nhé.');

describe('templateFlagWarnings', () => {
  it('Refill còn "3 tuần" không có {{days}} và cờ nhắc bật: cảnh báo', () => {
    const w = templateFlagWarnings([REFILL_OLD], { 'retention.refill_21d_reminder_enabled': true });
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ code: 'REORDER_REMINDER_REFILL', flags: ['retention.refill_21d_reminder_enabled'] });
  });

  it('cờ chu kỳ dùng hết cũng tính; cờ tắt hay chưa đọc được thì không cảnh báo', () => {
    expect(templateFlagWarnings([REFILL_OLD], { 'retention.smart_reorder_cycle_enabled': true })).toHaveLength(1);
    expect(templateFlagWarnings([REFILL_OLD], { 'retention.refill_21d_reminder_enabled': false })).toEqual([]);
    expect(templateFlagWarnings([REFILL_OLD], {})).toEqual([]);
    expect(templateFlagWarnings([REFILL_OLD], { 'retention.refill_21d_reminder_enabled': 'true' })).toEqual([]);
  });

  it('Refill đã có {{days}} (kể cả có khoảng trắng) hoặc không còn chữ "3 tuần": không cảnh báo', () => {
    const flags = { 'retention.refill_21d_reminder_enabled': true };
    expect(templateFlagWarnings([tpl('REORDER_REMINDER_REFILL', 'Đã {{ days }} ngày, 3 tuần trôi')], flags)).toEqual([]);
    expect(templateFlagWarnings([tpl('REORDER_REMINDER_REFILL', 'Châm lại {{product}} nhé')], flags)).toEqual([]);
  });

  it('CART_ABANDONED thiếu {{urgency}} khi cờ thúc giục bật: cảnh báo; có biến hoặc cờ tắt: không', () => {
    const on = { 'remarketing.cart_abandon_low_stock_wording_enabled': true };
    expect(templateFlagWarnings([CART_OLD], on)).toMatchObject([{ code: 'CART_ABANDONED' }]);
    expect(templateFlagWarnings([tpl('CART_ABANDONED', 'Giỏ còn món.{{urgency}}')], on)).toEqual([]);
    expect(templateFlagWarnings([CART_OLD], { 'remarketing.cart_abandon_low_stock_wording_enabled': false })).toEqual([]);
  });

  it('không có mẫu tương ứng thì không cảnh báo, không sửa mẫu đầu vào', () => {
    expect(templateFlagWarnings([], { 'remarketing.cart_abandon_low_stock_wording_enabled': true })).toEqual([]);
    expect(CART_OLD.bodyTemplate).toContain('Hoàn tất đơn ngay');
  });
});
