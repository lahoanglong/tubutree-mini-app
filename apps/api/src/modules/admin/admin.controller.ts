import { Body, Controller, Get, NotFoundException, Param, ParseIntPipe, Patch, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { StaffLookupThrottle } from '../../common/throttle/throttle.config';
import type { Response } from 'express';
import type { JwtPayload, StaffCancelReasonCode } from '@tubutree/shared-types';
import { STAFF_CANCEL_REASON_CODES, STAFF_CANCEL_REASON_REQUIRED } from '../orders/cancel-reasons';
import { Transform, Type } from 'class-transformer';
import {
  Allow,
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsISO8601,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
  registerDecorator,
} from 'class-validator';
import type { ValidationArguments, ValidationOptions } from 'class-validator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AllowStaff } from '../../common/staff-permissions';
import { Trim } from '../../common/decorators/trim.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { MAX_PAGE, PAGE_TOO_DEEP_MSG, PaginationQuery } from '../../common/pagination';
import { AdminService, DEALER_APPLICATION_IMAGE_COLUMNS } from './admin.service';
import type { DealerApplicationImageField } from './admin.service';
import { streamCsv } from './admin-export';
import { assertStaffUserListQuery } from './admin-users-staff-limits';
import { IsCalendarDateOrMinute } from '../../common/calendar-date';
import { vnDateKey } from '../../common/vn-time';
import { CatalogService } from '../catalog/catalog.service';
import {
  ADMIN_ORDER_STATUSES,
  ENTRY_SOURCE_FILTER_PATTERN,
  ORDER_KINDS,
  ORDER_QUEUES,
  PAYMENT_UNLINKED_FILTERS,
  ORDER_FLASH_FILTERS,
  ORDER_GUEST_FILTERS,
  ORDER_LIST_PLATFORMS,
  ORDER_PAYMENT_STATUSES,
  PANCAKE_FILTERS,
  type InvoiceFilter,
  type OrderFlashFilter,
  type OrderKind,
  type OrderListPlatform,
  type OrderQueue,
  type PaymentUnlinkedFilter,
  type OrderGuestFilter,
  type OrderPaymentFilter,
  type PancakeFilter,
  type RecyclingFilter,
} from './admin-order-filter';
import { OptionalNotNull } from '../../common/decorators/optional-not-null.decorator';
import { COUPON_LIST_STATUSES, COUPON_TITLE_MAX, type CouponListStatus } from './coupon-input-rules';
import { DEALER_PRICE_CSV_MAX_LENGTH } from './dealer-price-import';
import { soldExternalRowsOrThrow } from './sold-external-csv';
import { EXTERNAL_REVIEW_SOURCES } from '../reviews/external-review';
import { trimInvisible } from '../../common/text-trim';

/**
 * value <= max CHỈ khi type=PERCENT (chặn admin nhập % vô lý, vd 500%).
 * Không dùng @ValidateIf ở đây vì nó sẽ tắt LUÔN @IsInt/@Min(0) của cùng field khi
 * type khác PERCENT — đây là constraint riêng, cộng thêm chứ không thay thế.
 */
export function MaxIfPercent(max: number, validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string) => {
    registerDecorator({
      name: 'maxIfPercent',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      constraints: [max],
      validator: {
        validate(value: unknown, args: ValidationArguments) {
          const dto = args.object as { type?: string };
          if (dto.type !== 'PERCENT') return true;
          return typeof value === 'number' && value <= max;
        },
        defaultMessage(args: ValidationArguments) {
          return `Mã giảm theo % chỉ được giảm tối đa ${args.constraints[0]}%.`;
        },
      },
    });
  };
}

/**
 * scopeMeta đúng field theo scope — PHẢI khớp isCouponEligible (coupon-scope.ts), nguồn sự thật
 * duy nhất cho điều kiện eligible: TIER cần meta.tierId (string không rỗng), USER_GROUP cần
 * meta.userId (string không rỗng). Trước đây DTO không có field scopeMeta → coupon tạo với scope
 * TIER/USER_GROUP luôn thiếu scopeMeta → isCouponEligible fail-closed ở MỌI user (không khớp
 * tierId/userId nào) → coupon KHÔNG AI DÙNG ĐƯỢC, không lỗi khi tạo nên bug lọt qua admin UI mà
 * không ai biết tới khi có khách báo "mã không dùng được".
 */
function RequiredScopeMeta(validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string) => {
    registerDecorator({
      name: 'requiredScopeMeta',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown, args: ValidationArguments) {
          const dto = args.object as { scope?: string };
          const meta = value as { tierId?: unknown; userId?: unknown } | null | undefined;
          if (dto.scope === 'TIER') {
            return typeof meta?.tierId === 'string' && meta.tierId.trim().length > 0;
          }
          if (dto.scope === 'USER_GROUP') {
            return typeof meta?.userId === 'string' && meta.userId.trim().length > 0;
          }
          return true; // scope khác (PUBLIC/BIRTHDAY/INVITE): không bắt buộc scopeMeta.
        },
        defaultMessage(args: ValidationArguments) {
          const dto = args.object as { scope?: string };
          if (dto.scope === 'TIER') return 'scopeMeta.tierId bắt buộc (không rỗng) khi scope=TIER.';
          if (dto.scope === 'USER_GROUP') return 'scopeMeta.userId bắt buộc (không rỗng) khi scope=USER_GROUP.';
          return 'scopeMeta không hợp lệ.';
        },
      },
    });
  };
}

