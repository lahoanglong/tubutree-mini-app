import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { MERCHANT_PORTAL_ROLES } from '../merchant/merchant-config';
import { AddFlowerProofDto, FlowerProofFeedbackDto } from './flower-proof.dto';
import { FlowerProofService } from './flower-proof.service';

/** Phía gian hàng Hoa: ký, lưu và liệt kê ảnh bó hoa của đơn mình tự giao. */
@Controller('merchant/fulfil-orders')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...MERCHANT_PORTAL_ROLES)
export class MerchantFlowerProofController {
  constructor(private readonly proofs: FlowerProofService) {}

  @Get(':id/flower-proof')
  list(@CurrentUser('sub') userId: string, @Param('id') orderId: string) {
    return this.proofs.listForMerchant(userId, orderId);
  }

  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Post(':id/flower-proof/sign')
  @HttpCode(200)
  sign(@CurrentUser('sub') userId: string, @Param('id') orderId: string) {
    return this.proofs.sign(userId, orderId);
  }

  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Post(':id/flower-proof')
  add(@CurrentUser('sub') userId: string, @Param('id') orderId: string, @Body() dto: AddFlowerProofDto) {
    return this.proofs.add(userId, orderId, dto.url, dto.note);
  }
}

/** Phía khách: xem ảnh ở trang theo dõi đơn và duyệt/góp ý. Chỉ chủ đơn (đăng nhập). */
@Controller('orders')
export class OrderFlowerProofController {
  constructor(private readonly proofs: FlowerProofService) {}

  @Get(':code/flower-proof')
  get(@CurrentUser('sub') userId: string, @Param('code') code: string) {
    return this.proofs.listForCustomer(userId, code);
  }

  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post(':code/flower-proof/feedback')
  @HttpCode(200)
  feedback(@CurrentUser('sub') userId: string, @Param('code') code: string, @Body() dto: FlowerProofFeedbackDto) {
    return this.proofs.decide(userId, code, dto.decision, dto.feedback, dto.proofId);
  }
}
