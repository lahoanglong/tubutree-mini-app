import { describe, expect, it } from 'vitest';
import { addressLine, formatPoints, formatRatePct, formatVnd, formatVndShort } from './format';
import { pointExpiryPolicyNote } from './points-lots';

describe('formatVndShort: chỉ rút gọn khi tròn, không làm sai số tiền', () => {
  it('đúng 1 triệu là "1tr" (biên), 1.000.000 không thành "1000k"', () => {
    expect(formatVndShort(1_000_000)).toBe('1tr');
    expect(formatVndShort(2_500_000)).toBe('2,5tr');
  });
  it('tròn trăm nghìn rút thành triệu; chẵn nghìn nhưng không tròn trăm nghìn thì rút theo nghìn (1.250.000 là "1250k", không làm tròn thành "1,3tr")', () => {
    expect(formatVndShort(1_500_000)).toBe('1,5tr');
    expect(formatVndShort(1_250_000)).toBe('1250k');
    expect(formatVndShort(1_250_000)).not.toContain('tr');
    expect(formatVndShort(1_250_500)).toBe(formatVnd(1_250_500));
  });
  it('đúng 1.000 là "1k" (biên), 49.000 là "49k"; 49.500 giữ số đầy đủ', () => {
    expect(formatVndShort(1_000)).toBe('1k');
    expect(formatVndShort(49_000)).toBe('49k');
    expect(formatVndShort(49_500)).toBe(formatVnd(49_500));
  });
  it('số âm hoặc 0 hiện "0đ" (không hiện số âm thành tiền), thiếu dữ liệu hiện gạch ngang', () => {
    expect(formatVndShort(0)).toBe('0đ');
    expect(formatVndShort(-5_000)).toBe('0đ');
    expect(formatVndShort(null)).toBe('—');
    expect(formatVndShort(undefined)).toBe('—');
  });
});

describe('formatPoints / formatRatePct', () => {
  it('thiếu số điểm (null, undefined) hiện 0 điểm, không hiện "NaN điểm"', () => {
    expect(formatPoints(null)).toBe('0 điểm');
    expect(formatPoints(undefined)).toBe('0 điểm');
    expect(formatPoints(1250)).toBe('1.250 điểm');
  });
  it('tỷ lệ: bỏ ".0", dùng dấu phẩy thập phân, 0 và âm là "0%"', () => {
    expect(formatRatePct(0.05)).toBe('5%');
    expect(formatRatePct(0.125)).toBe('12,5%');
    expect(formatRatePct(0)).toBe('0%');
    expect(formatRatePct(-0.1)).toBe('0%');
    expect(formatRatePct('abc')).toBe('0%');
  });
});

describe('addressLine', () => {
  it('bỏ phần trống, nối bằng dấu phẩy và một dấu cách', () => {
    expect(addressLine({ street: '1 Lê Lợi', ward: null, district: '', province: 'HCM' })).toBe('1 Lê Lợi, HCM');
    expect(addressLine({ street: '1 Lê Lợi', ward: 'P1', district: 'Q1', province: 'HCM' })).toBe('1 Lê Lợi, P1, Q1, HCM');
    expect(addressLine(null)).toBe('');
  });
});

describe('pointExpiryPolicyNote', () => {
  it('số tháng lẻ lấy phần nguyên xuống (1,9 tháng ghi 1 tháng); dưới 1 hoặc thiếu: không ghi gì', () => {
    expect(pointExpiryPolicyNote(12)).toContain('hạn 12 tháng');
    expect(pointExpiryPolicyNote(1.9)).toContain('hạn 1 tháng');
    expect(pointExpiryPolicyNote(0.9)).toBeNull();
    expect(pointExpiryPolicyNote(0)).toBeNull();
    expect(pointExpiryPolicyNote(null)).toBeNull();
  });
});
