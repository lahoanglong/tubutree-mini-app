import { Controller, Get, Query } from '@nestjs/common';
import { IsString, MaxLength } from 'class-validator';
import { AllowStaff } from '../../../common/staff-permissions';
import { Roles } from '../../../common/decorators/roles.decorator';
import { PackingLookupService } from './packing-lookup.service';

export class PackingLookupQuery {
  @IsString()
  @MaxLength(512)
  code!: string;
}

@Controller('staff/packing')
export class PackingLookupController {
  constructor(private readonly packing: PackingLookupService) {}

  /** KHO và ADMIN. `code` là nội dung quét thô (mã trần, link, JSON): máy chủ chuẩn hoá cùng luật normalizeTrackingCode. */
  @Roles('ADMIN')
  @AllowStaff('KHO')
  @Get('lookup')
  lookup(@Query() q: PackingLookupQuery) {
    return this.packing.lookup(q.code);
  }
}
