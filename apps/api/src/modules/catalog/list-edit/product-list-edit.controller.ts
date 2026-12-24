import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsIn, IsString, MaxLength } from 'class-validator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import { LIST_EDIT_KINDS, LIST_EDIT_TEXT_MAX, type ListEditKind } from './product-list-edit';
import { ProductListEditService } from './product-list-edit.service';

export class ProductListEditDto {
  @IsIn(LIST_EDIT_KINDS, { message: 'Chỉ sửa được thẻ dịp, ẩn/hiện, danh mục và mô tả. Giá và tồn kho sửa bên Pancake.' })
  kind!: ListEditKind;

  /** Nguyên văn chữ đã dán; máy chủ tự tách dòng để xem trước và áp dụng hiểu giống nhau. */
  @IsString()
  @MaxLength(LIST_EDIT_TEXT_MAX, { message: 'Danh sách quá dài. Chia làm nhiều lượt.' })
  text!: string;
}

export class ProductListEditApplyDto extends ProductListEditDto {
  /** Chữ ký của lần xem trước; khác thì 409. */
  @IsString() @MaxLength(64) planHash!: string;
}

/** Dán danh sách sửa món (xem ProductListEditService). Chỉ ADMIN. */
@ApiTags('admin-catalog')
@Roles('ADMIN')
@Controller('admin/product-list-edits')
export class ProductListEditController {
  constructor(private readonly svc: ProductListEditService) {}

  @Post('preview')
  @HttpCode(200)
  preview(@Body() dto: ProductListEditDto) {
    return this.svc.preview(dto.kind, dto.text);
  }

  @Post('apply')
  @HttpCode(200)
  apply(@CurrentUser('sub') adminId: string, @Body() dto: ProductListEditApplyDto) {
    return this.svc.apply(adminId, dto.kind, dto.text, dto.planHash);
  }

  @Get()
  runs() {
    return this.svc.runs();
  }

  @Get(':id/lines')
  lines(@Param('id') id: string) {
    return this.svc.runLines(id);
  }

  @Post(':id/undo')
  @HttpCode(200)
  undo(@CurrentUser('sub') adminId: string, @Param('id') id: string) {
    return this.svc.undo(adminId, id);
  }
}
