import { describe, it, expect } from 'vitest';
import {
  actorLabel,
  canIssueInvoice,
  formatShippingAddress,
  invoiceStatusLabel,
  invoiceUrlError,
} from './admin-order-detail';

// C-092/C-094: CSKH tra địa chỉ giao + lịch sử trạng thái, kế toán xử lý đơn yêu cầu VAT ngay trong chi tiết đơn.
describe('formatShippingAddress', () => {
  it('ghép đường, phường/xã, quận/huyện, tỉnh/thành và bỏ phần rỗng (hệ 2 cấp không có quận)', () => {
    expect(
      formatShippingAddress({ recipient: 'Nguyễn A', phone: '0900000001', street: '12 Lê Lợi', ward: 'Bến Nghé', district: '', province: 'TP. Hồ Chí Minh' }),
    ).toEqual({ recipient: 'Nguyễn A', phone: '0900000001', line: '12 Lê Lợi, Bến Nghé, TP. Hồ Chí Minh' });
    expect(
      formatShippingAddress({ recipient: 'B', phone: '1', street: '1 A', ward: 'P1', district: 'Q1', province: 'HCM' })?.line,
    ).toBe('1 A, P1, Q1, HCM');
  });

  it('thiếu hẳn / rỗng / không phải object → null (UI hiện "chưa có địa chỉ giao")', () => {
    expect(formatShippingAddress(undefined)).toBeNull();
    expect(formatShippingAddress(null)).toBeNull();
    expect(formatShippingAddress({})).toBeNull();
    expect(formatShippingAddress({ recipient: '  ', street: '' })).toBeNull();
    expect(formatShippingAddress('lạ' as never)).toBeNull();
  });

  it('chỉ có người nhận hoặc chỉ có địa chỉ vẫn hiện phần có', () => {
    expect(formatShippingAddress({ recipient: 'A' })).toEqual({ recipient: 'A', phone: '', line: '' });
    expect(formatShippingAddress({ street: '5 B' })).toEqual({ recipient: '', phone: '', line: '5 B' });
  });
});

describe('actorLabel', () => {
  it('nhãn tiếng Việt theo loại tác nhân; ADMIN kèm tên/SĐT nếu có', () => {
    expect(actorLabel({ actorType: 'PANCAKE', actor: null })).toBe('Pancake');
    expect(actorLabel({ actorType: 'SYSTEM', actor: null })).toBe('Hệ thống');
    expect(actorLabel({ actorType: 'CUSTOMER', actor: { id: 'u', fullName: 'Lan', phone: '09' } })).toBe('Khách · Lan');
    expect(actorLabel({ actorType: 'ADMIN', actor: { id: 'u', fullName: null, phone: '0900000009' } })).toBe('Admin · 0900000009');
    expect(actorLabel({ actorType: 'ADMIN', actor: null })).toBe('Admin');
    expect(actorLabel({ actorType: 'STAFF', actor: null })).toBe('Nhân viên');
    expect(actorLabel({ actorType: 'STAFF', actor: { id: 'u', fullName: 'Hoa', phone: '09' } })).toBe('Nhân viên · Hoa');
    expect(actorLabel({ actorType: 'LẠ', actor: null })).toBe('LẠ');
  });
});

describe('invoiceStatusLabel', () => {
  it('REQUESTED chờ xuất, ISSUED đã xuất, FAILED lỗi; NOT_REQUESTED/null không hiện', () => {
    expect(invoiceStatusLabel('REQUESTED')).toEqual({ label: 'Chờ xuất hoá đơn', tone: 'warning' });
    expect(invoiceStatusLabel('ISSUED')).toEqual({ label: 'Đã xuất hoá đơn', tone: 'success' });
    expect(invoiceStatusLabel('FAILED')).toEqual({ label: 'Xuất hoá đơn lỗi', tone: 'danger' });
    expect(invoiceStatusLabel('NOT_REQUESTED')).toBeNull();
    expect(invoiceStatusLabel(null)).toBeNull();
    expect(invoiceStatusLabel(undefined)).toBeNull();
  });
});

