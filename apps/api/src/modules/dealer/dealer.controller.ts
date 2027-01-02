import { Body, Controller, Delete, Get, Headers, Param, Post } from '@nestjs/common';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { DealerService } from './dealer.service';
import { ApplyDealerDto, DEALER_ID_MAX, DEALER_ORDER_LINE_MAX_QTY, DealerOrderDto } from './dto/dealer.dto';
import { Trim } from '../../common/decorators/trim.decorator';
import { assertWebOrderPath } from '../orders/zalo-cod-hold';

export class CreditPaymentDto {
  @IsInt() @Min(1) amount!: number;
  @IsOptional() @Trim() @IsString() @MaxLength(500) note?: string;
}

export class ClaimRewardDto {
  /** Kỳ muốn nhận thưởng: 'Q3/2026' (thưởng quý) | '2026' (thưởng năm). Bỏ trống = kỳ hiện tại. */
  @IsOptional() @IsString() @Matches(/^(Q[1-4]\/\d{4}|\d{4})$/, { message: 'Kỳ thưởng không hợp lệ.' })
  periodKey?: string;
  @IsOptional() @Trim() @IsString() @MaxLength(500) note?: string;
}

export class TemplateItemDto {
  @IsString() @MaxLength(DEALER_ID_MAX) variationId!: string;
  @IsInt() @Min(1) @Max(DEALER_ORDER_LINE_MAX_QTY) quantity!: number;
}
/** Đặt lại đơn tháng trước: `quote` là dấu của bản xem trước (GET reorder-last-month) mà đại lý vừa thấy. */
export class LastMonthReorderDto {
  @IsString() @Matches(/^[0-9a-f]{32}$/, { message: 'Bản xem trước không hợp lệ, bạn tải lại trang nhé.' }) quote!: string;
}

export class SaveTemplateDto {
  @Trim() @IsString() @MaxLength(120) name!: string;
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => TemplateItemDto)
  items!: TemplateItemDto[];
}

@Controller('dealer')
export class DealerController {
  constructor(private readonly dealer: DealerService) {}

  @Post('apply')
  apply(@CurrentUser('sub') userId: string, @Body() dto: ApplyDealerDto) {
    return this.dealer.apply(userId, dto);
  }

  @Get('me')
  me(@CurrentUser('sub') userId: string) {
    return this.dealer.getMe(userId);
  }

  @Get('pricelist')
  pricelist(@CurrentUser('sub') userId: string) {
    return this.dealer.pricelist(userId);
  }

  @Post('orders')
  placeOrder(
    @CurrentUser('sub') userId: string,
    @Body() dto: DealerOrderDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    assertWebOrderPath();
    return this.dealer.placeOrder(userId, dto, idempotencyKey);
  }

  @Get('orders')
  orders(@CurrentUser('sub') userId: string) {
    return this.dealer.listOrders(userId);
  }

  // Gộp đơn sỉ đã nhận của tháng trước theo bảng giá hôm nay, kèm kiểm trước hạn mức công nợ còn lại. Chỉ xem, không ghi gì.
  @Get('reorder-last-month')
  lastMonthReorder(@CurrentUser('sub') userId: string) {
    return this.dealer.lastMonthReorder(userId);
  }

  @Post('reorder-last-month')
  placeLastMonthReorder(
    @CurrentUser('sub') userId: string,
    @Body() dto: LastMonthReorderDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    assertWebOrderPath();
    return this.dealer.placeLastMonthReorder(userId, dto.quote, idempotencyKey);
  }

  @Get('credit-ledger')
  ledger(@CurrentUser('sub') userId: string) {
    return this.dealer.creditLedger(userId);
  }

  // A5-09: đại lý tự bấm "Báo đã CK" KHÔNG còn tự trừ nợ (xem DealerService.reportCreditPayment) —
  // chỉ tạo thông báo cho admin; sổ công nợ chỉ giảm qua admin xác nhận (DealerService.
  // adminRecordCreditPayment, DealerCreditAdminController).
  @Post('credit-payment')
  payment(@CurrentUser('sub') userId: string, @Body() dto: CreditPaymentDto) {
    return this.dealer.reportCreditPayment(userId, dto.amount, dto.note);
  }

  // Doanh số tháng này so với mốc doanh số tháng của bậc chiết khấu kế tiếp.
  @Get('tier-progress')
  tierProgress(@CurrentUser('sub') userId: string) {
    return this.dealer.tierProgress(userId);
  }

  @Get('quarterly-report')
  quarterlyReport(@CurrentUser('sub') userId: string) {
    return this.dealer.quarterlyReport(userId);
  }

  // Tiến trình đạt mốc phần thưởng đại lý (tour/quà — hiển thị điều kiện + tiến trình).
  @Get('rewards')
  rewards(@CurrentUser('sub') userId: string) {
    return this.dealer.rewardsProgress(userId);
  }

  // Gửi yêu cầu nhận thưởng mốc (lưu DealerRewardClaim, idempotent theo đại lý + kỳ + phần thưởng).
  @Post('rewards/:id/claim')
  claimReward(
    @CurrentUser('sub') userId: string,
    @Param('id') rewardId: string,
    @Body() dto: ClaimRewardDto,
  ) {
    return this.dealer.claimReward(userId, rewardId, { periodKey: dto.periodKey, note: dto.note });
  }

  @Get('templates')
  templates(@CurrentUser('sub') userId: string) {
    return this.dealer.listTemplates(userId);
  }

  @Post('templates')
  saveTemplate(@CurrentUser('sub') userId: string, @Body() dto: SaveTemplateDto) {
    return this.dealer.saveTemplate(userId, dto.name, dto.items);
  }

  @Delete('templates/:id')
  deleteTemplate(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.dealer.deleteTemplate(userId, id);
  }
}
