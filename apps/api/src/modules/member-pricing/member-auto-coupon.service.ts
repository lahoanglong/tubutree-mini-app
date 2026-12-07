import { Injectable, type OnModuleInit } from '@nestjs/common';
import { CartService } from '../cart/cart.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { MEMBER_PRICE_FLAG, MemberPricingService, type MemberVoucher } from './member-pricing.service';

/**
 * Tự áp mã thành viên khi khách thêm hàng, để tổng giỏ và thanh toán đúng với giá đã hiện. Chỉ chọn trong các mã khách ĐANG THẤY trên thẻ của hàng trong giỏ
 * (cùng luật nửa giá, cùng phân loại, không Giờ vàng), lấy mã giảm nhiều nhất trên cả giỏ. Không đè mã khách tự chọn; khách đã gỡ thì thôi.
 * Tiền vẫn chỉ trừ ở ô mã của giỏ; ở đây chỉ điền ô đó.
 */
@Injectable()
export class MemberAutoCouponService implements OnModuleInit {
  constructor(
    private readonly members: MemberPricingService,
    private readonly cart: CartService,
    private readonly config: SystemConfigService,
  ) {}

  onModuleInit(): void {
    this.cart.setAfterAddHook((userId, storefrontSlug) => this.apply(userId, storefrontSlug));
  }

  async apply(userId: string, storefrontSlug: string | undefined): Promise<void> {
    if (!(await this.config.get<boolean>(MEMBER_PRICE_FLAG, false))) return;
    const state = await this.cart.autoCouponState(userId);
    if (state.source === 'OFF' || (state.code !== null && state.source !== 'AUTO')) return;

    const shown = await this.members.prices(userId, state.lines.map((l) => l.productId));
    if (!shown.eligible) return;
    const inCart = new Set(state.lines.map((l) => l.variationId));
    const vouchers = new Map<string, MemberVoucher>();
    for (const item of shown.items) if (inCart.has(item.variationId)) vouchers.set(item.voucher.code, item.voucher);
    if (vouchers.size === 0) return;

    const discounts = await this.cart.couponDiscounts(userId, [...vouchers.keys()], storefrontSlug);
    // Cùng thứ tự phá hoà với giá trên thẻ: giảm nhiều hơn, hết hạn sớm hơn, mã nhỏ hơn.
    const best = [...vouchers.values()]
      .filter((v) => (discounts.get(v.code) ?? 0) > 0)
      .sort((a, b) => discounts.get(b.code)! - discounts.get(a.code)! || a.endAt.getTime() - b.endAt.getTime() || (a.code < b.code ? -1 : 1))[0];
    if (!best || best.code === state.code) return;
    await this.cart.setAutoCoupon(userId, best.code, state);
  }
}
