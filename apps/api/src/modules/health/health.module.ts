import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { HealthDeepService } from './health-deep.service';

@Module({
  controllers: [HealthController],
  providers: [HealthDeepService],
})
export class HealthModule {}
