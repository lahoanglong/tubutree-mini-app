import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { AllowStaff } from '../../../common/staff-permissions';
import { Roles } from '../../../common/decorators/roles.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { HidePackingPhotoDto, ListPackingPhotosQuery, PresignPackingPhotoDto } from './packing-photos.dto';
import { PackingPhotosService } from './packing-photos.service';

@Controller('staff/packing/photos')
export class PackingPhotosController {
  constructor(private readonly photos: PackingPhotosService) {}

  /** Xin URL tải ảnh lên (≤ 300 giây). Ảnh thứ 7 của một đơn bị 400. KHO và ADMIN. */
  @Roles('ADMIN')
  @AllowStaff('KHO')
  @Post()
  presign(@CurrentUser('sub') sub: string, @CurrentUser('role') role: string, @Body() dto: PresignPackingPhotoDto) {
    return this.photos.presign({ sub, role }, dto.code, dto.contentType, dto.bytes);
  }

  @Roles('ADMIN')
  @AllowStaff('KHO')
  @Post(':id/confirm')
  @HttpCode(200)
  confirm(@CurrentUser('sub') sub: string, @CurrentUser('role') role: string, @Param('id') id: string) {
    return this.photos.confirm({ sub, role }, id);
  }

  /** Ảnh của một đơn kèm URL xem ký sẵn (≤ 300 giây). Nhân viên không thấy ảnh đã ẩn; ADMIN thấy kèm cờ `hidden`. */
  @Roles('ADMIN')
  @AllowStaff('KHO')
  @Get()
  list(@CurrentUser('sub') sub: string, @CurrentUser('role') role: string, @Query() q: ListPackingPhotosQuery) {
    return this.photos.list({ sub, role }, q.code);
  }

  /** Ẩn/hiện lại ảnh: CHỈ ADMIN (không @AllowStaff). */
  @Roles('ADMIN')
  @Post(':id/hide')
  @HttpCode(200)
  hide(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Body() dto: HidePackingPhotoDto) {
    return this.photos.setHidden(adminId, id, true, dto.reason);
  }

  @Roles('ADMIN')
  @Post(':id/unhide')
  @HttpCode(200)
  unhide(@CurrentUser('sub') adminId: string, @Param('id') id: string) {
    return this.photos.setHidden(adminId, id, false);
  }
}
