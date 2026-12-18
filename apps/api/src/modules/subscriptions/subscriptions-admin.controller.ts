import { Controller, Get, Header } from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator';
import { SubscriptionMrrService } from './subscription-mrr.service';

/** Số liệu Đặt định kỳ cho tab Gói định kỳ của admin. Chỉ ADMIN (doanh thu). */
@Roles('ADMIN')
@Controller('admin/subscriptions')
export class SubscriptionsAdminController {
  constructor(private readonly mrr: SubscriptionMrrService) {}

  /** MRR theo nhóm Refill / Thực phẩm / Hoa: gói đang chạy, tạm dừng, mới và huỷ 30 ngày. */
  @Get('mrr')
  @Header('Cache-Control', 'private, no-store')
  report() {
    return this.mrr.report();
  }
}
