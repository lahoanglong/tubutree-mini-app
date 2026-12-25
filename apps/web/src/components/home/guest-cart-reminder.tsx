'use client';

import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import { freeshipProgress } from '@tubutree/app-core/commerce/freeship-progress';
import { fillLazyCopy } from '@tubutree/app-core/commerce/web-lazy-copy';
import { HOME_GIFT_HEIGHT } from '@tubutree/app-core/home-layout';
import { IconButton, ProductThumbStack, Text } from '@/components/mini';
import { trackPurchase } from '@/lib/analytics';
import { formatVnd } from '@/lib/format-vnd';
import { useGuestCartProducts } from '@/lib/guest-cart/products';
import { trackReminderShown } from '@/lib/guest-cart/reminder';
import { useGuestCartLines } from '@/lib/guest-cart/use-guest-cart';
import { useGuestCartQuote } from '@/lib/guest-cart/use-guest-cart-quote';
import { guestCartView } from '@/lib/guest-cart/view';
import { guestCheckoutOn } from '@/lib/guest-checkout/flag';
import { useFlashListExpiry } from '@/lib/use-flash-expiry';
import { useRunningFlash } from '@/lib/use-flash-sales';
import { useFreeShipThreshold } from '@/lib/use-free-ship-threshold';
import { useMediaQuery } from '@/lib/use-media-query';
import { usePublicConfig } from '@/lib/use-public-config';

const MAX_THUMBS = 3;
const THUMB = 32;

interface Summary {
  thumbs: { id: string; src: string | null }[];
  total: number;
  note: string;
  /** Giỏ lẫn hàng gian hàng: câu mốc giao dài hơn (nói rõ "hàng Tubu"). */
  longNote: boolean;
}

// Dưới 360 và dưới 440. Màn hẹp bớt ảnh để câu mốc giao đủ hai dòng, không bị cắt số tiền.
const UNDER_360 = '(max-width: 22.49rem)';
const UNDER_440 = '(max-width: 27.49rem)';

export interface GuestCartReminderProps {
  /** Vẽ khi chưa có đủ số thật, hoặc giỏ không còn món mua được. */
  fallback: ReactNode;
  /** Khách đang mở xem quyền lợi: giữ hàng quà, không đổi dưới tay họ. */
  paused: boolean;
  /** Báo cho vỏ ngoài dòng nhắc đang hiện, để đổi tên vùng. */
  onShownChange: (shown: boolean) => void;
  onHide: () => void;
}

/**
 * `undefined` = đang chờ số; `null` = không có gì để nhắc. Cùng dữ liệu, cùng hàm tính với /gio-hang (`guestCartView`, `useGuestCartQuote`,
 * `freeshipProgress`) và cùng khoá đệm, nên mở giỏ sau đó không tải lại. `total` là tiền hàng đã trừ giảm giá,
 * chưa gồm phí giao: "Tổng tạm tính" ở trang giỏ có thể cao hơn đúng phần phí đó.
 */
function useSummary(): Summary | null | undefined {
  const lines = useGuestCartLines();
  const slugs = useMemo(() => [...new Set(lines.map((l) => l.slug))], [lines]);
  const products = useGuestCartProducts(slugs);
  const { flash } = useRunningFlash();
  useFlashListExpiry(flash);
  const view = guestCartView(lines, products, flash);
  const threshold = useFreeShipThreshold();
  const cfg = usePublicConfig();
  const quotable = cfg.isLoaded && guestCheckoutOn(cfg);
  const ok = view.rows.filter((r) => r.state === 'ok');
  // Thiếu giá một món thì tổng sai: thà không nhắc.
  const broken = view.rows.some((r) => r.state === 'error');
  const { quote, failed } = useGuestCartQuote(
    ok.map((r) => ({ variationId: r.variationId, quantity: r.quantity })),
    quotable && view.settled && !broken,
    flash,
  );

  if (broken) return null;
  if (!view.settled) return undefined;
  if (ok.length === 0) return null;
  if (quotable && !quote && !failed) return undefined;

  const total = quote ? Math.max(0, quote.subtotal - quote.comboDiscount - Math.max(0, quote.discount ?? 0)) : view.subtotal;
  // Hàng gian hàng tự giao không tính vào mốc Miễn phí giao hàng, như trang giỏ.
  const base = view.hasMerchant ? view.tubuSubtotal : view.subtotal;
  let note = fillLazyCopy('guestCart.reminder.count', { n: ok.reduce((s, r) => s + r.quantity, 0) });
  // Có món không giao tới địa chỉ gần nhất: trang giỏ nói rõ và cho đổi địa chỉ, ở đây chỉ tránh hứa miễn phí giao.
  if (threshold !== null && base > 0 && !quote?.zoneHint) {
    const { reached, remaining } = freeshipProgress({ base, threshold });
    const scope = view.hasMerchant ? 'Tubu' : '';
    note = reached ? fillLazyCopy(`guestCart.reminder.free${scope}`) : fillLazyCopy(`guestCart.reminder.gap${scope}`, { price: formatVnd(remaining) });
  }
  return { thumbs: ok.slice(0, MAX_THUMBS).map((r) => ({ id: r.variationId, src: r.thumbnail })), total, note, longNote: view.hasMerchant };
}

