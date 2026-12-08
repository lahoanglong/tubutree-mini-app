import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { SystemConfigModule } from '../system-config/system-config.module';
import { FlowerPartnerAdminController } from './flower-partner-admin.controller';
import { FlowerPartnerAdminService } from './flower-partner-admin.service';

@Module({
  imports: [PrismaModule, SystemConfigModule],
  controllers: [FlowerPartnerAdminController],
  providers: [FlowerPartnerAdminService],
})
export class FlowerPartnerModule {}
