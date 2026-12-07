import { Injectable, type OnModuleInit } from '@nestjs/common';
import { CartService } from '../cart/cart.service';
import { COUPON_SOURCE_MEMBER_AUTO } from '../cart/coupon-source';
import { CheckoutService } from '../checkout/checkout.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { MEMBER_PRICE_FLAG, MemberPricingService, autoApplyAllowed, type MemberVoucher } from './member-pricing.service';

interface PreviewRow {
  code: string;
  eligible: boolean;
  discount: number;
  cappedFrom?: number;
  freeshipSaving?: number;
}

/**
 * Mã tốt nhất theo TỔNG tiết kiệm, đúng thứ tự của `pickBestCoupon` (app-core/coupon-use) mà thanh toán dùng: giảm hàng + tiền giao được miễn nhiều nhất; hoà thì mã ít bị
 * trần cắt hơn, hết hạn sớm hơn, rồi theo mã. Null khi không mã nào tiết kiệm > 0.
 */
export function bestBySaving(rows: readonly PreviewRow[], endsAt: ReadonlyMap<string, number>): string | null {
  const saving = (p: PreviewRow) => Math.max(0, p.discount || 0) + Math.max(0, p.freeshipSaving ?? 0);
  const lost = (p: PreviewRow) => Math.max(0, (p.cappedFrom ?? 0) - Math.max(0, p.discount || 0));
  const end = (p: PreviewRow) => endsAt.get(p.code.toUpperCase()) ?? Number.POSITIVE_INFINITY;
  const sorted = rows.filter((p) => p.eligible && saving(p) > 0).sort((a, b) => saving(b) - saving(a) || lost(a) - lost(b) || end(a) - end(b) || a.code.localeCompare(b.code));
  return sorted[0]?.code ?? null;
}

/**
 * Tự áp mã thành viên khi khách thêm/đổi hàng, để tổng giỏ và thanh toán đúng với giá đã hiện. CHỈ áp khi mã tốt nhất theo tổng tiết kiệm (cùng logic xem trước mã của
 * thanh toán, gồm mã freeship) chính là một mã đã hiện giá trên thẻ của hàng trong giỏ: ví có mã freeship hay mã khác tiết kiệm hơn thì KHÔNG áp, để thanh toán tự chọn như khi cờ tắt.
 * Tiền vẫn chỉ trừ ở ô mã của giỏ; ở đây chỉ điền ô đó.
 *
 * RUNBOOK tắt cờ `pricing.member_price_enabled`: móc ngừng chạy nên các mã đang ở nguồn MEMBER_AUTO trong giỏ ĐANG CÓ vẫn giữ nguyên (khách vẫn thấy và gỡ được bằng "Bỏ mã"; thanh toán web vẫn thay
 * được mã AUTO và MEMBER_AUTO bằng mã tốt hơn). Cần dọn ngay thì chạy một lần: UPDATE carts SET "couponCode" = NULL, "couponSource" = NULL WHERE "couponSource" = 'MEMBER_AUTO' (lệnh ghi PROD: chỉ theo lệnh chủ).
 */
@Injectable()
export class MemberAutoCouponService implements OnModuleInit {
  constructor(
    private readonly members: MemberPricingService,
    private readonly cart: CartService,
    private readonly checkout: CheckoutService,
    private readonly config: SystemConfigService,
  ) {}

  onModuleInit(): void {
    this.cart.setAfterAddHook((userId, storefrontSlug) => this.apply(userId, storefrontSlug));
  }

  async apply(userId: string, storefrontSlug: string | undefined, attempt = 0): Promise<void> {
    if (!(await this.config.get<boolean>(MEMBER_PRICE_FLAG, false))) return;
    const before = await this.cart.autoCouponState(userId);
    if (!autoApplyAllowed(before)) return;

    // Mã do chính móc này ghi (nguồn MEMBER_AUTO) không còn chỗ dựa (khách hết đủ điều kiện, hoặc dòng có giá thành viên đã bị xoá): trả ô về trống, nếu không mã cũ chặn việc tự chọn ở thanh toán
    // (Mini bỏ qua khi ô đã có mã) và khách trả nhiều hơn. Chỉ nguồn MEMBER_AUTO, ghi có điều kiện theo mã vừa đọc; mã khách chọn và mã thanh toán web tự chọn (AUTO) không bao giờ bị đụng.
    const dropStale = async () => {
      if (before.source === COUPON_SOURCE_MEMBER_AUTO && before.code) await this.cart.clearAutoCoupon(userId, before);
    };
    const shown = await this.members.prices(userId, before.lines.map((l) => l.productId));
    if (!shown.eligible) return dropStale();
    const inCart = new Set(before.lines.map((l) => l.variationId));
    const vouchers = new Map<string, MemberVoucher>();
    for (const item of shown.items) if (inCart.has(item.variationId)) vouchers.set(item.voucher.code.toUpperCase(), item.voucher);
    if (vouchers.size === 0) return dropStale();

    const { coupons } = await this.checkout.couponPreviews(userId, { storefrontSlug }, { assumeShipping: true });
    const endsAt = new Map([...vouchers].map(([code, v]) => [code, v.endAt.getTime()]));
    const best = bestBySaving(coupons, endsAt);
    if (!best) return;

    // Việc tính ở trên có thể đã làm giỏ đổi (mã AUTO hết hạn bị giỏ gỡ, tab khác vừa chọn mã): đọc lại rồi mới ghi, ghi có điều kiện theo đúng trạng thái vừa đọc.
    const fresh = await this.cart.autoCouponState(userId);
    if (!autoApplyAllowed(fresh) || fresh.code?.toUpperCase() === best.toUpperCase()) return;
    // Mã tốt nhất (vd mã freeship) không phải mã đã hiện giá: mã AUTO cũ đang giữ ô sẽ chặn việc tự chọn ở thanh toán (Mini bỏ qua khi ô đã có mã), nên trả ô về trống.
    // Chỉ nguồn MEMBER_AUTO; mã khách chọn và mã web tự chọn (AUTO) không bao giờ bị đụng.
    if (!vouchers.has(best.toUpperCase())) {
      if (fresh.source === COUPON_SOURCE_MEMBER_AUTO && fresh.code) await this.cart.clearAutoCoupon(userId, fresh);
      return;
    }
    const wrote = await this.cart.setAutoCoupon(userId, best, fresh);
    // Hai lần thêm đồng thời: lần ghi trước làm điều kiện của lần sau hụt, nên tính lại đúng một lần trên giỏ đầy đủ.
    if (!wrote && attempt === 0) await this.apply(userId, storefrontSlug, 1);
  }
}
