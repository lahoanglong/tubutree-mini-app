import { describe, expect, it } from 'vitest';
import type { CatalogAuditProductDto } from '@tubutree/shared-types';
import { CONTENT_GAP_CSV_HEADERS, CONTENT_GAP_KINDS, buildContentGapsCsv, contentGaps, summarizeContentGaps } from './catalog-content-gaps';

const p = (over: Partial<CatalogAuditProductDto> = {}): CatalogAuditProductDto => ({
  id: 'p1', slug: 'dau-goi', name: 'Dầu gội bồ kết 500ml', pancakeId: null, isActive: true, brand: { name: 'Xanh Việt', slug: 'xanh-viet' },
  thumbnail: 'https://cdn/a.jpg',
  description: '<p>Dầu gội từ bồ kết, dịu nhẹ cho da đầu nhạy cảm. Cách dùng: làm ướt tóc, thoa đều, xả sạch với nước.</p>',
  shortDesc: 'Sạch dịu nhẹ', hasIngredients: true, inStock: true, variations: [{ id: 'v1', pancakeId: null, sku: 'A', name: '500ml', stock: 5, retailPrice: 100000, salePrice: null, isActive: true }],
  ...over,
});

describe('contentGaps', () => {
  it('sản phẩm đủ nội dung: không thiếu gì', () => {
    expect(contentGaps(p())).toEqual([]);
  });

  it('thiếu ảnh, mô tả (trống thật, kể cả HTML rỗng), mô tả ngắn, thành phần', () => {
    expect(contentGaps(p({ thumbnail: null }))).toEqual(['no_image']);
    expect(contentGaps(p({ description: '<p> </p>' }))).toContain('no_description');
    expect(contentGaps(p({ description: '' }))).toEqual(expect.arrayContaining(['no_description']));
    expect(contentGaps(p({ shortDesc: '  ' }))).toEqual(['no_short_desc']);
    expect(contentGaps(p({ shortDesc: null }))).toEqual(['no_short_desc']);
    expect(contentGaps(p({ hasIngredients: false }))).toEqual(['no_ingredients']);
  });

  it('mô tả có chữ nhưng quá ngắn: "thin_description" (không báo cùng "no_description")', () => {
    const gaps = contentGaps(p({ description: '<p>Dầu gội.</p>' }));
    expect(gaps).toContain('thin_description');
    expect(gaps).not.toContain('no_description');
  });

  it('hướng dẫn dùng: tìm cụm quen trong mô tả (không dấu cũng nhận); thiếu thì báo gợi ý, mô tả trống thì không báo thêm', () => {
    expect(contentGaps(p({ description: '<p>Dầu gội từ bồ kết, dịu nhẹ cho da đầu nhạy cảm, mùi thơm tự nhiên, dùng hằng ngày rất tiện.</p>' }))).toContain('no_usage');
    expect(contentGaps(p({ description: 'Dau goi bo ket diu nhe cho da dau nhay cam. Huong dan su dung: thoa deu roi xa sach voi nuoc am.' }))).not.toContain('no_usage');
    expect(contentGaps(p({ description: '' }))).not.toContain('no_usage');
  });

  it('quy cách: tên sản phẩm hoặc tên phân loại phải có số + đơn vị; "Mặc định" không đủ', () => {
    expect(contentGaps(p({ name: 'Dầu gội bồ kết', variations: [{ id: 'v', pancakeId: null, sku: 'A', name: 'Mặc định', stock: 1, retailPrice: 1, salePrice: null, isActive: true }] }))).toContain('no_spec');
    expect(contentGaps(p({ name: 'Dầu gội bồ kết', variations: [{ id: 'v', pancakeId: null, sku: 'A', name: '2,1L', stock: 1, retailPrice: 1, salePrice: null, isActive: true }] }))).not.toContain('no_spec');
    expect(contentGaps(p({ name: 'Nước giặt 3,5 lít', variations: [] }))).not.toContain('no_spec');
    expect(contentGaps(p({ name: 'Hộp 10 gói trà', variations: [] }))).not.toContain('no_spec');
  });

  it('thứ tự cố định theo CONTENT_GAP_KINDS', () => {
    const gaps = contentGaps(p({ thumbnail: null, shortDesc: null, hasIngredients: false, description: '' }));
    expect(gaps).toEqual(CONTENT_GAP_KINDS.filter((k) => gaps.includes(k)));
  });
});

describe('summarizeContentGaps', () => {
  const list = [p(), p({ id: 'p2', slug: 'a', name: 'A 100ml', thumbnail: null }), p({ id: 'p3', slug: 'b', name: 'B 100ml', thumbnail: null, hasIngredients: false }), p({ id: 'p4', slug: 'h', name: 'Ẩn 100ml', isActive: false, thumbnail: null })];
  it('chỉ xét sản phẩm đang bán; đếm theo loại; sản phẩm thiếu nhiều nhất trước', () => {
    const s = summarizeContentGaps(list);
    expect(s.total).toBe(3);
    expect(s.withGap).toBe(2);
    expect(s.counts.no_image).toBe(2);
    expect(s.counts.no_ingredients).toBe(1);
    expect(s.rows.map((r) => r.slug)).toEqual(['b', 'a']);
  });
  it('activeOnly=false xét cả sản phẩm ẩn', () => {
    expect(summarizeContentGaps(list, { activeOnly: false }).total).toBe(4);
  });
});

describe('buildContentGapsCsv', () => {
  it('BOM + tiêu đề + một dòng mỗi sản phẩm thiếu, cột 1/0, chống công thức Excel, link trang khách khi có origin', () => {
    const s = summarizeContentGaps([p({ slug: 'a', name: '=SUM(1) 100ml', thumbnail: null, hasIngredients: false })]);
    const csv = buildContentGapsCsv(s.rows, 'https://app.tubutree.com');
    const lines = csv.replace(/^﻿/, '').split('\r\n');
    expect(csv.startsWith('﻿')).toBe(true);
    expect(lines[0]).toBe(CONTENT_GAP_CSV_HEADERS.join(','));
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("'=SUM(1) 100ml");
    expect(lines[1]).toContain('https://app.tubutree.com/san-pham/a');
    const cols = lines[1]!.split(',');
    const gapCols = cols.slice(5, 5 + CONTENT_GAP_KINDS.length);
    expect(gapCols.filter((c) => c === '1')).toHaveLength(2);
    expect(gapCols[CONTENT_GAP_KINDS.indexOf('no_image')]).toBe('1');
    expect(gapCols[CONTENT_GAP_KINDS.indexOf('no_ingredients')]).toBe('1');
  });
  it('không thiếu gì: chỉ có dòng tiêu đề', () => {
    expect(buildContentGapsCsv([]).replace(/^﻿/, '').split('\r\n')).toHaveLength(1);
  });
});
