import { Controller, Get, Optional, Query, Res, ServiceUnavailableException } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import type { Response } from 'express';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import { AllowStaff } from '../../../common/staff-permissions';
import { formatVnDateTime } from '../../../common/vn-time';
import { PrismaService } from '../../../prisma/prisma.service';
import { streamCsv } from '../admin-export';
import { AdminService } from '../admin.service';
import {
  RECONCILE_DRIFT_DEFAULT,
  RECONCILE_DRIFT_MAX,
  RECONCILE_FLAGS,
  RECONCILE_SEARCH_MAX,
  RECONCILE_VARIATION_SELECT,
  buildReport,
  flaggedRows,
  type ReconcileFlag,
  type ReconcileReport,
} from './pancake-reconcile';
import { reconcileCsvChunks } from './pancake-reconcile-csv';
import { CATALOG_DIFF_DRIFT_DEFAULT, CATALOG_DIFF_FLAGS, type CatalogDiffFlag, type CatalogDiffReport } from './pancake-catalog-diff';
import { catalogDiffCsvChunks } from './pancake-catalog-diff-csv';
import { PancakeCatalogDiffService } from './pancake-catalog-diff.service';

/** Số lần xuất CSV đối soát mỗi phút cho một người (đếm theo tài khoản đăng nhập). */
export const RECONCILE_EXPORT_PER_MINUTE = 6;
/** Bảng Pancake ↔ web đọc từ bộ nhớ đệm nên mỗi lần bấm chip không tốn một lượt Pancake: cho nhiều hơn CSV. */
export const CATALOG_DIFF_PER_MINUTE = 20;

export class PancakeReconcileQuery {
  /** Báo lệch khi |tồn cửa hàng − tồn tính từ Pancake| lớn hơn số này. Màn chọn từ vài mốc có sẵn. */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Ngưỡng lệch phải là số nguyên.' })
  @Min(0, { message: 'Ngưỡng lệch không được âm.' })
  @Max(RECONCILE_DRIFT_MAX, { message: `Ngưỡng lệch tối đa ${RECONCILE_DRIFT_MAX}.` })
  minDrift?: number;

  /** Tìm theo SKU, tên sản phẩm hoặc tên biến thể (không phân biệt dấu). Lọc ở API để tìm được cả dòng nằm ngoài phần bảng hiện. */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Từ khoá phải là chữ.' })
  @MaxLength(RECONCILE_SEARCH_MAX, { message: `Từ khoá tối đa ${RECONCILE_SEARCH_MAX} ký tự.` })
  q?: string;
}

export class PancakeReconcileExportQuery extends PancakeReconcileQuery {
  /** Chỉ xuất các dòng mang cờ này (chip đang chọn trên màn); bỏ trống = mọi dòng có cờ. */
  @IsOptional()
  @IsIn(RECONCILE_FLAGS, { message: 'Loại lệch không hợp lệ.' })
  flag?: ReconcileFlag;
}

export class CatalogDiffQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Ngưỡng lệch phải là số nguyên.' })
  @Min(0, { message: 'Ngưỡng lệch không được âm.' })
  @Max(RECONCILE_DRIFT_MAX, { message: `Ngưỡng lệch tối đa ${RECONCILE_DRIFT_MAX}.` })
  minDrift?: number;

  /** `1` = đọc lại Pancake thay vì dùng bộ nhớ đệm 5 phút (API vẫn giới hạn mỗi 30 giây một lần). */
  @IsOptional()
  @IsIn(['1'], { message: 'fresh chỉ nhận 1.' })
  fresh?: string;

  /** Chỉ lấy các dòng mang cờ này (bảng: các dòng hiện; CSV: file chỉ có loại này). Số đếm luôn tính trên mọi dòng lệch. */
  @IsOptional()
  @IsIn(CATALOG_DIFF_FLAGS, { message: 'Loại lệch không hợp lệ.' })
  flag?: CatalogDiffFlag;
}

/** "HH:mm dd/MM/yyyy" giờ VN → "yyyyMMdd-HHmm" cho tên file. */
export function reconcileFileStamp(now: Date): string {
  const [hm = '', dmy = ''] = formatVnDateTime(now).split(' ');
  const [d, m, y] = dmy.split('/');
  return `${y}${m}${d}-${hm.replace(':', '')}`;
}

/**
 * Bàn đối soát tồn kho Pancake (`/admin/doi-soat-kho`): so tồn bán được của từng biến thể kho Tubu với số Pancake báo ở lần đồng bộ gần nhất.
 * Chỉ đọc: không gọi Pancake, không sửa tồn, không trả khoá hay cấu hình tích hợp nào. ADMIN và nhân viên KHO (người kiểm kho thật).
 */
