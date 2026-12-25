import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import type { RepurchaseCallList, RepurchaseCallPhone } from '@tubutree/shared-types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AllowStaff } from '../../common/staff-permissions';
import { StaffLookupThrottle } from '../../common/throttle/throttle.config';
import { RepurchaseCallService } from './repurchase-call.service';

/** Danh sách khách tới lúc mua lại để nhân viên CSKH gọi tay. Không route nào ở đây gửi tin cho khách. */
@Roles('ADMIN')
@AllowStaff('CSKH')
@Controller('admin/repurchase-calls')
export class RepurchaseCallController {
  constructor(private readonly calls: RepurchaseCallService) {}

  @Get()
  list(): Promise<RepurchaseCallList> {
    return this.calls.list();
  }

  /** POST vì mỗi lần xem số là một dòng nhật ký. Trần riêng để một tài khoản CSKH không quét hết số khách. */
  @StaffLookupThrottle(30)
  @Post(':orderId/phone')
  @HttpCode(200)
  phone(@CurrentUser('sub') actorId: string, @Param('orderId') orderId: string): Promise<RepurchaseCallPhone> {
    return this.calls.revealPhone(actorId, orderId);
  }
}
