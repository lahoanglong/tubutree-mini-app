import { BadRequestException } from '@nestjs/common';
import { CAMPAIGN_ENTITY_SLUG_MAX, CAMPAIGN_INTERNAL_TARGETS } from '@tubutree/shared-types';
import { getMetadataStorage } from 'class-validator';
import { CreateCampaignDto } from './dto/campaign.dto';
import { assertWindow, campaignStatus, normalizeLink, RESERVED_CAMPAIGN_SLUGS, slugFromTitle } from './campaign-admin-rules';

const NOW = new Date('2026-11-05T05:00:00Z');
const d = (iso: string) => new Date(iso);

describe('slugFromTitle', () => {
  it('bỏ dấu tiếng Việt, đ thành d, chữ thường, nối bằng gạch ngang', () => {
    expect(slugFromTitle('Chiến dịch Giữa Thu')).toBe('chien-dich-giua-thu');
    expect(slugFromTitle('  Đại hạ giá   11.11!! ')).toBe('dai-ha-gia-11-11');
  });
  it('tiêu đề toàn ký hiệu: giá trị dự phòng, không bao giờ rỗng', () => {
    expect(slugFromTitle('!!!')).toBe('chien-dich');
  });
  it('cắt tối đa 80 ký tự và không để gạch ngang ở cuối', () => {
    const slug = slugFromTitle(`${'a'.repeat(79)} b`);
    expect(slug.length).toBeLessThanOrEqual(80);
    expect(slug.endsWith('-')).toBe(false);
  });
});

describe('RESERVED_CAMPAIGN_SLUGS', () => {
  it('giữ chỗ cho đường dẫn tĩnh của GET /campaigns/<...>: chiến dịch mang slug đó sẽ không bao giờ mở được trang chi tiết', () => {
    expect([...RESERVED_CAMPAIGN_SLUGS]).toEqual(['public-slugs']);
    expect(RESERVED_CAMPAIGN_SLUGS.has(slugFromTitle('Public slugs'))).toBe(true);
  });
});

describe('normalizeLink', () => {
  it('trang chiến dịch bỏ qua giá trị đi kèm', () => {
    expect(normalizeLink('CAMPAIGN_PAGE', 'bat-ky')).toBeNull();
  });
  it('sản phẩm và danh mục cần slug hợp lệ', () => {
    expect(normalizeLink('PRODUCT', ' tinh-dau-sa ')).toBe('tinh-dau-sa');
    expect(normalizeLink('CATEGORY', 'nha-bep')).toBe('nha-bep');
    for (const bad of [undefined, null, '', 'có dấu', 'a b', '-x']) expect(() => normalizeLink('PRODUCT', bad)).toThrow(BadRequestException);
  });
  it('slug sản phẩm và danh mục dài tới CAMPAIGN_ENTITY_SLUG_MAX, bằng @MaxLength của DTO, qua được; MAX + 1 thì 400', () => {
    const cap = (getMetadataStorage() as unknown as { getTargetValidationMetadatas: (t: unknown, s: unknown, a: boolean, b: boolean) => Array<{ propertyName: string; name?: string; constraints?: number[] }> })
      .getTargetValidationMetadatas(CreateCampaignDto, null, false, false)
      .find((m) => m.propertyName === 'linkValue' && m.name === 'maxLength')!.constraints![0]!;
    expect(cap).toBe(CAMPAIGN_ENTITY_SLUG_MAX);
    const slug = (n: number) => `a${'b-'.repeat(n).slice(0, n - 1)}`;
    for (const type of ['PRODUCT', 'CATEGORY'] as const) {
      expect(normalizeLink(type, slug(cap))).toHaveLength(cap);
      expect(() => normalizeLink(type, slug(cap + 1))).toThrow(BadRequestException);
    }
  });
  it('nhận đích trang quay quà của vòng quay sự kiện', () => {
    expect(normalizeLink('URL_INTERNAL', '/quay-qua')).toBe('/quay-qua');
  });
  it('đích nội bộ chỉ nhận giá trị trong danh sách chung CAMPAIGN_INTERNAL_TARGETS', () => {
    for (const t of CAMPAIGN_INTERNAL_TARGETS) expect(normalizeLink('URL_INTERNAL', ` ${t.value} `)).toBe(t.value);
    expect(normalizeLink('URL_INTERNAL', '/offers')).toBe('/offers');
    for (const bad of ['/cart', '/offers/x', '/offers?a=1', '//evil.com', 'https://evil.com', 'javascript:alert(1)', '/a b', '', null, `/${'a'.repeat(200)}`]) {
      expect(() => normalizeLink('URL_INTERNAL', bad)).toThrow(BadRequestException);
    }
  });
});

describe('assertWindow', () => {
  it('kết thúc phải sau bắt đầu', () => {
    expect(() => assertWindow(d('2026-11-01T00:00:00Z'), d('2026-11-02T00:00:00Z'))).not.toThrow();
    expect(() => assertWindow(d('2026-11-02T00:00:00Z'), d('2026-11-02T00:00:00Z'))).toThrow(BadRequestException);
    expect(() => assertWindow(d('2026-11-03T00:00:00Z'), d('2026-11-02T00:00:00Z'))).toThrow(BadRequestException);
  });
});

describe('campaignStatus', () => {
  const win = { startAt: d('2026-11-01T00:00:00Z'), endAt: d('2026-11-10T00:00:00Z') };
  it('tắt thì off bất kể lịch; còn lại theo lịch, đúng lúc endAt là đã kết thúc', () => {
    expect(campaignStatus({ ...win, isActive: false }, NOW)).toBe('off');
    expect(campaignStatus({ ...win, isActive: true }, NOW)).toBe('live');
    expect(campaignStatus({ startAt: d('2026-11-06T00:00:00Z'), endAt: win.endAt, isActive: true }, NOW)).toBe('scheduled');
    expect(campaignStatus({ startAt: win.startAt, endAt: NOW, isActive: true }, NOW)).toBe('ended');
    expect(campaignStatus({ startAt: NOW, endAt: win.endAt, isActive: true }, NOW)).toBe('live');
  });
});