@Roles('ADMIN')
@Controller('admin/pancake-reconcile')
export class PancakeReconcileController {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly admin?: AdminService,
    @Optional() private readonly catalogDiff?: PancakeCatalogDiffService,
  ) {}

  /** Biến thể đang bán của hàng kho Tubu giao (gồm hàng đối tác "Tubu giao hộ"). Hàng đối tác tự giao không có trên Pancake. */
  private variations() {
    return this.prisma.variation.findMany({
      where: { isActive: true, product: { fulfilment: 'TUBU' } },
      select: RECONCILE_VARIATION_SELECT,
      orderBy: { sku: 'asc' },
    });
  }

  @AllowStaff('KHO')
  @Get()
  async report(@Query() q: PancakeReconcileQuery): Promise<ReconcileReport> {
    return buildReport(await this.variations(), q.minDrift ?? RECONCILE_DRIFT_DEFAULT, new Date(), undefined, q.q ?? '');
  }

  /**
   * File CSV (BOM UTF-8) của MỌI dòng có cờ khớp bộ lọc, không cắt ở trần dòng của bảng, kèm cột "Cách xử lý" theo cờ để đi đếm kho.
   * Cùng quyền với bảng (ADMIN, KHO); không có cột mã Pancake hay cấu hình tích hợp nào. Mỗi lần xuất ghi nhật ký xuất file.
   * Trần riêng theo người bấm: mỗi lần xuất quét mọi biến thể kho Tubu và không cắt dòng, nặng hơn GET bảng nhiều.
   */
  @AllowStaff('KHO')
  @Throttle({ default: { ttl: 60_000, limit: RECONCILE_EXPORT_PER_MINUTE } })
  @Get('export')
  async export(@Query() q: PancakeReconcileExportQuery, @Res() res: Response, @CurrentUser('sub') actorId?: string) {
    const minDrift = q.minDrift ?? RECONCILE_DRIFT_DEFAULT;
    const { issues } = flaggedRows(await this.variations(), minDrift, q.q ?? '');
    const rows = q.flag ? issues.filter((r) => r.flags.includes(q.flag!)) : issues;
    await streamCsv(res, `doi-soat-ton-pancake-${reconcileFileStamp(new Date())}.csv`, reconcileCsvChunks(rows), (n) =>
      this.admin?.recordExport(actorId ?? '', 'pancake-reconcile/export', { minDrift, q: q.q, flag: q.flag }, n),
    );
  }

  /**
   * Đối soát Pancake ↔ web theo giá, bán/ẩn, có/không có và tồn, đọc danh mục Pancake trực tiếp (không ghi DB, không đổi gì ở Pancake; kết quả giữ 5 phút).
   * Chỉ ADMIN: gọi Pancake thật và lộ giá. Trần riêng theo người bấm vì mỗi lần đọc là cả danh mục.
   */
  @Throttle({ default: { ttl: 60_000, limit: CATALOG_DIFF_PER_MINUTE } })
  @Get('catalog-diff')
  async catalogReport(@Query() q: CatalogDiffQuery): Promise<CatalogDiffReport> {
    return this.requireCatalogDiff().report(q.minDrift ?? CATALOG_DIFF_DRIFT_DEFAULT, q.flag, new Date(), q.fresh === '1');
  }

  /** File CSV của MỌI dòng lệch (lọc theo `flag` nếu có), cùng nguồn với bảng. Mỗi lần xuất ghi nhật ký xuất file. */
  @Throttle({ default: { ttl: 60_000, limit: RECONCILE_EXPORT_PER_MINUTE } })
  @Get('catalog-diff/export')
  async catalogExport(@Query() q: CatalogDiffQuery, @Res() res: Response, @CurrentUser('sub') actorId?: string) {
    const minDrift = q.minDrift ?? CATALOG_DIFF_DRIFT_DEFAULT;
    const { rows } = await this.requireCatalogDiff().rows(minDrift);
    const picked = q.flag ? rows.filter((r) => r.flags.includes(q.flag!)) : rows;
    await streamCsv(res, `doi-soat-pancake-web-${reconcileFileStamp(new Date())}.csv`, catalogDiffCsvChunks(picked), (n) =>
      this.admin?.recordExport(actorId ?? '', 'pancake-reconcile/catalog-diff', { minDrift, flag: q.flag }, n),
    );
  }

  private requireCatalogDiff(): PancakeCatalogDiffService {
    if (!this.catalogDiff) throw new ServiceUnavailableException('Đối soát Pancake chưa sẵn sàng.');
    return this.catalogDiff;
  }
}
