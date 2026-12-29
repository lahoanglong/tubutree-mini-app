import { Controller, Get, Param } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { AllowStaff } from '../../common/staff-permissions';
import { OrderZaloMessagesService } from './order-zalo-messages.service';

/** Controller riêng để không phình AdminController; cùng nhóm quyền với lịch sử trạng thái đơn. */
@ApiTags('admin-orders')
@Roles('ADMIN')
@Controller('admin/orders')
export class OrderZaloMessagesController {
  constructor(private readonly messages: OrderZaloMessagesService) {}

  @AllowStaff('CSKH', 'KHO', 'KE_TOAN')
  @Get(':id/zalo-messages')
  list(@Param('id') id: string) {
    return this.messages.list(id);
  }
}
