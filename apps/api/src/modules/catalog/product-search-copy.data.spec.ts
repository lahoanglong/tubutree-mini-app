import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { keepExistingDescription } from './catalog-copy-enrichment.core';
import type { SearchCopyItem } from './product-search-copy.core';
import { claimsOutsideName, SEO_DESC_MAX, SEO_TITLE_MAX, seoTextProblems } from './seo-enrich.core';

const items = JSON.parse(readFileSync(join(__dirname, '../../../../../docs/2026-12-26-dang-cam-nang-va-seo/seo-12-mon.json'), 'utf8')) as SearchCopyItem[];

describe('seo-12-mon.json', () => {
  it('đúng 12 món, không trùng, không có món chủ dặn chờ xem nhãn', () => {
    expect(new Set(items.map((i) => i.id)).size).toBe(12);
    const slugs = items.map((i) => i.slug);
    const held = /^nuoc-rua-chen-|^nuoc-ngam-rua-thuc-pham-fuwa3e-(100ml|1l)-|bh-nong|nuoc-tuong|mat-hoa-dua|mat-co-dac/;
    expect(slugs.filter((s) => held.test(s))).toEqual([]);
    expect(slugs).toContain('nuoc-ngam-rua-thuc-pham-fuwa3e-3-8l-7ececb');
  });

  it.each(items.map((i) => [i.slug, i] as const))('%s: qua đúng các luật của nút "Lưu các mục đã chọn", Pancake không ghi đè', (_slug, i) => {
    expect(seoTextProblems('Tiêu đề', i.moi.metaTitle, SEO_TITLE_MAX)).toEqual([]);
    expect(seoTextProblems('Mô tả', i.moi.metaDesc, SEO_DESC_MAX)).toEqual([]);
    expect(claimsOutsideName(`${i.moi.metaTitle} ${i.moi.metaDesc}`, i.name, 'Fuwa3e')).toEqual([]);
    expect(keepExistingDescription(i.moi.description, 'x'.repeat(200), i.name, i.name)).toBe(true);
    expect(i.moi.description.match(/<h3>[^<]+\?<\/h3>/g)).toHaveLength(3);
    for (const f of ['metaTitle', 'metaDesc', 'description'] as const) {
      expect(i.cu[f]).toBeTruthy();
      expect(i.moi[f]).not.toBe(i.cu[f]);
    }
  });
});

describe('bo-chu-thit-ca/nuoc-ngam-3-8l.json', () => {
  const fix = JSON.parse(readFileSync(join(__dirname, '../../../../../docs/2026-12-26-bo-chu-thit-ca/nuoc-ngam-3-8l.json'), 'utf8')) as SearchCopyItem[];
  const item = fix[0]!;

  it('chỉ một món, chữ cũ là đúng bản đã nạp 26/12', () => {
    expect(fix).toHaveLength(1);
    const loaded = items.find((i) => i.id === item.id)!;
    expect(item.slug).toBe(loaded.slug);
    expect(item.cu).toEqual({ ...loaded.moi, shortDesc: 'Ngâm rau, trái cây, thịt cá trước khi nấu cho yên tâm hơn.' });
  });

  it('cả bốn ô hết chữ "thịt cá", phần còn lại của câu giữ nguyên, vẫn qua luật chữ Google', () => {
    for (const f of ['metaTitle', 'metaDesc', 'shortDesc', 'description'] as const) {
      expect(item.cu[f]).toContain('thịt cá');
      expect(item.moi[f]).not.toMatch(/thịt/i);
      expect(item.moi[f]).toBe(item.cu[f]!.replaceAll(', thịt cá', ''));
    }
    expect(seoTextProblems('Tiêu đề', item.moi.metaTitle, SEO_TITLE_MAX)).toEqual([]);
    expect(seoTextProblems('Mô tả', item.moi.metaDesc, SEO_DESC_MAX)).toEqual([]);
    expect(keepExistingDescription(item.moi.description, 'x'.repeat(200), item.name, item.name)).toBe(true);
  });
});
