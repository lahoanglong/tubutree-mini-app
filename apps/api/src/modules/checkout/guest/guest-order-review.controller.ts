import { Body, Controller, Header, Headers, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../../common/decorators/public.decorator';
import { anonymousIpTracker } from '../../../common/throttle/throttle.config';
import { GuestOrderReviewDto } from './dto/guest-order-review.dto';
import { codeOf } from './guest-checkout.controller';
import { GuestOrderReviewService } from './guest-order-review.service';

@Controller('checkout/guest')
export class GuestOrderReviewController {
  constructor(private readonly reviews: GuestOrderReviewService) {}

  /** Đánh giá một món của đơn đã giao. Mỗi món một đánh giá: gửi lại thì trả đánh giá đã có (`already: true`), không sửa. */
  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 10, getTracker: anonymousIpTracker } })
  @Header('Cache-Control', 'no-store')
  @Post('orders/:code/reviews')
  @HttpCode(HttpStatus.OK)
  create(@Param('code') code: string, @Headers('x-order-key') key: string | undefined, @Body() dto: GuestOrderReviewDto) {
    return this.reviews.create(codeOf(code), key, dto);
  }
}
