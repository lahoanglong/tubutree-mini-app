import { readFileSync } from 'node:fs';
import { join } from 'node:path';

type Seed = { code: string; bodyTemplate: string };
function seeded(): Map<string, string> {
  const src = readFileSync(join(__dirname, '../../../prisma/seed.ts'), 'utf-8');
  const start = src.indexOf('const NOTIFICATION_TEMPLATES = [');
  const open = src.indexOf('[', src.indexOf('=', start));
  const end = src.indexOf('\n];', open);
  const rows = new Function(`return ${src.slice(open, end + 2)};`)() as Seed[];
  return new Map(rows.map((r) => [r.code, r.bodyTemplate]));
}

describe('R55: sửa chữ tin khách theo review', () => {
  const t = seeded();
  const body = (c: string) => t.get(c)!;

  it.each([
    ['ORDER_SHIPPING', 'Đơn {{order_code}} đã được gửi đi và đang trên đường tới bạn.'],
    ['ORDER_PACKED', 'Đơn {{order_code}} đã đóng gói, sắp gửi đi.'],
    ['ORDER_CANCELLED', 'Đơn {{order_code}} đã huỷ.{{refund_note}}'],
    ['VOUCHER_EXPIRING', 'Mã giảm giá {{code}} của bạn sẽ hết hạn vào {{expires}}.'],
    ['ORDER_CONFIRMED', 'Tubu Tree đã nhận đơn {{order_code}}.{{payment_note}} Cảm ơn bạn đã mua sắm.'],
    [
      'ORDER_PAYMENT_REMINDER',
      'Đơn {{order_code}} sẽ tự huỷ lúc {{deadline}} nếu Tubu Tree chưa nhận {{amount}}. Bạn mở đơn trên website để thanh toán, hoặc đổi sang trả tiền khi nhận (COD) nếu đơn có nút đổi nhé.',
    ],
    [
      'SUBSCRIPTION_ORDER_AWAITING_PAYMENT',
      'Đơn định kỳ {{order_code}} đã được tạo. Bạn thanh toán {{amount}}đ trong {{hours}} giờ để Tubu Tree giao hàng nhé. Quá hạn đơn kỳ này sẽ tự huỷ, lịch vẫn giữ cho kỳ sau.',
    ],
  ])('%s: chữ đã duyệt', (code, text) => expect(body(code)).toBe(text));

  it('ORDER_SHIPPING / ORDER_PACKED không nói "Tubu Tree đã giao/đóng gói" (gian hàng cũng gửi mẫu này)', () => {
    for (const c of ['ORDER_SHIPPING', 'ORDER_PACKED']) expect(body(c)).not.toMatch(/Tubu Tree đã (giao|đóng gói)/);
  });

  it('ORDER_PAYMENT_EXPIRED không hứa "hoàn tiền": khách tự chọn nơi nhận lại tiền', () => {
    expect(body('ORDER_PAYMENT_EXPIRED')).toContain('Tubu Tree sẽ báo bạn cách nhận lại tiền');
    expect(body('ORDER_PAYMENT_EXPIRED')).not.toContain('sẽ hoàn tiền');
  });

  it('chữ "Tubu" trần thành "Tubu Tree" ở nhóm tin dịch vụ; bỏ "Zalo OA" ở tin ẩn bài', () => {
    for (const c of ['ORDER_MERCHANT_DELAYED', 'SUBSCRIPTION_UPCOMING', 'SUBSCRIPTION_ORDER_AWAITING_PAYMENT', 'COMMUNITY_EXPERT_REPLIED']) {
      expect(body(c)).not.toMatch(/\bTubu(?! Tree)\b/);
      expect(body(c)).toMatch(/Tubu Tree/);
    }
    expect(body('COMMUNITY_POST_HIDDEN')).not.toContain('Zalo OA');
  });

  it('tin giao dịch không emoji: SUBSCRIPTION_ORDER_AWAITING_PAYMENT, SUBSCRIPTION_UPCOMING, TIER_DROP_NOTICE', () => {
    for (const c of ['SUBSCRIPTION_ORDER_AWAITING_PAYMENT', 'SUBSCRIPTION_UPCOMING', 'TIER_DROP_NOTICE']) expect(body(c)).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it('R62b D4: nhắc chuyển khoản vẫn nói về lối đổi sang trả tiền khi nhận (nút còn), hạn mã giảm giá ghi "hết hạn vào" (ngày, không "hết ngày")', () => {
    expect(body('ORDER_PAYMENT_REMINDER')).toContain('đổi sang trả tiền khi nhận (COD)');
    expect(body('ORDER_PAYMENT_REMINDER')).toMatch(/Tubu Tree chưa nhận/);
    expect(body('VOUCHER_EXPIRING')).toContain('hết hạn vào {{expires}}');
    expect(body('VOUCHER_EXPIRING')).not.toContain('đến hết');
  });
});
