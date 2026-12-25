import { BadRequestException, Body, Controller, Delete, Get, Headers, Optional, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CartService } from './cart.service';
import { CartWaitingService } from './cart-waiting.service';
import { toPublicCart, type LineFulfiller } from '../checkout/checkout-split';
import { parseIdempotencyKey } from '../checkout/idempotency-key';
import { WasteGiftAttachService } from '../waste-exchange/catalog/waste-gift-attach.service';
import { GIFT_TRIAL_DISABLED_MESSAGE, GiftTrialService } from '../gift-tiers/gift-trial.service';
import { AddItemDto, AddItemsBatchDto, ApplyCouponDto, CartQueryDto, GiftTrialChoiceDto, UpdateItemDto } from './dto/cart.dto';

@Controller('cart')
export class CartController {
  constructor(
    private readonly cart: CartService,
    private readonly gifts: WasteGiftAttachService,
    @Optional() private readonly giftTrial?: GiftTrialService,
    @Optional() private readonly waiting?: CartWaitingService,
  ) {}

  /**
   * Giỏ trả cho khách kèm quà hiện vật 0đ chờ gắn đơn (`pendingGiftRedemptions`). Mọi đường trả giỏ đều kèm để giỏ trong cache của app
   * không mất danh sách quà sau một thao tác thêm/sửa/xoá.
   */
  private async present<C extends { items: { fulfiller: LineFulfiller; total: number }[] }>(userId: string, pricing: Promise<C>) {
    // Quà chờ gắn đơn không phụ thuộc giỏ: đọc song song với lúc tính giá giỏ, bớt một vòng chờ DB cho GET /cart và mọi thao tác giỏ.
    const [cart, pendingGiftRedemptions] = await Promise.all([pricing, this.gifts.listPending(userId)]);
    const giftTrial = (await this.giftTrial?.summaryFor(userId, cart.items)) ?? null;
    // Cờ commerce.gift_trial_enabled tắt (hoặc không còn quà nào còn hàng) thì không có `giftTrial`: giỏ giống hệt trước.
    return { ...toPublicCart(cart), pendingGiftRedemptions, ...(giftTrial ? { giftTrial } : {}) };
  }

  /** Thẻ "Giỏ hàng đang chờ bạn" ở hộp thông báo (cờ `cart.waiting_card_enabled`): tính tại chỗ, không gửi tin ra ngoài. Cờ tắt → `{ card: null }`. */
  @Get('waiting')
  cartWaiting(@CurrentUser('sub') userId: string) {
    return this.waiting?.forUser(userId) ?? { card: null };
  }

  @Get()
  async get(@CurrentUser('sub') userId: string, @Query() q: CartQueryDto) {
    return this.present(
      userId,
      q.itemIds?.length ? this.cart.getCartSelection(userId, q.storefrontSlug, q.itemIds) : this.cart.getCart(userId, q.storefrontSlug),
    );
  }

  @Post('items')
  async addItem(
    @CurrentUser('sub') userId: string,
    @Body() dto: AddItemDto,
    @Query() q: CartQueryDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const key = parseIdempotencyKey(idempotencyKey);
    return this.present(userId, this.cart.addItem(userId, dto, q.storefrontSlug, key));
  }

  // Một transaction: một món hết hàng hoặc ngừng bán thì không món nào vào giỏ (lỗi CART_BATCH_REJECTED nêu variationId).
  @Post('items/batch')
  async addItemsBatch(
    @CurrentUser('sub') userId: string,
    @Body() dto: AddItemsBatchDto,
    @Query() q: CartQueryDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const key = parseIdempotencyKey(idempotencyKey);
    return this.present(userId, this.cart.addItemsBatch(userId, dto.items, dto.addSource, q.storefrontSlug, key));
  }

  @Patch('items/:id')
  async updateItem(
    @CurrentUser('sub') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdateItemDto,
    @Query() q: CartQueryDto,
  ) {
    return this.present(userId, this.cart.updateItem(userId, id, dto.quantity, q.storefrontSlug));
  }

  @Delete('items/:id')
  async removeItem(@CurrentUser('sub') userId: string, @Param('id') id: string, @Query() q: CartQueryDto) {
    return this.present(userId, this.cart.removeItem(userId, id, q.storefrontSlug));
  }

  // Gõ mã thẻ hộp hàng ở đây cũng nhận mã (CouponClaimService.claimHiddenForCart): cùng trần với POST /coupons/claim,
  // không thì giỏ thành đường dò mã thẻ nhanh gấp 30 lần.
  @Post('coupon')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async applyCoupon(@CurrentUser('sub') userId: string, @Body() dto: ApplyCouponDto, @Query() q: CartQueryDto) {
    return this.present(userId, this.cart.applyCoupon(userId, dto.code, q.storefrontSlug, dto.auto === true));
  }

  /** Chọn quà tặng dùng thử 0đ (hoặc `variationId: null` = không nhận quà); trả lại giỏ như mọi thao tác giỏ khác. */
  @Put('gift')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  async setGift(@CurrentUser('sub') userId: string, @Body() dto: GiftTrialChoiceDto, @Query() q: CartQueryDto) {
    if (!this.giftTrial) throw new BadRequestException(GIFT_TRIAL_DISABLED_MESSAGE);
    await this.giftTrial.setChoice(userId, dto.variationId);
    return this.present(
      userId,
      q.itemIds?.length ? this.cart.getCartSelection(userId, q.storefrontSlug, q.itemIds) : this.cart.getCart(userId, q.storefrontSlug),
    );
  }

  @Delete('coupon')
  async removeCoupon(@CurrentUser('sub') userId: string, @Query() q: CartQueryDto) {
    return this.present(userId, this.cart.removeCoupon(userId, q.storefrontSlug));
  }
}
