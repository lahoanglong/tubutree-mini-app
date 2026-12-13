import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsString, MaxLength } from 'class-validator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { AllowStaff } from '../../../common/staff-permissions';
import { Roles } from '../../../common/decorators/roles.decorator';
import { PackingLookupService } from './packing-lookup.service';
import { PackingPhotosService } from './packing-photos.service';

export class PackingLookupQuery {
  @IsString()
  @MaxLength(512)
  code!: string;
}

export class PackingPhotoSignDto {
  @IsString()
  @MaxLength(512)
  code!: string;
}

export class PackingPhotoAddDto {
  @IsString()
  @MaxLength(512)
  code!: string;

  @IsString()
  @MaxLength(1000)
  url!: string;
}

@Controller('staff/packing')
export class PackingLookupController {
  constructor(
    private readonly packing: PackingLookupService,
    private readonly photos: PackingPhotosService,
  ) {}

  /** KHO và ADMIN. `code` là MÃ TRẦN: máy khách tách mã khỏi nội dung quét bằng extractClaimCode (app-core) trước khi gọi; máy chủ chỉ chuẩn hoá cùng luật normalizeTrackingCode, link/JSON không tra ra. */
  @Roles('ADMIN')
  @AllowStaff('KHO')
  @Get('lookup')
  lookup(@Query() q: PackingLookupQuery) {
    return this.packing.lookup(q.code);
  }

  /** Danh sách ảnh đóng gói của đơn (KHO, ADMIN). Cờ tắt hoặc mã không ra đơn: 404. */
  @Roles('ADMIN')
  @AllowStaff('KHO')
  @Get('photos')
  listPhotos(@Query() q: PackingLookupQuery, @CurrentUser('sub') staffId: string) {
    return this.photos.list(staffId, q.code);
  }

  /** Chữ ký tải một ảnh lên Cloudinary cho đơn này (60 lượt mỗi giờ mỗi người: đủ cho ca đóng gói, không thành kho ảnh miễn phí). `{ enabled: false }` khi thiếu khoá. */
  @Roles('ADMIN')
  @AllowStaff('KHO')
  @Post('photos/upload-signature')
  @Throttle({ default: { ttl: 3_600_000, limit: 60 } })
  signPhoto(@Body() dto: PackingPhotoSignDto, @CurrentUser('sub') staffId: string) {
    return this.photos.sign(staffId, dto.code);
  }

  /** Lưu URL ảnh đã tải lên bằng chữ ký trên. Chỉ nhận ảnh do chính người gọi tải cho chính mã này. */
  @Roles('ADMIN')
  @AllowStaff('KHO')
  @Post('photos')
  @Throttle({ default: { ttl: 3_600_000, limit: 60 } })
  addPhoto(@Body() dto: PackingPhotoAddDto, @CurrentUser('sub') staffId: string) {
    return this.photos.add(staffId, dto.code, dto.url);
  }
}
