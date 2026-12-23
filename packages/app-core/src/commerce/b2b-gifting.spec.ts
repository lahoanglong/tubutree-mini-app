import { describe, expect, it } from 'vitest';
import { b2bGiftingTiersProblem, parseB2bGiftingTiers, parseB2bPhone, B2B_GIFTING_DEFAULT_TIERS } from '@tubutree/shared-types';
import { fakeHttp } from '../api/fake-http';
import { submitB2bInquiry } from '../api/b2b-gifting';
import { b2bFormErrors, b2bQtyHint, b2bTierRows, newB2bClientKey, parseB2bQty } from './b2b-gifting';

const TIERS = [
  { minQty: 20, discountPct: 5 },
  { minQty: 50, discountPct: 8 },
  { minQty: 300, discountPct: 15 },
];

describe('bảng chiết khấu quà doanh nghiệp', () => {
  it('dòng bảng: khoảng số phần, bậc cuối "Từ", đánh dấu bậc khớp số đang gõ', () => {
    expect(b2bTierRows(TIERS, 120)).toEqual([
      { key: '20', range: '20–49 phần', pct: 'Giảm 5%', active: false },
      { key: '50', range: '50–299 phần', pct: 'Giảm 8%', active: true },
      { key: '300', range: 'Từ 300 phần', pct: 'Giảm 15%', active: false },
    ]);
    expect(b2bTierRows(TIERS, 10).some((r) => r.active)).toBe(false);
    expect(b2bTierRows(TIERS, null).some((r) => r.active)).toBe(false);
  });

  it('gợi ý dưới ô số lượng', () => {
    expect(b2bQtyHint(TIERS, null)).toBe('Đặt từ 20 phần');
    expect(b2bQtyHint(TIERS, 5)).toBe('Đặt từ 20 phần');
    expect(b2bQtyHint(TIERS, 300)).toBe('300 phần được giảm 15%');
  });

  it('đọc bảng cấu hình: hỏng thì về bảng mặc định, đúng thì giữ', () => {
    expect(parseB2bGiftingTiers(TIERS)).toEqual(TIERS);
    expect(parseB2bGiftingTiers(null)).toEqual(B2B_GIFTING_DEFAULT_TIERS);
    expect(parseB2bGiftingTiers([{ minQty: 50, discountPct: 8 }, { minQty: 20, discountPct: 9 }])).toEqual(B2B_GIFTING_DEFAULT_TIERS);
    expect(b2bGiftingTiersProblem([])).not.toBeNull();
    expect(b2bGiftingTiersProblem([{ minQty: 20, discountPct: 31 }])).toContain('discountPct');
    expect(b2bGiftingTiersProblem([{ minQty: 5, discountPct: 3 }])).toContain('minQty');
    expect(b2bGiftingTiersProblem([{ minQty: 20, discountPct: 5, x: 1 }])).not.toBeNull();
    expect(b2bGiftingTiersProblem(B2B_GIFTING_DEFAULT_TIERS)).toBeNull();
  });
});

describe('biểu mẫu báo giá', () => {
  it('số lượng chỉ giữ chữ số', () => {
    expect(parseB2bQty('1.200')).toBe(1200);
    expect(parseB2bQty('')).toBeNull();
    expect(parseB2bQty('abc')).toBeNull();
  });

  it('quá 100.000 phần: báo lỗi ở ô, không âm thầm gửi số khác số khách gõ', () => {
    const errorFor = (raw: string) => b2bFormErrors({ company: 'Lá Xanh', phone: '0901234567', qty: parseB2bQty(raw) }, TIERS).quantity;
    expect(errorFor('100.000')).toBeUndefined();
    expect(errorFor('100.001')).toBe('Tối đa 100.000 phần quà');
    expect(errorFor('500.000')).toBe('Tối đa 100.000 phần quà');
    expect(errorFor('1000000')).toBe('Tối đa 100.000 phần quà');
  });

  it('mở trang quá 24 giờ vẫn gửi được: fillMs không vượt trần máy chủ nhận', async () => {
    const { http, calls } = fakeHttp();
    await submitB2bInquiry(http, { companyName: 'Lá Xanh', phone: '0901234567', quantity: 120, source: 'web', clientKey: 'k-0123456789abcdef', website: '', fillMs: 90_000_000 });
    expect(calls[0]!.body).toMatchObject({ fillMs: 86_400_000 });
  });

  it('SĐT doanh nghiệp: di động hoặc số bàn, nhận +84 và dấu ngăn', () => {
    expect(parseB2bPhone('+84 90 123 4567')).toBe('0901234567');
    expect(parseB2bPhone('028.3822.1234')).toBe('02838221234');
    expect(parseB2bPhone('0123')).toBeNull();
  });

  it('lỗi từng ô theo luật máy chủ', () => {
    expect(b2bFormErrors({ company: ' A ', phone: '09', qty: 5 }, TIERS)).toEqual({
      company: 'Nhập tên công ty',
      phone: 'Số điện thoại chưa đúng',
      quantity: 'Đặt từ 20 phần quà',
    });
    expect(b2bFormErrors({ company: 'Lá Xanh', phone: '0901234567', qty: 20 }, TIERS)).toEqual({});
  });

  it('khoá chống gửi đúp đủ dài để máy chủ nhận và khác nhau mỗi lần', () => {
    const a = newB2bClientKey();
    expect(a).toMatch(/^[A-Za-z0-9-]{16,64}$/);
    expect(newB2bClientKey()).not.toBe(a);
  });

  it('gửi đúng đường và thân', async () => {
    const { http, calls } = fakeHttp();
    const body = { companyName: 'Lá Xanh', phone: '0901234567', quantity: 120, source: 'web' as const, clientKey: 'k-0123456789abcdef', website: '', fillMs: 9000 };
    await submitB2bInquiry(http, body);
    expect(calls).toEqual([{ method: 'post', path: '/b2b-gifting/inquiries', body }]);
  });
});
