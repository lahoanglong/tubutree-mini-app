import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { CustomerRetentionDto } from '@tubutree/shared-types';
import { Roles } from '../../common/decorators/roles.decorator';
import { parseRetentionDays } from './customer-retention';
import { CustomerRetentionService } from './customer-retention.service';

/** Chỉ ADMIN: số liệu mã giảm và hành vi mua của toàn hệ thống. */
@ApiTags('admin-customer-retention')
@Roles('ADMIN')
@Controller('admin/customer-retention')
export class CustomerRetentionController {
  constructor(private readonly retention: CustomerRetentionService) {}

  @Get()
  overview(@Query('days') days?: string): Promise<CustomerRetentionDto> {
    const parsed = parseRetentionDays(days);
    if (parsed === null) throw new BadRequestException('days chỉ nhận 7, 30 hoặc 90');
    return this.retention.overview(parsed);
  }
}
