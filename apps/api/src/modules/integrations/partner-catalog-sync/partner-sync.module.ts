import { Module } from '@nestjs/common';
import { PartnerSyncAdminController } from './partner-sync.admin.controller';
import { PartnerSyncRunner } from './partner-sync.runner';

@Module({ controllers: [PartnerSyncAdminController], providers: [PartnerSyncRunner] })
export class PartnerSyncModule {}