class ReviewDto {
  @IsBoolean() approve!: boolean;
  @IsOptional() @IsString() tierId?: string;
  @IsOptional() @Trim() @IsString() reason?: string;
}
export class ReviewMerchantProductDto {
  @ApiProperty() @IsBoolean() approve!: boolean;
  @ApiPropertyOptional() @IsOptional() @Trim() @IsString() @MaxLength(500) rejectReason?: string;
  /** Admin đã xem sản phẩm đang bán sẽ bị chuyển sang gian hàng ("Tubu giao hộ" lấy mã của sản phẩm đang bán). */
  @ApiPropertyOptional() @IsOptional() @IsBoolean() confirmTakeover?: boolean;
  /** Dòng "Bản sửa chờ duyệt": lần sửa gần nhất admin đã xem (`editVersion` của hàng chờ duyệt). Có thì chỉ xử lý đúng bản đó. */
  @ApiPropertyOptional() @IsOptional() @IsDateString() editVersion?: string;
  /**
   * Mã Pancake đang hiện trên dòng admin bấm (chuỗi rỗng: dòng không có mã). Tuỳ chọn: gửi mà khác mã sản phẩm đang có (đối tác
   * vừa đổi mã) thì 409 PANCAKE_CODE_CHANGED; bỏ trống (không gửi hoặc null) thì duyệt theo mã đang có và API ghi cảnh báo nêu
   * admin, liên kết và mã đã duyệt. Màn admin luôn gửi.
   */
  @ApiPropertyOptional({
    maxLength: 100,
    nullable: true,
    description:
      'Mã Pancake admin đang xem (chuỗi rỗng: dòng không có mã). Gửi mà khác mã hiện tại: 409 PANCAKE_CODE_CHANGED. Bỏ trống: duyệt theo mã đang có và ghi cảnh báo.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  expectedPancakeCode?: string | null;
  /**
   * Sản phẩm đang bán (`pancakeLink.origin.id`) mà admin đã xem khi tích xác nhận chuyển. Tuỳ chọn: gửi mà biến thể không còn nằm ở
   * sản phẩm đó thì 409 PANCAKE_TAKEOVER_CHANGED; bỏ trống (không gửi, null hoặc chuỗi rỗng) thì chuyển sản phẩm đang giữ mã (vẫn
   * phải có `confirmTakeover`).
   */
  @ApiPropertyOptional({
    maxLength: 100,
    nullable: true,
    description:
      'Sản phẩm đang bán admin đã xác nhận chuyển. Gửi mà biến thể không còn ở sản phẩm đó: 409 PANCAKE_TAKEOVER_CHANGED. Bỏ trống: chuyển sản phẩm đang giữ mã (vẫn cần confirmTakeover).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  expectedTakeoverProductId?: string | null;
  /**
   * `updatedAt` của dòng chờ duyệt lần đầu lúc admin tải danh sách. Tuỳ chọn: gửi mà sản phẩm đã được sửa thêm (đối tác đổi tên,
   * mô tả, ảnh, giá sau đó) thì 409 MERCHANT_PRODUCT_CONTENT_CHANGED; bỏ trống thì duyệt theo nội dung đang có và API ghi cảnh
   * báo. Màn admin luôn gửi.
   */
  @ApiPropertyOptional({
    nullable: true,
    description:
      'updatedAt của dòng chờ duyệt lần đầu lúc admin tải danh sách. Gửi mà sản phẩm đã đổi: 409 MERCHANT_PRODUCT_CONTENT_CHANGED. Bỏ trống: duyệt theo nội dung đang có và ghi cảnh báo.',
  })
  @Transform(({ value }) => (typeof value === 'string' && !value.trim() ? undefined : value))
  @IsOptional()
  @IsDateString()
  expectedUpdatedAt?: string | null;
}
export class UnlinkMerchantProductDto {
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'Nhập lý do gỡ liên kết để báo đối tác.' })
  @MaxLength(300)
  reason!: string;
}
class SetConfigDto {
  @IsString() @IsNotEmpty() key!: string;
  // value tự do (object/số/chuỗi/boolean) — @Allow để ValidationPipe không loại bỏ.
  // null/undefined bị chặn ở SystemConfigService.set() (trừ khoá ETA giao hàng: null = ẩn dòng "Giao dự kiến").
  @Allow() value!: object | string | number | boolean;
}
// Export để test DTO validation trực tiếp (xem admin.controller.spec.ts).
export const COUPON_AMOUNT_MAX = 5_000_000;
/** Cột Int của Postgres: số lớn hơn lọt qua @IsInt thì ghi DB lỗi 500 thay vì 400. */
export const PG_INT_MAX = 2_147_483_647;
const COUPON_CODE_RE = /^[A-Z0-9_-]{3,40}$/;
const COUPON_CODE_MSG = 'Mã chỉ gồm chữ in hoa không dấu, số, gạch ngang hoặc gạch dưới (3–40 ký tự, không khoảng trắng).';

/** value <= max khi type=AMOUNT (chặn gõ thừa số 0: mã lộ ra là đơn nào cũng 0đ). */
export function MaxIfAmount(max: number, validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string) => {
    registerDecorator({
      name: 'maxIfAmount',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      constraints: [max],
      validator: {
        validate(value: unknown, args: ValidationArguments) {
          const dto = args.object as { type?: string };
          if (dto.type !== 'AMOUNT') return true;
          return typeof value === 'number' && value <= max;
        },
        defaultMessage(args: ValidationArguments) {
          return `Mức giảm tối đa ${Number(args.constraints[0]).toLocaleString('vi-VN')}đ cho mã giảm theo số tiền.`;
        },
      },
    });
  };
}

// Export để test DTO validation trực tiếp (xem admin.controller.spec.ts).
export class CreateCouponDto {
  // Khách luôn gửi mã dạng HOA (miniapp/web toUpperCase) → lưu đúng dạng đó (ADMINOPS-7).
  @Transform(({ value }) => (typeof value === 'string' ? trimInvisible(value).toUpperCase() : value))
  @IsString() @IsNotEmpty() @MaxLength(64) @Matches(COUPON_CODE_RE, { message: COUPON_CODE_MSG })
  code!: string;
  @IsIn(['PERCENT', 'AMOUNT', 'FREESHIP']) type!: 'PERCENT' | 'AMOUNT' | 'FREESHIP';
  @IsInt() @Min(0) @MaxIfPercent(100) @MaxIfAmount(COUPON_AMOUNT_MAX) value!: number;
  @IsOptional() @IsInt() @Min(0, { message: 'Đơn tối thiểu không được âm.' }) @Max(PG_INT_MAX) minOrder?: number;
  @IsOptional() @IsInt() @Min(0, { message: 'Giảm tối đa không được âm.' }) @Max(PG_INT_MAX) maxDiscount?: number;
  // Bug 2: trước đây chỉ @IsString() — ngày sai định dạng lọt qua validation, new Date() ra
  // Invalid Date, Prisma serialize RangeError khi ghi startAt/endAt → lọt qua
  // PrismaExceptionFilter (chỉ bắt PrismaClientKnownRequestError) → 500 trần cho admin.
  @IsDateString() startAt!: string;
  @IsDateString() endAt!: string;
  @IsOptional() @IsInt() @Min(1, { message: 'Tổng lượt dùng phải từ 1 trở lên (bỏ trống = không giới hạn).' }) usageLimit?: number;
  // perUserLimit <= 0 = "không giới hạn" (nhất quán với coupons.service.ts / loyalty.service.ts —
  // grep `perUserLimit > 0`). @Min(0) chỉ chặn số âm vô nghĩa, KHÔNG cấm 0.
  @IsOptional() @IsInt() @Min(0) perUserLimit?: number;
  // CLAIM = mã ẩn của thẻ hộp hàng: chỉ vào ví khách đã nhận qua link `?claim=` (coupon-claim.service.ts).
  @IsIn(['PUBLIC', 'TIER', 'USER_GROUP', 'BIRTHDAY', 'INVITE', 'CLAIM'])
  scope!: 'PUBLIC' | 'TIER' | 'USER_GROUP' | 'BIRTHDAY' | 'INVITE' | 'CLAIM';
  // Chỉ bắt buộc khi scope=TIER (cần tierId) hoặc USER_GROUP (cần userId) — xem RequiredScopeMeta().
  // Bỏ trống cho PUBLIC/BIRTHDAY/INVITE (BIRTHDAY/INVITE hiện DENY mọi user ở isCouponEligible,
  // chưa có logic chính thức — tạo được nhưng chưa dùng được, không phải lỗi của scopeMeta).
  @ValidateIf((o: CreateCouponDto) => o.scope === 'TIER' || o.scope === 'USER_GROUP')
  @IsObject()
  @RequiredScopeMeta()
  scopeMeta?: { tierId?: string; userId?: string };
  // Chỉ khách chưa có đơn nào (trừ đơn huỷ) dùng được. Bỏ trống = false.
  @IsOptional() @IsBoolean() newCustomerOnly?: boolean;
  // Hiện ở mục "Nhận mã" công khai; chỉ mã CLAIM chung (service chặn phần còn lại, assertListable).
  @IsOptional() @IsBoolean() listed?: boolean;
  @IsOptional() @Trim() @IsString() @MaxLength(COUPON_TITLE_MAX) title?: string;
}
export class ListCouponsQuery extends PaginationQuery {
  @IsOptional() @Trim() @IsString() @MaxLength(64) q?: string;
  @IsOptional() @IsIn(['PUBLIC', 'TIER', 'USER_GROUP', 'BIRTHDAY', 'INVITE', 'CLAIM']) scope?: string;
  @IsOptional() @IsIn(COUPON_LIST_STATUSES) status?: CouponListStatus;
}
export class UpdateCouponDto {
  @OptionalNotNull() @IsBoolean() isActive?: boolean;
  @OptionalNotNull() @IsDateString() endAt?: string;
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsInt() @Min(1) usageLimit?: number | null;
  @OptionalNotNull() @IsBoolean() listed?: boolean;
  /** null xoá tên hiển thị. */
  @IsOptional() @Trim() @ValidateIf((_o, v) => v !== null) @IsString() @MaxLength(COUPON_TITLE_MAX) title?: string | null;
}
/** Trần mảng `rows` của hai đường nhập hàng loạt; khớp trần mảng của bộ đọc thân request để lỗi nêu đúng trường. Client admin chỉ gửi csv. */
const IMPORT_ROWS_MAX = 500;
class DealerPriceRowDto {
  @IsString() @MaxLength(100) sku!: string;
  @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(0) @Max(1_000_000_000_000) price!: number;
}
class ReviewedSoldJumpDto {
  @IsString() @MaxLength(40) productId!: string;
  @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(0) from!: number;
  @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(0) to!: number;
}
class SoldExternalRowDto {
  @IsString() @MaxLength(100) sku!: string;
  @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(0) @Max(1_000_000_000_000) count!: number;
}
export class ImportDealerPricesDto {
  @IsString() @IsNotEmpty() @MaxLength(100) tierId!: string;
  // Dán trực tiếp 2 cột Excel "sku,giá" (mỗi dòng 1 SKU). Hoặc gửi rows JSON.
  @IsOptional() @IsString() @MaxLength(DEALER_PRICE_CSV_MAX_LENGTH) csv?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(IMPORT_ROWS_MAX) @ValidateNested({ each: true }) @Type(() => DealerPriceRowDto) rows?: DealerPriceRowDto[];
}
export class SoldExternalShopDto {
  @IsIn(EXTERNAL_REVIEW_SOURCES) source!: string;
  @Trim() @IsString() @IsNotEmpty() @MaxLength(120) shopName!: string;
  /** Ngày tải tệp từ sàn. Tệp cũ hơn số đang lưu của gian đó thì không ghi đè. */
  @IsDateString() takenAt!: string;
}
export class ImportSoldExternalDto {
  @IsOptional() @IsObject() @ValidateNested() @Type(() => SoldExternalShopDto) shop?: SoldExternalShopDto;
  // Dán "sku,số-đã-bán" (mỗi dòng 1 SKU) — tổng đã bán gom từ sàn ngoài. Hoặc rows JSON.
  @IsOptional() @IsString() @MaxLength(DEALER_PRICE_CSV_MAX_LENGTH) csv?: string;
  /** Đã xem các dòng nhảy vọt bị giữ ở lần gửi trước và đồng ý ghi (không có thì dòng nhảy vọt chỉ được trả về, không ghi). */
  @IsOptional() @IsBoolean() confirmJump?: boolean;
  /** Đồng ý ghi gian chưa từng nhập. */
  @IsOptional() @IsBoolean() confirmNewShop?: boolean;
  /** Các dòng nhảy vọt admin đã xem (productId, từ, thành); dòng nhảy vọt khác với danh sách này vẫn bị giữ. */
  @IsOptional() @IsArray() @ArrayMaxSize(IMPORT_ROWS_MAX) @ValidateNested({ each: true }) @Type(() => ReviewedSoldJumpDto) expectHeld?: ReviewedSoldJumpDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(IMPORT_ROWS_MAX) @ValidateNested({ each: true }) @Type(() => SoldExternalRowDto) rows?: SoldExternalRowDto[];
}
export class UpdateOrderStatusDto {
  @IsIn(['PENDING_PAYMENT', 'CONFIRMED', 'PACKED', 'SHIPPING', 'DELIVERED', 'RETURNED', 'CANCELLED'])
  status!: 'PENDING_PAYMENT' | 'CONFIRMED' | 'PACKED' | 'SHIPPING' | 'DELIVERED' | 'RETURNED' | 'CANCELLED';

