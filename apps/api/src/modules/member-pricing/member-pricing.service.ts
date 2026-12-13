import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { COUPON_SOURCE_MEMBER_AUTO } from '../cart/coupon-source';
import type { Prisma } from '@prisma/client';
import { isRealUser } from '../../common/real-user';
import { PrismaService } from '../../prisma/prisma.service';
import { channelProductWhere } from '../catalog/miniapp-restricted';
import { PUBLIC_VARIATION_WHERE } from '../catalog/price-hygiene';
import { PUBLIC_PRODUCT_WHERE } from '../catalog/public-product';
import { cardPrices } from '../catalog/variation-order';
import { CouponsService, couponAmount } from '../coupons/coupons.service';
import { FlashSaleService } from '../flash-sale/flash-sale.service';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { combinedRedeemCap, loadRedeemPct } from '../pricing/redeem-cap';
import { SystemConfigService } from '../system-config/system-config.service';

/** Cờ bật "Giá thành viên". Mặc định TẮT: khách nào cũng chỉ thấy giá bán lẻ. */
export const MEMBER_PRICE_FLAG = 'pricing.member_price_enabled';
/** Chế độ thử: danh sách userId. Rỗng (mặc định) = cờ bật cho mọi khách; có người = chỉ những người này thấy giá thành viên. */
export const MEMBER_PRICE_ALLOWLIST_KEY = 'pricing.member_price_allowlist';
/** Số sản phẩm tối đa mỗi lượt hỏi giá. */
export const MEMBER_PRICE_MAX_PRODUCTS = 40;
/** Nhãn hiện cạnh giá: `AFTER_VOUCHER` = "Giá sau voucher" (mặc định, không nói "chỉ thành viên"), `MEMBER` = "Giá thành viên". */
export const MEMBER_PRICE_LABEL_KEY = 'pricing.member_price_label';
export type MemberPriceLabel = 'AFTER_VOUCHER' | 'MEMBER';
/** Trần giảm hiển thị: không bao giờ hiện giảm quá nửa giá liền trước (NĐ 81/2018, sửa bởi NĐ 128/2024), dù mã hay trần gộp cho phép hơn. */
export const MEMBER_PRICE_MAX_DISCOUNT_PCT = 0.5;
/**
 * Khách đã là "khách cũ" thì nhớ ngần này. Ngắn có chủ ý: đơn bị huỷ/trả ngay sau đó chỉ làm giá thành viên hiện thêm tối đa ngần này,
 * và không cần module đơn hàng gọi sang module này (module cách ly, xem member-pricing.isolation.spec).
 */
const EXISTING_CUSTOMER_TTL_MS = 60_000;
const EXISTING_CUSTOMER_CACHE_MAX = 5_000;

/** Một mã trong ví khách (hình dạng `LoyaltyService.getAvailableCoupons` trả). */
export interface WalletCoupon {
  code: string;
  type: 'PERCENT' | 'AMOUNT' | 'FREESHIP';
  value: number;
  minOrder: number | null;
  maxDiscount: number | null;
  endAt: Date;
  title: string | null;
  products: { id: string; name: string }[] | null;
}

export interface MemberVoucher {
  code: string;
  title: string | null;
  endAt: Date;
  discount: number;
  /** Mã giảm tiền cố định: giảm một lần cho cả đơn (giỏ chỉ nhận một mã mỗi đơn), không phải mỗi đơn vị hàng. */
  perOrder: boolean;
}

export interface MemberPriceItem {
  productId: string;
  /** Phân loại mà `price` và `retailPrice` thuộc về (phân loại đại diện của thẻ). Giao diện chỉ được phủ giá khi phân loại đang hiện trùng id này. */
  variationId: string;
  /** Giá thành viên = giá bán lẻ − mức giảm của `voucher`. Luôn thấp hơn `retailPrice`. */
  price: number;
  /** Giá bán lẻ đúng bảng giá (salePrice ?? giá thường của phân loại đại diện), không đổi. */
  retailPrice: number;
  voucher: MemberVoucher;
}

