import { Injectable, NotFoundException } from '@nestjs/common';
import type { GuestOrderReviewResultDTO } from '@tubutree/shared-types';
import { ReviewsService } from '../../reviews/reviews.service';
import { SystemConfigService } from '../../system-config/system-config.service';
import type { GuestOrderReviewDto } from './dto/guest-order-review.dto';
import { GuestCheckoutService } from './guest-checkout.service';
import { guestOrderReviewsEnabled } from './guest-order-reviews';

/** Đánh giá bằng mã đơn + khoá theo dõi (cờ `reviews.guest_order_enabled`, tắt = 404): kiểm khoá ở GuestCheckoutService, luật ghi ở ReviewsService. */
@Injectable()
export class GuestOrderReviewService {
  constructor(
    private readonly guest: GuestCheckoutService,
    private readonly reviews: ReviewsService,
    private readonly config: SystemConfigService,
  ) {}

  async create(code: string, key: string | undefined, dto: GuestOrderReviewDto): Promise<GuestOrderReviewResultDTO> {
    if (!(await guestOrderReviewsEnabled(this.config))) throw new NotFoundException();
    return this.reviews.createForGuestOrder(await this.guest.reviewerOf(code, key), dto.slug, dto);
  }
}
