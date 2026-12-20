import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsIn, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import {
  CATALOG_HYGIENE_KINDS,
  CATALOG_HYGIENE_PAGE_MAX,
  CATALOG_HYGIENE_ZONES,
  COPY_DRAFT_MAX_BATCH,
  type CatalogHygieneKind,
  type CatalogHygieneZone,
  type CopyApproveItem,
} from '@tubutree/shared-types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Trim, TrimEach } from '../../common/decorators/trim.decorator';
import { COPY_INGREDIENTS_MAX } from '../ai-advisor/copy-draft';
import { OCR_IMAGE_MAX_BYTES } from '../ai-advisor/ingredient-ocr';
import { CatalogAuditService } from './catalog-audit.service';
import { CopyApproveService } from './copy-approve.service';
import { CopyDraftService } from './copy-draft.service';
import { CatalogHygieneService } from './hygiene/catalog-hygiene.service';
import { IngredientEnrichService } from './ingredient-enrich.service';
import { PriceSheetPreviewService } from './price-sheet-preview.service';
import { SEO_APPLY_MAX_BATCH, SeoEnrichService, type SeoApplyItem } from './seo-enrich.service';

/** Bảng giá của chủ dán vào dạng CSV. Dài hay thiếu cột thì service trả 400 kèm lý do; ở đây chỉ chặn vượt trần thô. */
export class PriceSheetPreviewDto {
  @IsString() @MaxLength(400001) csv!: string;
}

export class CopyDraftsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(COPY_DRAFT_MAX_BATCH) @ArrayUnique() @IsString({ each: true }) @IsNotEmpty({ each: true }) @MaxLength(64, { each: true }) ids!: string[];
}

// Trần ở DTO rộng hơn trần nội dung (140/800/COPY_INGREDIENTS_MAX/80): vượt trần nội dung chỉ từ chối riêng mục đó kèm lý do, không làm 400 cả lô.
export class CopyApproveItemDto implements CopyApproveItem {
  @IsString() @IsNotEmpty() @MaxLength(64) id!: string;
  @Trim() @IsString() @MaxLength(400) shortDesc!: string;
  @Trim() @IsString() @MaxLength(6000) description!: string;
  @IsArray() @ArrayMaxSize(COPY_INGREDIENTS_MAX + 12) @TrimEach() @IsString({ each: true }) @MaxLength(200, { each: true }) ingredients!: string[];
}

export class CopyApproveDto {
  // Phần tử không phải đối tượng (`null`, số, chuỗi) phải bị 400 ở `IsObject`; `i?.id` để `ArrayUnique` không ném TypeError (500) khi chạy trước đó trên `null`.
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(COPY_DRAFT_MAX_BATCH) @IsObject({ each: true }) @ArrayUnique((i: CopyApproveItemDto | null) => i?.id) @ValidateNested({ each: true }) @Type(() => CopyApproveItemDto) items!: CopyApproveItemDto[];
}

// Ảnh nhãn tối đa OCR_IMAGE_MAX_BYTES, sang base64 thành ceil(n/3)*4 ký tự, cộng tiền tố data URL (dài nhất: "data:image/jpeg;base64,"). Trần thân 10 MB của /api/admin đủ chứa.
export const INGREDIENT_IMAGE_DTO_MAX = Math.ceil(OCR_IMAGE_MAX_BYTES / 3) * 4 + 64;

export class ExtractIngredientsDto {
  // Dạng và dung lượng thật do checkOcrImage kiểm trong service (kèm chữ ký tệp); ở đây chỉ chặn chuỗi rỗng và vượt trần thô.
  @IsString() @IsNotEmpty() @MaxLength(INGREDIENT_IMAGE_DTO_MAX) image!: string;
}

// Trần ở DTO rộng hơn trần nội dung (COPY_INGREDIENTS_MAX tên, 80 ký tự): vượt trần nội dung thì service trả 400 kèm lý do cụ thể.
export class SaveIngredientsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(COPY_INGREDIENTS_MAX + 12) @TrimEach() @IsString({ each: true }) @MaxLength(200, { each: true }) ingredients!: string[];
}

// Trần ở DTO rộng hơn trần nội dung (65/155 ký tự): vượt trần nội dung thì service nêu lý do kèm tên sản phẩm, không làm 400 chung cả lô.
export class SeoApplyItemDto implements SeoApplyItem {
  @IsString() @IsNotEmpty() @MaxLength(64) productId!: string;
  @Trim() @IsString() @MaxLength(400) metaTitle!: string;
  @Trim() @IsString() @MaxLength(1000) metaDesc!: string;
}

