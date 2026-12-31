import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsString, MaxLength } from 'class-validator';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ORDER_DELETE_MAX } from '../orders/order-delete';
import { AdminOrderDeleteService } from './admin-order-delete.service';

export class DeleteOrdersDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(ORDER_DELETE_MAX)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  ids!: string[];
}

/** Chỉ ADMIN: không có @AllowStaff nên nhân viên mọi nhóm đều bị chặn. */
@ApiTags('admin-orders')
@Roles('ADMIN')
@Controller('admin/order-deletions')
export class AdminOrderDeleteController {
  constructor(private readonly deletion: AdminOrderDeleteService) {}

  @Get()
  overview() {
    return this.deletion.overview();
  }

  @Post()
  remove(@CurrentUser('sub') adminId: string, @Body() dto: DeleteOrdersDto) {
    return this.deletion.remove(adminId, dto.ids);
  }

  @Post(':id/restore')
  restore(@CurrentUser('sub') adminId: string, @Param('id') id: string) {
    return this.deletion.restore(adminId, id);
  }

  @Post(':id/pancake-retry')
  retryPancake(@CurrentUser('sub') adminId: string, @Param('id') id: string) {
    return this.deletion.retryPancake(adminId, id);
  }
}
