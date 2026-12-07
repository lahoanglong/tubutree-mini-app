import { BadRequestException } from '@nestjs/common';
import { WALLET_DESTINATION, canRefundToBank, formatVnd, maskedBank, normalizeBankDetails, parseRefundDestination } from './refund-destination';
import { REFUND_ACCOUNT_NAME_REQUIRED, REFUND_ACCOUNT_NUMBER_INVALID, REFUND_BANK_NAME_REQUIRED } from './refund-notice';

/** P-T-TG-ORDERS: nơi nhận tiền hoàn (Ví hay ngân hàng), chuẩn hoá tài khoản, che số tài khoản trong tin báo. */
describe('canRefundToBank', () => {
  it('kênh trả tiền thật (chuyển khoản, ZaloPay, VNPAY, COD đã thu) hoàn được về ngân hàng', () => {
    for (const m of ['BANK_TRANSFER', 'ZALOPAY', 'VNPAY', 'COD']) expect(canRefundToBank(m)).toBe(true);
  });
  it('Ví, XU (Điểm Xanh cũ), rỗng, lạ không hoàn về ngân hàng', () => {
    for (const m of ['WALLET', 'XU', '', 'MOMO', 'bank_transfer']) expect(canRefundToBank(m)).toBe(false);
  });
});

describe('normalizeBankDetails', () => {
  it('bỏ khoảng trắng thừa ở tên ngân hàng, bỏ khoảng trắng/chấm/gạch ở số tài khoản, tên chủ viết hoa', () => {
    expect(normalizeBankDetails({ bankName: '  Tech   com bank ', accountNumber: ' 1903-1234.5678 90 ', accountName: '  nguyen   van a ' })).toEqual({
      bankName: 'Tech com bank',
      accountNumber: '19031234567890',
      accountName: 'NGUYEN VAN A',
    });
  });

  it('số tài khoản 6 và 24 chữ số hợp lệ; 5, 25, có chữ, rỗng thì 400 đúng câu', () => {
    const ok = (n: string) => normalizeBankDetails({ bankName: 'VCB', accountNumber: n, accountName: 'AB' }).accountNumber;
    expect(ok('123456')).toBe('123456');
    expect(ok('1'.repeat(24))).toBe('1'.repeat(24));
    for (const bad of ['12345', '1'.repeat(25), '12345a', '', 'abcdef']) {
      expect(() => normalizeBankDetails({ bankName: 'VCB', accountNumber: bad, accountName: 'AB' })).toThrow(REFUND_ACCOUNT_NUMBER_INVALID);
    }
  });

  it('tên ngân hàng và tên chủ phải từ 2 ký tự sau khi chuẩn hoá', () => {
    expect(() => normalizeBankDetails({ bankName: 'A', accountNumber: '123456', accountName: 'AB' })).toThrow(REFUND_BANK_NAME_REQUIRED);
    expect(() => normalizeBankDetails({ bankName: '   ', accountNumber: '123456', accountName: 'AB' })).toThrow(REFUND_BANK_NAME_REQUIRED);
    expect(() => normalizeBankDetails({ bankName: 'VCB', accountNumber: '123456', accountName: 'A' })).toThrow(REFUND_ACCOUNT_NAME_REQUIRED);
    expect(() => normalizeBankDetails({ bankName: 'VCB', accountNumber: '123456', accountName: '  ' })).toThrow(REFUND_ACCOUNT_NAME_REQUIRED);
  });

  it('thiếu trường: báo theo thứ tự tên ngân hàng → số tài khoản → tên chủ; ném BadRequestException', () => {
    expect(() => normalizeBankDetails({})).toThrow(REFUND_BANK_NAME_REQUIRED);
    expect(() => normalizeBankDetails({ bankName: 'VCB' })).toThrow(REFUND_ACCOUNT_NUMBER_INVALID);
    expect(() => normalizeBankDetails({ bankName: 'VCB', accountNumber: '123456' })).toThrow(REFUND_ACCOUNT_NAME_REQUIRED);
    expect(() => normalizeBankDetails({})).toThrow(BadRequestException);
  });
});

describe('parseRefundDestination', () => {
  const bank = { refundMethod: 'BANK' as const, bankName: 'VCB', accountNumber: '123 456 789', accountName: 'nguyen a' };

  it('không chọn, rỗng, hoặc WALLET → Ví (app bản cũ không gửi trường này), kể cả với đơn trả bằng Ví', () => {
    for (const input of [undefined, {}, { refundMethod: 'WALLET' as const }]) {
      expect(parseRefundDestination(input, 'ZALOPAY')).toBe(WALLET_DESTINATION);
      expect(parseRefundDestination(input, 'WALLET')).toBe(WALLET_DESTINATION);
    }
  });

  it('chọn ngân hàng với đơn trả bằng Ví hoặc XU: 400, không lặng lẽ đổi đích', () => {
    for (const m of ['WALLET', 'XU']) expect(() => parseRefundDestination(bank, m)).toThrow('Đơn thanh toán bằng Ví Tubu được hoàn về Ví Tubu.');
  });

  it('chọn ngân hàng với đơn trả bằng kênh thật: trả BANK với tài khoản đã chuẩn hoá', () => {
    expect(parseRefundDestination(bank, 'BANK_TRANSFER')).toEqual({ method: 'BANK', bank: { bankName: 'VCB', accountNumber: '123456789', accountName: 'NGUYEN A' } });
  });

  it('chọn ngân hàng nhưng tài khoản sai: 400 từ bước chuẩn hoá', () => {
    expect(() => parseRefundDestination({ ...bank, accountNumber: '12' }, 'VNPAY')).toThrow(REFUND_ACCOUNT_NUMBER_INVALID);
  });
});

describe('maskedBank', () => {
  it('"<ngân hàng> ••• <4 số cuối>"', () => {
    expect(maskedBank({ bankName: 'Techcombank', bankAccountNo: '19031234566789' })).toBe('Techcombank ••• 6789');
  });
  it('số ngắn hơn 4 ký tự hiện nguyên; thiếu số thì để trống; thiếu tên ngân hàng thì "ngân hàng"', () => {
    expect(maskedBank({ bankName: 'VCB', bankAccountNo: '12' })).toBe('VCB ••• 12');
    expect(maskedBank({ bankName: 'VCB', bankAccountNo: null })).toBe('VCB ••• ');
    expect(maskedBank({ bankName: null, bankAccountNo: '123456' })).toBe('ngân hàng ••• 3456');
    expect(maskedBank({})).toBe('ngân hàng ••• ');
  });
  it('không lộ phần đầu của số tài khoản', () => {
    expect(maskedBank({ bankName: 'VCB', bankAccountNo: '19031234566789' })).not.toContain('1903123');
  });
});

describe('formatVnd', () => {
  it('làm tròn số nguyên, ngăn nghìn bằng dấu chấm, đuôi "đ"', () => {
    expect(formatVnd(1234567)).toBe('1.234.567đ');
    expect(formatVnd(0)).toBe('0đ');
    expect(formatVnd(0.4)).toBe('0đ');
    expect(formatVnd(1234.5)).toBe('1.235đ');
    expect(formatVnd(-1500)).toBe('-1.500đ');
  });
});
