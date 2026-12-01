import { Controller, Get, Param, Query } from '@nestjs/common';
import { Public } from '../../common/decorators/public.decorator';
import { PublicCache } from '../../common/decorators/public-cache.decorator';
import { ClipsService } from './clips.service';
import { ClipListQuery } from './dto/clip.dto';

/**
 * Công khai, chỉ đọc: video ngắn đã đăng cho web (/cam-nang/video) và Mini App (/clips). Nháp, chờ duyệt và video hẹn giờ chưa tới không lộ ra ở đây.
 * Cache công khai (CDN 5 phút) cộng ISR của trang web (5 phút): video vừa gỡ hay đổi chữ có thể còn hiện tối đa ~10 phút, không phải 5.
 * Route tĩnh (`home`, `public-ids`) khai trước `:id`.
 */
@Controller('clips')
export class ClipsController {
  constructor(private readonly clips: ClipsService) {}

  @Public()
  @PublicCache('STATIC')
  @Get()
  list(@Query() q: ClipListQuery) {
    return this.clips.listPublic(q);
  }

  /** Dải "Video mẹo" của Trang chủ. */
  @Public()
  @PublicCache('STATIC')
  @Get('home')
  home() {
    return this.clips.homePublic();
  }

  /** Id + ngày sửa của video được lập chỉ mục, cho sitemap. */
  @Public()
  @PublicCache('STATIC')
  @Get('public-ids')
  publicIds() {
    return this.clips.publicIds();
  }

  @Public()
  @PublicCache('STATIC')
  @Get(':id')
  get(@Param('id') id: string) {
    return this.clips.getPublic(id);
  }
}
