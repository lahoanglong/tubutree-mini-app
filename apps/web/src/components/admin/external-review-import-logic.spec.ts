import { describe, it, expect } from 'vitest';
import { needsPhotoCheck, parseImportItems, skippedRows, IMPORT_MAX_ITEMS } from './external-review-import-logic';
import { generateSkippedReviewsCsv } from '@/lib/export-csv';

const item = (over: Record<string, unknown> = {}) => ({
  productSlug: 'giat-cam',
  source: 'SHOPEE',
  sourceShopName: 'Tubu',
  externalReviewId: 'e1',
  externalAuthorName: 'a***b',
  rating: 5,
  comment: 'Thơm',
  ...over,
});

describe('parseImportItems', () => {
  it('nhận mảng JSON và dạng {items}', () => {
    expect(parseImportItems(JSON.stringify([item()]))).toEqual({ ok: true, items: [item()] });
    expect(parseImportItems(JSON.stringify({ items: [item()] }))).toEqual({ ok: true, items: [item()] });
  });
  it('báo lỗi tiếng Việt cho chữ trống, JSON hỏng, mảng rỗng, quá giới hạn, phần tử không phải đối tượng', () => {
    expect(parseImportItems('  ')).toMatchObject({ ok: false });
    expect(parseImportItems('{oops')).toMatchObject({ ok: false, error: expect.stringContaining('JSON') });
    expect(parseImportItems('[]')).toMatchObject({ ok: false });
    expect(parseImportItems(JSON.stringify(Array.from({ length: IMPORT_MAX_ITEMS + 1 }, () => item())))).toMatchObject({ ok: false, error: expect.stringContaining(String(IMPORT_MAX_ITEMS)) });
    expect(parseImportItems('[1]')).toMatchObject({ ok: false });
  });
});

describe('needsPhotoCheck', () => {
  it('chỉ true với lý do tin gộp / cùng dòng khác loại', () => {
    expect(needsPhotoCheck('Tin trên sàn gộp nhiều loại hàng (Lau sàn): ảnh có thể không phải của "X".')).toBe(true);
    expect(needsPhotoCheck('Tin trên sàn có cả hương/loại khác của sản phẩm này (Bạc hà): ...')).toBe(true);
    expect(needsPhotoCheck('Đánh giá có ảnh nhưng thiếu variantLabel (rỗng hoặc chỉ dấu phân cách) nên không đối chiếu được ảnh với "X". Thêm variantLabel ...')).toBe(true);
    expect(needsPhotoCheck('Không có sản phẩm "x".')).toBe(false);
    expect(needsPhotoCheck('Trùng mã đánh giá với một dòng trước trong cùng lần nhập.')).toBe(false);
  });
});

describe('skippedRows', () => {
  it('ghép dòng bỏ qua với dòng gửi đi theo index, đánh dấu cần đối chiếu ảnh, bỏ index lạ', () => {
    const items = [item({ externalReviewId: 'a' }), item({ externalReviewId: 'b' })];
    const rows = skippedRows(items as never, [
      { index: 1, externalReviewId: 'b', reason: 'Tin trên sàn gộp nhiều loại hàng (X): y' },
      { index: 0, externalReviewId: 'a', reason: 'Thiếu productSlug hoặc sku.' },
      { index: 9, externalReviewId: 'z', reason: 'lạ' },
    ]);
    expect(rows.map((r) => [r.index, r.canConfirm])).toEqual([
      [0, false],
      [1, true],
    ]);
    expect(rows[1]!.item.externalReviewId).toBe('b');
  });
});

describe('generateSkippedReviewsCsv', () => {
  it('có tiêu đề, lý do, và vô hiệu hoá công thức trong chữ khách', () => {
    const csv = generateSkippedReviewsCsv([
      { index: 0, reason: 'Thiếu, productSlug', item: item({ comment: '=HYPERLINK("x")', variantLabel: 'A|B' }) as never },
    ]);
    const [head, line = ''] = csv.split('\n');
    expect(head).toBe('STT,Mã đánh giá,Sản phẩm,SKU,Phân loại tin,Sao,Nội dung,Số ảnh,Lý do bỏ qua');
    expect(line).toContain('"Thiếu, productSlug"');
    expect(line).toContain("'=HYPERLINK");
    expect(line.startsWith('1,e1,giat-cam')).toBe(true);
  });
});
