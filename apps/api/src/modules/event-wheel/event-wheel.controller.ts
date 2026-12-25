import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { OptionalJwtAuthGuard } from '../../common/guards/optional-jwt-auth.guard';
import { EventGiftCartDto, EventSlugDto, SpinDto } from './dto/event-wheel.dto';
import { EventWheelGiftService, publicEventGift } from './event-wheel-gift';
import { EventWheelService } from './event-wheel.service';

@Controller('event-wheel')
export class EventWheelController {
  constructor(
    private readonly wheel: EventWheelService,
    private readonly gifts: EventWheelGiftService,
  ) {}

  @Public()
  @Get('active')
  active() {
    return this.wheel.active();
  }

  @Public()
  @UseGuards(OptionalJwtAuthGuard)
  @Header('Cache-Control', 'no-store')
  @Get('events/:slug')
  view(@Param('slug') slug: string, @CurrentUser('sub') userId?: string) {
    return this.wheel.view(slug, userId ?? null);
  }

  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @HttpCode(200)
  @Post('events/:slug/enter')
  enter(@Param('slug') slug: string, @CurrentUser('sub') userId: string) {
    return this.wheel.enter(slug, userId);
  }

  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @HttpCode(200)
  @Post('events/:slug/spin')
  spin(@Param('slug') slug: string, @CurrentUser('sub') userId: string, @Body() dto: SpinDto) {
    return this.wheel.spin(slug, userId, dto.key, dto);
  }

  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @HttpCode(200)
  @Post('events/:slug/chests/:at')
  chest(
    @Param('slug') slug: string,
    @Param('at', ParseIntPipe) at: number,
    @CurrentUser('sub') userId: string,
  ) {
    return this.wheel.openChest(slug, at, userId);
  }

  @Throttle({ default: { ttl: 60_000, limit: 40 } })
  @HttpCode(200)
  @Post('missions/:code/start')
  startMission(
    @Param('code') code: string,
    @CurrentUser('sub') userId: string,
    @Body() dto: EventSlugDto,
  ) {
    return this.wheel.startMission(dto.slug, code, userId);
  }

  @Throttle({ default: { ttl: 60_000, limit: 40 } })
  @HttpCode(200)
  @Post('missions/:code/claim')
  claimMission(
    @Param('code') code: string,
    @CurrentUser('sub') userId: string,
    @Body() dto: EventSlugDto,
  ) {
    return this.wheel.claimMission(dto.slug, code, userId);
  }

  /** Túi quà khi vòng quay đã đóng: quà còn hạn của chính khách. */
  @Header('Cache-Control', 'no-store')
  @Get('gifts')
  myGifts(@CurrentUser('sub') userId: string) {
    return this.wheel.myGifts(userId);
  }

  /** Quà 0đ đang trong giỏ và ba món gợi ý mua thêm; `gift: null` khi không có. Quà tạm hết hàng thì `gift` vẫn null (app cũ như trước) và có `outOfStock`. */
  @Header('Cache-Control', 'no-store')
  @Get('cart-gift')
  async cartGift(@CurrentUser('sub') userId: string) {
    const { gift, outOfStock } = await this.gifts.inCart(userId);
    if (!gift) return { gift: null, suggestions: [], ...(outOfStock ? { outOfStock } : {}) };
    return { gift: publicEventGift(gift), suggestions: await this.gifts.suggestions() };
  }

  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @HttpCode(200)
  @Post('gifts/:id/cart')
  setInCart(
    @Param('id') id: string,
    @CurrentUser('sub') userId: string,
    @Body() dto: EventGiftCartDto,
  ) {
    return this.wheel.setInCart(userId, id, dto.on, dto);
  }
}
