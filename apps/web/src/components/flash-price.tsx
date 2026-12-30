'use client';

import { cardPricing, variationPricing, type VariationPricing } from '@/lib/flash-price';
import { usePdpSelection } from './pdp-selection';
import { useRunningFlash } from '@/lib/use-flash-sales';
import { useFlashListExpiry } from '@/lib/use-flash-expiry';
import { formatVnd } from '@/lib/api';
import { Badge } from '@/components/mini/badge';
import { useShowStrikePrice } from '@/lib/use-show-strike-price';
import { MEMBER_PRICE_LABEL_TEXT, memberConditionText, useMemberPrice, type MemberPriceView } from '@/lib/member-prices';

type PricedProduct = { id: string; slug: string; basePrice: number; salePrice?: number | null; repVariationId?: string; pinnedVariationId?: string };

type PdpVariation = { id: string; retailPrice: number; salePrice?: number | null };

/**
 * Giá lớn ở đầu trang chi tiết, theo phân loại đang chọn (cùng số với nút "Thêm vào giỏ"): giá đang bán, giá gốc gạch và nhãn giảm.
 * Chưa chọn phân loại nào thì ghi "Từ" giá thấp nhất. Phân loại đang Giờ vàng: giá deal nằm ở thanh Giờ vàng dưới ảnh (`PdpFlashBar`);
 * ở đây chỉ hiện thêm từ lg (khối `pdp-flash-price`), điện thoại và md không lặp.
 */
export function PdpPrice({ product }: { product: PricedProduct & { variations: PdpVariation[] } }) {
  const { flash, now } = useRunningFlash();
  useFlashListExpiry(flash);
  const memberView = useMemberPrice(product.id);
  const selection = usePdpSelection();
  const selectedId = selection?.selectedId;
  const selected = product.variations.find((v) => v.id === selectedId);
  // Chip Refill đang chọn (W301/R2): giá lớn là giá gói đang hiển thị (giỏ vẫn tự tính lại), không giảm gạch.
  if (selection?.refillPrice != null) {
    return <PriceRow pricing={{ price: selection.refillPrice, originalPrice: selection.refillPrice, hasSale: false, isFlash: false, salePct: 0 }} flash={false} />;
  }
  if (!selected) {
    const pricing = cardPricing(product, flash, now);
    return (
      <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span data-testid="pdp-price" className="text-2xl font-bold tabular-nums text-stone-900">
          {product.variations.length > 1 ? `Từ ${formatVnd(pricing.price)}` : formatVnd(pricing.price)}
        </span>
      </div>
    );
  }
  const pricing = variationPricing(selected, flash);
  // Giá thành viên chỉ phủ khi máy chủ tính đúng phân loại đang chọn, trên đúng giá lẻ đang hiện, không Giờ vàng; lệch thì giữ giá thường.
  const member = !pricing.isFlash && memberView && memberView.variationId === selected.id && memberView.retailPrice === pricing.price ? memberView : null;
  return <PriceRow pricing={pricing} flash={pricing.isFlash} member={member} />;
}

/**
 * Một dòng giá cho cả hai trường hợp: giá thường/giảm (`pdp-price`) và giá Giờ vàng (`pdp-flash-price`). Giờ vàng ở máy tính (từ lg): thanh Giờ vàng
 * nằm ở cột ảnh, xa nút mua, nên cột thông tin cũng nêu giá deal; điện thoại và md không lặp vì giá đã ở thanh dưới ảnh. Testid riêng để
 * `pdp-price` vẫn nghĩa là "giá lớn thường".
 */
function PriceRow({ pricing, flash, member = null }: { pricing: VariationPricing; flash: boolean; member?: MemberPriceView | null }) {
  const strikeAllowed = useShowStrikePrice();
  if (member) return <MemberPriceRow member={member} />;
  // Giá gạch giá bán thường trực theo quy tắc chung để trang này khớp thẻ và giỏ; Giờ vàng (đợt có thời hạn) không phụ thuộc quy tắc đó.
  const showSale = pricing.hasSale && (flash || strikeAllowed);
  const deal = flash || showSale;
  return (
    <div data-testid={flash ? 'pdp-flash-price' : undefined} className={`mt-2 flex-wrap items-baseline gap-x-2 gap-y-1 ${flash ? 'hidden lg:flex' : 'flex'}`}>
      {/* Giá đang giảm màu giá deal (cam đậm, không đỏ) như PriceTag tone="deal" của Mini App; giá thường giữ chữ đen. */}
      <span data-testid={flash ? 'pdp-flash-price-value' : 'pdp-price'} className={`text-2xl font-bold tabular-nums ${deal ? 'text-[color:var(--color-text-price-deal)]' : 'text-stone-900'}`}>
        {formatVnd(pricing.price)}
      </span>
      {showSale && <span className="text-sm tabular-nums text-stone-500 line-through">{formatVnd(pricing.originalPrice)}</span>}
      {showSale && pricing.salePct > 0 && (
        <span data-testid="pdp-sale-badge">
          <Badge tone="promo" size="sm">
            -{pricing.salePct}%
          </Badge>
        </span>
      )}
    </div>
  );
}

/**
 * Giá thành viên ở trang chi tiết: giá máy chủ tính sau voucher (không tự cộng trừ ở máy khách), giá lẻ gạch nhỏ, một dòng nhãn cấu hình + mã.
 * Tiền chỉ trừ ở ô mã của giỏ, nên dòng chữ nói rõ phải dùng mã ấy và điều kiện "1 sản phẩm, 1 mã mỗi đơn".
 */
function MemberPriceRow({ member }: { member: MemberPriceView }) {
  const label = MEMBER_PRICE_LABEL_TEXT[member.label];
  return (
    <div data-testid="pdp-member-price">
      <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="sr-only">{label}</span>
        <span data-testid="pdp-price" className="text-2xl font-bold tabular-nums text-[color:var(--color-text-price-deal)]">
          {formatVnd(member.price)}
        </span>
        <span data-testid="pdp-member-retail" className="text-sm tabular-nums text-[var(--color-text-secondary)] line-through">
          {formatVnd(member.retailPrice)}
        </span>
      </div>
      <p data-testid="pdp-member-note" className="mt-1 text-sm text-[var(--color-text-secondary)]">
        {member.autoApply ? `${label} · mã ${member.voucher.code} tự áp khi thêm vào giỏ nếu là mã tiết kiệm nhất của bạn (${memberConditionText(member.voucher)})` : `${label} · dùng mã ${member.voucher.code} ở giỏ hàng (${memberConditionText(member.voucher)})`}
      </p>
    </div>
  );
}
