import { describe, expect, it } from 'vitest';
import { cutoffState, unitOfName } from './zone-market';

describe('unitOfName', () => {
  it('lấy "số + đơn vị" ở cuối tên, kể cả trong ngoặc', () => {
    expect(unitOfName('Rau muống 500g')).toBe('500g');
    expect(unitOfName('Trứng gà (10 quả)')).toBe('10 quả');
    expect(unitOfName('Nước mắm 1,5 l')).toBe('1,5 l');
    expect(unitOfName('  Cà chua  1kg ')).toBe('1kg');
  });
  it('không khớp thì null (không đoán đơn vị)', () => {
    for (const n of ['Rau muống', '500g rau muống', 'Hộp quà Tết', '']) expect(unitOfName(n)).toBeNull();
  });
});

describe('cutoffState (giờ Việt Nam)', () => {
  const at = (iso: string) => new Date(iso);
  it('trước giờ chốt: open; đúng giờ chốt và sau: đóng', () => {
    expect(cutoffState('10:00', at('2026-12-05T02:59:00Z'))).toEqual({ time: '10:00', open: true }); // 09:59 VN
    expect(cutoffState('10:00', at('2026-12-05T03:00:00Z'))).toEqual({ time: '10:00', open: false }); // 10:00 VN
    expect(cutoffState('10:00', at('2026-12-05T16:59:00Z'))).toEqual({ time: '10:00', open: false }); // 23:59 VN
  });
  it('qua nửa đêm giờ Việt Nam thì mở lại (ngày mới)', () => {
    expect(cutoffState('10:00', at('2026-12-05T17:00:00Z'))).toEqual({ time: '10:00', open: true }); // 00:00 VN
  });
  it('trống hoặc sai dạng: null', () => {
    for (const c of [null, undefined, '', '9:00', '25:00', '10h']) expect(cutoffState(c, at('2026-12-05T00:00:00Z'))).toBeNull();
  });
});
