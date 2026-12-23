import { BadRequestException, Body, Controller, Get, HttpCode, Optional, Param, Post } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { IsString, MaxLength } from 'class-validator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Public } from '../../../common/decorators/public.decorator';
import { ZalopayService } from './zalopay.service';
import { BankTransferService } from './bank-transfer.service';
import { ZaloCheckoutService } from './zalo-checkout.service';
import { ZaloCodService } from './zalo-cod.service';
import { MINI_CHECKOUT_METHODS } from '../../orders/zalo-cod-hold';

export class CreatePaymentDto {
  @IsString() @MaxLength(64) orderCode!: string;
}

export class SyncZaloCheckoutDto {
  @IsString() @MaxLength(64) orderCode!: string;
  @IsString() @MaxLength(128) gatewayOrderId!: string;
}

@Controller()
export class PaymentController {
  constructor(
    private readonly zalopay: ZalopayService,
    private readonly bankTransfer: BankTransferService,
    @Optional() private readonly zaloCheckout?: ZaloCheckoutService,
    @Optional() private readonly zaloCod?: ZaloCodService,
  ) {}

  /** Các cách trả Mini App được chào, theo máy chủ: rỗng khi chưa có Private Key (Mini App báo chưa đặt hàng được). Mở thêm BANK, ZALOPAY thì thêm vào đây. */
  @Get('payments/zalo-checkout/config')
  checkoutConfig() {
    const enabled = this.zaloCheckout?.configured ?? false;
    return { enabled, methods: enabled ? [...MINI_CHECKOUT_METHODS] : [] };
  }

  /** Checkout SDK Zalo: máy chủ chọn số tiền và ký mac cho CheckoutSDK.createOrder. */
  @Post('payments/zalo-checkout/session')
  checkoutSession(@CurrentUser('sub') userId: string, @Body() dto: CreatePaymentDto) {
    return this.zaloCheckout!.createSession(userId, dto.orderCode);
  }

  /** Mini App đóng SDK (thành công, thất bại, thoát): máy chủ hỏi Zalo kết quả thật và ghi nhận. */
  @Post('payments/zalo-checkout/sync')
  checkoutSync(@CurrentUser('sub') userId: string, @Body() dto: SyncZaloCheckoutDto) {
    return this.zaloCheckout!.syncFromClient(userId, dto.orderCode, dto.gatewayOrderId);
  }

  /** Mini App vừa có mã đơn bên Zalo (sau createOrder): ghi lên lần thử mở của đơn để đối soát về sau; không đổi trạng thái tiền. */
  @Post('payments/zalo-checkout/bind')
  checkoutBind(@CurrentUser('sub') userId: string, @Body() dto: SyncZaloCheckoutDto) {
    return this.zaloCheckout!.bindFromClient(userId, dto.orderCode, dto.gatewayOrderId);
  }

  /** Callback Checkout SDK (Zalo gọi server-to-server; chữ ký Private Key chặn giả mạo nên bỏ rate limit). Body thường, không DTO: Zalo có thể thêm trường. */
  @Public()
  @SkipThrottle()
  @HttpCode(200)
  @Post('webhooks/zalo-checkout')
  checkoutWebhook(@Body() body: Record<string, unknown>) {
    return this.zaloCheckout!.handleCallback(body ?? {});
  }

  /** Notify của Checkout SDK khi khách chọn COD. Cùng cách chặn giả mạo như callback ở trên (chữ ký Private Key). */
  @Public()
  @SkipThrottle()
  @HttpCode(200)
  @Post('webhooks/zalo-checkout/notify')
  checkoutNotify(@Body() body: Record<string, unknown>) {
    return this.zaloCod!.handleNotify(body ?? {});
  }

  @Post('payments/zalopay/create')
  create(@CurrentUser('sub') userId: string, @Body() dto: CreatePaymentDto) {
    return this.zalopay.createPayment(userId, dto.orderCode);
  }

  /** Thẻ xem trước ở màn thanh toán khi khách chọn Chuyển khoản (cờ checkout.transfer_preview_enabled). Không chứa số tài khoản. */
  @Get('payments/bank-preview')
  bankPreview() {
    return this.bankTransfer.getTransferPreview();
  }

  /** VietQR chuyển khoản cho đơn BANK_TRANSFER (Pancake đối soát → webhook lật PAID). */
  @Get('payments/bank-qr/:code')
  bankQr(@CurrentUser('sub') userId: string, @Param('code') code: string) {
    return this.bankTransfer.getBankQr(code, userId, { friendScope: 'account' });
  }

  /**
   * Webhook ZaloPay (server-to-server). MAC (key2) đã chặn giả mạo → bỏ qua rate limit. Body là object thường (không DTO):
   * ValidationPipe toàn cục chặn trường lạ, mà ZaloPay gửi kèm `type` và có thể thêm trường khác — bị 400 là mất callback.
   */
  @Public()
  @SkipThrottle()
  @HttpCode(200)
  @Post('webhooks/zalopay')
  webhook(@Body() body: Record<string, unknown>) {
    const { data, mac, type } = body ?? {};
    if (typeof data !== 'string' || typeof mac !== 'string') {
      throw new BadRequestException('Callback ZaloPay thiếu data hoặc mac.');
    }
    return this.zalopay.handleCallback(data, mac, type === undefined || type === null ? undefined : Number(type));
  }
}
