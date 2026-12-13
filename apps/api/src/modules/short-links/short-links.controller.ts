import { Body, Controller, Get, Header, HttpCode, HttpException, HttpStatus, Param, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { IsBoolean, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { clientIp, hasValidBypass, throttleIpKey } from '../../common/throttle/throttle.config';
import { SHORT_LINK_MAX_TTL_DAYS, ShortLinksService } from './short-links.service';

/** Header web SSR gửi kèm IP khách thật; chỉ tin khi request mang token bypass hợp lệ (cùng cơ chế `x-throttle-bypass`). */
export const SHORT_LINK_CLIENT_HEADER = 'x-short-link-client';

export class CreateShortLinkDto {
  @IsString() @MaxLength(2048) targetUrl!: string;
  @IsOptional() @IsString() @MaxLength(40) purpose?: string;
  @IsOptional() @IsBoolean() keyed?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(SHORT_LINK_MAX_TTL_DAYS) ttlDays?: number;
}

/**
 * Khoá đếm lượt trượt: IP khách do web SSR chuyển tiếp (khi có token bypass), ngược lại IP kết nối trực tiếp.
 * Không bao giờ tin header này từ request không có token, nếu không kẻ dò mã chỉ việc đổi giá trị header để né trần.
 */
export function shortLinkClientKey(req: Request): string {
  if (hasValidBypass(req)) {
    const h = req.headers?.[SHORT_LINK_CLIENT_HEADER];
    const v = (Array.isArray(h) ? h[0] : h)?.trim();
    if (v && v.length <= 64 && /^[0-9a-fA-F:.]+$/.test(v)) return `fwd:${throttleIpKey(v)}`;
  }
  return `ip:${throttleIpKey(clientIp(req))}`;
}

@Controller()
export class ShortLinksController {
  constructor(private readonly links: ShortLinksService) {}

  /**
   * Web `/t/<mã>` gọi route này kèm token bypass nên bỏ qua throttler `default` và rơi vào `ssr` (một bộ đếm chung cả site). Ghi đè `ssr` theo
   * từng khách (IP web chuyển tiếp): một IP bắn dồn dập không đốt hết trần chung của mọi người. Gọi thẳng (không token) thì `default` 30/phút/IP.
   */
  @Public()
  @Throttle({
    default: { limit: 30, ttl: 60_000 },
    ssr: { limit: 30, ttl: 60_000, getTracker: (req) => `short-link:${shortLinkClientKey(req as unknown as Request)}` },
  })
  @Header('Cache-Control', 'no-store')
  @Get('short-links/resolve/:code')
  async resolve(@Param('code') code: string, @Req() req: Request): Promise<{ url: string }> {
    const r = await this.links.resolve(code, shortLinkClientKey(req));
    if (r.status === 'ok') return { url: r.url };
    if (r.status === 'blocked') throw new HttpException('Thử lại sau', HttpStatus.TOO_MANY_REQUESTS);
    if (r.status === 'gone') throw new HttpException('Link đã hết hạn hoặc bị thu hồi', HttpStatus.GONE);
    throw new HttpException('Không tìm thấy link', HttpStatus.NOT_FOUND);
  }

  @Roles('ADMIN')
  @Header('Cache-Control', 'no-store')
  @Get('admin/short-links')
  async list() {
    return this.links.list();
  }

  @Roles('ADMIN')
  @Post('admin/short-links')
  async create(@Body() dto: CreateShortLinkDto, @CurrentUser('sub') userId: string) {
    return this.links.create({ ...dto, createdById: userId });
  }

  @Roles('ADMIN')
  @HttpCode(200)
  @Post('admin/short-links/:id/revoke')
  async revoke(@Param('id') id: string) {
    const ok = await this.links.revoke(id);
    if (!ok) throw new HttpException('Không tìm thấy link', HttpStatus.NOT_FOUND);
    return { revoked: true };
  }
}
