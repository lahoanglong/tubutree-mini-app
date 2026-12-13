import { Module } from '@nestjs/common';
import { ChodeliSyncAdminController } from './chodeli-sync-admin.controller';
import { ChodeliSyncRunner } from './chodeli-sync.runner';

@Module({ controllers: [ChodeliSyncAdminController], providers: [ChodeliSyncRunner] })
export class ChodeliSyncModule {}
