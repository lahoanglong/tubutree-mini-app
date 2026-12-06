import { applyDecorators, Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { OrderStatus, PRICE_ANOMALY_MAX_VND } from '@tubutree/shared-types';
import { Roles } from '../../common/decorators/roles.decorator';
import { MERCHANT_PORTAL_ROLES } from './merchant-config';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PaginationQuery } from '../../common/pagination';
import { MerchantPayoutOwnerGuard } from './merchant-payout-owner.guard';
import { MerchantService } from './merchant.service';
import { MERCHANT_FULFIL_STATUSES, MerchantFulfilmentService } from './merchant-fulfilment.service';
import { OrderReturnsService } from '../orders/order-returns.service';
import { OptionalNotNull } from '../../common/decorators/optional-not-null.decorator';
import { trimInvisible } from '../../common/text-trim';
import { Trim, TrimEach } from '../../common/decorators/trim.decorator';

// Cùng trần với /storefront/me (storefront.controller.ts): ảnh có thể là data URL base64 khi chưa cấu hình Cloudinary.
const IMAGE_MAX = 1_500_000;
/** Trần giá một sản phẩm (100 triệu đồng) — chặn gõ thừa số 0 làm hỏng tổng đơn/đối soát. */
const MAX_PRICE = 100_000_000;
const MAX_STOCK = 100_000;
/** Phí giao một kiện tối đa đối tác tự đặt. */
const MAX_SHIPPING_FEE = 500_000;
/** Giá bán thấp nhất của sản phẩm đối tác — cùng mức với ô giá ở form web. Từ 1.000đ trở xuống là giá lỗi (`PRICE_ANOMALY_MAX_VND`): khách không thấy, không đặt được. */
export const MIN_MERCHANT_PRICE = PRICE_ANOMALY_MAX_VND + 1;
const MIN_PRICE_MESSAGE = 'Giá bán phải trên 1.000đ.';
/** Link vận đơn đối tác hay dán thiếu "https://" (ghn.vn/...): tự thêm; chuỗi rỗng coi như không nhập. */
export const withHttps = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const v = trimInvisible(value);
  if (!v) return undefined;
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `https://${v}`;
};

export class UpdateMerchantStoreDto {
  @OptionalNotNull() @Trim() @IsString() @IsNotEmpty({ message: 'Tên gian hàng không được để trống.' }) @MaxLength(120) title?: string;
  @OptionalNotNull() @Trim() @IsString() @MaxLength(200) headerNote?: string;
  @OptionalNotNull() @Trim() @IsString() @MaxLength(63) subdomain?: string;
  @OptionalNotNull() @Trim() @IsString() @MaxLength(253) customDomain?: string;
  @OptionalNotNull()
  @IsString()
  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'themeColor phải là mã màu hex dạng #rrggbb.' })
  themeColor?: string;
  @OptionalNotNull() @Trim() @IsString() @MaxLength(200) bankName?: string;
  @OptionalNotNull() @Trim() @IsString() @MaxLength(200) bankBin?: string;
  @OptionalNotNull() @Trim() @IsString() @MaxLength(200) bankAccountNo?: string;
  @OptionalNotNull() @Trim() @IsString() @MaxLength(200) bankAccountName?: string;
  @OptionalNotNull() @Trim() @IsString() @MaxLength(200) warehouseAddress?: string;
  @OptionalNotNull() @Trim() @IsString() @MaxLength(200) warehouseCity?: string;
  @OptionalNotNull() @Trim() @IsString() @MaxLength(200) warehouseDistrict?: string;
  @OptionalNotNull() @Trim() @IsString() @MaxLength(200) warehouseWard?: string;
  @OptionalNotNull() @Trim() @IsString() @MaxLength(200) warehousePhone?: string;
  @OptionalNotNull() @IsString() @MaxLength(IMAGE_MAX) avatarUrl?: string;
  @OptionalNotNull() @IsString() @MaxLength(IMAGE_MAX) coverUrl?: string;
  @OptionalNotNull() @IsBoolean() isPublished?: boolean;
  /** null = dùng phí mặc định của Tubu (`merchant.default_shipping_fee`). */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(0) @Max(MAX_SHIPPING_FEE) shippingFee?: number | null;
  /** null = không miễn phí giao. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(0) @Max(MAX_PRICE) freeShipFrom?: number | null;
}

const INGREDIENTS_MESSAGE = 'Thành phần phải là danh sách tối đa 30 mục dạng {name, percentage, benefit}.';
/** Tỉ lệ khách thấy là chữ ("60%"); số do client gửi được đổi sang chuỗi, đúng dạng miniapp đang hiển thị. */
const percentageText = ({ value }: { value: unknown }) => (typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'string' ? trimInvisible(value) : value);

