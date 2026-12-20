import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  NotFoundException,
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
import { EventWheelShareService } from './event-wheel-share';
import { EventWheelService } from './event-wheel.service';

@Controller('event-wheel')
export class EventWheelController {
  constructor(
    private readonly wheel: EventWheelService,
    private readonly gifts: EventWheelGiftService,
    private readonly share: EventWheelShareService,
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

  /** Thẻ chia sẻ một lượt trúng (Open Graph của trang sự kiện trên web): tên quà + ảnh, không có gì của khách. 404 = thẻ chung. */
  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 60 } })
  @Header('Cache-Control', 'public, max-age=300')
  @Get('events/:slug/share/:spinId')
  async shareCard(@Param('slug') slug: string, @Param('spinId') spinId: string) {
    const card = await this.share.card(slug, spinId);
    if (!card) throw new NotFoundException();
    return card;
  }

  /** Quà 0đ đang trong giỏ và ba món gợi ý mua thêm; `gift: null` khi không có hoặc cờ tắt. */
  @Header('Cache-Control', 'no-store')
  @Get('cart-gift')
  async cartGift(@CurrentUser('sub') userId: string) {
    const gift = await this.gifts.pending(userId);
    if (!gift) return { gift: null, suggestions: [] };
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
