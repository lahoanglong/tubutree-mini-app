import { Module } from '@nestjs/common';
import { CartModule } from '../cart/cart.module';
import { CartShareController } from './cart-share.controller';
import { CartShareCron } from './cart-share.cron';
import { CartShareService } from './cart-share.service';

@Module({
  imports: [CartModule],
  controllers: [CartShareController],
  providers: [CartShareService, CartShareCron],
})
export class CartShareModule {}
