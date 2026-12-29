import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Chốt tĩnh (P-T-305/306): các tệp xử lý tiền/đơn/admin/đồng bộ không được ghép `err.message` thô vào log hay ghi chú.
 * Lỗi Prisma chèn giá trị cột (SĐT, địa chỉ) vào message; mọi chỗ phải qua safeErrorText/describeRejection (common/prisma-log-safe.ts).
 * Chỗ cố ý giữ message thô (không phải log, hoặc lỗi tự dựng) khai ở ALLOWED kèm lý do.
 */
const MODULES = join(__dirname, '..', 'modules');
const FILES = [
  'integrations/payment/zalo-checkout.service.ts',
  'integrations/payment/zalo-checkout-reconcile.cron.ts',
  'integrations/payment/zalo-checkout.client.ts',
  'integrations/payment/zalo-cod.service.ts',
  'integrations/payment/zalo-cod.cron.ts',
  'integrations/payment/zalo-order-status.service.ts',
  'orders/order-status.service.ts',
  'orders/refund-queue.ts',
  'orders/order-returns.service.ts',
  'orders/orders.service.ts',
  'affiliate/affiliate.service.ts',
  'ops/ops-health.service.ts',
  'integrations/pancake/pancake-push-reconcile.service.ts',
  'notifications/zns-stuck-log.cron.ts',
  'integrations/pancake/pancake-sync.service.ts',
  'waste-exchange/pickup/waste-expiry.cron.ts',
  'admin/admin.service.ts',
  'admin-growth/admin-growth.service.ts',
  'checkout/checkout.service.ts',
  'flash-sale/flash-sale.service.ts',
  'integrations/mss/mss-health.service.ts',
  'integrations/mss/mss-order-event.fallback.ts',
  'lifecycle/remarketing.service.ts',
  'orders/delivered-effects-resync.cron.ts',
  'orders/staff-order-notify.ts',
  'orders/staff-order-notice-resync.cron.ts',
  'orders/staff-order-zalo.cron.ts',
  'orders/merchant-order-notify.ts',
  'orders/mss-payment-rescue.service.ts',
  'orders/order-customer-edit.service.ts',
  'orders/pending-payment-expiry.cron.ts',
  'orders/repurchase-due.service.ts',
  'orders/reversal-effects-resync.cron.ts',
  'orders/reversal-effects.ts',
  'support-chat/bridge-health.cron.ts',
  'feed/community-feed.service.ts',
  'waste-exchange/core/waste-notifier.service.ts',
  'waste-exchange/receiving/waste-reverse.service.ts',
  'waste-exchange/receiving/waste-receive.service.ts',
  'waste-exchange/core/waste-ship-lock.service.ts',
  'waste-exchange/receiving/waste-admin-requests.service.ts',
  'auth/auth.service.ts',
  'analytics/analytics-events.service.ts',
  'daily-check-in/daily-check-in.service.ts',
  'game/mini/game-mini.service.ts',
  'game/mini/matcher/matcher.service.ts',
  'ops/ops-email.service.ts',
  'integrations/mss/catalog/mss-catalog.service.ts',
  'support-chat/support-chat-forward.processor.ts',
  'support-chat/support-chat.service.ts',
  'support-chat/support-chat-admin.service.ts',
  'merchant/merchant.service.ts',
  'groupbuy/groupbuy.service.ts',
  'dealer/dealer.service.ts',
  'integrations/gomdon/gomdon.client.ts',
  'integrations/gomdon/gomdon-order.service.ts',
  'integrations/gomdon/gomdon-reconcile.service.ts',
  'integrations/gomdon/gomdon-waste-pickup.service.ts',
  'integrations/gomdon/gomdon-alert.service.ts',
  'integrations/pancake/geo.service.ts',
  'integrations/pancake/pancake-events-reconcile.service.ts',
  'integrations/pancake/pancake-order.service.ts',
  'integrations/pancake/pancake-outbound.ts',
  'integrations/pancake/pancake-webhook.controller.ts',
  'integrations/pancake/pancake.client.ts',
  'integrations/pancake/pancake.processor.ts',
  'cashback/cashback.service.ts',
  'loyalty/goodwill-credit.service.ts',
  'loyalty/goodwill-notice.service.ts',
  'loyalty/loyalty-expiry.service.ts',
  'loyalty/loyalty.cron.ts',
  'loyalty/loyalty.service.ts',
  'loyalty/tier-drop-notice.service.ts',
  'subscriptions/subscription-boxes.service.ts',
  'subscriptions/subscription-upcoming.service.ts',
  'subscriptions/subscriptions.service.ts',
  'vouchers/vouchers.service.ts',
  'wallet/referral-notice-reconcile.cron.ts',
  'wallet/referral-notify.ts',
  'wallet/reward-points.service.ts',
  'waste-exchange/receiving/waste-confirm.service.ts',
];