  /** Huỷ/trả: khách đọc nguyên văn trong thông báo (customerReason), nên giới hạn độ dài. */
  @OptionalNotNull()
  @IsString()
  @MaxLength(500)
  @Trim()
  note?: string;

  /** Bắt buộc khi huỷ; trạng thái khác thì bỏ trường được, nhưng null hay mã lạ vẫn bị chặn. Mã nội bộ cho báo cáo, không gửi khách. */
  @ValidateIf((o: UpdateOrderStatusDto) => o.status === 'CANCELLED' || o.cancelReasonCode !== undefined)
  @IsIn(STAFF_CANCEL_REASON_CODES, { message: STAFF_CANCEL_REASON_REQUIRED })
  cancelReasonCode?: StaffCancelReasonCode;
}

export class ConfirmOrderPaymentDto {
  /** Mã giao dịch ngân hàng (vd FT26270…) — lưu vào lịch sử đơn để đối soát. */
  @IsOptional() @Trim() @IsString() @MaxLength(100) bankRef?: string;
  @IsOptional() @Trim() @IsString() @MaxLength(500) note?: string;
  /** Số tiền thực nhận trên sao kê (đồng) — mặc định tổng đơn. Đơn đã huỷ: khoản hoàn tiền về muộn ghi đúng số này. */
  @IsOptional() @IsInt() @Min(1) amount?: number;
}

/**
 * Query có lọc — PHẢI khai báo trong DTO. ValidationPipe toàn cục bật forbidNonWhitelisted, nên
 * `@Query() q: PaginationQuery` kèm `@Query('status')` riêng làm MỌI request có `?status=`/`?search=`
 * bị 400 "property status should not exist" (web admin: lọc trạng thái/tìm đơn, lọc hồ sơ đại lý,
 * lọc đổi/trả đều hỏng).
 */
/** Thứ tự theo createdAt — hàng chờ duyệt (PENDING / REQUESTED) xem CŨ NHẤT trước (asc). Mặc định desc. */
const SORT_ORDERS = ['asc', 'desc'] as const;
export type SortOrder = (typeof SORT_ORDERS)[number];

export class DealerAppsQuery extends PaginationQuery {
  // Giá trị lạ lọt xuống Prisma thành PrismaClientValidationError → 500 trần; chặn bằng enum thật.
  @IsOptional() @IsIn(['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED']) status?: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
  @IsOptional() @IsIn([...SORT_ORDERS]) order?: SortOrder;
}

export class ListOrdersQuery extends PaginationQuery {
  @IsOptional() @IsIn([...ADMIN_ORDER_STATUSES]) status?: (typeof ADMIN_ORDER_STATUSES)[number];
  @IsOptional() @Trim() @IsString() @MaxLength(100) search?: string;
  /** attention = "Cần xử lý thu gom"; all = mọi đơn có chọn thu gom tái chế. */
  @IsOptional() @IsIn(['attention', 'all']) recycling?: RecyclingFilter;
  /** pending = đơn VAT chưa xuất xong; issued = đã phát hành; all = mọi đơn có yêu cầu VAT. */
  @IsOptional() @IsIn(['pending', 'issued', 'all']) invoice?: InvoiceFilter;
  /** attention = "Cần xử lý Pancake"; unsynced = đơn còn trong kho chưa lên Pancake (lỗi / quá hạn). */
  @IsOptional() @IsIn([...PANCAKE_FILTERS]) pancake?: PancakeFilter;
  /** Khoảng ngày đặt (giờ VN, tính cả hai đầu). */
  @IsOptional() @IsCalendarDateOrMinute() from?: string;
  @IsOptional() @IsCalendarDateOrMinute() to?: string;
  /** Loại đơn: lẻ / CTV / đại lý / CTV lên hộ / gian hàng (xem ORDER_KINDS). */
  @IsOptional() @IsIn([...ORDER_KINDS]) kind?: OrderKind;
  @IsOptional() @IsIn([...ORDER_PAYMENT_STATUSES]) payment?: OrderPaymentFilter;
  @IsOptional() @IsIn([...ORDER_LIST_PLATFORMS]) platform?: OrderListPlatform;
  @IsOptional() @IsIn([...ORDER_QUEUES]) queue?: OrderQueue;
  @IsOptional() @IsIn([...PAYMENT_UNLINKED_FILTERS]) paymentUnlinked?: PaymentUnlinkedFilter;
  /** web = đơn khách vãng lai đặt trên web không đăng nhập (có orders.guestPhone), kể cả đơn đã gộp vào tài khoản Zalo. */
  @IsOptional() @IsIn([...ORDER_GUEST_FILTERS]) guest?: OrderGuestFilter;
  /** Id CTV / người giới thiệu (chọn từ ô tìm khách). */
  @IsOptional() @IsString() @MaxLength(64) referrerUserId?: string;
  /** Id khách đặt đơn (từ hồ sơ khách: "Xem tất cả đơn"). */
  @IsOptional() @IsString() @MaxLength(64) userId?: string;
  /** Slug hoặc subdomain của gian hàng được ghi công. */
  @IsOptional() @IsString() @MaxLength(100) storefront?: string;
  /** only = chỉ đơn có dòng Giờ vàng; cờ `admin.orders_flash_filter_enabled` tắt thì bị bỏ qua. */
  @IsOptional() @IsIn([...ORDER_FLASH_FILTERS]) flash?: OrderFlashFilter;
  /** Mã nguồn khách (shopee, fb, card-2612…) hoặc `_none` = không rõ nguồn. */
  @IsOptional() @IsString() @Matches(ENTRY_SOURCE_FILTER_PATTERN) entrySource?: string;
  /** Thứ tự theo ngày đặt; mặc định mới nhất trước. */
  @IsOptional() @IsIn([...SORT_ORDERS]) order?: SortOrder;
}

/** Bộ lọc của file CSV — đúng bộ lọc danh sách đơn, không phân trang. */
export class ExportOrdersQuery {
  @IsOptional() @IsIn([...ADMIN_ORDER_STATUSES]) status?: (typeof ADMIN_ORDER_STATUSES)[number];
  @IsOptional() @Trim() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsIn(['attention', 'all']) recycling?: RecyclingFilter;
  @IsOptional() @IsIn(['pending', 'issued', 'all']) invoice?: InvoiceFilter;
  @IsOptional() @IsIn([...PANCAKE_FILTERS]) pancake?: PancakeFilter;
  @IsOptional() @IsCalendarDateOrMinute() from?: string;
  @IsOptional() @IsCalendarDateOrMinute() to?: string;
  @IsOptional() @IsIn([...ORDER_KINDS]) kind?: OrderKind;
  @IsOptional() @IsIn([...ORDER_PAYMENT_STATUSES]) payment?: OrderPaymentFilter;
  @IsOptional() @IsIn([...ORDER_LIST_PLATFORMS]) platform?: OrderListPlatform;
  @IsOptional() @IsIn([...ORDER_QUEUES]) queue?: OrderQueue;
  @IsOptional() @IsIn([...PAYMENT_UNLINKED_FILTERS]) paymentUnlinked?: PaymentUnlinkedFilter;
  /** web = đơn khách vãng lai đặt trên web không đăng nhập (có orders.guestPhone), kể cả đơn đã gộp vào tài khoản Zalo. */
  @IsOptional() @IsIn([...ORDER_GUEST_FILTERS]) guest?: OrderGuestFilter;
  @IsOptional() @IsString() @MaxLength(64) referrerUserId?: string;
  @IsOptional() @IsString() @MaxLength(64) userId?: string;
  @IsOptional() @IsString() @MaxLength(100) storefront?: string;
  /** only = chỉ đơn có dòng Giờ vàng; cờ `admin.orders_flash_filter_enabled` tắt thì bị bỏ qua. */
  @IsOptional() @IsIn([...ORDER_FLASH_FILTERS]) flash?: OrderFlashFilter;
  @IsOptional() @IsString() @Matches(ENTRY_SOURCE_FILTER_PATTERN) entrySource?: string;
}

/** Bộ lọc của số đếm theo trạng thái: đúng bộ lọc danh sách trừ `status` (mỗi chip tự là một trạng thái). */
export class OrderStatusCountsQuery {
  @IsOptional() @Trim() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsIn(['attention', 'all']) recycling?: RecyclingFilter;
  @IsOptional() @IsIn(['pending', 'issued', 'all']) invoice?: InvoiceFilter;
  @IsOptional() @IsIn([...PANCAKE_FILTERS]) pancake?: PancakeFilter;
  @IsOptional() @IsCalendarDateOrMinute() from?: string;
  @IsOptional() @IsCalendarDateOrMinute() to?: string;
  @IsOptional() @IsIn([...ORDER_KINDS]) kind?: OrderKind;
  @IsOptional() @IsIn([...ORDER_PAYMENT_STATUSES]) payment?: OrderPaymentFilter;
  @IsOptional() @IsIn([...ORDER_LIST_PLATFORMS]) platform?: OrderListPlatform;
  @IsOptional() @IsIn([...ORDER_QUEUES]) queue?: OrderQueue;
  @IsOptional() @IsIn([...PAYMENT_UNLINKED_FILTERS]) paymentUnlinked?: PaymentUnlinkedFilter;
  /** web = đơn khách vãng lai đặt trên web không đăng nhập (có orders.guestPhone), kể cả đơn đã gộp vào tài khoản Zalo. */
  @IsOptional() @IsIn([...ORDER_GUEST_FILTERS]) guest?: OrderGuestFilter;
  @IsOptional() @IsString() @MaxLength(64) referrerUserId?: string;
  @IsOptional() @IsString() @MaxLength(64) userId?: string;
  @IsOptional() @IsString() @MaxLength(100) storefront?: string;
  /** only = chỉ đơn có dòng Giờ vàng; cờ `admin.orders_flash_filter_enabled` tắt thì bị bỏ qua. */
  @IsOptional() @IsIn([...ORDER_FLASH_FILTERS]) flash?: OrderFlashFilter;
  @IsOptional() @IsString() @Matches(ENTRY_SOURCE_FILTER_PATTERN) entrySource?: string;
}

/** Số ô KPI đầu tab Đơn hàng: bộ lọc danh sách kèm trạng thái đang chọn (ô vãng lai đếm theo nó, hai ô chuyển khoản bỏ qua). */
export class OrderOpsCountsQuery extends OrderStatusCountsQuery {
  @IsOptional() @IsIn([...ADMIN_ORDER_STATUSES]) status?: (typeof ADMIN_ORDER_STATUSES)[number];
}

export class ExportUsersQuery {
  @IsOptional() @Trim() @IsString() @MaxLength(100) search?: string;
  /** `guests=1`: xuất cả phiên khách vãng lai (mặc định chỉ tài khoản thật, như danh sách). */
  @IsOptional() @Transform(({ value }) => value === '1' || value === 'true' || value === true) @IsBoolean() guests?: boolean;
}

export class ListUsersQuery extends PaginationQuery {
  /** SĐT (chứa), tên (chứa, không phân biệt hoa thường) hoặc id đúng — cho ô chọn khách. */
  @IsOptional() @Trim() @IsString() @MaxLength(100) search?: string;
  /** `guests=1`: hiện cả phiên khách vãng lai (mặc định chỉ tài khoản thật). */
  @IsOptional() @Transform(({ value }) => value === '1' || value === 'true' || value === true) @IsBoolean() guests?: boolean;
}

export class ProductSearchQuery {
  @IsOptional() @Trim() @IsString() @MaxLength(100) q?: string;
}

export class VariationLookupQuery {
  /** Các Variation ID phân tách bằng dấu phẩy (tối đa 100 id được tra). */
  @IsString() @MaxLength(3000) ids!: string;
}

export class ListReviewsQuery extends PaginationQuery {
  // pending = đánh giá có ảnh/video đang chờ duyệt (Góc Sống Xanh); hidden = admin đã ẩn (không gồm đánh giá đang chờ).
  @IsOptional() @IsIn(['visible', 'hidden', 'pending']) visibility?: 'visible' | 'hidden' | 'pending';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5) rating?: number;
  /** Đánh giá sàn có ảnh nghi gắn sai sản phẩm (suy từ chữ, không nhìn ảnh): suspect = multi + sibling. */
  @IsOptional() @IsIn(['suspect', 'multi', 'sibling']) match?: 'suspect' | 'multi' | 'sibling';
  /** Nhãn AI của ảnh (cờ reviews.ai_image_suggest_enabled; tắt thì bỏ qua). Dùng cùng `match` thì gộp, không trùng dòng. */
  @IsOptional() @IsIn(['unsuitable', 'needs_review', 'any']) ai?: 'unsuitable' | 'needs_review' | 'any';
  /** `1` = chỉ đánh giá còn ảnh đã gỡ chưa khôi phục. */
  @IsOptional() @IsIn(['1']) removed?: '1';
  /** `none` = đánh giá trong app đang hiện mà shop chưa trả lời (hàng chờ trả lời). */
  @IsOptional() @IsIn(['none']) reply?: 'none';
}

