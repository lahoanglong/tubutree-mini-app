'use client';

import { ParcelHeader, ParcelLineNote } from '@/components/cart/parcel-header';
import { zonesInCart } from '@tubutree/shared-types';
import { Fragment, useState } from 'react';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { collapseCheckoutLines } from '@tubutree/app-core/commerce/checkout-display';
import type { LineAction, LineProblem } from '@tubutree/app-core/commerce/checkout-issues';
import { WaivedShippingValue } from '@/components/checkout/pickup-section';
import { ProductThumb } from '@/components/mini';
import { formatVnd, type CartLine } from '@/lib/shop-client';
import { fulfillerLabel, groupByFulfiller } from '@/lib/shipments';
import { ui } from '@/lib/guest-ui';
import { variationLabel } from '@/lib/variation-label';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';

/**
 * Khối dòng hàng và dòng tiền của trang thanh toán (điện thoại: "Sản phẩm (n)" như Mini App; từ md: danh sách chữ trong khung "Đơn hàng").
 * Dùng chung cho thanh toán của tài khoản và thanh toán không đăng nhập (`guest-checkout.tsx`).
 */

/** Đang tính lại báo giá: giữ số cũ nhưng mờ đi. */
export const RECALC_DIM = 'opacity-50';

export type CheckoutLineView = Pick<CartLine, 'id' | 'productName' | 'variationName' | 'quantity' | 'unitPrice' | 'total' | 'thumbnail'> & Partial<Pick<CartLine, 'flowerLine' | 'foodLine' | 'preorderLine' | 'fulfiller'>>;

/** Không có dòng lỗi nào (thanh toán không đăng nhập: giỏ lỗi thì máy chủ trả lỗi chung). */
export const NO_LINE_FIX: LineFixView = { problems: {}, pendingIds: [], errorFor: null, errorText: null, onFix: () => undefined };

export function Row({ label, value, green, valueGreen, ds, dim }: { label: React.ReactNode; value: React.ReactNode; green?: boolean; valueGreen?: boolean; ds?: string; dim?: boolean }) {
  return (
    <div
      data-ds={ds}
      className={`flex justify-between gap-2.5 py-1.5 text-sm md:mt-1 md:gap-2 md:py-0 ${green ? 'text-[color:var(--color-text-primary)] md:text-success-fg' : 'text-[color:var(--color-text-primary)]'} ${dim ? RECALC_DIM : ''}`}
    >
      <span className={`min-w-0 [overflow-wrap:anywhere] leading-[var(--type-body-sm-lh)] md:leading-5 text-[color:var(--color-text-secondary)] ${green ? 'md:text-inherit' : ''}`}>{label}</span>
      <span className={`text-[0.9375rem] font-semibold leading-[var(--type-body-sm-lh)] tabular-nums md:text-sm md:font-normal md:leading-5 ${green || valueGreen ? 'text-success-fg' : ''}`}>{value}</span>
    </div>
  );
}

export type ShipmentView = { key: string; itemIds: string[]; fulfiller: Parameters<typeof fulfillerLabel>[0]; shippingFee: number; shippingFeeWaived?: number };

