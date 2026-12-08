import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import { PRICE_SHEET_PREVIEW_MAX_CHARS, PriceSheetPreviewService } from './price-sheet-preview.service';

const CSV = ['SKU,Tên,Giá bán lẻ', 'RC500,Nước rửa chén 500ml,68.000', 'RC100,Nước rửa chén 100ml,18.000', 'GEL500,Gel máy 500ml,135.000', 'LAL1,Không có trên PROD,50.000'].join('\n');

const dbRows = [
  { id: 'var_00001', sku: 'RC500', retailPrice: 68000, salePrice: null, pancakeId: 'pk1', product: { fulfilment: 'TUBU' } },
  { id: 'var_00002', sku: 'RC100', retailPrice: 17000, salePrice: null, pancakeId: 'pk2', product: { fulfilment: 'TUBU' } },
  { id: 'var_00003', sku: 'GEL500', retailPrice: 130000, salePrice: null, pancakeId: null, product: { fulfilment: 'TUBU' } },
  { id: 'var_00004', sku: 'KHAC', retailPrice: 10000, salePrice: null, pancakeId: null, product: { fulfilment: 'TUBU' } },
];

function setup(rows: unknown[] = dbRows) {
  const prisma = { variation: { findMany: jest.fn().mockResolvedValue(rows) } };
  return { prisma, svc: new PriceSheetPreviewService(prisma as unknown as PrismaService) };
}

describe('PriceSheetPreviewService (xem trước bảng giá, chỉ đọc)', () => {
  it('trả số khớp, các dòng lệch kèm cách sửa, SKU thiếu trên DB, số dòng bị bỏ; không có SQL', async () => {
    const { svc } = setup();
    const r = await svc.preview(CSV);
    expect(r.compared).toBe(4);
    expect(r.matched).toBe(1);
    expect(r.missingInDb).toEqual(['LAL1']);
    expect(r.notInSheet).toBe(1);
    expect(r.mismatched.map((m) => [m.sku, m.sheetPrice, m.dbPrice, m.kind])).toEqual(
      expect.arrayContaining([
        ['RC100', 18000, 17000, 'pancake'],
        ['GEL500', 135000, 130000, 'sql'],
      ]),
    );
    expect(r.mismatched).toHaveLength(2);
    expect(JSON.stringify(r)).not.toMatch(/UPDATE|statements/i);
  });

  it('chỉ đọc: một lần findMany với select tối thiểu, không gọi ghi', async () => {
    const { prisma, svc } = setup();
    await svc.preview(CSV);
    expect(prisma.variation.findMany).toHaveBeenCalledTimes(1);
    expect(Object.keys(prisma.variation)).toEqual(['findMany']);
    const arg = prisma.variation.findMany.mock.calls[0]![0] as { select: Record<string, unknown> };
    expect(Object.keys(arg.select).sort()).toEqual(['id', 'pancakeId', 'product', 'retailPrice', 'salePrice', 'sku']);
  });

  it('bảng giá rỗng, chỉ có tiêu đề, hoặc không có cột SKU/giá: 400 nói rõ', async () => {
    const { svc } = setup();
    for (const bad of ['', '   \n  ', 'SKU,Giá bán lẻ\n']) await expect(svc.preview(bad)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.preview('Tên,Màu\nA,B')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('bảng giá quá lớn: 400, không đọc DB', async () => {
    const { prisma, svc } = setup();
    await expect(svc.preview('a'.repeat(PRICE_SHEET_PREVIEW_MAX_CHARS + 1))).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.variation.findMany).not.toHaveBeenCalled();
  });

  it('SKU trùng giá khác nhau và dòng lỗi được báo riêng (số dòng, không nội dung); giá bất thường vào nhóm cần chủ xác nhận', async () => {
    const { svc } = setup();
    const r = await svc.preview(['SKU,Giá bán lẻ', 'RC500,68000', 'RC500,70000', 'GEL500,500', ',9000', 'RC100,abc'].join('\n'));
    expect(r.conflictingSkus).toEqual(['RC500']);
    expect(r.rejectedLines).toEqual(expect.arrayContaining([5, 6]));
    expect(r.mismatched.find((m) => m.sku === 'GEL500')?.kind).toBe('bad_price');
  });

  it('danh sách lệch cắt ở trần để phản hồi gọn, báo truncated', async () => {
    const many = Array.from({ length: 700 }, (_, i) => ({ id: `var_${String(i).padStart(5, '0')}`, sku: `S${i}`, retailPrice: 10000, salePrice: null, pancakeId: null, product: { fulfilment: 'TUBU' } }));
    const { svc } = setup(many);
    const csv = ['SKU,Giá bán lẻ', ...many.map((_, i) => `S${i},20000`)].join('\n');
    const r = await svc.preview(csv);
    expect(r.mismatchedTotal).toBe(700);
    expect(r.mismatched.length).toBeLessThanOrEqual(500);
    expect(r.truncated).toBe(true);
  });
});