export interface MemberPricesResponse {
  eligible: boolean;
  /** Nhãn do cấu hình; chỉ có khi `eligible`. */
  label?: MemberPriceLabel;
  /** Giỏ HIỆN TẠI của khách có cho máy chủ tự áp mã khi thêm hàng không (ô mã trống hoặc đang là mã tự áp, khách chưa gỡ). Giao diện chỉ được hứa "tự áp" khi true. */
  autoApply?: boolean;
  items: MemberPriceItem[];
}

/** Mã tự áp được phép ghi khi ô mã trống hoặc đang là mã tự áp (AUTO của thanh toán web, MEMBER_AUTO của móc này); không bao giờ đè mã khách tự chọn, không áp lại khi khách đã gỡ ('OFF'). */
export const autoApplyAllowed = (s: { code: string | null; source: string | null }): boolean => s.source !== 'OFF' && (s.code === null || s.source === 'AUTO' || s.source === COUPON_SOURCE_MEMBER_AUTO);

const NOT_ELIGIBLE: MemberPricesResponse = { eligible: false, items: [] };

/**
 * Mã cho số giảm LỚN NHẤT trên một đơn vị của sản phẩm này; hoà thì mã hết hạn sớm hơn, hoà tiếp thì `code` tăng dần (không nhảy giữa các lần tải).
 * Chỉ mã đổi được giá hàng: bỏ freeship, mã gắn sản phẩm khác, mã đòi đơn tối thiểu lớn hơn giá một đơn vị. Số giảm tính bằng đúng công thức của mã
 * (`couponAmount`). Không mã nào giảm > 0 thì trả null: không hiện "giá thành viên" bằng giá lẻ.
 */
export function pickBestVoucher(
  productId: string,
  retailPrice: number,
  wallet: readonly WalletCoupon[],
  /** Trần giảm gộp voucher + Điểm Xanh của giỏ (`combinedRedeemCap`): giá hiện không được thấp hơn giá giỏ thu. */
  redeemCap = Number.POSITIVE_INFINITY,
  /** Giá niêm yết gạch ngang cạnh giá bán (basePrice): giá hiện không thấp hơn một nửa giá này. */
  listPrice = retailPrice,
  /** Số giảm gốc theo mã do bước kiểm xem trước của giỏ trả (`CouponResult.discount`); thiếu thì tính lại từ bản mã trong ví. */
  rawByCode?: ReadonlyMap<string, number>,
): { price: number; voucher: MemberVoucher } | null {
  const list = Math.max(listPrice, retailPrice);
  const halfLimit = Math.min(Math.floor(retailPrice * MEMBER_PRICE_MAX_DISCOUNT_PCT), retailPrice - Math.ceil(list * (1 - MEMBER_PRICE_MAX_DISCOUNT_PCT)));
  let best: MemberVoucher | null = null;
  for (const c of wallet) {
    if (c.type === 'FREESHIP') continue;
    if (c.products !== null && !c.products.some((p) => p.id === productId)) continue;
    if (c.minOrder && retailPrice < c.minOrder) continue;
    const raw = rawByCode?.get(c.code) ?? couponAmount(c, retailPrice).discount;
    const discount = Math.min(raw, redeemCap);
    // Quá nửa giá thì BỎ mã chứ không kẹp: giỏ không kẹp mức này, hiện số đã kẹp là hiện giá khác giá giỏ thu.
    if (discount <= 0 || discount > halfLimit) continue;
    const better =
      best === null ||
      discount > best.discount ||
      (discount === best.discount && (c.endAt.getTime() < best.endAt.getTime() || (c.endAt.getTime() === best.endAt.getTime() && c.code < best.code)));
    if (better) best = { code: c.code, title: c.title, endAt: c.endAt, discount, perOrder: c.type === 'AMOUNT' || (c.maxDiscount != null && c.maxDiscount > 0) };
  }
  return best ? { price: Math.max(0, retailPrice - best.discount), voucher: best } : null;
}

