import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Trim } from '../../common/decorators/trim.decorator';
import { PrismaService } from '../../prisma/prisma.service';

const MAX_GRANT_DAYS = 30;
const PHONE = /^0\d{8,10}$/;

export class RevokeOrderTestDto {
  @IsString()
  @Matches(PHONE, { message: 'Số điện thoại không hợp lệ.' })
  @Trim()
  phone!: string;
}

export class GrantOrderTestDto extends RevokeOrderTestDto {
  @IsInt({ message: `Nhập số ngày từ 1 tới ${MAX_GRANT_DAYS}.` })
  @Min(1)
  @Max(MAX_GRANT_DAYS)
  days!: number;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(200)
  note?: string;
}

/** Quyền đặt thử lúc tạm ngưng đặt hàng. Không đụng vai của ai. */
@ApiTags('admin-order-test-grants')
@Roles('ADMIN')
@Controller('admin/order-test-grants')
export class AdminOrderTestGrantController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  list() {
    return this.prisma.orderTestGrant.findMany({
      where: { revokedAt: null, expiresAt: { gt: new Date() } },
      select: { phone: true, expiresAt: true, note: true },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  @Post('grant')
  async grant(@CurrentUser('sub') adminId: string, @Body() dto: GrantOrderTestDto) {
    const expiresAt = new Date(Date.now() + dto.days * 864e5);
    await this.prisma.$transaction([
      this.prisma.orderTestGrant.updateMany({ where: { phone: dto.phone, revokedAt: null }, data: { revokedAt: new Date() } }),
      this.prisma.orderTestGrant.create({ data: { phone: dto.phone, expiresAt, grantedBy: adminId, note: dto.note ?? null } }),
    ]);
    return { phone: dto.phone, expiresAt };
  }

  @Post('revoke')
  async revoke(@Body() dto: RevokeOrderTestDto) {
    const { count } = await this.prisma.orderTestGrant.updateMany({ where: { phone: dto.phone, revokedAt: null }, data: { revokedAt: new Date() } });
    return { revoked: count };
  }
}
