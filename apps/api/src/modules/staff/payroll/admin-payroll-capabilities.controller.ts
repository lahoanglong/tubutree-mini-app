import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import { superAdminAccess } from '../../../common/super-admin';
import { PrismaService } from '../../../prisma/prisma.service';

/** Web làm mờ nút tiền lương khi `restricted && !isSuperAdmin`. Máy chủ vẫn chặn 403 dù web không làm mờ. */
@ApiTags('admin-payroll')
@Roles('ADMIN')
@Controller('admin')
export class AdminPayrollCapabilitiesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('payroll/capabilities')
  async capabilities(@CurrentUser('sub') adminId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: adminId }, select: { phone: true, phoneVerifiedAt: true, isBlocked: true } });
    return superAdminAccess(user);
  }
}
