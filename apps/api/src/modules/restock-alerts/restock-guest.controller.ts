import { Body, Controller, Delete, Get, Header, Headers, HttpCode, HttpStatus, NotFoundException, Param, Post, Query, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { RESTOCK_GUEST_CONSENT_VERSION } from '@tubutree/shared-types';
import { Transform } from 'class-transformer';
import { Equals, IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AllowStaff } from '../../common/staff-permissions';
import { anonymousIpTracker, clientIp, StaffLookupThrottle, throttleIpKey } from '../../common/throttle/throttle.config';
import { GUEST_DEVICE_RE, GUEST_MOBILE_RE, normalizeLookupPhone } from '../checkout/guest/dto/guest-checkout.dto';
import { RestockGuestService } from './restock-guest.service';

const ID_RE = /^[A-Za-z0-9_-]+$/;

export class RestockGuestDto {
  @IsString() @MaxLength(64) @Matches(ID_RE) variationId!: string;
  @Transform(({ value }: { value: unknown }) => normalizeLookupPhone(value))
  @IsString()
  @Matches(GUEST_MOBILE_RE, { message: 'Số điện thoại chưa đúng (10 số, bắt đầu bằng 03, 05, 07, 08 hoặc 09).' })
  phone!: string;
  @Equals(true, { message: 'Bạn chọn ô đồng ý nhận tin trước khi gửi số nhé.' }) consent!: boolean;
  @IsIn([RESTOCK_GUEST_CONSENT_VERSION], { message: 'Trang đã cũ, bạn tải lại trang rồi gửi lại nhé.' }) consentVersion!: string;
  /** Ô bẫy ẩn khỏi người dùng: có giá trị là máy tự điền. */
  @IsOptional() @IsString() @MaxLength(200) website?: string;
}

export class RestockGuestWaitersQuery {
  @IsString() @MaxLength(64) @Matches(ID_RE) variationId!: string;
  @IsOptional() @IsString() @MaxLength(64) @Matches(ID_RE) cursor?: string;
}

export class RestockGuestRowParams {
  @IsString() @MaxLength(64) @Matches(ID_RE) id!: string;
}

@Controller('restock-alerts')
export class RestockGuestController {
  constructor(private readonly guest: RestockGuestService) {}

  /** Khách chưa đăng nhập để lại số ở món hết hàng. Số nằm trong thân yêu cầu, không bao giờ trên URL. */
  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 6, getTracker: anonymousIpTracker } })
  @Header('Cache-Control', 'no-store')
  @Post('guest')
  @HttpCode(HttpStatus.OK)
  register(@Body() dto: RestockGuestDto, @Headers('x-guest-device') device: string | undefined, @Req() req: Request) {
    if (!device || !GUEST_DEVICE_RE.test(device)) throw new NotFoundException();
    return this.guest.register({ deviceId: device, ip: throttleIpKey(clientIp(req)) }, dto);
  }
}

/**
 * Kho (ở Kế hoạch nhập hàng) hoặc CSKH (ở mục Hôm nay) gọi hay nhắn tay cho khách để lại số. Danh sách chỉ có số đã che; số đầy đủ chỉ ra ở đường
 * `phone`, từng dòng một. Hệ thống không gửi tin nào từ đây. Phần còn lại của Kế hoạch nhập hàng (RestockPlannerController) không mở cho CSKH.
 */
@Roles('ADMIN')
@Controller('admin/restock-planner')
export class RestockGuestWaitersController {
  constructor(private readonly guest: RestockGuestService) {}

  @AllowStaff('CSKH', 'KHO')
  @Header('Cache-Control', 'private, no-store')
  @Get('guest-waiters')
  waiters(@Query() q: RestockGuestWaitersQuery) {
    return this.guest.waiters(q.variationId, q.cursor);
  }

  /** Hàng đã về mà còn khách chưa được báo; chỉ có số đếm. */
  @AllowStaff('CSKH', 'KHO')
  @Header('Cache-Control', 'private, no-store')
  @Get('guest-ready')
  ready() {
    return this.guest.ready();
  }

  /** "Xem số": POST vì mỗi lần gọi ghi một dòng nhật ký. Cùng trần 30 lượt mỗi phút với trang chi tiết khách. */
  @StaffLookupThrottle(30)
  @AllowStaff('CSKH', 'KHO')
  @Header('Cache-Control', 'private, no-store')
  @Post('guest-waiters/:id/phone')
  @HttpCode(HttpStatus.OK)
  phone(@CurrentUser('sub') actorId: string, @Param() p: RestockGuestRowParams) {
    return this.guest.revealPhone(actorId, p.id);
  }

  @AllowStaff('CSKH', 'KHO')
  @Header('Cache-Control', 'private, no-store')
  @Post('guest-waiters/:id/contacted')
  @HttpCode(HttpStatus.OK)
  contacted(@CurrentUser('sub') actorId: string, @Param() p: RestockGuestRowParams) {
    return this.guest.markContacted(actorId, p.id);
  }

  @AllowStaff('CSKH', 'KHO')
  @Header('Cache-Control', 'private, no-store')
  @Delete('guest-waiters/:id/contacted')
  undoContacted(@CurrentUser('sub') actorId: string, @Param() p: RestockGuestRowParams) {
    return this.guest.undoContacted(actorId, p.id);
  }
}
