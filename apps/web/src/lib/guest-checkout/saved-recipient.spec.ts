// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetRecipient, readSavedRecipient, rememberRecipient } from './saved-recipient';

const KEY = 'tubu.guestCheckout.recipient';
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 25);
const GEO = { province: 'Hà Nội', provinceCode: '84_VN01', ward: 'Cầu Giấy', wardCode: '84_VN01_001' };
const LAN = { name: 'Lan', phone: '0912345678', geo: GEO, street: '12 Ngõ 5' };

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

describe('người nhận nhớ trên máy (localStorage)', () => {
  it('nhớ rồi đọc lại; chỉ ghi đúng người nhận và giờ lưu, trường lạ không lọt vào', () => {
    rememberRecipient({ ...LAN, note: 'Gọi trước', paymentMethod: 'COD' } as typeof LAN, NOW);
    expect(readSavedRecipient(NOW)).toEqual(LAN);
    expect(Object.keys(JSON.parse(localStorage.getItem(KEY)!) as object).sort()).toEqual(['geo', 'name', 'phone', 'savedAt', 'street']);
    forgetRecipient();
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(readSavedRecipient(NOW)).toBeNull();
  });

  it('còn trong 90 ngày thì đọc được, tới mốc 90 ngày thì xoá khỏi máy', () => {
    rememberRecipient(LAN, NOW);
    expect(readSavedRecipient(NOW + 90 * DAY - 1)).toEqual(LAN);
    expect(readSavedRecipient(NOW + 90 * DAY)).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('giờ lưu ở tương lai (máy chỉnh lại đồng hồ): xoá, không giữ quá hạn', () => {
    rememberRecipient(LAN, NOW + 400 * DAY);
    expect(readSavedRecipient(NOW)).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('bản lưu hỏng, thiếu trường hay thiếu giờ lưu: trả null và xoá', () => {
    const bad = [
      '{',
      '[]',
      'null',
      '"x"',
      JSON.stringify(LAN),
      JSON.stringify({ ...LAN, savedAt: 'x' }),
      JSON.stringify({ ...LAN, phone: '', savedAt: NOW }),
      JSON.stringify({ ...LAN, geo: { ...GEO, wardCode: '' }, savedAt: NOW }),
    ];
    for (const raw of bad) {
      localStorage.setItem(KEY, raw);
      expect(readSavedRecipient(NOW), raw).toBeNull();
      expect(localStorage.getItem(KEY), raw).toBeNull();
    }
  });

  it('trình duyệt chặn storage: không ném', () => {
    for (const f of ['getItem', 'setItem', 'removeItem'] as const) {
      vi.spyOn(Storage.prototype, f).mockImplementation(() => {
        throw new Error('SecurityError');
      });
    }
    expect(() => rememberRecipient(LAN, NOW)).not.toThrow();
    expect(() => forgetRecipient()).not.toThrow();
    expect(readSavedRecipient(NOW)).toBeNull();
  });
});
