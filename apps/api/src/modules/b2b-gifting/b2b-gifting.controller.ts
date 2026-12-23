import { Body, Controller, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '@tubutree/shared-types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { OptionalJwtAuthGuard } from '../../common/guards/optional-jwt-auth.guard';
import { anonymousIpTracker } from '../../common/throttle/throttle.config';
import { B2bGiftingOpenGuard } from './b2b-gifting-open.guard';
import { CreateB2bInquiryDto, ListB2bInquiriesQuery, UpdateB2bInquiryDto } from './b2b-gifting.dto';
import { B2bGiftingService } from './b2b-gifting.service';

/** Trang Quà tặng doanh nghiệp: khách chưa đăng nhập vẫn gửi được; đăng nhập thì gắn tài khoản để nhân viên tra lịch sử mua. */
@Controller('b2b-gifting')
export class B2bGiftingController {
  constructor(private readonly gifting: B2bGiftingService) {}

  @Public()
  @UseGuards(B2bGiftingOpenGuard, OptionalJwtAuthGuard)
  @Throttle({ default: { ttl: 60_000, limit: 5, getTracker: anonymousIpTracker } })
  @Post('inquiries')
  @HttpCode(HttpStatus.OK)
  submit(@CurrentUser() user: JwtPayload | undefined, @Body() dto: CreateB2bInquiryDto) {
    return this.gifting.submit(dto, user?.sub ?? null);
  }
}

/** Danh sách có SĐT và tên công ty: chỉ ADMIN. */
@Roles('ADMIN')
@Controller('admin/b2b-inquiries')
export class B2bGiftingAdminController {
  constructor(private readonly gifting: B2bGiftingService) {}

  @Get()
  list(@Query() q: ListB2bInquiriesQuery) {
    return this.gifting.listForAdmin(q.status, q.page, q.limit);
  }

  @Patch(':id')
  update(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Body() dto: UpdateB2bInquiryDto) {
    return this.gifting.setStatus(adminId, id, dto.status);
  }
}
