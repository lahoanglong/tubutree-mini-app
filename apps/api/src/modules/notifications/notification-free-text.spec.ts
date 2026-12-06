import { maskFreeTextForCustomer } from './notification-free-text';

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

  it.each(['OPS_PANCAKE_ALERT', 'MERCHANT_ORDER_CANCELLED', 'DEALER_APPLICATION_REJECTED', 'ACCOUNT_DELETION_REQUESTED', 'SUPPORT_NEW_MESSAGE'])('mẫu vận hành/đối tác %s: giữ nguyên văn (người nhận cần thấy)', (code) => {
    const data = { reason: 'khách 0900000000' };
    expect(maskFreeTextForCustomer(code, data)).toBe(data);
  });

  it('không sửa đối tượng đầu vào', () => {
    const data = { reason: 'gọi 0900000000' };
    maskFreeTextForCustomer('RETURN_REJECTED', data);
    expect(data.reason).toBe('gọi 0900000000');
  });
});
