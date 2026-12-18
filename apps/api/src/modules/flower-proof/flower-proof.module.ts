import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { MerchantFlowerProofController, OrderFlowerProofController } from './flower-proof.controller';
import { FlowerProofService } from './flower-proof.service';

@Module({
  imports: [PrismaModule],
  controllers: [MerchantFlowerProofController, OrderFlowerProofController],
  providers: [FlowerProofService],
})
export class FlowerProofModule {}
