import { BadRequestException, Injectable } from '@nestjs/common';
import { safeErrorText } from '../../common/prisma-log-safe';
import { PrismaService } from '../../prisma/prisma.service';
import { diffPriceSheet, parseSheetCsv, type PriceMismatch } from './price-sheet-diff';

/** Trần ký tự của bảng giá dán vào (bảng vài trăm SKU chỉ vài chục KB). */
export const PRICE_SHEET_PREVIEW_MAX_CHARS = 400_000;
/** Trần số dòng lệch trả về một lần; vượt thì `truncated` và `mismatchedTotal` vẫn là số thật. */
export const PRICE_SHEET_PREVIEW_MAX_ROWS = 500;

export interface PriceSheetPreview {
  compared: number;
  matched: number;
  mismatched: PriceMismatch[];
  mismatchedTotal: number;
  truncated: boolean;
  missingInDb: string[];
  notInSheet: number;
  conflictingSkus: string[];
  /** Số dòng (từ 1, tính cả dòng tiêu đề) bị bỏ; không kèm nội dung dòng. */
  rejectedLines: number[];
}

/**
 * Xem trước bảng giá của chủ so với giá bán lẻ trong DB (màn Catalog Ops). CHỈ ĐỌC: một truy vấn chọn tối thiểu cột, không ghi DB, không ghi Pancake,
 * không sinh SQL. Việc sửa giá làm ở Pancake (biến thể gắn Pancake bị đồng bộ ghi đè) hay bằng công cụ dòng lệnh sau khi chủ duyệt. Mọi cột của bảng
 * ngoài SKU và giá bán lẻ bị bỏ qua và không đi vào kết quả (cùng luật với `price:sheet-diff`).
 */
@Injectable()
export class PriceSheetPreviewService {
  constructor(private readonly prisma: PrismaService) {}

  async preview(csv: string): Promise<PriceSheetPreview> {
    if (csv.length > PRICE_SHEET_PREVIEW_MAX_CHARS) throw new BadRequestException('Bảng giá quá lớn. Chỉ dán cột SKU và giá bán lẻ.');
    if (csv.trim() === '') throw new BadRequestException('Chưa có bảng giá. Dán nội dung CSV có cột SKU và giá bán lẻ.');
    let sheet;
    try {
      sheet = parseSheetCsv(csv);
    } catch (err) {
      throw new BadRequestException(safeErrorText(err) || 'Bảng giá không đọc được.');
    }
    if (sheet.rows.length === 0 && sheet.conflictingSkus.length === 0) {
      throw new BadRequestException('Bảng giá không có dòng nào đọc được. Cần cột SKU và cột giá bán lẻ, mỗi SKU một dòng.');
    }
    const rows = await this.prisma.variation.findMany({
      select: { id: true, sku: true, retailPrice: true, salePrice: true, pancakeId: true, product: { select: { fulfilment: true } } },
    });
    const diff = diffPriceSheet(
      sheet.rows,
      rows.map((r) => ({ id: r.id, sku: r.sku, retailPrice: r.retailPrice, salePrice: r.salePrice, pancakeId: r.pancakeId, fulfilment: r.product.fulfilment })),
    );
    return {
      compared: diff.compared,
      matched: diff.matched,
      mismatched: diff.mismatched.slice(0, PRICE_SHEET_PREVIEW_MAX_ROWS),
      mismatchedTotal: diff.mismatched.length,
      truncated: diff.mismatched.length > PRICE_SHEET_PREVIEW_MAX_ROWS,
      missingInDb: diff.missingInDb,
      notInSheet: diff.notInSheet,
      conflictingSkus: sheet.conflictingSkus,
      rejectedLines: sheet.rejectedLines,
    };
  }
}
