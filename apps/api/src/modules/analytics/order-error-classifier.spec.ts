import { classifyOrderError } from './order-error-classifier';

describe('classifyOrderError', () => {
  it('message chứa "tồn kho" → OUT_OF_STOCK', () => {
    expect(classifyOrderError('Sản phẩm "A" không đủ tồn kho.')).toBe('OUT_OF_STOCK');
  });
  it('message === PRICE_CHANGED → PRICE_CHANGED', () => {
    expect(classifyOrderError('PRICE_CHANGED')).toBe('PRICE_CHANGED');
  });
  it('tổng đơn tăng lúc đặt (TOTAL_CHANGED) → PRICE_CHANGED; địa chỉ sai địa giới → ADDRESS_INVALID', () => {
    expect(classifyOrderError('Tổng tiền đơn vừa thay đổi từ 90đ thành 100đ do giá hoặc phí giao vừa cập nhật.')).toBe('PRICE_CHANGED');
    expect(classifyOrderError('Phường/xã không thuộc tỉnh/thành đã chọn. Bạn chọn lại địa chỉ nhé.')).toBe('ADDRESS_INVALID');
  });
  it('message chứa "Địa chỉ giao hàng" → ADDRESS_INVALID', () => {
    expect(classifyOrderError('Địa chỉ giao hàng không hợp lệ.')).toBe('ADDRESS_INVALID');
  });
  it('message chứa "Số dư"/"Điểm Xanh"/"COD" → BALANCE', () => {
    expect(classifyOrderError('Số dư Ví Tubu không đủ.')).toBe('BALANCE');
    expect(classifyOrderError('Số điểm Xanh không đủ (hiện có 10 điểm).')).toBe('BALANCE');
    expect(classifyOrderError('Thanh toán khi nhận hàng (COD) chỉ nhận đơn tối đa 5.000.000đ, đơn này là 5.600.000đ. Bạn chuyển khoản hoặc trả bằng Ví Tubu nhé.')).toBe('BALANCE');
  });
  it('message chứa "Idempotency" → VALIDATION', () => {
    expect(classifyOrderError('Idempotency-Key không hợp lệ.')).toBe('VALIDATION');
  });
  it('message không khớp gì → VALIDATION (mặc định)', () => {
    expect(classifyOrderError('Lỗi lạ chưa từng thấy')).toBe('VALIDATION');
  });
  it('message lỗi hết lượt coupon (chứa "giá" trong "giảm giá") → VALIDATION, KHÔNG phải PRICE_CHANGED', () => {
    expect(classifyOrderError('Mã giảm giá đã hết lượt sử dụng.')).toBe('VALIDATION');
    expect(classifyOrderError('Mã giảm giá đã hết hạn vào ngày 31/12/2026.')).toBe('VALIDATION');
    expect(classifyOrderError('Mã giảm giá chưa dùng được, bắt đầu từ ngày 05/12/2026.')).toBe('VALIDATION');
    expect(classifyOrderError('Đơn tối thiểu 200.000đ để dùng mã này. Bạn mua thêm 52.000đ nữa là dùng được.')).toBe('VALIDATION');
  });
  it('message "Điểm Xanh" viết hoa chữ Đ (message thật từ checkout.service.ts) → BALANCE', () => {
    expect(
      classifyOrderError('Đơn này dùng 500 Điểm Xanh nhưng hiện bạn chỉ dùng được 200/1000 điểm: abc. Bạn tải lại trang thanh toán nhé.'),
    ).toBe('BALANCE');
  });
});
