import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Chốt tĩnh (P-T-305/306): các tệp xử lý tiền/đơn/admin/đồng bộ không được ghép `err.message` thô vào log hay ghi chú.
 * Lỗi Prisma chèn giá trị cột (SĐT, địa chỉ) vào message; mọi chỗ phải qua safeErrorText/describeRejection (common/prisma-log-safe.ts).
 * Chỗ cố ý giữ message thô (không phải log, hoặc lỗi tự dựng) khai ở ALLOWED kèm lý do.
 */
const MODULES = join(__dirname, '..', 'modules');
const FILES = [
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
  'checkout/checkout.service.ts',
  'flash-sale/flash-sale.service.ts',
  'integrations/mss/mss-health.service.ts',
  'integrations/mss/mss-order-event.fallback.ts',
  'lifecycle/remarketing.service.ts',
  'orders/delivered-effects-resync.cron.ts',
  'orders/merchant-order-notify.ts',
  'orders/mss-payment-rescue.service.ts',
  'orders/order-customer-edit.service.ts',
  'orders/pending-payment-expiry.cron.ts',
  'orders/repurchase-due.service.ts',
  'orders/reversal-effects-resync.cron.ts',
  'orders/reversal-effects.ts',
  'support-chat/bridge-health.cron.ts',
];

const RAW = [/\b(\w+) instanceof Error \? \(?\1\.(?:message|stack)/, /\((\w+) as Error\)\.message/];

/** Dòng chứa đoạn này được phép: lý do ở cuối mỗi mục. */
const ALLOWED: Array<{ file: string; snippet: string; why: string }> = [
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
    expect(RAW.some((r) => r.test('this.logger.warn(`x: ${safeErrorText(err)}`)'))).toBe(false);
  });
});