/**
 * "Giá thành viên": khách đã đăng nhập thật và là khách cũ thấy giá sau voucher tốt nhất trong ví. Không phải một giá mới: là kết quả của một mã có thật hiện
 * ra trước; chỗ trừ tiền vẫn chỉ là ô mã của giỏ (`cart.couponCode`). Không đụng salePrice/basePrice, không có đường nào cho khách vãng lai.
 */
@Injectable()
export class MemberPricingService {
  /** userId → hết hạn nhớ. Chỉ nhớ kết quả DƯƠNG (khách mới hoàn toàn không nhớ, nên vừa có đơn đầu là thấy ngay). */
  private readonly existing = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly loyalty: LoyaltyService,
    private readonly coupons: CouponsService,
    private readonly flashSale: FlashSaleService,
  ) {}

  /** Khách có đơn đã thanh toán hoặc đã giao (đơn chờ thanh toán, huỷ thì không), hoặc có hoá đơn mua tại quầy. */
  private async isExistingCustomer(userId: string): Promise<boolean> {
    const now = Date.now();
    const until = this.existing.get(userId);
    if (until !== undefined && until > now) return true;
    const order = await this.prisma.order.findFirst({ where: { userId, status: { not: 'CANCELLED' }, OR: [{ paymentStatus: 'PAID' }, { status: 'DELIVERED' }] }, select: { id: true } });
    const known = order != null || (await this.prisma.posPointCredit.findFirst({ where: { memberId: userId }, select: { id: true } })) != null;
    if (known) {
      if (this.existing.size >= EXISTING_CUSTOMER_CACHE_MAX) this.existing.clear();
      this.existing.set(userId, now + EXISTING_CUSTOMER_TTL_MS);
    }
    return known;
  }

  /**
   * Danh sách thử (`pricing.member_price_allowlist`) có userId này thì thấy giá thành viên KỂ CẢ khi cờ chính tắt (bật thử cho vài tài khoản).
   * Không có trong danh sách: chỉ thấy khi cờ chính bật VÀ danh sách rỗng (mọi khách). Danh sách có nội dung nhưng sai kiểu thì đóng, không mở cho ai.
   */
  async enabledFor(userId: string): Promise<boolean> {
    const flag = (await this.config.get<boolean>(MEMBER_PRICE_FLAG, false)) === true;
    const raw = await this.config.get<unknown>(MEMBER_PRICE_ALLOWLIST_KEY, []).catch(() => null);
    if (raw === null || raw === undefined || !Array.isArray(raw)) return false;
    if (raw.includes(userId)) return true;
    return flag && raw.length === 0;
  }

  async prices(userId: string, productIds: readonly string[]): Promise<MemberPricesResponse> {
    if (!(await this.enabledFor(userId))) throw new NotFoundException();

    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.isBlocked || user.mergedIntoId || !isRealUser(user)) return NOT_ELIGIBLE;
    if (!(await this.isExistingCustomer(userId))) return NOT_ELIGIBLE;

    const ids = [...new Set(productIds)].slice(0, MEMBER_PRICE_MAX_PRODUCTS);
    if (ids.length === 0) return { eligible: true, autoApply: false, items: [] };

    // Hàng Tubu đang bán: mã mua chung / mã của Tubu không áp cho hàng gian hàng đối tác (cart/partner-goods).
    const where: Prisma.ProductWhereInput = { id: { in: ids }, storefrontId: null, ...channelProductWhere(PUBLIC_PRODUCT_WHERE) };
    const [products, variations, wallet, redeemPct, label] = await Promise.all([
      this.prisma.product.findMany({ where, select: { id: true, basePrice: true, salePrice: true } }),
      this.prisma.variation.findMany({
        where: { productId: { in: ids }, ...PUBLIC_VARIATION_WHERE },
        select: { id: true, sku: true, productId: true, retailPrice: true, salePrice: true, stock: true },
      }),
      this.loyalty.getAvailableCoupons(userId, { user, hasPriorOrder: true }),
      loadRedeemPct(this.config),
      this.config.get<unknown>(MEMBER_PRICE_LABEL_KEY, 'AFTER_VOUCHER'),
    ]);
    const flash = await this.flashSale.resolveEffective(
      variations.map((v) => v.id),
      new Date(),
      userId,
    );
    const walletCoupons = wallet as unknown as WalletCoupon[];
    // Nạp DB của mã MỘT lần cho cả ví; mỗi sản phẩm chỉ đánh giá thuần trên đó (số truy vấn không nhân theo số sản phẩm).
    const byId = new Map(products.map((p) => [p.id, p]));
    // Chỉ mã có thể giảm giá cho ít nhất một sản phẩm trong lượt hỏi mới vào trần xem trước (COUPON_PREVIEW_LIMIT): ví nhiều mã không làm rơi mã gắn sản phẩm.
    const pricing = walletCoupons.filter((c) => c.type !== 'FREESHIP' && (c.products === null || c.products.some((p) => byId.has(p.id))));
    const facts = await this.coupons.loadPreviewFacts(
      pricing.map((c) => c.code),
      userId,
    );

    const priceOne = (id: string): MemberPriceItem | null => {
      const product = byId.get(id);
      if (!product) return null;
      const own = variations.filter((v) => v.productId === id);
      // Giờ vàng là giá cuối, không cộng mã (giỏ loại dòng flash khỏi phần tính mã): không hiện giá thành viên cho món đang flash.
      if (own.some((v) => flash.has(v.id))) return null;
      // Không có phân loại công khai thì giỏ không thêm được món này (giỏ thêm theo variationId): không hiện giá.
      const card = cardPrices(product, own);
      if (!card.repVariationId) return null;
      const retailPrice = card.salePrice ?? card.basePrice;
      const candidates = walletCoupons.filter((c) => c.type !== 'FREESHIP' && (c.products === null || c.products.some((p) => p.id === id)) && !(c.minOrder && retailPrice < c.minOrder));
      if (candidates.length === 0) return null;
      // Cùng đường kiểm với giỏ: hết lượt toàn cục, hạn, phạm vi, đơn tối thiểu. Mã bị từ chối thì không có giá.
      const checked = this.coupons.evaluatePreview(facts, userId, retailPrice, [{ productId: id, total: retailPrice }]);
      const rawByCode = new Map<string, number>();
      const usable = candidates.filter((c) => {
        const r = checked.get(c.code);
        if (r === undefined || r instanceof BadRequestException) return false;
        rawByCode.set(c.code, r.discount);
        return true;
      });
      const best = pickBestVoucher(id, retailPrice, usable, combinedRedeemCap(retailPrice, redeemPct), card.basePrice, rawByCode);
      return best ? { productId: id, variationId: card.repVariationId, price: best.price, retailPrice, voucher: best.voucher } : null;
    };

    const items: MemberPriceItem[] = [];
    for (const id of ids) {
      const it = priceOne(id);
      if (it) items.push(it);
    }
    const cart = await this.prisma.cart.findUnique({ where: { userId }, select: { couponCode: true, couponSource: true } });
    // Chỉ hứa khi ô mã TRỐNG (và khách chưa gỡ): ô đang giữ mã AUTO thì móc có thể giữ, đổi hoặc trả về trống tuỳ mã nào tiết kiệm nhất, không hứa được.
    const autoApply = (cart?.couponCode ?? null) === null && autoApplyAllowed({ code: null, source: cart?.couponSource ?? null });
    return { eligible: true, label: label === 'MEMBER' ? 'MEMBER' : 'AFTER_VOUCHER', autoApply, items };
  }
}
