import { FORBIDDEN_TERMS } from '@tubutree/app-core/shop-copy';
import { describe, expect, it } from 'vitest';
import { HOLIDAY_COPY, HOLIDAY_COPY_STATUS, holidayMetaDescription, holidaySub } from './holiday-landing-copy';

const strings = (v: unknown): string[] => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);

describe('chữ trang mùa lễ (bản nháp chờ chủ duyệt)', () => {
  it('đánh dấu rõ là bản nháp', () => expect(HOLIDAY_COPY_STATUS).toBe('DRAFT'));

  const META = [HOLIDAY_COPY.metaDescription, HOLIDAY_COPY.metaDescriptionNoWheel, HOLIDAY_COPY.metaDescriptionNoParty, HOLIDAY_COPY.metaDescriptionNeither];

  it('tiêu đề và mọi biến thể mô tả đúng cỡ SEO', () => {
    expect(HOLIDAY_COPY.metaTitle.length).toBeLessThanOrEqual(60);
    for (const d of META) {
      expect(d.length, d).toBeGreaterThanOrEqual(70);
      expect(d.length, d).toBeLessThanOrEqual(155);
      expect(d, d).not.toMatch(/hoa|combo/i);
    }
  });

  it('mô tả chỉ nhắc thứ đang hiện', () => {
    expect(holidayMetaDescription({ wheel: true, party: true })).toMatch(/vòng quay.*thực phẩm/);
    expect(holidayMetaDescription({ wheel: false, party: true })).not.toMatch(/quay/i);
    expect(holidayMetaDescription({ wheel: true, party: false })).not.toMatch(/tiệc|thực phẩm/i);
    expect(holidayMetaDescription({ wheel: false, party: false })).not.toMatch(/quay|tiệc|thực phẩm/i);
  });

  it('dòng mở đầu: đủ 8 tổ hợp, chỉ nhắc thứ đang hiện', () => {
    const sub = (wheel: boolean, pine: boolean, party: boolean) => holidaySub({ wheel, pine, party });
    expect(sub(true, true, true)).toBe('Quay quà, chọn hoa thông Noel, sắm đồ cho bữa tiệc gia đình. Tất cả ở một nơi.');
    expect(sub(true, true, false)).toBe('Quay quà, chọn hoa thông Noel. Tất cả ở một nơi.');
    expect(sub(true, false, true)).toBe('Quay quà, sắm đồ cho bữa tiệc gia đình. Tất cả ở một nơi.');
    expect(sub(false, true, true)).toBe('Chọn hoa thông Noel, sắm đồ cho bữa tiệc gia đình. Tất cả ở một nơi.');
    expect(sub(true, false, false)).toBe('Quay quà ngay bên dưới.');
    expect(sub(false, true, false)).toBe('Chọn hoa thông Noel ngay bên dưới.');
    expect(sub(false, false, true)).toBe('Sắm đồ cho bữa tiệc gia đình ngay bên dưới.');
    expect(sub(false, false, false)).toBe(HOLIDAY_COPY.subNone);
    expect(sub(true, false, true)).not.toMatch(/hoa/);
    expect(sub(false, true, true)).not.toMatch(/quay/i);
    expect(sub(true, true, false)).not.toMatch(/tiệc/);
    expect(sub(false, false, false)).not.toMatch(/hoa|quay|tiệc/i);
  });

  it('không ghi số tiền hay phần trăm cụ thể', () => {
    for (const t of strings(HOLIDAY_COPY)) expect(t, t).not.toMatch(/\d+\s*(%|đ|k\b|tr\b|nghìn|triệu)/i);
  });

  it('không dùng từ trong danh sách cấm của chữ gian hàng', () => {
    for (const text of strings(HOLIDAY_COPY)) for (const f of FORBIDDEN_TERMS) expect(f.pattern.test(text), `${text} ~ ${f.pattern}`).toBe(false);
  });
});
