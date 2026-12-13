import { describe, expect, it } from 'vitest';
import { ApiError } from './client-api';
import {
  claimHolderSuffix,
  customerRefundView,
  markPaidFailure,
  needsBankAccount,
  overpaidAmountError,
  overpaymentFailure,
  refundKindLabel,
  refundReasonLabel,
  takeOverFrom,
} from './customer-refunds-admin';

const api = (status: number, message: string) => new ApiError(message, status);

describe('overpaidAmountError', () => {
  it('số dư thực nhận phải > 0 và không vượt số Pancake báo', () => {
    expect(overpaidAmountError(null, 100_000)).toContain('lớn hơn 0');
    expect(overpaidAmountError(0, 100_000)).toContain('lớn hơn 0');
    expect(overpaidAmountError(100_001, 100_000)).toContain('không vượt quá');
    expect(overpaidAmountError(100_000, 100_000)).toBeNull();
    expect(overpaidAmountError(1, 100_000)).toBeNull();
  });
});

describe('needsBankAccount', () => {
  it('khách có tài khoản cần ngân hàng; khách cuối đơn CTV (userId null hay kind END_CUSTOMER) thì không', () => {
    expect(needsBankAccount({ kind: 'CANCEL', userId: 'u1' })).toBe(true);
    expect(needsBankAccount({ kind: 'RETURN', userId: null })).toBe(false);
    expect(needsBankAccount({ kind: 'END_CUSTOMER', userId: 'u1' })).toBe(false);
  });
});

describe('customerRefundView', () => {
  it('hoàn vào Ví chỉ là dòng vết, mọi cách khác theo trạng thái', () => {
    expect(customerRefundView({ method: 'WALLET', status: 'PENDING' })).toBe('WALLET');
    expect(customerRefundView({ method: 'MANUAL_TRANSFER', status: 'PENDING' })).toBe('PENDING');
  });
});

describe('takeOverFrom và claimHolderSuffix', () => {
  const base = { status: 'PROCESSING', claimedBy: 'a1', claimedByName: 'An', claimedAt: '2026-12-13T01:00:00Z' } as const;
  it('admin khác giữ khoản đang chuyển: phải tiếp quản', () => {
    expect(takeOverFrom(base, 'b2')).toEqual({ holder: 'An', since: '2026-12-13T01:00:00Z' });
  });
  it('chính mình giữ, chưa ai giữ, không biết mình là ai, hay không phải PROCESSING: không cần', () => {
    expect(takeOverFrom(base, 'a1')).toBeNull();
    expect(takeOverFrom({ ...base, claimedBy: null }, 'b2')).toBeNull();
    expect(takeOverFrom(base, undefined)).toBeNull();
    expect(takeOverFrom({ ...base, status: 'PENDING' }, 'b2')).toBeNull();
  });
  it('thiếu tên: gọi "một quản trị viên khác"', () => {
    expect(takeOverFrom({ ...base, claimedByName: null }, 'b2')?.holder).toBe('một quản trị viên khác');
  });
  it('hậu tố: bởi bạn / bởi tên / rỗng', () => {
    expect(claimHolderSuffix(base, 'a1')).toBe(' bởi bạn');
    expect(claimHolderSuffix(base, 'b2')).toBe(' bởi An');
    expect(claimHolderSuffix({ claimedBy: null, claimedByName: null }, 'b2')).toBe('');
  });
});

describe('nhãn', () => {
  it('loại và lý do: biết thì nhãn Việt, lạ thì giữ nguyên văn', () => {
    expect(refundKindLabel('CANCEL')).toBe('Huỷ đơn');
    expect(refundReasonLabel('CANCELLED')).toBe('Đơn bị huỷ');
    expect(refundReasonLabel('SOMETHING_NEW')).toBe('SOMETHING_NEW');
  });
});

describe('markPaidFailure: không để admin chuyển khoản hai lần', () => {
  it('khoản đã đổi trạng thái (400 "không còn chờ"): đóng hộp (stale) và giữ nguyên câu API', () => {
    const r = markPaidFailure(api(400, 'Khoản này không còn chờ chuyển khoản.'));
    expect(r).toEqual({ stale: true, message: 'Khoản này không còn chờ chuyển khoản.' });
  });
  it('400 nghiệp vụ (chưa có tài khoản nhận): giữ hộp, hiện nguyên câu', () => {
    const r = markPaidFailure(api(400, 'Khách chưa có tài khoản nhận hoàn tiền.'));
    expect(r.stale).toBe(false);
    expect(r.message).toContain('chưa có tài khoản nhận');
  });
  it('400 của kiểm DTO: giữ hộp, câu nhắc theo đúng nút đang bấm', () => {
    expect(markPaidFailure(api(400, 'bankRef must be shorter'), 'paid').message).toContain('"Đã chuyển khoản"');
    expect(markPaidFailure(api(400, 'bankRef must be shorter'), 'claim').message).toContain('"Bắt đầu chuyển khoản"');
  });
  it('mạng hỏng hoặc 5xx: nói rõ chưa chắc đã ghi, giữ hộp để thử lại', () => {
    const net = markPaidFailure(new Error('Failed to fetch'));
    expect(net.stale).toBe(false);
    expect(net.message).toContain('nếu khoản đã được ghi nhận');
    const srv = markPaidFailure(api(503, 'Service Unavailable'));
    expect(srv.stale).toBe(false);
    expect(srv.message).toContain('chưa rõ');
  });
  it('401/403 nói đăng nhập lại; 429 nói đợi', () => {
    expect(markPaidFailure(api(403, 'Forbidden')).message).toContain('không có quyền');
    expect(markPaidFailure(api(429, 'Too Many')).message).toContain('Đợi vài giây');
  });
});

describe('overpaymentFailure', () => {
  it('400 nghiệp vụ hiện nguyên câu; 401/403 nói quyền; còn lại nói chưa chắc đã ghi', () => {
    expect(overpaymentFailure(api(400, 'Lý do quá ngắn.'))).toBe('Lý do quá ngắn.');
    expect(overpaymentFailure(api(401, 'x'))).toContain('Đăng nhập lại');
    expect(overpaymentFailure(new Error('net'))).toContain('Chưa rõ thao tác đã được ghi nhận');
  });
});
