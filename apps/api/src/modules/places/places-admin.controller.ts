import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AllowStaff } from '../../common/staff-permissions';
import { CheckPlaceDto, CreatePlaceDto, PlaceListQuery, UpdatePlaceDto } from './dto/place.dto';
import { PlacesService } from './places.service';

/**
 * Địa điểm biên tập (/admin/cam-nang, bảng Địa điểm). Cờ `articles.places_enabled` tắt thì mọi route trả 404. STAFF MARKETING chỉ xem (để chép thẻ vào bài);
 * ghi là việc của ADMIN vì chữ hiện công khai ngay, không qua bước duyệt như bài.
 */
@Roles('ADMIN')
@AllowStaff('MARKETING')
@Controller('admin/places')
export class PlacesAdminController {
  constructor(private readonly places: PlacesService) {}

  @Get()
  list(@Query() q: PlaceListQuery) {
    return this.places.adminList(q);
  }

  /** `@AllowStaff()` rỗng ở handler ghi đè nhóm MARKETING của lớp: chỉ ADMIN vào được. */
  @AllowStaff()
  @Post()
  create(@Body() dto: CreatePlaceDto, @CurrentUser('sub') adminId: string) {
    return this.places.create(dto, adminId);
  }

  @AllowStaff()
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdatePlaceDto, @CurrentUser('sub') adminId: string) {
    return this.places.update(id, dto, adminId);
  }

  @AllowStaff()
  @Post(':id/check')
  check(@Param('id') id: string, @Body() dto: CheckPlaceDto, @CurrentUser('sub') adminId: string) {
    return this.places.check(id, dto.days, adminId);
  }

  @AllowStaff()
  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser('sub') adminId: string) {
    return this.places.remove(id, adminId);
  }

  @AllowStaff()
  @Post(':id/restore')
  restore(@Param('id') id: string, @CurrentUser('sub') adminId: string) {
    return this.places.restore(id, adminId);
  }
}