/** Một dòng ở khung "Thành phần" của trang sản phẩm (miniapp đọc name/percentage/benefit, không trường nào khác). */
export class MerchantIngredientDto {
  @Trim() @IsNotEmpty({ message: 'Tên thành phần không được để trống.' }) @IsString() @MaxLength(120) name!: string;
  @IsOptional() @Transform(percentageText) @IsString() @MaxLength(20) percentage?: string;
  @IsOptional() @Trim() @IsString() @MaxLength(300) benefit?: string;
}

export class CreateMerchantProductDto {
  @Trim() @IsNotEmpty({ message: 'Tên sản phẩm không được để trống.' }) @IsString() @MaxLength(200) name!: string;
  @Trim() @IsNotEmpty({ message: 'Mô tả sản phẩm không được để trống.' }) @IsString() @MaxLength(10_000) description!: string;
  @IsOptional() @Trim() @IsString() @MaxLength(300) shortDesc?: string;
  @IsInt() @Min(MIN_MERCHANT_PRICE, { message: MIN_PRICE_MESSAGE }) @Max(MAX_PRICE) basePrice!: number;
  @IsOptional() @IsInt() @Min(MIN_MERCHANT_PRICE, { message: MIN_PRICE_MESSAGE }) @Max(MAX_PRICE) salePrice?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @MaxLength(IMAGE_MAX, { each: true }) images?: string[];
  @IsOptional() @IsString() @MaxLength(IMAGE_MAX) thumbnail?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) categoryIds?: string[];
  @IsOptional() @TrimEach() @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) @MaxLength(50, { each: true }) tags?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) forSegment?: string[];
  @IsOptional()
  @IsArray({ message: INGREDIENTS_MESSAGE })
  @ArrayMaxSize(30, { message: INGREDIENTS_MESSAGE })
  @ValidateNested({ each: true, message: INGREDIENTS_MESSAGE })
  @Type(() => MerchantIngredientDto)
  ingredients?: MerchantIngredientDto[];
  @IsOptional() @TrimEach() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(200, { each: true }) certifications?: string[];
  @IsOptional() @IsInt() @Min(0) @Max(MAX_STOCK) stock?: number;
  @IsOptional() @IsString() @MaxLength(64) pancakeCode?: string;
  @IsOptional() @IsBoolean() tubuFulfils?: boolean;
}

export class UpdateMerchantProductDto {
  @OptionalNotNull() @Trim() @IsString() @IsNotEmpty({ message: 'Tên sản phẩm không được để trống.' }) @MaxLength(200) name?: string;
  @OptionalNotNull() @Trim() @IsString() @IsNotEmpty({ message: 'Mô tả sản phẩm không được để trống.' }) @MaxLength(10_000) description?: string;
  @OptionalNotNull() @Trim() @IsString() @MaxLength(300) shortDesc?: string;
  @OptionalNotNull() @IsInt() @Min(MIN_MERCHANT_PRICE, { message: MIN_PRICE_MESSAGE }) @Max(MAX_PRICE) basePrice?: number;
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsInt()
  @Min(MIN_MERCHANT_PRICE, { message: MIN_PRICE_MESSAGE })
  @Max(MAX_PRICE)
  salePrice?: number | null;
  @OptionalNotNull() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @MaxLength(IMAGE_MAX, { each: true }) images?: string[];
  @OptionalNotNull() @IsString() @MaxLength(IMAGE_MAX) thumbnail?: string;
  @OptionalNotNull() @IsInt() @Min(0) @Max(MAX_STOCK) stock?: number;
  @OptionalNotNull() @IsBoolean() isActive?: boolean;
  /**
   * Chỉ cho sản phẩm đã gỡ liên kết hoặc chưa được liên kết: chuỗi = đổi sang mã Pancake khác (gửi duyệt lại), null hoặc rỗng =
   * bỏ mã, chuyển hẳn sang gian hàng tự giao.
   */
  @IsOptional() @Trim() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(64) pancakeCode?: string | null;
}

