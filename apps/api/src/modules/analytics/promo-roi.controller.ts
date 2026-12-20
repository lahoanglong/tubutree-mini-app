import { Controller, Get, Query } from '@nestjs/common';
import type { PromoRoiDTO } from '@tubutree/shared-types';
import { Roles } from '../../common/decorators/roles.decorator';
import { parseMarginPct } from './promo-roi-math';
import { PromoRoiService } from './promo-roi.service';

/** Mã sự kiện là cuid; chuỗi khác coi như không chọn (về sự kiện mặc định) thay vì báo lỗi. */
const EVENT_ID_RE = /^[a-z0-9]{8,40}$/i;

@Roles('ADMIN')
@Controller('admin/analytics')
export class PromoRoiController {
  constructor(private readonly roi: PromoRoiService) {}

  /** Hiệu quả khuyến mãi và vòng quay của một sự kiện (chi phí, doanh thu tăng thêm, tỉ lệ đơn từ ngưỡng): chỉ đọc, API giữ kết quả 60 giây. */
  @Get('promo-roi')
  snapshot(@Query('eventId') eventId?: string, @Query('margin') margin?: string): Promise<PromoRoiDTO> {
    const id = typeof eventId === 'string' && EVENT_ID_RE.test(eventId) ? eventId : undefined;
    return this.roi.getSnapshot(id, parseMarginPct(margin));
  }
}
