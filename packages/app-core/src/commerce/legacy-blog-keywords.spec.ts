import { describe, expect, it } from 'vitest';
import { LEGACY_BLOG_KEYWORDS, legacyKeywordOverlap } from '@tubutree/shared-types';

describe('LEGACY_BLOG_KEYWORDS', () => {
  it('có các từ khoá chủ lực của blog cũ', () => {
    for (const k of ['nước rửa chén an toàn cho da tay', 'nước rửa chén sinh học', 'ngâm rửa rau củ', 'nước ngâm rau củ quả', 'rửa chén bằng máy']) {
      expect(LEGACY_BLOG_KEYWORDS).toContain(k);
    }
  });

  it('mỗi từ khoá đủ dài (≥ 3 từ) để phép so trùng có nghĩa, không trùng nhau', () => {
    for (const k of LEGACY_BLOG_KEYWORDS) expect(k.split(/\s+/).length).toBeGreaterThanOrEqual(3);
    expect(new Set(LEGACY_BLOG_KEYWORDS).size).toBe(LEGACY_BLOG_KEYWORDS.length);
  });
});

describe('legacyKeywordOverlap', () => {
  it('từ khoá gần bài blog cũ: trả bài bị trùng', () => {
    const r = legacyKeywordOverlap('nước rửa chén an toàn');
    expect(r.length).toBeGreaterThan(0);
    expect(r).toContain('nước rửa chén an toàn cho da tay');
  });

  it('chủ đề mới không trùng: rỗng', () => {
    expect(legacyKeywordOverlap('vệ sinh bình sữa')).toEqual([]);
    expect(legacyKeywordOverlap('bảo quản rau củ trong tủ lạnh')).toEqual([]);
  });

  it('so sau khi bỏ dấu và chữ thường', () => {
    expect(legacyKeywordOverlap('NUOC RUA CHEN SINH HOC')).toContain('nước rửa chén sinh học');
    expect(legacyKeywordOverlap('Nước Rửa Chén Sinh Học')).toContain('nước rửa chén sinh học');
  });

  it('chỉ 2 từ chung thì chưa tính trùng', () => {
    expect(legacyKeywordOverlap('rửa chén')).toEqual([]);
    expect(legacyKeywordOverlap('rửa chén nhanh')).toEqual([]);
  });

  it('3 từ liền nhau ở giữa cụm vẫn trùng', () => {
    expect(legacyKeywordOverlap('mẹo chén bằng máy hiệu quả')).toContain('rửa chén bằng máy');
  });

  it('từ chung nhưng không liền nhau thì không tính', () => {
    expect(legacyKeywordOverlap('nước giặt rửa chén')).toEqual([]);
  });

  it('chuỗi rỗng hay dấu câu: rỗng', () => {
    expect(legacyKeywordOverlap('')).toEqual([]);
    expect(legacyKeywordOverlap('   ,,, ')).toEqual([]);
  });
});
