import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { parseIdempotencyKey } from '../checkout/idempotency-key';
import { OrderCsatDto, OrderListQuery, RepurchaseDto } from './dto/orders.dto';
import { CancelOrderDto, ChooseRefundDestinationDto, ReturnEstimateDto, ReturnRequestDto } from './dto/return-request.dto';
import { OrdersService } from './orders.service';
import { loadHomeTodo } from './home-todo';
import { OrderCountsService } from './order-counts.service';
import { OrderReturnsService } from './order-returns.service';
import { CustomerRefundsService } from './customer-refunds.service';
import { OrderCodSwitchService } from './order-cod-switch.service';
import { OrderCustomerEditService } from './order-customer-edit.service';
import { EditOrderDeliveryDto } from './dto/order-edit.dto';
import { assertWebOrderPath } from './zalo-cod-hold';

export class MyRefundsQuery {
  @IsOptional() @IsString() @MaxLength(64) orderId?: string;
}

@Controller('orders')
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly returns: OrderReturnsService,
    private readonly refunds: CustomerRefundsService,
    private readonly counts: OrderCountsService,
    private readonly codSwitch: OrderCodSwitchService,
    private readonly customerEdit: OrderCustomerEditService,
  ) {}

  @Get()
  list(@CurrentUser('sub') userId: string, @Query() query: OrderListQuery) {
    return this.orders.list(userId, { status: query.status, group: query.group, q: query.q, cursor: query.cursor }, query.page, query.limit);
  }

  // PHẢI đứng TRƯỚC @Get(':code'): Express khớp route theo thứ tự khai báo — đặt sau thì
  // "active-count" bị coi là mã đơn → 404 "Không tìm thấy đơn hàng", badge tab im lặng về 0.
  @Get('active-count')
  activeCount(@CurrentUser('sub') userId: string) {
    return this.orders.activeCount(userId);
  }

  /** Dải "Việc cần làm" ở Trang chủ: ba lời GET /orders (chờ thanh toán, đang giao, đang xử lý) gộp một. Cũng PHẢI đứng trước @Get(':code'). */
  @Get('home-todo')
  homeTodo(@CurrentUser('sub') userId: string) {
    return loadHomeTodo((u, f, p, l) => this.orders.list(u, f, p, l), userId);
  }

  /** Số đơn theo từng tab trang Cá nhân/Đơn hàng. Cũng PHẢI đứng trước @Get(':code'), nếu không "status-counts" bị hiểu là mã đơn. */
  @Get('status-counts')
  statusCounts(@CurrentUser('sub') userId: string) {
    return this.counts.statusCounts(userId);
  }

  @Get(':code')
  detail(@CurrentUser('sub') userId: string, @Param('code') code: string) {
    return this.orders.detailView(userId, code);
  }

  /** Bật tin hành trình qua Zalo cho đơn đang đi, từ chi tiết đơn (chủ đơn, idempotent). Cờ MSS tắt hoặc đơn của người khác: 404. */
  @Post(':code/order-zalo-consent')
  @HttpCode(200)
  enableOrderZalo(@CurrentUser('sub') userId: string, @Param('code') code: string) {
    return this.orders.enableOrderZalo(userId, code);
  }

  /** Thẻ "Đơn này thế nào?" ở chi tiết đơn đã giao: ghi 👍/👎 một lần mỗi đơn (gửi lại giữ lần đầu, `recorded: false`). */
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post(':code/csat')
  @HttpCode(200)
  csat(@CurrentUser('sub') userId: string, @Param('code') code: string, @Body() dto: OrderCsatDto) {
    return this.orders.submitCsat(userId, code, dto);
  }

  /** Body tuỳ chọn: nơi nhận tiền hoàn của đơn trả trước đã thanh toán (D2). Không gửi = Ví Tubu. */
  @Post(':code/cancel')
  cancel(@CurrentUser('sub') userId: string, @Param('code') code: string, @Body() dto: CancelOrderDto) {
    return this.orders.cancel(userId, code, dto ?? {});
  }

  /** Đổi đơn chuyển khoản chưa trả sang trả tiền khi nhận (COD). Không đổi được (đã trả, đã huỷ, đã đổi, quá trần…): 409 COD_SWITCH_REFUSED. */
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post(':code/switch-to-cod')
  @HttpCode(200)
  switchToCod(@CurrentUser('sub') userId: string, @Param('code') code: string) {
    assertWebOrderPath();
    return this.codSwitch.switchForOwner(userId, code);
  }

  /**
   * Chủ đơn tự sửa người nhận, SĐT, phường/xã, số nhà (cùng tỉnh) và ghi chú trước khi đóng gói (cờ `orders.customer_self_edit_enabled`). Không sửa
   * được: 409 ORDER_EDIT_REFUSED (khác tỉnh: 400). Đơn của người khác: 404.
   */
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Patch(':code/delivery')
  editDelivery(@CurrentUser('sub') userId: string, @Param('code') code: string, @Body() dto: EditOrderDeliveryDto) {
    return this.customerEdit.editForOwner(userId, code, { address: dto?.address, note: dto?.note });
  }

  @Post(':code/repurchase')
  repurchase(
    @CurrentUser('sub') userId: string,
    @Param('code') code: string,
    @Body() dto: RepurchaseDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const key = parseIdempotencyKey(idempotencyKey);
    return this.orders.repurchase(userId, code, { items: dto?.items, addSource: dto?.addSource, idempotencyKey: key });
  }

  @Post(':code/return-request')
  requestReturn(
    @CurrentUser('sub') userId: string,
    @Param('code') code: string,
    @Body() dto: ReturnRequestDto,
  ) {
    return this.returns.request(userId, code, dto);
  }

  /** Số tiền dự kiến hoàn cho các dòng khách đang chọn trong form đổi/trả (không ghi gì). */
  @Post(':code/return-estimate')
  estimateReturn(
    @CurrentUser('sub') userId: string,
    @Param('code') code: string,
    @Body() dto: ReturnEstimateDto,
  ) {
    return this.returns.estimate(userId, code, dto);
  }

  @Get('me/returns')
  myReturns(@CurrentUser('sub') userId: string) {
    return this.returns.listMine(userId);
  }

  /** Các khoản hoàn tiền của khách (chuyển khoản chờ xử lý, tiền về muộn) — hiện ở chi tiết đơn. */
  @Get('me/refunds')
  myRefunds(@CurrentUser('sub') userId: string, @Query() q: MyRefundsQuery) {
    return this.refunds.listMine(userId, q.orderId);
  }

  /** Tài khoản ngân hàng khách dùng gần nhất — điền sẵn ô "Tài khoản ngân hàng" khi chọn nơi nhận hoàn tiền. */
  @Get('me/refund-bank')
  myRefundBank(@CurrentUser('sub') userId: string) {
    return this.refunds.lastBankDetails(userId).then((bank) => ({ bank }));
  }

  @Post('me/refunds/:id/destination')
  chooseRefundDestination(
    @CurrentUser('sub') userId: string,
    @Param('id') id: string,
    @Body() dto: ChooseRefundDestinationDto,
  ) {
    return this.refunds.chooseDestination(userId, id, dto);
  }
}
