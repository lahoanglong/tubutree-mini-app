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

  /** KHO và ADMIN. `code` là MÃ TRẦN: máy khách tách mã khỏi nội dung quét bằng extractClaimCode (app-core) trước khi gọi; máy chủ chỉ chuẩn hoá cùng luật normalizeTrackingCode, link/JSON không tra ra. */
  @Roles('ADMIN')
  @AllowStaff('KHO')
  @Get('lookup')
  lookup(@Query() q: PackingLookupQuery) {
    return this.packing.lookup(q.code);
  }
}