/** Dòng nhắc giỏ, cao đúng `HOME_GIFT_HEIGHT` để thế chỗ hàng đầu của Quà khách mới mà không đẩy khối nào. */
export function GuestCartReminder({ fallback, paused, onShownChange, onHide }: GuestCartReminderProps) {
  const next = useSummary();
  const under360 = useMediaQuery(UNDER_360);
  const under440 = useMediaQuery(UNDER_440);
  // Khách thêm món ngay trên Trang chủ: giữ số cũ tới khi số mới về, không chớp về Quà khách mới.
  const [last, setLast] = useState<Summary | null>(null);
  if (next !== undefined && JSON.stringify(next) !== JSON.stringify(last)) setLast(next);
  const shown = last !== null && !paused;

  useEffect(() => {
    onShownChange(shown);
    if (shown) trackReminderShown();
    return () => onShownChange(false);
  }, [shown, onShownChange]);

  if (!last || paused) return <>{fallback}</>;
  const thumbs = last.longNote ? (under360 ? 0 : under440 ? 1 : MAX_THUMBS) : under360 ? 1 : MAX_THUMBS;
  return (
    <div data-testid="guest-cart-reminder" style={ROW}>
      <Link href="/gio-hang" onClick={() => trackPurchase('guest_cart_reminder', { action: 'open' })} className="tubu-press" style={LINK}>
        {thumbs > 0 && <ProductThumbStack items={last.thumbs.slice(0, thumbs)} size={THUMB} itemTestId="guest-cart-reminder-thumb" />}
        <span style={{ flex: 1, minWidth: 0 }}>
          <Text variant="label" as="div" style={ONE_LINE}>
            {fillLazyCopy('guestCart.reminder.title', { price: formatVnd(last.total) })}
          </Text>
          <Text variant="caption" tone="secondary" as="div" style={TWO_LINES}>
            {last.note}
          </Text>
        </span>
        <span className="zaui-btn zaui-btn-primary tubu-btn" style={CTA}>
          {fillLazyCopy('guestCart.reminder.cta')}
        </span>
      </Link>
      <IconButton
        icon={X}
        size="sm"
        label={fillLazyCopy('guestCart.reminder.hideAria')}
        onPress={() => {
          trackPurchase('guest_cart_reminder', { action: 'dismiss' });
          onHide();
        }}
      />
    </div>
  );
}

const ROW: CSSProperties = { display: 'flex', alignItems: 'center', height: HOME_GIFT_HEIGHT, boxSizing: 'border-box', paddingLeft: 'var(--space-inline-md)' };
const LINK: CSSProperties = { display: 'flex', alignItems: 'center', gap: 'var(--space-inline-sm)', flex: 1, minWidth: 0, height: '100%', color: 'inherit', textDecoration: 'none' };
const ONE_LINE: CSSProperties = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' };
// Hàng chữ khít để hai dòng cộng dòng tiền vẫn nằm gọn trong 64: ở 320–375 câu còn thiếu xuống dòng thay vì bị cắt.
const TWO_LINES: CSSProperties = { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', lineHeight: 1.25, fontVariantNumeric: 'tabular-nums' };
const CTA: CSSProperties = {
  flex: '0 0 auto',
  minWidth: 0,
  paddingInline: 'var(--space-inline-sm)',
  borderRadius: 'var(--radius-control)',
  fontWeight: 600,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
};
