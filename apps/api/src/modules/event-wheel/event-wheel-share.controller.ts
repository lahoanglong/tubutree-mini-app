import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { PublicCache } from '../../common/decorators/public-cache.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { EventWheelShareService } from './event-wheel-share';

@Controller('event-wheel')
export class EventWheelShareController {
  constructor(private readonly share: EventWheelShareService) {}

  /**
   * Thẻ chia sẻ một lượt trúng (Open Graph của trang sự kiện trên web): tên quà + ảnh, không có gì của khách. 404 = thẻ chung.
   * Cache chỉ gắn cho 200 và ngắn (bật/tắt cờ có hiệu lực trong 1 phút).
   */
  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 60 } })
  @PublicCache('USER_CONTENT')
  @Get('events/:slug/share/:spinId')
  async card(@Param('slug') slug: string, @Param('spinId') spinId: string) {
    const card = await this.share.card(slug, spinId);
    if (!card) throw new NotFoundException();
    return card;
  }
}