const RAW = [
  /\b(\w+) instanceof Error \? \(?\1\.(?:message|stack)/,
  /\((\w+) as Error\)\.message/,
  // `${String(e)}` và `${err}` in cả message của lỗi Prisma (kể cả giá trị cột).
  /\$\{String\((\w+)\)\}/,
  /\$\{(?:err|error|e)\}/,
];

/** Dòng chứa đoạn này được phép: lý do ở cuối mỗi mục. */
const ALLOWED: Array<{ file: string; snippet: string; why: string }> = [
  { file: 'orders/order-status.service.ts', snippet: 'chạy lại phần đảo sau huỷ/trả chưa xong — ${error}', why: 'error đã là safeErrorText(failure) ở dòng trên' },
  { file: 'integrations/payment/zalo-order-status.service.ts', snippet: 'cho Zalo (lần ${attempts}): ${error}', why: 'retryLater chỉ nhận error đã là safeErrorText(err) ở send()' },
  { file: 'integrations/payment/zalo-order-status.service.ts', snippet: 'cho Zalo sau ${attempts} lần: ${error}', why: 'retryLater chỉ nhận error đã là safeErrorText(err) ở send()' },
  { file: 'ops/ops-email.service.ts', snippet: 'Email báo động vận hành không gửi được: ${error}', why: 'error là chuỗi tự dựng từ lỗi cấu hình, không phải đối tượng lỗi' },
  { file: 'integrations/mss/catalog/mss-catalog.service.ts', snippet: 'dừng: ${error}', why: 'error đã qua safeErrorText ở dòng trên (hoặc tên lỗi MSS/chuỗi cố định)' },
  { file: 'ops/ops-health.service.ts', snippet: 'return { ok: false, error:', why: 'kết quả trả cho màn admin, không vào log' },
  { file: 'ops/ops-health.service.ts', snippet: 'scrubWebhookUrl(', why: 'lỗi gọi webhook ngoài, đã lọc URL, ghi trạng thái webhook' },
];

describe('log không ghép message lỗi thô ở luồng tiền/đơn/admin', () => {
  it.each(FILES)('%s', (file) => {
    const lines = readFileSync(join(MODULES, file), 'utf8').split('\n');
    const bad = lines
      .map((text, i) => ({ text, n: i + 1 }))
      .filter(({ text }) => RAW.some((r) => r.test(text)))
      .filter(({ text }) => !ALLOWED.some((a) => a.file === file && text.includes(a.snippet)));
    expect(bad.map((b) => `${file}:${b.n}: ${b.text.trim().slice(0, 140)}`)).toEqual([]);
  });

  it('bộ quét thật sự bắt được mẫu xấu (không phải cái vỏ rỗng)', () => {
    expect(RAW.some((r) => r.test('this.logger.warn(`x: ${err instanceof Error ? err.message : err}`)'))).toBe(true);
    expect(RAW.some((r) => r.test('this.logger.warn(`x: ${(e as Error).message}`)'))).toBe(true);
    expect(RAW.some((r) => r.test('this.logger.warn(`x: ${String(e)}`)'))).toBe(true);
    expect(RAW.some((r) => r.test('this.logger.warn(`x: ${err}`)'))).toBe(true);
    expect(RAW.some((r) => r.test('this.logger.warn(`x: ${safeErrorText(err)}`)'))).toBe(false);
  });
});
