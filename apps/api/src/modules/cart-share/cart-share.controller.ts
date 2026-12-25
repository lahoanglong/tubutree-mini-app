import { Body, Controller, Get, Header, Headers, HttpCode, HttpStatus, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CART_SHARE_MAX_LINES, CART_SHARE_MAX_QTY } from '@tubutree/shared-types';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { anonymousIpTracker, clientIp, throttleIpKey } from '../../common/throttle/throttle.config';
import { GUEST_DEVICE_RE } from '../checkout/guest/dto/guest-checkout.dto';
import { shortLinkClientKey } from '../short-links/short-links.controller';
import { CartShareService } from './cart-share.service';

export class CartShareLineBody {
  @IsString() @MaxLength(64) @Matches(/^[A-Za-z0-9_-]+$/) variationId!: string;
  @IsInt() @Min(1) @Max(CART_SHARE_MAX_QTY) quantity!: number;
}

export class CreateCartShareBody {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(CART_SHARE_MAX_LINES) @ValidateNested({ each: true }) @Type(() => CartShareLineBody) items!: CartShareLineBody[];
}

@Controller()
export class CartShareController {
  constructor(private readonly shares: CartShareService) {}

  /** Web gửi `x-guest-device`, Mini App gửi sẵn `x-device-id` ở mọi lời gọi. */
  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 10, getTracker: anonymousIpTracker } })
  @Header('Cache-Control', 'no-store')
  @Post('cart-shares')
  @HttpCode(HttpStatus.OK)
  create(
    @Body() dto: CreateCartShareBody,
    @Headers('x-guest-device') guestDevice: string | undefined,
    @Headers('x-device-id') appDevice: string | undefined,
    @Req() req: Request,
  ) {
    const deviceId = guestDevice ?? appDevice;
    if (!deviceId || !GUEST_DEVICE_RE.test(deviceId)) throw new NotFoundException();
    return this.shares.create({ deviceId, ip: throttleIpKey(clientIp(req)) }, dto.items);
  }

  /** Trang `/gio/<mã>` dựng ở máy chủ web nên đếm theo IP khách do web chuyển tiếp, như `short-links/resolve`. */
  @Public()
  @Throttle({
    default: { limit: 30, ttl: 60_000 },
    ssr: { limit: 60, ttl: 60_000, getTracker: (req) => `cart-share:${shortLinkClientKey(req as unknown as Request)}` },
  })
  @Header('Cache-Control', 'no-store')
  @Get('cart-shares/:code')
  async view(@Param('code') code: string, @Req() req: Request) {
    const share = await this.shares.view(code, shortLinkClientKey(req));
    if (!share) throw new NotFoundException('Link giỏ hàng này đã hết hạn hoặc không đúng.');
    return share;
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('cart/shared/:code')
  @HttpCode(HttpStatus.OK)
  add(@CurrentUser('sub') userId: string, @Param('code') code: string, @Req() req: Request) {
    return this.shares.addToCart(userId, code, shortLinkClientKey(req));
  }
}
