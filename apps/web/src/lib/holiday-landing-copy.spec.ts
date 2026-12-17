import { FORBIDDEN_TERMS } from '@tubutree/app-core/shop-copy';
import { describe, expect, it } from 'vitest';
import { HOLIDAY_COPY, HOLIDAY_COPY_STATUS, holidaySub } from './holiday-landing-copy';

const strings = (v: unknown): string[] => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);

describe('chữ trang mùa lễ (bản nháp chờ chủ duyệt)', () => {
  it('đánh dấu rõ là bản nháp', () => expect(HOLIDAY_COPY_STATUS).toBe('DRAFT'));

  it('tiêu đề và mô tả đúng cỡ SEO', () => {
    expect(HOLIDAY_COPY.metaTitle.length).toBeLessThanOrEqual(60);
    expect(HOLIDAY_COPY.metaDescription.length).toBeGreaterThanOrEqual(100);
    expect(HOLIDAY_COPY.metaDescription.length).toBeLessThanOrEqual(155);
    expect(HOLIDAY_COPY.metaDescriptionNoWheel.length).toBeGreaterThanOrEqual(70);
    expect(HOLIDAY_COPY.metaDescriptionNoWheel).not.toMatch(/quay|hoa/i);
    expect(HOLIDAY_COPY.metaDescription).not.toMatch(/hoa/i);
  });

  it('dòng mở đầu chỉ nhắc thứ đang hiện', () => {
    expect(holidaySub({ pine: true, wheel: true })).toMatch(/Quay quà.*hoa thông/);
    expect(holidaySub({ pine: false, wheel: true })).not.toMatch(/hoa/);
    expect(holidaySub({ pine: true, wheel: false })).not.toMatch(/quay/i);
    expect(holidaySub({ pine: false, wheel: false })).not.toMatch(/hoa|quay/i);
  });

  it('không ghi số tiền hay phần trăm cụ thể', () => {
    for (const t of strings(HOLIDAY_COPY)) expect(t, t).not.toMatch(/\d+\s*(%|đ|k\b|tr\b|nghìn|triệu)/i);
  });

  it('không dùng từ trong danh sách cấm của chữ gian hàng', () => {
    for (const text of strings(HOLIDAY_COPY)) for (const f of FORBIDDEN_TERMS) expect(f.pattern.test(text), `${text} ~ ${f.pattern}`).toBe(false);
  });
});