/**
 * Hàng chờ duyệt mang nội dung đầy đủ của từng sản phẩm: service kẹp 50 dòng/trang (mặc định 20), nhẹ hơn trần chung 100.
 * DTO không chặn `limit` lớn vì web bản cũ vẫn gửi 100 trong lúc deploy; trả 400 sẽ làm hỏng màn duyệt.
 */
export class PendingMerchantProductsQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(MAX_PAGE, { message: PAGE_TOO_DEEP_MSG }) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000) limit = 20;
}

export class ListLinkedMerchantProductsQuery extends PaginationQuery {
  /** PENDING = liên kết nhận lại hàng Tubu đang bán còn chờ admin xác nhận hàng ký gửi. */
  @IsOptional() @IsIn(['PENDING']) consignment?: 'PENDING';
}

/** Mã lý do tạm dừng gói định kỳ + "system" (mọi gói hệ thống tự dừng). Khớp `SUBSCRIPTION_PAUSE_REASONS` của app-core: admin-lookups.spec.ts đọc dòng này để bắt lệch. */
export const SUBSCRIPTION_PAUSE_FILTERS = ['customer', 'inactive_product', 'invalid_address', 'partner_goods', 'insufficient_wallet', 'cod_limit', 'system'] as const;
export type SubscriptionPauseFilter = (typeof SUBSCRIPTION_PAUSE_FILTERS)[number];