// Danh sách chữ trong khung "Đơn hàng" từ md (điện thoại dùng MobileItems). Các dòng thấy được cộng với tiền dòng gập ra đúng "Tạm tính".
export function DesktopLines({ items, shipments, fix }: { items: CheckoutLineView[]; shipments: ShipmentView[] | null; fix: LineFixView }) {
  const [expanded, setExpanded] = useState(false);
  // Dòng lỗi nằm sau chỗ gập thì khách thấy nút đặt bị khoá mà không thấy lý do: có dòng lỗi thì mở hết.
  // Nhiều kiện cũng mở hết: gập theo thứ tự giỏ thì cả một kiện biến mất khỏi khung mà khách vẫn trả tiền cho nó.
  const parcels = groupByFulfiller(items);
  const { shown, hiddenCount, hiddenTotal } = collapseCheckoutLines(items, expanded || parcels.length > 1 || Object.keys(fix.problems).length > 0);
  // Lịch giao đọc theo cả kiện, kể cả dòng đang gập: dòng gập là món đặt trước mà đầu kiện ghi "Mai giao" là hứa sai.
  const parcelLines = (key: string) => parcels.find((p) => p.key === key)?.items ?? [];
  const cartHasZone = zonesInCart(items).length > 0;
  return (
    <div role="region" aria-label="Sản phẩm trong đơn" className="mt-2 hidden space-y-1 text-sm md:block">
      {shipments
        ? shipments.map((sh) => (
            <div key={sh.key} className="space-y-1 border-b border-[var(--color-border-subtle)] pb-2 last:border-b-0">
              <ParcelHeader as="h3" fulfiller={sh.fulfiller} lines={items.filter((it) => sh.itemIds.includes(it.id))} groups={shipments.length} cartHasZone={cartHasZone} />
              {items
                .filter((it) => sh.itemIds.includes(it.id))
                .map((it, _i, lines) => (
                  <LineRow key={it.id} item={it} lines={lines} fix={fix} />
                ))}
              <div className="flex justify-between gap-2 text-caption text-[color:var(--color-text-secondary)]">
                <span>Phí vận chuyển</span>
                {(sh.shippingFeeWaived ?? 0) > 0 ? (
                  <WaivedShippingValue originalFee={sh.shippingFee + (sh.shippingFeeWaived ?? 0)} note={fillCopy('checkout.shipWaived')} />
                ) : (
                  <span className="tabular-nums">{sh.shippingFee === 0 ? 'Miễn phí' : formatVnd(sh.shippingFee)}</span>
                )}
              </div>
            </div>
          ))
        : // Chưa có báo giá (hay báo giá lỗi, ví dụ địa chỉ ngoài TP.HCM): vẫn nhóm theo nơi giao để kiện Thực phẩm/Hoa giữ badge "Chỉ TP.HCM".
          groupByFulfiller(shown).map((g) => (
            <Fragment key={g.key}>
              <ParcelHeader as="h3" fulfiller={g.fulfiller} lines={parcelLines(g.key)} groups={parcels.length} cartHasZone={cartHasZone} />
              {g.items.map((it) => (
                <LineRow key={it.id} item={it} lines={parcelLines(g.key)} fix={fix} />
              ))}
            </Fragment>
          ))}
      {!shipments && (hiddenCount > 0 || expanded) && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="flex min-h-11 w-full items-center justify-between gap-2 text-left font-semibold text-[color:var(--color-text-brand)]"
        >
          <span>{expanded ? fillWebCopy('checkout.fewerLines') : fillWebCopy('checkout.moreLines', { n: hiddenCount })}</span>
          {!expanded && <span className="tabular-nums text-[color:var(--color-text-primary)]">{formatVnd(hiddenTotal)}</span>}
        </button>
      )}
    </div>
  );
}

function lineMeta(item: CheckoutLineView, qty: string): string {
  const label = variationLabel(item.variationName, 1, item.productName);
  return label ? `${label} · ${qty}` : qty;
}

function LineRow({ item, lines, fix }: { item: CheckoutLineView; lines: readonly CheckoutLineView[]; fix: LineFixView }) {
  const lineVariation = variationLabel(item.variationName, 1, item.productName);
  return (
    <>
      <div data-testid="checkout-line" className="flex justify-between gap-2">
        <span className="min-w-0 text-[color:var(--color-text-secondary)]">
          <span className="block break-words">{item.productName}</span>
          <span className="block text-caption tabular-nums text-[color:var(--color-text-tertiary)]">
            {lineVariation && <span>{lineVariation}</span>}
            {lineVariation ? ' · ' : ''}×{item.quantity}
          </span>
          <ParcelLineNote line={item} lines={lines} />
        </span>
        <span className="shrink-0 tabular-nums text-[color:var(--color-text-primary)]">{formatVnd(item.total)}</span>
      </div>
      <LineProblemNote id={item.id} fix={fix} />
    </>
  );
}

/** Lỗi của một dòng hàng ngay dưới dòng đó, kèm nút sửa nhanh (bỏ dòng, giảm về số còn). */
export interface LineFixView {
  problems: Record<string, LineProblem>;
  pendingIds: string[];
  errorFor: string | null;
  errorText: string | null;
  onFix: (id: string, fix: LineAction) => void;
}

function LineProblemNote({ id, fix }: { id: string; fix: LineFixView }) {
  const problem = fix.problems[id];
  if (!problem) return null;
  const busy = fix.pendingIds.includes(id);
  return (
    <div data-testid="checkout-line-problem" role="alert" className="mt-1 flex flex-wrap items-center justify-between gap-2">
      <span className="text-caption text-danger-fg">{fix.errorFor === id && fix.errorText ? fix.errorText : problem.text}</span>
      <button
        type="button"
        className={ui.btnSecondary}
        aria-busy={busy || undefined}
        aria-disabled={busy || undefined}
        onClick={() => {
          // Khoá ref của `useLockedMutation` mất khi trang gắn lại (rời giỏ rồi quay về lúc lệnh còn bay): báo bận lấy từ bộ nhớ chung nên chặn ở đây.
          if (busy) return;
          fix.onFix(id, problem.fix);
        }}
      >
        {problem.fixLabel}
      </button>
    </div>
  );
}

