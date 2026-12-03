import { describe, expect, it } from 'vitest';
import { NEWSLETTER_CONSENT_TEXT_VERSION, NEWSLETTER_COPY, newsletterState } from './newsletter-consent';

const consent = (over: Partial<{ promo: boolean; confirmedAt: string | null }> = {}) => ({ promo: true, confirmedAt: null, source: null, textVersion: null, ...over });

describe('newsletterState (tubu-w142)', () => {
  it('chưa đăng nhập là guest; chưa có dữ liệu là unknown (không hứa điều chưa biết)', () => {
    expect(newsletterState(false, consent())).toBe('guest');
    expect(newsletterState(true, undefined)).toBe('unknown');
    expect(newsletterState(true, null)).toBe('unknown');
  });
  it('bật theo MẶC ĐỊNH (chưa có mốc đồng ý) là invite: mời xác nhận rõ ràng, không coi là đã đồng ý', () => {
    expect(newsletterState(true, consent({ promo: true, confirmedAt: null }))).toBe('invite');
  });
  it('có mốc đồng ý và bật là on; đã tắt là off dù có hay không có mốc', () => {
    expect(newsletterState(true, consent({ promo: true, confirmedAt: '2026-12-04T00:00:00Z' }))).toBe('on');
    expect(newsletterState(true, consent({ promo: false, confirmedAt: '2026-12-04T00:00:00Z' }))).toBe('off');
    expect(newsletterState(true, consent({ promo: false }))).toBe('off');
  });
});

describe('NEWSLETTER_COPY (bản nháp chờ chủ duyệt)', () => {
  it('câu đồng ý nêu nội dung, kênh thật có (ứng dụng, Zalo), mục đích và cách huỷ; không hứa email (chưa có thư tiếp thị)', () => {
    const c = NEWSLETTER_COPY.consent;
    for (const must of ['khuyến mãi', 'thông báo trong ứng dụng', 'Zalo', 'chỉ cho việc này', 'huỷ', 'một chạm']) expect(c.toLowerCase()).toContain(must.toLowerCase());
    expect(c.toLowerCase()).not.toContain('email');
  });
  it('phiên bản câu chữ có dạng được máy chủ nhận (a-z0-9._-, ≤ 40 ký tự)', () => {
    expect(NEWSLETTER_CONSENT_TEXT_VERSION).toMatch(/^[a-z0-9][a-z0-9._-]{0,39}$/);
  });
});
