import { readFileSync } from 'node:fs';
import { FORBIDDEN_TERMS } from '@tubutree/app-core/shop-copy';
import { claimsIn } from '@tubutree/app-core/commerce/copy-claims-guard';
import { describe, expect, it } from 'vitest';
import { TET_COPY, TET_COPY_STATUS, TET_EVE, TET_GIFT_COPY, tetCountdownLead } from './tet-landing-copy';

describe('chữ trang Tết (bản nháp chờ chủ duyệt)', () => {
  it('đánh dấu rõ là bản nháp', () => {
    expect(TET_COPY_STATUS).toBe('DRAFT');
  });

  it('tiêu đề và mô tả đúng cỡ SEO', () => {
    expect(TET_COPY.metaTitle.length).toBeLessThanOrEqual(60);
    expect(TET_COPY.metaDescription.length).toBeGreaterThanOrEqual(100);
    expect(TET_COPY.metaDescription.length).toBeLessThanOrEqual(155);
  });

  it('không ghi số tiền hay phần trăm cụ thể (mức giảm lấy từ dữ liệu thật)', () => {
    const fixed = [TET_COPY.metaTitle, TET_COPY.metaDescription, TET_COPY.h1, TET_COPY.sub, TET_COPY.couponLead];
    for (const t of fixed) expect(t, t).not.toMatch(/\d+\s*(%|đ|k\b|tr\b|nghìn|triệu)/i);
  });

  it('chữ bộ quà: đúng cỡ SEO, không hứa giảm giá hay ngày giao, không từ cấm, không tuyên bố công dụng', () => {
    expect(TET_GIFT_COPY.metaTitle.length).toBeLessThanOrEqual(60);
    expect(TET_GIFT_COPY.metaDescription.length).toBeGreaterThanOrEqual(100);
    expect(TET_GIFT_COPY.metaDescription.length).toBeLessThanOrEqual(155);
    const all = Object.values(TET_GIFT_COPY).flatMap((v) => (typeof v === 'string' ? [v] : Object.values(v)));
    for (const text of all) {
      expect(text).not.toMatch(/giảm|ưu đãi|giao (nhanh|trước|trong|ngày)|\d+\s*(%|đ|k\b)/i);
      expect(claimsIn(text), text).toEqual([]);
      for (const f of FORBIDDEN_TERMS) expect(f.pattern.test(text), `${text} ~ ${f.pattern}`).toBe(false);
    }
  });

  it('mốc giao thừa của web khớp mốc mặc định ở API: lệch thì nhãn "đến Tết" lặng lẽ thành "Ưu đãi kết thúc sau"', () => {
    const api = readFileSync(new URL('../../../api/src/modules/campaigns/tet-landing.ts', import.meta.url), 'utf8');
    expect(api).toContain(`TET_DEFAULT_COUNTDOWN_TO = '${TET_EVE}'`);
    expect(tetCountdownLead(TET_EVE)).toBe(TET_COPY.countdownToTet);
    expect(tetCountdownLead('2027-01-20T16:59:59.000Z')).toBe(TET_COPY.countdownLead);
  });

  it('không dùng từ trong danh sách cấm của chữ gian hàng', () => {
    const plain = Object.values(TET_COPY).filter((v) => typeof v === 'string') as string[];
    const all = [...plain, ...Object.values(TET_COPY.units), TET_COPY.couponMinOrder('x'), TET_COPY.couponValidUntil('x'), TET_COPY.orderBy('x')];
    for (const text of all) for (const f of FORBIDDEN_TERMS) expect(f.pattern.test(text), `${text} ~ ${f.pattern}`).toBe(false);
  });
});