// Khối "Sản phẩm (n)" của Mini App (checkout.tsx): ảnh 48px, tên tối đa hai dòng, phân loại, đơn giá × số lượng, thành tiền. Chỉ hiện ở điện thoại;
// từ md danh sách chữ trong khung "Đơn hàng" giữ nguyên. `lead`: khối đứng đầu thanh toán không đăng nhập, hiện tới dưới lg (cột "Đơn hàng" nằm
// cạnh biểu mẫu chỉ có từ lg) và mỗi kiện gập còn một món để biểu mẫu không bị đẩy xuống. Gập trong từng kiện: gập chung cả giỏ thì món Tubu bị ẩn
// lại nằm dưới tên kiện cuối, đọc như món đó do gian hàng kia giao.
export function MobileItems({
  items,
  shipments,
  splitNote,
  fix,
  lead = false,
}: {
  items: CheckoutLineView[];
  shipments: ShipmentView[] | null;
  splitNote: string | null;
  fix: LineFixView;
  lead?: boolean;
}) {
  const [openKeys, setOpenKeys] = useState<string[]>([]);
  if (items.length === 0) return null;
  const count = items.reduce((sum, it) => sum + it.quantity, 0);
  const groups = shipments
    ? shipments.map((sh) => ({ key: sh.key, shipment: sh, fulfiller: sh.fulfiller, lines: items.filter((it) => sh.itemIds.includes(it.id)) }))
    : // Chưa có báo giá (hay một kiện Tubu): nhóm theo nơi giao của dòng giỏ để kiện Thực phẩm/Hoa có badge lịch giao ngay từ đầu.
      groupByFulfiller(items).map((g) => ({ key: g.key, shipment: null, fulfiller: g.fulfiller, lines: g.items }));
  const cartHasZone = zonesInCart(items).length > 0;
  const folded = groups.map((g) => {
    const expanded = openKeys.includes(g.key);
    return { ...g, expanded, ...collapseCheckoutLines(g.lines, !lead || expanded, 1) };
  });
  return (
    <div className={lead ? 'lg:hidden' : 'md:hidden'}>
      {/* "Sản phẩm (n)" và số kiện cùng một dòng; lịch giao từng kiện nằm ở badge đầu kiện. */}
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-ui text-sm font-semibold leading-5">Sản phẩm ({count})</h2>
        {splitNote && <span data-testid="parcel-summary" className="text-caption text-[color:var(--color-text-secondary)]">{splitNote}</span>}
      </div>
      <div className="mt-2.5 space-y-3">
        {folded.map((g) => (
          <section key={g.key} aria-label={g.shipment ? fulfillerLabel(g.shipment.fulfiller) : 'Sản phẩm sẽ mua'}>
            <ParcelHeader spaced fulfiller={g.fulfiller} lines={g.lines} groups={groups.length} cartHasZone={cartHasZone} />
            <div className="space-y-3">
              {g.shown.map((it) => (
                <div key={it.id} className="flex items-center gap-2.5">
                  <ProductThumb src={it.thumbnail} alt={it.productName} size={48} />
                  <div className="min-w-0 flex-1">
                    <div className="break-words text-sm">{it.productName}</div>
                    {/* Phân loại và đơn giá × số lượng chung một dòng chú thích (cùng Mini App). */}
                    <div className="text-caption tabular-nums text-[color:var(--color-text-tertiary)]">
                      {lineMeta(it, `${formatVnd(it.unitPrice)} × ${it.quantity}`)}
                    </div>
                    <ParcelLineNote line={it} lines={g.lines} />
                    <LineProblemNote id={it.id} fix={fix} />
                  </div>
                  <div className="whitespace-nowrap text-sm font-semibold tabular-nums">{formatVnd(it.total)}</div>
                </div>
              ))}
            </div>
            {g.shipment && (
              <div className="mt-1.5 flex justify-between text-sm">
                <span className="text-[color:var(--color-text-secondary)]">Phí vận chuyển</span>
                {(g.shipment.shippingFeeWaived ?? 0) > 0 ? (
                  <WaivedShippingValue originalFee={g.shipment.shippingFee + (g.shipment.shippingFeeWaived ?? 0)} note={fillCopy('checkout.shipWaived')} />
                ) : (
                  <span className={g.shipment.shippingFee === 0 ? 'text-success-fg' : ''}>
                    {g.shipment.shippingFee === 0 ? 'Miễn phí' : formatVnd(g.shipment.shippingFee)}
                  </span>
                )}
              </div>
            )}
            {lead && (g.hiddenCount > 0 || g.expanded) && (
              <button
                type="button"
                aria-expanded={g.expanded}
                onClick={() => setOpenKeys((keys) => (keys.includes(g.key) ? keys.filter((k) => k !== g.key) : [...keys, g.key]))}
                className="mt-1 flex min-h-11 w-full items-center justify-between gap-2 text-left text-sm font-semibold text-[color:var(--color-text-brand)]"
              >
                <span>{g.expanded ? fillWebCopy('checkout.fewerLines') : fillWebCopy('checkout.moreItems', { n: g.hiddenCount })}</span>
                {!g.expanded && <span className="tabular-nums text-[color:var(--color-text-primary)]">{formatVnd(g.hiddenTotal)}</span>}
              </button>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}