export class ListSubscriptionsQuery extends PaginationQuery {
  @IsOptional() @IsIn(['ACTIVE', 'PAUSED', 'CANCELLED']) status?: 'ACTIVE' | 'PAUSED' | 'CANCELLED';
  /** Chỉ gói PAUSED theo lý do; kết hợp với `status` khác PAUSED thì ra rỗng. */
  @IsOptional() @IsIn(SUBSCRIPTION_PAUSE_FILTERS) pausedReason?: SubscriptionPauseFilter;
}

export class IssueInvoiceDto {
  /** Link hoá đơn điện tử (tuỳ chọn). Chỉ https — link này hiển thị lại cho admin, không cho javascript:/http. */
  @IsOptional() @IsUrl({ protocols: ['https'], require_protocol: true }) @MaxLength(500) invoiceUrl?: string;
}

export class DealerPriceHistoryQuery extends PaginationQuery {
  @IsOptional() @IsString() @MaxLength(40) variationId?: string;
  @IsOptional() @IsString() @MaxLength(64) sku?: string;
}

export class SoldSourcesQuery {
  @IsOptional() @IsString() @MaxLength(80) q?: string;
}

export class GomdonRetryDto {
  /**
   * Bắt buộc true khi vận đơn ở NEEDS_MANUAL_CHECK: admin đã tra Gomdon theo mã đơn và xác nhận KHÔNG
   * có vận đơn nào (tránh tạo vận đơn thứ hai → bưu tá giao 2 lần).
   */
  @IsOptional() @IsBoolean() confirmedNoWaybill?: boolean;
}

export class GomdonMarkHandledDto {
  /** Ghi chú admin đã xử lý thế nào (vd "đã tạo vận đơn GHN tay") — chỉ vào log vết. */
  @IsOptional() @Trim() @IsString() @MaxLength(500) note?: string;
}

export class ResolvePancakeAttentionDto {
  /** Ghi chú admin đã xử lý thế nào (vd "đã gọi khách, kho nhận lại hàng") — chỉ vào log vết. */
  @IsOptional() @Trim() @IsString() @MaxLength(500) note?: string;
}