export class AddResellProductDto {
  @IsNotEmpty()
  @IsString()
  @MaxLength(64)
  productId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  collectionId?: string;
}

export class PublishMerchantStoreDto {
  @IsBoolean()
  isPublished!: boolean;
}

export class PauseMerchantOrdersDto {
  @IsBoolean() paused!: boolean;
}

export class UpdateMerchantOrderStatusDto {
  @IsNotEmpty()
  @IsString()
  @IsIn(['CONFIRMED', 'PACKED', 'SHIPPING', 'DELIVERED', 'RETURNED', 'CANCELLED'])
  status!: string;
}

export class ShipMerchantOrderDto {
  @Trim() @IsString() @IsNotEmpty() @MaxLength(60) carrier!: string;
  @Trim() @IsString() @IsNotEmpty() @MaxLength(60) trackingCode!: string;
  @IsOptional()
  @Transform(withHttps)
  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] }, { message: 'Link tra cứu vận đơn không hợp lệ, ví dụ ghn.vn/tra-cuu/GHN123.' })
  @MaxLength(500)
  trackingUrl?: string;
}

export class MerchantOrderReasonDto {
  @Trim() @IsString() @IsNotEmpty({ message: 'Cần nhập lý do để báo khách.' }) @MaxLength(300) reason!: string;
}

// Bug 3: /merchant/orders trước đây chỉ nhận `status` rời, không có page/limit thật.
class MerchantOrderListQuery extends PaginationQuery {
  // SELLER-13: chuỗi lạ đi thẳng vào enum Prisma thành 500.
  @IsOptional()
  @IsIn(Object.values(OrderStatus))
  status?: string;
}

class MerchantFulfilListQuery extends PaginationQuery {
  @IsOptional()
  @IsIn([...MERCHANT_FULFIL_STATUSES])
  status?: string;
}

/** Bốn route chủ gian hàng CUSTOMER còn phiếu đối soát được gọi (xem gian hàng, hàng trả về, nhận hàng trả, bảng kê); mọi route khác vẫn theo vai trò của lớp. */
const payoutOwnerRoute = () => applyDecorators(Roles(...MERCHANT_PORTAL_ROLES, 'CUSTOMER'), UseGuards(MerchantPayoutOwnerGuard));

@Controller('merchant')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...MERCHANT_PORTAL_ROLES)
export class MerchantController {
  constructor(
    private readonly merchant: MerchantService,
    private readonly fulfilment: MerchantFulfilmentService,
    private readonly returns: OrderReturnsService,
  ) {}

  @Get('store')
  @payoutOwnerRoute()
  async getStore(@CurrentUser('sub') userId: string, @CurrentUser('role') role: string) {
    const store = role === 'CUSTOMER' ? await this.merchant.getStoreOfPayoutOwner(userId) : await this.merchant.getOrCreateStore(userId);
    // Cổng dùng để biết gian hàng đã tắt cờ còn phiếu đối soát để xem (không phải thử gọi /merchant/settlement rồi nhận 403).
    return { ...(await this.merchant.presentStore(store)), hasPayouts: await this.fulfilment.storeHasPayouts(store.id) };
  }

  @Put('store')
  async updateStore(@CurrentUser('sub') userId: string, @Body() dto: UpdateMerchantStoreDto) {
    return this.merchant.presentStore(await this.merchant.updateStore(userId, dto));
  }

  @Post('store/publish')
  async publishStore(@CurrentUser('sub') userId: string, @Body() dto: PublishMerchantStoreDto) {
    return this.merchant.presentStore(await this.merchant.publishStore(userId, dto.isPublished));
  }

  @Post('store/pause')
  pauseOrders(@CurrentUser('sub') userId: string, @Body() dto: PauseMerchantOrdersDto) {
    return this.merchant.setOrdersPaused(userId, dto.paused);
  }

  @Get('products')
  listMyProducts(@CurrentUser('sub') userId: string, @Query() query: PaginationQuery) {
    return this.merchant.listMyProducts(userId, query.page, query.limit);
  }

