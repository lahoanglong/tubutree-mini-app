import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { PaymentModule } from '../../integrations/payment/payment.module';
import { CheckoutModule } from '../checkout.module';
import { OrdersModule } from '../../orders/orders.module';
import { GuestCheckoutController } from './guest-checkout.controller';
import { GuestCheckoutService } from './guest-checkout.service';
import { ReviewsModule } from '../../reviews/reviews.module';
import { GuestOrderReviewController } from './guest-order-review.controller';
import { GuestOrderReviewService } from './guest-order-review.service';

@Module({
  imports: [CheckoutModule, AuthModule, PaymentModule, OrdersModule, ReviewsModule],
  controllers: [GuestCheckoutController, GuestOrderReviewController],
  providers: [GuestCheckoutService, GuestOrderReviewService],
})
export class GuestCheckoutModule {}