export class ResolvePaymentUnlinkedDto {
  /** Bắt buộc: khoản tiền khách chuyển đã được đối chiếu thế nào (vd "đã ghi tiền về muộn theo sao kê VCB 04/11"). */
  @Trim() @IsString() @MinLength(3) @MaxLength(500) note!: string;
  /**
   * Mốc paymentUnlinkedAt người bấm đang thấy. Cờ gộp nhiều khoản Pancake chưa gắn của một đơn: khoản mới tới thì mốc đổi, nên bấm trên
   * mốc cũ bị từ chối (409) thay vì đóng luôn khoản chưa ai xem.
   */
  @IsISO8601({ strict: true }) seenAt!: string;
}

export class SetUserRoleDto {
  @Trim() @IsString() @IsNotEmpty({ message: 'Số điện thoại không hợp lệ: ô đang trống.' }) @MaxLength(20) phone!: string;
  @IsIn(['CUSTOMER', 'AFFILIATE', 'DEALER', 'STAFF', 'ADMIN'])
  role!: 'CUSTOMER' | 'AFFILIATE' | 'DEALER' | 'STAFF' | 'ADMIN';
  /** Bắt buộc khi role = DEALER (kiểm ở AdminService.setUserRole — C-008). */
  @IsOptional() @IsString() @MaxLength(100) tierId?: string;
  /** Lý do đổi vai trò, ghi vào lịch sử vai trò của người đó. */
  @Trim() @IsString() @MinLength(3) @MaxLength(500) reason!: string;
}