describe('canIssueInvoice — cùng luật với AdminService.issueOrderInvoice', () => {
  const req = { taxCode: '0312345678', companyName: 'ABC', address: 'x', email: 'a@b.vn' };
  it('có yêu cầu VAT + chưa ISSUED + đơn chưa huỷ/trả → bấm được', () => {
    expect(canIssueInvoice({ invoiceRequest: req, invoiceStatus: 'REQUESTED', status: 'DELIVERED' })).toBe(true);
    expect(canIssueInvoice({ invoiceRequest: req, invoiceStatus: 'FAILED', status: 'CONFIRMED' })).toBe(true);
    expect(canIssueInvoice({ invoiceRequest: req, invoiceStatus: null, status: 'CONFIRMED' })).toBe(true);
  });
  it('đã ISSUED / không có yêu cầu / đơn huỷ-trả → không', () => {
    expect(canIssueInvoice({ invoiceRequest: req, invoiceStatus: 'ISSUED', status: 'DELIVERED' })).toBe(false);
    expect(canIssueInvoice({ invoiceRequest: null, invoiceStatus: 'REQUESTED', status: 'DELIVERED' })).toBe(false);
    expect(canIssueInvoice({ invoiceRequest: undefined, invoiceStatus: undefined, status: 'DELIVERED' })).toBe(false);
    expect(canIssueInvoice({ invoiceRequest: req, invoiceStatus: 'REQUESTED', status: 'CANCELLED' })).toBe(false);
    expect(canIssueInvoice({ invoiceRequest: req, invoiceStatus: 'REQUESTED', status: 'RETURNED' })).toBe(false);
  });
  it('tubu-w33-02: đơn đã hoàn tiền → không (máy chủ từ chối); thanh toán khác vẫn bấm được', () => {
    expect(canIssueInvoice({ invoiceRequest: req, invoiceStatus: 'REQUESTED', status: 'DELIVERED', paymentStatus: 'REFUNDED' })).toBe(false);
    expect(canIssueInvoice({ invoiceRequest: req, invoiceStatus: 'FAILED', status: 'CONFIRMED', paymentStatus: 'REFUNDED' })).toBe(false);
    expect(canIssueInvoice({ invoiceRequest: req, invoiceStatus: 'REQUESTED', status: 'DELIVERED', paymentStatus: 'PAID' })).toBe(true);
    expect(canIssueInvoice({ invoiceRequest: req, invoiceStatus: 'REQUESTED', status: 'CONFIRMED', paymentStatus: 'UNPAID' })).toBe(true);
  });
});

describe('invoiceUrlError — khớp IssueInvoiceDto (https, ≤ 500)', () => {
  it('rỗng hợp lệ (link tuỳ chọn); https hợp lệ', () => {
    expect(invoiceUrlError('')).toBeNull();
    expect(invoiceUrlError('   ')).toBeNull();
    expect(invoiceUrlError('https://hoadon.example.vn/abc?x=1')).toBeNull();
  });
  it('http / javascript: / không phải link / quá dài → báo lỗi', () => {
    expect(invoiceUrlError('http://hd.vn/1')).toMatch(/https/);
    expect(invoiceUrlError('javascript:alert(1)')).toMatch(/https/);
    expect(invoiceUrlError('hoadon của tôi')).toMatch(/https/);
    expect(invoiceUrlError(`https://hd.vn/${'a'.repeat(500)}`)).toMatch(/500/);
  });
  it.each([
    'https://localhost/x', 'https://app.localhost/x', 'https://127.0.0.1/x', 'https://10.0.0.1/x', 'https://172.16.0.1/x', 'https://172.31.0.1/x',
    'https://192.168.1.1/x', 'https://169.254.169.254/x', 'https://0.0.0.0/x', 'https://[::1]/x', 'https://[fe80::1]/x', 'https://[fd00::1]/x',
    'https://[::ffff:127.0.0.1]/x', 'https://db.internal/x', 'https://nas.local/x',
  ])('địa chỉ nội bộ %s → báo lỗi', (u) => {
    expect(invoiceUrlError(u)).toMatch(/nội bộ/);
  });
  it('user:pass → báo lỗi; IP công khai và 172.32 không bị chặn phía client', () => {
    expect(invoiceUrlError('https://user:pw@abc.meinvoice.vn/x')).toMatch(/tài khoản/);
    expect(invoiceUrlError('https://172.32.0.1/x')).toBeNull();
    expect(invoiceUrlError('https://abc.meinvoice.vn/x')).toBeNull();
  });
});
