import { describe, expect, it } from 'vitest';
import { BCT_DEFAULT_LABEL, bctBadgeView, isBctConfirmationUrl } from './bct-badge';

const CONFIRM = 'https://online.gov.vn/Home/WebDetails/123';

describe('isBctConfirmationUrl', () => {
  it('accepts the confirmation page on online.gov.vn', () => {
    expect(isBctConfirmationUrl(CONFIRM)).toBe(true);
    expect(isBctConfirmationUrl('https://www.online.gov.vn/Home/WebDetails/123/')).toBe(true);
  });
  it.each([
    'https://online.gov.vn/Home/AppDetail/1',
    'https://online.gov.vn/HoSo/TraCuu?id=5',
    'https://online.gov.vn/Home/WebDetails/123?x=1',
    'https://online.gov.vn/Home/WebDetails/abc',
    'https://online.gov.vn/Home/WebDetails/123#top',
    'https://other.gov.vn/Home/WebDetails/123',
    'http://online.gov.vn/Home/WebDetails/123',
    'https://online.gov.vn.evil.com/Home/WebDetails/123',
    '',
    null,
  ])('rejects %s', (v) => expect(isBctConfirmationUrl(v)).toBe(false));
});

describe('bctBadgeView', () => {
  const img = 'https://online.gov.vn/Content/images/logo-bct.png';
  it('keeps the old text and no image by default', () => {
    expect(bctBadgeView(undefined)).toEqual({ label: BCT_DEFAULT_LABEL, imageUrl: null });
    expect(bctBadgeView({ bctNoticeUrl: CONFIRM })).toEqual({ label: BCT_DEFAULT_LABEL, imageUrl: null });
  });
  it('uses the owner label when set, trimmed; falls back when blank, multi-line or too long', () => {
    expect(bctBadgeView({ bctNoticeLabel: ' X ' }).label).toBe('X');
    expect(bctBadgeView({ bctNoticeLabel: '   ' }).label).toBe(BCT_DEFAULT_LABEL);
    expect(bctBadgeView({ bctNoticeLabel: 'a\nb' }).label).toBe(BCT_DEFAULT_LABEL);
    expect(bctBadgeView({ bctNoticeLabel: 'a'.repeat(81) }).label).toBe(BCT_DEFAULT_LABEL);
  });
  it('shows the image only with a confirmation link and a valid image address', () => {
    expect(bctBadgeView({ bctNoticeUrl: CONFIRM, bctBadgeImageUrl: img }).imageUrl).toBe(img);
    expect(bctBadgeView({ bctNoticeUrl: CONFIRM, bctBadgeImageUrl: '/brand/bct.png' }).imageUrl).toBe('/brand/bct.png');
    expect(bctBadgeView({ bctNoticeUrl: 'https://online.gov.vn/Home/AppDetail/9', bctBadgeImageUrl: img }).imageUrl).toBeNull();
    expect(bctBadgeView({ bctNoticeUrl: CONFIRM, bctBadgeImageUrl: 'http://online.gov.vn/x.png' }).imageUrl).toBeNull();
    expect(bctBadgeView({ bctNoticeUrl: CONFIRM, bctBadgeImageUrl: 'https://evil.com/x.png' }).imageUrl).toBeNull();
    expect(bctBadgeView({ bctNoticeUrl: CONFIRM, bctBadgeImageUrl: '//evil.com/x.png' }).imageUrl).toBeNull();
  });
});
