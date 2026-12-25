import { guestRefundStatus } from './guest-refund-status';

const row = (over: Record<string, unknown> = {}) => ({ method: 'MANUAL_TRANSFER', status: 'PENDING', bankAccountNo: null, ...over });

describe('guestRefundStatus: trạng thái khoản hoàn cho trang theo dõi không đăng nhập', () => {
  it('không có khoản, hoặc chỉ có khoản nội bộ (chờ đối soát, đã bỏ qua): không nói gì', () => {
    expect(guestRefundStatus([], true)).toBeNull();
    expect(guestRefundStatus([row({ status: 'UNVERIFIED' }), row({ status: 'DISMISSED' })], true)).toBeNull();
  });

  it('chờ hoàn, chưa có tài khoản nhận: khách vãng lai thì Tubu gọi, đơn đã về tài khoản Zalo thì khách tự chọn', () => {
    expect(guestRefundStatus([row()], true)).toBe('WAITING_CALL');
    expect(guestRefundStatus([row()], false)).toBe('WAITING_CHOICE');
  });

  it('đang chuyển, hoặc đã có tài khoản nhận: đang hoàn', () => {
    expect(guestRefundStatus([row({ status: 'PROCESSING' })], true)).toBe('SENDING');
    expect(guestRefundStatus([row({ bankAccountNo: '0099' })], true)).toBe('SENDING');
  });

  it('đã hoàn: tách chuyển khoản và Ví, vì khách phải tìm tiền ở hai nơi khác nhau', () => {
    expect(guestRefundStatus([row({ status: 'COMPLETED' })], true)).toBe('DONE');
    expect(guestRefundStatus([row({ status: 'COMPLETED', method: 'WALLET' })], true)).toBe('DONE_WALLET');
  });

  it('nhiều khoản: còn khoản chờ thì không nói đã hoàn; khoản cần khách trả lời đứng trước khoản đang chuyển', () => {
    expect(guestRefundStatus([row({ status: 'COMPLETED' }), row()], true)).toBe('WAITING_CALL');
    expect(guestRefundStatus([row({ status: 'PROCESSING' }), row()], true)).toBe('WAITING_CALL');
    expect(guestRefundStatus([row({ status: 'COMPLETED' }), row({ status: 'PROCESSING' })], true)).toBe('SENDING');
  });
});
