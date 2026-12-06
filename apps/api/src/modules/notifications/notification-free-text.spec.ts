import { maskFreeTextForCustomer, UNMASKED_TEMPLATE_CODES } from './notification-free-text';
import { TEMPLATE_VARIABLES } from './notification-variables';

describe('maskFreeTextForCustomer: che SĐT trong biến chữ tự do của tin gửi khách (P-T4-440)', () => {
  it.each(['reason', 'note', 'detail', 'message'])('biến %s: số điện thoại bị che (giữ 3 số cuối), chữ còn lại giữ nguyên', (key) => {
    const out = maskFreeTextForCustomer('RETURN_REJECTED', { order_code: 'TUBU1', [key]: 'Khách gọi 0900000000 để hỏi' });
    expect(out[key]).not.toContain('0900000000');
    expect(out[key]).toContain('Khách gọi');
    expect(out[key]).toContain('000');
    expect(out.order_code).toBe('TUBU1');
  });

  it('không đụng số tiền, mã đơn, điểm, ngày, và biến khác tên (title, points, amount, code)', () => {
    const data = { reason: 'Hoàn 1.250.000đ cho đơn TUBU20261207 ngày 07/12/2026', points: '1.500', amount: '1.250.000đ', code: 'QG-ABCDEFGH', title: 'Gọi 0900000000' };
    const out = maskFreeTextForCustomer('WASTE_POINTS_REVERSED', data);
    expect(out).toEqual(data);
  });

  it('không có SĐT thì trả CHÍNH đối tượng vào (không sao chép)', () => {
    const data = { reason: 'Hết hàng' };
    expect(maskFreeTextForCustomer('ORDER_CANCELLED', data)).toBe(data);
  });

  it.each([
    'OPS_PANCAKE_ALERT',
    'MERCHANT_ORDER_CANCELLED',
    'MERCHANT_PRODUCT_UNLINKED',
    'DEALER_REWARD_CLAIM_REJECTED',
    'ACCOUNT_DELETION_REQUESTED',
    'SUPPORT_CHAT_REPLY',
  ])('mẫu vận hành/đối tác %s (người nhận KHÔNG phải người mua): giữ nguyên văn', (code) => {
    const data = { reason: 'khách 0900000000' };
    expect(maskFreeTextForCustomer(code, data)).toBe(data);
  });

  it('DEALER_APPLICATION_REJECTED gửi người nộp đơn (chưa là đại lý): lý do admin bị che SĐT', () => {
    const out = maskFreeTextForCustomer('DEALER_APPLICATION_REJECTED', { reason: 'Gọi 0900000000 bổ sung giấy tờ' });
    expect(out.reason).not.toContain('0900000000');
    expect(out.reason).toContain('Gọi');
  });

  it('mọi mã trong danh sách không che đều là mã có thật trong TEMPLATE_VARIABLES (gõ nhầm tên thì đỏ)', () => {
    const unknown = [...UNMASKED_TEMPLATE_CODES].filter((c) => !(c in TEMPLATE_VARIABLES));
    expect(unknown).toEqual([]);
  });

  it('MERCHANT_ORDER_CANCELLED_BY_SELLER gửi NGƯỜI MUA (lý do gian hàng gõ): bị che dù mã bắt đầu bằng MERCHANT_', () => {
    const out = maskFreeTextForCustomer('MERCHANT_ORDER_CANCELLED_BY_SELLER', { store: 'Gian A', order_code: 'TB1', reason: 'gọi 0900000000 nhé' });
    expect(out.reason).not.toContain('0900000000');
    expect(out.reason).toContain('000');
  });

  it('mã MỚI cùng tiền tố nhưng chưa có trong danh sách (OPS_/MERCHANT_/DEALER_ tương lai) mặc định coi là tin cho khách và bị che', () => {
    for (const code of ['OPS_FUTURE_ALERT', 'MERCHANT_FUTURE_NOTICE', 'DEALER_FUTURE_NOTICE']) {
      expect(maskFreeTextForCustomer(code, { reason: 'gọi 0900000000' }).reason).not.toContain('0900000000');
    }
  });

  it('không sửa đối tượng đầu vào', () => {
    const data = { reason: 'gọi 0900000000' };
    maskFreeTextForCustomer('RETURN_REJECTED', data);
    expect(data.reason).toBe('gọi 0900000000');
  });

  it.each(['0900 000 123', '0900.000.123', '0900-000-123', '+84 900 000 123', '+84900000123', '84900000123', '0084 900 000 123'])('C-T4-MASK-FOLLOW 7: dạng SĐT %p trong lý do bị che', (phone) => {
    const out = maskFreeTextForCustomer('RETURN_REJECTED', { reason: `Gọi ${phone} để đổi` });
    expect(out.reason!.replace(/\D/g, '')).not.toContain('900000123');
    expect(out.reason).toContain('Gọi');
    expect(out.reason).toContain('123');
  });

  it('C-T4-MASK-FOLLOW 7: ngày (dd/mm/yyyy, yyyy-mm-dd, giờ), mã đơn, số tiền trong lý do giữ nguyên', () => {
    const data = { reason: 'Huỷ ngày 07/12/2026 lúc 10:30 (2026-12-07), đơn TB1A2B, hoàn 1.250.000đ' };
    expect(maskFreeTextForCustomer('ORDER_CANCELLED', data)).toBe(data);
  });
});