  @Post('products')
  createProduct(@CurrentUser('sub') userId: string, @Body() dto: CreateMerchantProductDto) {
    return this.merchant.createProduct(userId, dto);
  }

  @Patch('products/:id')
  updateProduct(@CurrentUser('sub') userId: string, @Param('id') productId: string, @Body() dto: UpdateMerchantProductDto) {
    return this.merchant.updateProduct(userId, productId, dto);
  }

  @Delete('products/:id')
  stopSellingProduct(@CurrentUser('sub') userId: string, @Param('id') productId: string) {
    return this.merchant.stopSellingProduct(userId, productId);
  }

  @Get('pancake-variations/:code')
  checkPancakeVariation(@CurrentUser('sub') userId: string, @Param('code') code: string) {
    return this.merchant.checkPancakeVariation(userId, code);
  }

  @Post('resell-products')
  addResellProduct(@CurrentUser('sub') userId: string, @Body() dto: AddResellProductDto) {
    return this.merchant.addResellProduct(userId, dto.productId, dto.collectionId);
  }

  @Delete('resell-products/:productId')
  removeResellProduct(@CurrentUser('sub') userId: string, @Param('productId') productId: string) {
    return this.merchant.removeResellProduct(userId, productId);
  }

  @Get('orders')
  listOrders(@CurrentUser('sub') userId: string, @Query() query: MerchantOrderListQuery) {
    return this.merchant.listMerchantOrders(userId, query.status, query.page, query.limit);
  }

  @Put('orders/:id/status')
  updateOrderStatus(
    @CurrentUser('sub') userId: string,
    @Param('id') orderId: string,
    @Body() dto: UpdateMerchantOrderStatusDto,
  ) {
    return this.merchant.updateMerchantOrderStatus(userId, orderId, dto.status);
  }

  // ── Đơn đối tác tự giao (D4) ──

  @Get('fulfil-orders')
  listFulfilOrders(@CurrentUser('sub') userId: string, @Query() query: MerchantFulfilListQuery) {
    return this.fulfilment.listOrders(userId, query.status, query.page, query.limit);
  }

  @Post('fulfil-orders/:id/accept')
  accept(@CurrentUser('sub') userId: string, @Param('id') orderId: string) {
    return this.fulfilment.accept(userId, orderId);
  }

  @Post('fulfil-orders/:id/pack')
  pack(@CurrentUser('sub') userId: string, @Param('id') orderId: string) {
    return this.fulfilment.pack(userId, orderId);
  }

  @Post('fulfil-orders/:id/ship')
  ship(@CurrentUser('sub') userId: string, @Param('id') orderId: string, @Body() dto: ShipMerchantOrderDto) {
    return this.fulfilment.ship(userId, orderId, dto);
  }

  @Post('fulfil-orders/:id/deliver')
  deliver(@CurrentUser('sub') userId: string, @Param('id') orderId: string) {
    return this.fulfilment.deliver(userId, orderId);
  }

  @Post('fulfil-orders/:id/fail')
  fail(@CurrentUser('sub') userId: string, @Param('id') orderId: string, @Body() dto: MerchantOrderReasonDto) {
    return this.fulfilment.fail(userId, orderId, dto.reason);
  }

  @Post('fulfil-orders/:id/cancel')
  cancel(@CurrentUser('sub') userId: string, @Param('id') orderId: string, @Body() dto: MerchantOrderReasonDto) {
    return this.fulfilment.cancel(userId, orderId, dto.reason);
  }

  @Get('settlement')
  @payoutOwnerRoute()
  settlement(@CurrentUser('sub') userId: string) {
    return this.fulfilment.myStatement(userId);
  }

  // Hàng khách trả về gian hàng (đơn tự giao, D3/D4): gian hàng xác nhận đã nhận thì mới cộng lại kho của gian hàng.
  @Get('returns')
  @payoutOwnerRoute()
  listReturns(@CurrentUser('sub') userId: string) {
    return this.returns.listForMerchant(userId);
  }

  @Post('returns/:id/received')
  @payoutOwnerRoute()
  markReturnReceived(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.returns.markReceivedByMerchant(userId, id);
  }
}