@Roles('ADMIN')
@Controller('admin')
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly catalog: CatalogService,
  ) {}

  @Get('dashboard/stats')
  dashboardStats() {
    return this.admin.getDashboardStats();
  }

  @Get('dashboard/today')
  dashboardToday() {
    return this.admin.getTodaySummary();
  }

  /** Thẻ điều phối ở trang "Hôm nay": đơn hôm nay theo cách trả tiền, biến thể kho Tubu tồn ≤ 5, hoa hồng CTV chưa chi. */
  @Get('dashboard/command-center')
  dashboardCommandCenter() {
    return this.admin.getCommandCenter();
  }

  /** Thẻ "Vận hành 12.12" (chỉ đọc): đơn hôm nay theo giờ, tồn các món combo còn hạn, mã giảm giá sắp hết lượt. */
  @Get('dashboard/campaign-ops')
  dashboardCampaignOps() {
    return this.admin.getCampaignOps();
  }

  /**
   * Trang "Theo dõi 12.12" (chỉ đọc, chỉ ADMIN): đơn theo giờ, tỉ lệ thanh toán cổng lỗi, món bán nhiều, hàng sắp hết, lỗi báo từ khách 5 phút gần nhất.
   * Cờ `admin.campaign_watch_enabled` tắt (mặc định) thì chỉ trả `{ enabled: false }`, không chạy truy vấn nào.
   */
  @Get('dashboard/campaign-watch')
  dashboardCampaignWatch() {
    return this.admin.getCampaignWatch();
  }

  @Get('dealer-applications')
  dealerApps(@Query() q: DealerAppsQuery) {
    return this.admin.listDealerApplications(q.status, q.page, q.limit, q.order);
  }

  @Get('dealer-applications/:id/images/:field')
  async dealerAppImage(@Param('id') id: string, @Param('field') field: string, @Res({ passthrough: true }) res: Response) {
    if (!Object.prototype.hasOwnProperty.call(DEALER_APPLICATION_IMAGE_COLUMNS, field)) throw new NotFoundException('Không tìm thấy ảnh.');
    const img = await this.admin.dealerApplicationImage(id, field as DealerApplicationImageField);
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    if (img.kind === 'url') return { url: img.url };
    return new StreamableFile(img.data, { type: img.mime });
  }

  @Post('dealer-applications/:id/review')
  review(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Body() dto: ReviewDto) {
    return this.admin.reviewDealerApplication(adminId, id, dto.approve, dto.tierId, dto.reason);
  }

  @AllowStaff('CSKH')
  // Mỗi lần gõ ở ô tìm khách là một lượt gọi: trần riêng để một tài khoản CSKH không quét cả danh sách khách bằng cách gọi liên tục (ADMIN không bị).
  @StaffLookupThrottle(30)
  @Get('users')
  users(@Query() q: ListUsersQuery, @CurrentUser() viewer: JwtPayload) {
    if (viewer.role === 'STAFF') assertStaffUserListQuery(q);
    return this.admin.listUsers(q.page, q.limit, q.search, q.guests === true);
  }

  /** Ô chọn sản phẩm/biến thể (Flash Sale, Content Kit) thay cho nhập Variation/Product ID. */
  @AllowStaff('MARKETING')
  @Get('products/search')
  searchProducts(@Query() q: ProductSearchQuery) {
    return this.admin.searchProducts(q.q ?? '');
  }

  /** Nhãn cho các Variation ID đã lưu (danh sách mặt hàng của đợt Flash Sale). */
  @AllowStaff('MARKETING')
  @Get('variations/lookup')
  lookupVariations(@Query() q: VariationLookupQuery) {
    return this.admin.lookupVariations(q.ids);
  }

  @Get('dealer-tiers')
  dealerTiers() {
    return this.admin.listDealerTiers();
  }

  /** Đánh giá cho admin duyệt (kể cả đã ẩn); ẩn/hiện qua POST /reviews/:id/visibility. */
  @Get('reviews')
  reviews(@Query() q: ListReviewsQuery) {
    return this.admin.listReviews(q.page, q.limit, q.visibility, q.rating, q.match, q.removed === '1', q.reply === 'none', q.ai);
  }

  /** Ảnh base64 của đánh giá (kể cả đã ẩn): danh sách trả đường dẫn này thay vì nhúng nguyên văn. */
  @Get('reviews/:id/images/:index')
  async reviewImage(@Param('id') id: string, @Param('index', ParseIntPipe) index: number, @Res({ passthrough: true }) res: Response) {
    const { mime, data } = await this.admin.reviewImage(id, index);
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    return new StreamableFile(data, { type: mime });
  }

  /** Gói mua định kỳ (chỉ xem). */
  @Get('subscriptions')
  subscriptions(@Query() q: ListSubscriptionsQuery) {
    return this.admin.listSubscriptions(q.page, q.limit, q.status, q.pausedReason);
  }

  // Cấp/đổi role theo SĐT — thay script SSH grant-admin.js (có guard @Roles + log ai đổi).
  @Post('users/role')
  setUserRole(@CurrentUser('sub') adminId: string, @Body() dto: SetUserRoleDto) {
    return this.admin.setUserRole(adminId, dto.phone, dto.role, dto.tierId, dto.reason);
  }

  @AllowStaff('CSKH', 'KHO', 'KE_TOAN')
  @Get('orders')
  orders(@Query() q: ListOrdersQuery, @CurrentUser() viewer: JwtPayload) {
    const { kind, payment, platform, queue, paymentUnlinked, guest, referrerUserId, userId, storefront, flash, entrySource, order } = q;
    return this.admin.listOrders(q.page, q.limit, q.status, q.search, q.recycling, q.invoice, q.pancake, q.from, q.to, viewer, {
      kind,
      payment,
      platform,
      queue,
      paymentUnlinked,
      guest,
      referrerUserId,
      userId,
      storefront,
      flash,
      entrySource,
      order,
    });
  }

  /** Số đơn theo từng trạng thái cho hàng chip của tab Đơn hàng, theo đúng bộ lọc đang chọn (trừ trạng thái). */
  @AllowStaff('CSKH', 'KHO', 'KE_TOAN')
  @Get('orders/status-counts')
  orderStatusCounts(@Query() q: OrderStatusCountsQuery, @CurrentUser() viewer: JwtPayload) {
    return this.admin.orderStatusCounts(q, viewer);
  }

  /**
   * Số KPI đầu tab Đơn hàng (khách vãng lai web, chờ chuyển khoản, tự huỷ quá hạn chuyển khoản): cùng bộ lọc danh sách trừ trạng thái và
   * hàng đợi; số "vãng lai" bỏ luôn bộ lọc vãng lai để bấm vào ra đúng bấy nhiêu đơn.
   */
  @AllowStaff('CSKH', 'KHO', 'KE_TOAN')
  @Get('orders/ops-counts')
  orderOpsCounts(@Query() q: OrderOpsCountsQuery, @CurrentUser() viewer: JwtPayload) {
    return this.admin.orderOpsCounts(q, viewer);
  }

  /**
   * File CSV cho kế toán: MỌI đơn khớp bộ lọc đang xem (ADMINOPS-12), ghi dần từng lô thay vì dựng cả file trong bộ nhớ.
   * Trước đây nút "Xuất CSV" chỉ xuất 20 đơn của trang hiện tại mà không báo.
   */
  @AllowStaff('KE_TOAN')
  @Get('orders/export')
  async exportOrders(@Query() q: ExportOrdersQuery, @CurrentUser('role') role: string, @Res() res: Response, @CurrentUser('sub') actorId?: string) {
    await streamCsv(res, `don-hang-${vnDateKey()}.csv`, await this.admin.orderCsv(q, { maskPhones: role !== 'ADMIN' }), (n) =>
      this.admin.recordExport(actorId ?? '', 'orders/export', q, n),
    );
  }

  @Get('users/export')
  async exportUsers(@Query() q: ExportUsersQuery, @Res() res: Response, @CurrentUser('sub') actorId?: string) {
    await streamCsv(res, `nguoi-dung-${vnDateKey()}.csv`, this.admin.userCsv(q.search, q.guests === true), (n) =>
      this.admin.recordExport(actorId ?? '', 'users/export', q, n),
    );
  }

  /** "Đã xử lý" — đơn rời hàng đợi "Cần xử lý Pancake" (lý do + ghi chú ghi vào log kèm admin). */
  @AllowStaff('KHO')
  @Post('orders/:id/pancake-attention/resolve')
  resolvePancakeAttention(
    @CurrentUser('sub') adminId: string,
    @Param('id') id: string,
    @Body() dto: ResolvePancakeAttentionDto,
  ) {
    return this.admin.resolvePancakeAttention(adminId, id, dto.note);
  }

  /**
   * "Đã đối chiếu" khoản Pancake báo đã thanh toán mà đơn chưa gắn đúng đơn Pancake. Chỉ ADMIN (không @AllowStaff): đơn mở thì Kế toán
   * đóng bằng "Đã nhận tiền", đơn đã huỷ/trả thì quản trị viên đóng sau khi ghi tiền về muộn hoặc hoàn.
   */
  @Post('orders/:id/payment-unlinked/resolve')
  resolvePaymentUnlinked(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Body() dto: ResolvePaymentUnlinkedDto) {
    return this.admin.resolvePaymentUnlinked(adminId, id, dto.note, dto.seenAt);
  }

  /** "Đã xuất hoá đơn VAT": ISSUED (+ link nếu có), báo khách. Luật nằm ở AdminService.issueOrderInvoice. */
  @AllowStaff('KE_TOAN')
  @Post('orders/:id/issue-invoice')
  issueInvoice(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Body() dto: IssueInvoiceDto) {
    return this.admin.issueOrderInvoice(adminId, id, { invoiceUrl: dto.invoiceUrl });
  }

  /**
   * Tạo lại vận đơn thu gom Gomdon (FAILED / NOT_CONFIGURED / NEEDS_MANUAL_CHECK + xác nhận / Gomdon đã
   * huỷ vận đơn cũ). Luật an toàn nằm ở GomdonOrderService.retryPush — lỗi của nó trả nguyên văn.
   */
  @AllowStaff('KHO')
  @Post('orders/:id/gomdon/retry')
  retryGomdon(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Body() dto: GomdonRetryDto) {
    return this.admin.retryGomdonPush(adminId, id, dto.confirmedNoWaybill);
  }

  /** Huỷ vận đơn Gomdon (đơn đã huỷ → xếp job huỷ; đơn còn hiệu lực → huỷ ngay). */
  @AllowStaff('KHO')
  @Post('orders/:id/gomdon/cancel-waybill')
  cancelGomdonWaybill(@CurrentUser('sub') adminId: string, @Param('id') id: string) {
    return this.admin.cancelGomdonWaybill(adminId, id);
  }

  /**
   * "Đã xử lý tay": vận đơn thu gom lỗi đã được người xử lý ngoài hệ thống → MANUAL_HANDLED, rời hàng đợi
   * "Cần xử lý thu gom", hệ thống không tự tạo vận đơn nữa. Chỉ từ trạng thái cần xử lý (luật ở
   * GomdonOrderService.markHandled — lỗi trả nguyên văn).
   */
  @AllowStaff('KHO')
  @Post('orders/:id/gomdon/mark-handled')
  markGomdonHandled(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Body() dto: GomdonMarkHandledDto) {
    return this.admin.markGomdonHandled(adminId, id, dto.note);
  }

  /** Tình trạng tích hợp Gomdon (chỉ boolean + lần gọi gần nhất — không bao giờ trả tài khoản/mật khẩu). */
  @Get('gomdon/status')
  gomdonStatus() {
    return this.admin.gomdonStatus();
  }

  /** "Kiểm tra kết nối": đăng nhập Gomdon thật, trả kết quả (không tạo đơn). */
  @Post('gomdon/check-connection')
  checkGomdonConnection(@CurrentUser('sub') adminId: string) {
    return this.admin.checkGomdonConnection(adminId);
  }

  /** Đánh dấu báo động Gomdon (giao trùng vận đơn, huỷ không được…) đã xử lý. */
  @AllowStaff('KHO')
  @Post('gomdon/alerts/:alertId/resolve')
  resolveGomdonAlert(@CurrentUser('sub') adminId: string, @Param('alertId') alertId: string) {
    return this.admin.resolveGomdonAlert(adminId, alertId);
  }

  /** Sổ ghi vết: ai đổi trạng thái đơn này, từ đâu sang đâu, lúc nào. */
  @AllowStaff('CSKH', 'KHO', 'KE_TOAN')
  @Get('orders/:id/status-history')
  orderStatusHistory(@Param('id') id: string, @CurrentUser() viewer: JwtPayload) {
    return this.admin.orderStatusHistory(id, viewer);
  }

  /**
   * Chạy lại việc sau giao (cộng Điểm Xanh, khoá hoa hồng CTV, thưởng giới thiệu) của một đơn DELIVERED chưa xong — kể cả đơn
   * giao quá cửa sổ cron. Chỉ ADMIN (kế thừa class), idempotent: đơn đã xong trả ALREADY_DONE.
   */
  @Post('orders/:id/resync-delivered-effects')
  resyncDeliveredEffects(@CurrentUser('sub') adminId: string, @Param('id') id: string) {
    return this.admin.resyncDeliveredEffects(adminId, id);
  }

  /** "Đã nhận tiền" cho đơn chuyển khoản lẻ: UNPAID → PAID (PENDING_PAYMENT → CONFIRMED), idempotent. */
  @AllowStaff('KE_TOAN')
  @Post('orders/:id/confirm-payment')
  confirmOrderPayment(
    @CurrentUser('sub') adminId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
    @Body() dto: ConfirmOrderPaymentDto,
  ) {
    return this.admin.confirmOrderPayment(adminId, id, dto, { byStaff: role !== 'ADMIN' });
  }

  @AllowStaff('CSKH', 'KHO')
  @Put('orders/:id/status')
  updateOrderStatus(
    @CurrentUser() actor: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateOrderStatusDto,
  ) {
    return this.admin.updateOrderStatus({ ...actor, id: actor.sub }, id, dto.status, dto.note, dto.cancelReasonCode);
  }

  @Get('config')
  getConfig(@Query('category') category?: string) {
    return this.admin.getConfig(category);
  }

  @Put('config')
  setConfig(@CurrentUser('sub') adminId: string, @Body() dto: SetConfigDto) {
    return this.admin.setConfig(adminId, dto.key, dto.value);
  }

  @AllowStaff('MARKETING')
  @Get('coupons')
  listCoupons(@CurrentUser('sub') actorId: string, @CurrentUser('role') role: string, @Query() q: ListCouponsQuery) {
    return this.admin.listCoupons(q, { id: actorId, staff: role !== 'ADMIN' });
  }

  @AllowStaff('MARKETING')
  @Post('coupons')
  createCoupon(@CurrentUser('sub') actorId: string, @CurrentUser('role') role: string, @Body() dto: CreateCouponDto) {
    return this.admin.createCoupon(dto, { id: actorId, staff: role !== 'ADMIN' });
  }

  @AllowStaff('MARKETING')
  @Patch('coupons/:id')
  updateCoupon(
    @CurrentUser('sub') actorId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
    @Body() dto: UpdateCouponDto,
  ) {
    return this.admin.updateCoupon(id, dto, { id: actorId, staff: role !== 'ADMIN' });
  }

  /** Xem trước bảng giá đại lý theo bậc (khớp / không khớp / lỗi / ngoài khoảng giá lẻ) — không ghi gì. */
  @Post('dealer-prices/import/preview')
  previewDealerPrices(@Body() dto: ImportDealerPricesDto) {
    return this.admin.previewDealerPrices(dto.tierId, { csv: dto.csv, rows: dto.rows });
  }

  // Import bảng giá đại lý theo bậc (dán CSV "sku,giá" từ Excel hoặc gửi rows JSON). Còn dòng lỗi thì không ghi dòng nào.
  @Post('dealer-prices/import')
  importDealerPrices(@CurrentUser('sub') adminId: string, @Body() dto: ImportDealerPricesDto) {
    return this.admin.importDealerPrices(adminId, dto.tierId, { csv: dto.csv, rows: dto.rows });
  }

  @Get('dealer-prices/history')
  dealerPriceHistory(@Query() q: DealerPriceHistoryQuery) {
    return this.admin.getDealerPriceHistory({ variationId: q.variationId, sku: q.sku }, q.page, q.limit);
  }

  // "Đã bán" gom từ sàn ngoài: dán "sku,số-đã-bán" hoặc rows JSON.
  @Post('products/sold-external')
  setSoldExternal(@CurrentUser('sub') adminId: string, @Body() dto: ImportSoldExternalDto) {
    const rows = dto.csv ? soldExternalRowsOrThrow(dto.csv) : (dto.rows ?? []);
    const shop = dto.shop && { source: dto.shop.source, shopName: dto.shop.shopName, takenAt: new Date(dto.shop.takenAt) };
    return this.catalog.setSoldExternal(rows, { actorId: adminId, confirmJump: dto.confirmJump, expectHeld: dto.expectHeld, shop, askNewShop: !dto.confirmNewShop });
  }

  // Nguồn số "đã bán" (đơn trong app vs nhập tay từ sàn) + lần sửa số sàn gần nhất. Chỉ đọc.
  @Get('products/sold-sources')
  soldSources(@Query() q: SoldSourcesQuery) {
    return this.catalog.soldSources(q.q ?? '');
  }

  // Tính lại "đã bán trong app" ngay (thường chạy cron 03:00).
  @Post('products/recompute-sold')
  recomputeSold() {
    return this.catalog.recomputeSoldCounts();
  }

  // ── Duyệt sản phẩm do đối tác đăng ──
  @Get('merchant-products/pending')
  listPendingMerchantProducts(@Query() q: PendingMerchantProductsQuery) {
    return this.admin.listPendingMerchantProducts(q.page, q.limit);
  }

  /** Ảnh base64 của sản phẩm chờ duyệt (`product` = bản đang có, `draft` = bản sửa chờ duyệt): chỉ admin, không đi qua đường dẫn công khai. */
  @Get('merchant-products/:id/images/:source/:slot')
  async merchantProductImage(
    @Param('id') id: string,
    @Param('source') source: string,
    @Param('slot') slot: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    if ((source !== 'product' && source !== 'draft') || !/^(thumb|0|[1-9]\d?)$/.test(slot)) throw new NotFoundException('Không tìm thấy ảnh.');
    const { mime, data } = await this.admin.merchantProductImage(id, source, slot === 'thumb' ? 'thumb' : Number(slot));
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    return new StreamableFile(data, { type: mime });
  }

  @Post('merchant-products/:id/review')
  reviewMerchantProduct(
    @CurrentUser('sub') adminId: string,
    @Param('id') productId: string,
    @Body() dto: ReviewMerchantProductDto,
  ) {
    return this.admin.reviewMerchantProduct(adminId, productId, dto.approve, dto.rejectReason, dto.confirmTakeover, dto.editVersion, {
      pancakeCode: dto.expectedPancakeCode,
      takeoverProductId: dto.expectedTakeoverProductId,
      updatedAt: dto.expectedUpdatedAt,
    });
  }

  @Get('merchant-products/linked')
  listLinkedMerchantProducts(@Query() q: ListLinkedMerchantProductsQuery) {
    return this.admin.listLinkedMerchantProducts(q.page, q.limit, q.consignment);
  }

  @Post('merchant-products/:id/unlink')
  unlinkMerchantProduct(
    @CurrentUser('sub') adminId: string,
    @Param('id') productId: string,
    @Body() dto: UnlinkMerchantProductDto,
  ) {
    return this.admin.unlinkMerchantProduct(adminId, productId, dto.reason);
  }
}