export class SeoApplyDto {
  // Cùng khuôn với CopyApproveDto: phần tử không phải đối tượng bị 400 ở `IsObject`, `i?.productId` để `ArrayUnique` không ném TypeError (500) trên `null`.
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(SEO_APPLY_MAX_BATCH) @IsObject({ each: true }) @ArrayUnique((i: SeoApplyItemDto | null) => i?.productId) @ValidateNested({ each: true }) @Type(() => SeoApplyItemDto) items!: SeoApplyItemDto[];
}

export class CatalogHygieneQueryDto {
  @IsOptional() @IsIn(CATALOG_HYGIENE_ZONES) zone?: CatalogHygieneZone;
  @IsOptional() @IsIn(CATALOG_HYGIENE_KINDS) kind?: CatalogHygieneKind;
  @IsOptional() @IsString() @MaxLength(200) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(CATALOG_HYGIENE_PAGE_MAX) limit?: number;
}

/**
 * Bàn làm việc chất lượng catalog (admin): xem sản phẩm thiếu mô tả/thành phần, nhờ AI soạn bản nháp, rồi duyệt ghi vào DB.
 * Prefix riêng `admin/catalog-quality`, không nằm dưới `admin/catalog-products/:id` để không đụng route theo id.
 */
@ApiTags('admin-catalog')
@Roles('ADMIN')
@Controller('admin/catalog-quality')
export class CatalogQualityController {
  constructor(
    private readonly audit: CatalogAuditService,
    private readonly drafts: CopyDraftService,
    private readonly approval: CopyApproveService,
    private readonly ingredients: IngredientEnrichService,
    private readonly seo: SeoEnrichService,
    private readonly priceSheet: PriceSheetPreviewService,
    private readonly hygiene: CatalogHygieneService,
  ) {}

  @Get('audit')
  getAudit() {
    return this.audit.audit();
  }

  /** Lỗi dữ liệu còn mở của lượt quét gần nhất (ảnh vỡ, giá 0đ, thiếu phân loại, mô tả ngắn) trên mọi khu. Chỉ đọc bảng kết quả, không quét lại. */
  @Get('hygiene')
  getHygiene(@Query() q: CatalogHygieneQueryDto) {
    return this.hygiene.list(q);
  }

  /** Mở một lượt quét chạy nền (vài phút); đang có lượt chạy thì trả `started: false`. Lượt quét tải thử ảnh từ máy chủ ngoài nên giới hạn tốc độ chặt. */
  @Post('hygiene/scan')
  @HttpCode(202)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  startHygieneScan(@CurrentUser('sub') adminId: string) {
    return this.hygiene.startManual(adminId);
  }

  @Get('pancake-zero-price')
  getPancakeZeroPrice() {
    return this.audit.pancakeZeroPrice();
  }

  /** Xem trước bảng giá của chủ so với giá trong DB. CHỈ ĐỌC (không ghi DB, Pancake hay sinh SQL); việc sửa giá làm sau khi chủ duyệt. */
  @Post('price-sheet-preview')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  previewPriceSheet(@Body() dto: PriceSheetPreviewDto) {
    return this.priceSheet.preview(dto.csv);
  }

  /** Không ghi DB. Mỗi lượt có thể gọi AI trả phí nên giới hạn tốc độ riêng, chặt hơn mức chung. */
  @Post('copy-drafts')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  copyDrafts(@Body() dto: CopyDraftsDto) {
    return this.drafts.generate(dto.ids);
  }

  @Post('copy-approve')
  copyApprove(@CurrentUser('sub') adminId: string, @Body() dto: CopyApproveDto) {
    return this.approval.approve(adminId, dto.items);
  }

  /** Hiện trạng SEO của sản phẩm nhà đang bán kèm bản đề xuất dựng từ dữ liệu thật. Chỉ đọc, không gọi AI. */
  @Get('seo')
  getSeo() {
    return this.seo.list();
  }

  /** Ghi `metaTitle`/`metaDesc` admin đã duyệt: cả lô trong một giao dịch, từ chối trống, quá dài, mã HTML và tuyên bố ngoài tên sản phẩm. */
  @Post('seo/apply')
  applySeo(@CurrentUser('sub') adminId: string, @Body() dto: SeoApplyDto) {
    return this.seo.apply(adminId, dto.items);
  }

  /** AI đọc mục Thành phần trên ảnh bao bì ra bản nháp. Không ghi DB; mỗi lượt gọi AI trả phí nên giới hạn tốc độ riêng. */
  @Post(':id/extract-ingredients')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  extractIngredients(@Param('id') id: string, @Body() dto: ExtractIngredientsDto) {
    return this.ingredients.extract(id, dto.image);
  }

  /** Lưu thành phần admin đã xem (nhập tay hoặc từ bản nháp AI): chỉ nối tên mới, giữ nguyên dòng đã có. */
  @Post(':id/ingredients')
  saveIngredients(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Body() dto: SaveIngredientsDto) {
    return this.ingredients.save(adminId, id, dto.ingredients);
  }
}
