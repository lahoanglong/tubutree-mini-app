'use client';

import { useState } from 'react';
import { ChevronDown, ChevronUp, FileText, History, MapPin, Users } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CopyButton } from '@/components/copy-button';
import { getOrderStatusHistory, INVOICE_URL_MAX, issueOrderInvoice, type AdminOrder } from '@/lib/admin-client';
import { actorLabel, canIssueInvoice, formatShippingAddress, invoiceStatusLabel, invoiceUrlError } from '@/lib/admin-order-detail';
import { safeHttpsLink } from '@/lib/admin-pickers';
import { ORDER_STATUS_LABELS } from '@/lib/export-csv';
import { useConfirm } from './confirm-dialog';
import { BTN_LINK, INPUT_CLASS, Notice, ToneBadge, Field } from './ui';
import { formatDateTime } from '@/lib/format-date';
import { COMMISSION_STATUS, getOrderReferral } from '@/lib/commission-rates';
import { formatCount } from '@/lib/checkout-points';
import { discountRows } from '@/lib/order-view';
import { formatVnd } from '@/lib/shop-client';
import { actionErrorText, loadErrorText } from '@/lib/admin-error-text';
import { settleWithin } from '@/lib/settle-within';
import { reloadWhenStale } from '@/lib/stale-write-rejection';
import { useLockedMutation } from '@/components/game/use-locked-mutation';
import { invoiceBreakdownOf, PAYMENT_DISCOUNT_LABEL, TRADE_DISCOUNT_LABEL } from '@tubutree/shared-types';

const statusText = (s: string) => ORDER_STATUS_LABELS[s] ?? s;

/** null khi đơn không có `subtotal` (bản API cũ): thiếu tiền hàng thì các dòng không cộng lại được thành tổng. */
function breakdownOf(order: AdminOrder) {
  if (typeof order.subtotal !== 'number') return null;
  return invoiceBreakdownOf({
    subtotal: order.subtotal,
    discount: order.discount ?? order.discountTotal ?? 0,
    shippingFee: order.shippingFee,
    couponDiscount: order.couponDiscount,
    comboDiscount: order.comboDiscount,
    tierDiscount: order.tierDiscount,
    pointsDiscount: order.pointsDiscount,
    pointsUsed: order.pointsUsed,
  });
}

/** Các khoản giảm ngoài Điểm Xanh, cùng tên với màn đơn của khách. Đơn đại lý chỉ có một khoản: chiết khấu thương mại. */
function tradeDiscountRows(order: AdminOrder, amount: number): { label: string; amount: number }[] {
  if (order.type === 'DEALER') return amount > 0 ? [{ label: TRADE_DISCOUNT_LABEL, amount }] : [];
  return discountRows({
    discount: amount,
    couponCode: order.couponCode,
    couponDiscount: order.couponDiscount,
    comboDiscount: order.comboDiscount,
    tierDiscount: order.tierDiscount,
    source: order.source,
  });
}

const pointsSuffix = (order: AdminOrder) => ((order.pointsUsed ?? 0) > 0 ? ` (${formatCount(order.pointsUsed!)} điểm)` : '');

/** Mã miễn phí giao không trừ vào tiền hàng nên không có dòng giảm nào: nêu mã ở dòng phí giao. */
const codeWithoutDiscount = (order: AdminOrder) => (order.couponCode && !order.couponDiscount ? `Đã dùng mã ${order.couponCode}` : undefined);

type MoneyRow = { key: string; label: string; value: string; detail?: string; strong?: boolean };

function MoneyRows({ rows }: { rows: MoneyRow[] }) {
  return (
    <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-xs tabular-nums text-stone-700">
      {rows.map((r) => (
        <div key={r.key} data-invoice-row={r.key} className="contents">
          <dt className={`min-w-0 break-words ${r.strong ? 'font-semibold text-stone-900' : ''}`}>
            {r.label}
            {r.detail && <span className="block text-stone-500">{r.detail}</span>}
          </dt>
          <dd className={`text-right ${r.strong ? 'font-semibold text-stone-900' : ''}`}>{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Tiền của đơn cho nhân viên không xem hoá đơn (CSKH, kho): trả lời được khách vì sao ra số tiền này. Người xem được hoá đơn đã có
 * `OrderInvoiceBreakdown`, không hiện cả hai. Phí giao 0đ vẫn hiện để phân biệt miễn phí giao với thiếu số liệu.
 */
export function OrderMoneySummary({ order }: { order: AdminOrder }) {
  const b = breakdownOf(order);
  if (!b) return null;
  const rows: MoneyRow[] = [
    { key: 'goods', label: 'Tiền hàng', value: formatVnd(b.goodsSubtotal) },
    ...tradeDiscountRows(order, b.tradeDiscountAmount).map((r) => ({ key: r.label, label: r.label, value: `-${formatVnd(r.amount)}` })),
    ...(b.pointsDiscountAmount > 0 ? [{ key: 'points', label: `Điểm Xanh${pointsSuffix(order)}`, value: `-${formatVnd(b.pointsDiscountAmount)}` }] : []),
    { key: 'ship', label: 'Phí giao hàng', detail: codeWithoutDiscount(order), value: formatVnd(b.shippingFee) },
    { key: 'total', label: 'Tổng tiền', value: formatVnd(order.total), strong: true },
  ];
  return (
    <section aria-label="Tiền của đơn" className="rounded-card border border-stone-200 bg-stone-0 p-3">
      <div className="text-xs font-semibold uppercase text-stone-600">Tiền của đơn</div>
      <MoneyRows rows={rows} />
    </section>
  );
}

/**
 * Hoá đơn bán hàng theo chuẩn kế toán: tiền hàng đủ đơn giá gốc, chiết khấu thương mại là một dòng giảm riêng, rồi tổng cộng hoá đơn.
 * Chiết khấu thanh toán không bao giờ nằm ở đây: nó phát sinh lúc thu tiền và nằm ở khối Công nợ đại lý.
 */
export function OrderInvoiceBreakdown({ order }: { order: AdminOrder }) {
  const b = breakdownOf(order);
  if (!b) return null;
  const parts = tradeDiscountRows(order, b.tradeDiscountAmount);
  // Đơn đại lý và đơn cũ chỉ có tổng giảm: không có tên khoản nào để nói thêm ngoài nhãn chiết khấu thương mại.
  const named = order.type !== 'DEALER' && ((order.couponDiscount ?? 0) + (order.comboDiscount ?? 0) + (order.tierDiscount ?? 0) > 0 || order.source === 'subscription');
  const tradeDetail = !named || parts.length === 0 ? undefined : parts.length === 1 ? parts[0]!.label : parts.map((r) => `${r.label}: ${formatVnd(r.amount)}`).join(' · ');
  const rows: MoneyRow[] = [
    { key: 'goods', label: 'Tổng tiền hàng', value: formatVnd(b.goodsSubtotal) },
    { key: 'trade', label: TRADE_DISCOUNT_LABEL, detail: tradeDetail, value: b.tradeDiscountAmount > 0 ? `-${formatVnd(b.tradeDiscountAmount)}` : formatVnd(0) },
    ...(b.pointsDiscountAmount > 0 ? [{ key: 'points', label: `Quy đổi Điểm Xanh${pointsSuffix(order)}`, value: `-${formatVnd(b.pointsDiscountAmount)}` }] : []),
    ...(b.shippingFee > 0 || codeWithoutDiscount(order) ? [{ key: 'ship', label: 'Phí giao hàng', detail: codeWithoutDiscount(order), value: formatVnd(b.shippingFee) }] : []),
    { key: 'total', label: 'Tổng cộng hoá đơn', value: formatVnd(b.invoiceTotal), strong: true },
  ];
  return (
    <section aria-label="Hoá đơn bán hàng" data-order-invoice-breakdown className="rounded-card border border-stone-200 bg-stone-0 p-3">
      <div className="flex items-center gap-2">
        <FileText className="h-4 w-4 text-stone-500" aria-hidden />
        <span className="text-xs font-semibold uppercase text-stone-600">Hoá đơn bán hàng</span>
      </div>
      <MoneyRows rows={rows} />
      <p className="mt-2 text-[11px] text-stone-500">
        Đơn giá từng sản phẩm giữ nguyên. {PAYMENT_DISCOUNT_LABEL} (trả sớm, đúng hạn) không giảm hoá đơn: ghi lúc thu tiền ở khối Công nợ đại lý.
      </p>
    </section>
  );
}

/** Địa chỉ giao (ảnh chụp lúc đặt) để CSKH tra mà không phải vào DB. */
export function OrderShippingAddress({ order }: { order: AdminOrder }) {
  const addr = formatShippingAddress(order.shippingAddress);
  return (
    <section aria-label="Địa chỉ giao hàng" className="rounded-card border border-stone-200 bg-stone-0 p-3">
      <div className="flex items-center gap-2">
        <MapPin className="h-4 w-4 text-stone-500" aria-hidden />
        <span className="text-xs font-semibold uppercase text-stone-600">Địa chỉ giao hàng</span>
      </div>
      {addr ? (
        <div className="mt-2 space-y-0.5 text-xs text-stone-700">
          {(addr.recipient || addr.phone) && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-stone-900">{addr.recipient || 'Người nhận'}</span>
              {addr.phone && (
                <>
                  <span>{addr.phone}</span>
                  <CopyButton text={addr.phone} label="Chép SĐT" />
                </>
              )}
            </div>
          )}
          {addr.line && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 break-words">{addr.line}</span>
              <CopyButton text={addr.line} label="Chép địa chỉ" />
            </div>
          )}
        </div>
      ) : (
        <p className="mt-2 text-xs text-stone-500">Đơn này chưa có địa chỉ giao hàng được ghi lại.</p>
      )}
    </section>
  );
}

/** Sổ ghi vết: ai đổi trạng thái đơn, từ đâu sang đâu, lúc nào. Chỉ tải khi mở. */
export function OrderStatusHistory({ order }: { order: AdminOrder }) {
  const [open, setOpen] = useState(false);
  const q = useQuery({
    queryKey: ['admin-order-history', order.id],
    queryFn: () => getOrderStatusHistory(order.id || order.code),
    enabled: open,
  });
  return (
    <section aria-label="Lịch sử trạng thái đơn" className="rounded-card border border-stone-200 bg-stone-0 p-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[44px] w-full items-center gap-2 rounded-control text-left"
      >
        <History className="h-4 w-4 text-stone-500" aria-hidden />
        <span className="text-xs font-semibold uppercase text-stone-600">Lịch sử trạng thái</span>
        {open ? <ChevronUp className="ml-auto h-4 w-4 text-stone-500" aria-hidden /> : <ChevronDown className="ml-auto h-4 w-4 text-stone-500" aria-hidden />}
      </button>
      {open && (
        <div className="mt-1">
          {q.isLoading && <p className="text-xs text-stone-500">Đang tải lịch sử…</p>}
          {q.isError && (
            <p role="alert" className="text-xs text-danger-fg">
              {loadErrorText(q.error)}{' '}
              <button type="button" className={`${BTN_LINK} text-xs`} onClick={() => void q.refetch()}>
                Thử lại
              </button>
            </p>
          )}
          {q.data && q.data.history.length === 0 && <p className="text-xs text-stone-500">Chưa có lịch sử đổi trạng thái.</p>}
          {q.data && q.data.history.length > 0 && (
            <ol className="space-y-2 border-l border-stone-200 pl-3">
              {q.data.history.map((h) => (
                <li key={h.id} className="text-xs text-stone-700">
                  <div className="flex flex-wrap items-center gap-x-2">
                    <span className="font-medium text-stone-900">
                      {statusText(h.fromStatus)} → {statusText(h.toStatus)}
                    </span>
                    <span className="text-stone-500">{formatDateTime(h.createdAt)}</span>
                  </div>
                  <div className="text-stone-500">{actorLabel(h)}</div>
                  {h.note && <div className="break-words text-stone-600">{h.note}</div>}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * Người giới thiệu + hoa hồng CTV của đơn (D3-07): admin trả lời CTV "đơn X có hoa hồng không, bao nhiêu" mà không phải tra
 * DB. Chỉ ADMIN: API `GET /admin/orders/:id/referral` là @Roles('ADMIN') và trang admin chỉ render panel cho admin (nhân viên
 * CSKH/kế toán không thấy). Chỉ hiện khi đơn có CTV hoặc gian hàng được ghi công. Có người giới thiệu mà không có dòng hoa hồng
 * là bình thường khi hàng chưa có %, bị chặn CTV, là hàng ký gửi của chính người giới thiệu, người giới thiệu không phải CTV/đại
 * lý, hoặc CTV tự mua — giải thích ngay tại chỗ để không ai đi "sửa" nhầm.
 */
export function OrderReferralPanel({ order }: { order: AdminOrder }) {
  const has = !!(order.referrerUserId || order.storefrontId);
  const q = useQuery({
    queryKey: ['admin-order-referral', order.id],
    queryFn: () => getOrderReferral(order.id || order.code),
    enabled: has,
  });
  if (!has) return null;
  const r = q.data;
  return (
    <section aria-label="Giới thiệu và hoa hồng CTV" className="rounded-card border border-stone-200 bg-stone-0 p-3">
      <div className="flex items-center gap-2">
        <Users className="h-4 w-4 text-stone-500" aria-hidden />
        <span className="text-xs font-semibold uppercase text-stone-600">Giới thiệu & hoa hồng</span>
      </div>
      {q.isLoading && <p className="mt-2 text-xs text-stone-500">Đang tải…</p>}
      {q.isError && (
        <p role="alert" className="mt-2 text-xs text-danger-fg">
          {loadErrorText(q.error)}{' '}
          <button type="button" className={`${BTN_LINK} text-xs`} onClick={() => void q.refetch()}>
            Thử lại
          </button>
        </p>
      )}
      {r && (
        <div className="mt-2 space-y-1.5 text-xs text-stone-700">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
            <div className="flex flex-wrap items-center gap-2">
              <dt className="text-stone-500">Người giới thiệu:</dt>
              <dd className="font-medium text-stone-900">
                {r.referrer ? (
                  <>
                    {r.referrer.fullName ?? 'Chưa có tên'} · mã <span className="font-mono">{r.referrer.referralCode}</span>
                    {r.referrer.phone ? ` · ${r.referrer.phone}` : ''}
                  </>
                ) : (
                  'Không có'
                )}
              </dd>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <dt className="text-stone-500">Gian hàng:</dt>
              <dd className="font-medium text-stone-900">
                {r.storefront ? `${r.storefront.title} (/s/${r.storefront.slug})` : r.storefrontSlug ? `/s/${r.storefrontSlug}` : 'Không có'}
              </dd>
            </div>
          </dl>
          {r.placedForCustomer && <p className="text-stone-500">Đơn lên hộ khách — người lên đơn được ghi là người giới thiệu.</p>}
          {r.commissions.length > 0 ? (
            <ul className="space-y-1">
              {r.commissions.map((c) => (
                <li key={c.id} data-order-commission className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-stone-900">{formatVnd(c.amount)}</span>
                  <ToneBadge tone={COMMISSION_STATUS[c.status]?.tone ?? 'neutral'}>{COMMISSION_STATUS[c.status]?.label ?? c.status}</ToneBadge>
                  <span className="text-stone-500">
                    {c.affiliateName ?? 'CTV'} · tính trên {formatVnd(c.commissionableTotal)} tiền hàng có %
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-stone-500">
              {r.selfReferral
                ? 'Không có hoa hồng: người giới thiệu cũng là người mua.'
                : r.referrer && r.referrerEligible === false && r.placedForCustomer
                  ? 'Không có hoa hồng: người lên đơn hộ không phải CTV/đại lý (admin/nhân viên lên hộ không hưởng hoa hồng).'
                : r.referrer && r.referrerEligible === false
                  ? 'Không có hoa hồng: người giới thiệu không phải CTV/đại lý. Khách thường chia sẻ link chỉ nhận điểm giới thiệu bạn bè.'
                  : r.referrer
                  ? 'Không có hoa hồng: lúc đặt đơn, các sản phẩm chưa có % hoa hồng, bị chặn CTV, hoặc là hàng ký gửi của chính người giới thiệu. Đặt % bây giờ chỉ áp cho đơn mới.'
                  : 'Đơn qua gian hàng nhưng không có CTV được ghi công.'}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * Đơn khách yêu cầu hoá đơn VAT: thông tin xuất hoá đơn + ghi nhận "Đã xuất hoá đơn" (kèm link nếu có). Hệ thống chưa
 * tự gọi nhà cung cấp hoá đơn điện tử — kế toán phát hành ở hệ thống hoá đơn rồi ghi nhận tại đây; BE báo khách
 * (INVOICE_ISSUED) giống webhook Pancake. Luật + lỗi 400 của BE hiện NGUYÊN VĂN.
 */
export function OrderInvoicePanel({ order }: { order: AdminOrder }) {
  const qc = useQueryClient();
  const [url, setUrl] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const { confirm, dialog } = useConfirm();

  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['admin-orders'] }), qc.invalidateQueries({ queryKey: ['admin-invoice-pending-count'] })]);
  // Khoá giữ tới khi đơn làm mới về (tối đa 4 giây): nhả sớm thì nút còn hiện với đơn chưa xuất hoá đơn và bấm lại được.
  const mut = useLockedMutation({
    mutationFn: (link: string) => issueOrderInvoice(order.id || order.code, link),
    onSuccess: (r) => {
      setMsg({ ok: true, text: r.message });
      setUrl('');
      return settleWithin(refresh());
    },
    onError: (e: unknown, link) => {
      setMsg({ ok: false, text: actionErrorText(e) });
      // Có gõ link thì 400 có thể là link bị máy chủ từ chối (tên miền không được phép: danh sách nằm ở env, client không biết): lỗi nhập liệu, không tải lại.
      return reloadWhenStale(e, refresh, link.trim() !== '');
    },
  });

  const req = order.invoiceRequest;
  if (!req) return null;
  const status = invoiceStatusLabel(order.invoiceStatus) ?? { label: 'Chưa xử lý', tone: 'neutral' as const };
  const closed = order.status === 'CANCELLED' || order.status === 'RETURNED';
  const refunded = order.paymentStatus === 'REFUNDED';
  const issuable = canIssueInvoice(order);
  const safeInvoiceUrl = safeHttpsLink(order.invoiceUrl);

  const onIssue = async () => {
    if (mut.isPending) return;
    const err = invoiceUrlError(url);
    if (err) return setMsg({ ok: false, text: err });
    setMsg(null);
    const ok = await confirm({
      title: 'Xác nhận đã xuất hoá đơn',
      message:
        `Ghi nhận đã xuất hoá đơn VAT cho đơn ${order.code} (${req.companyName ?? 'khách'}, MST ${req.taxCode ?? '—'})?\n\n` +
        'Đơn chuyển sang "Đã xuất hoá đơn" và khách được báo trong mục Thông báo. Chỉ bấm khi hoá đơn đã được phát hành ở hệ thống hoá đơn điện tử.',
      confirmLabel: 'Đã xuất hoá đơn',
    });
    if (!ok) return;
    mut.mutate(url);
  };

  return (
    <section aria-label="Hoá đơn VAT" className="rounded-card border border-stone-200 bg-stone-0 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <FileText className="h-4 w-4 text-stone-500" aria-hidden />
        <span className="text-xs font-semibold uppercase text-stone-600">Hoá đơn VAT</span>
        <ToneBadge tone={status.tone}>{status.label}</ToneBadge>
      </div>

      <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
        <div className="flex flex-wrap items-center gap-2">
          <dt className="text-stone-500">Mã số thuế:</dt>
          <dd className="flex items-center gap-1.5 font-mono font-semibold text-stone-800">
            {req.taxCode ?? '—'}
            {req.taxCode && <CopyButton text={req.taxCode} label="Chép" />}
          </dd>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <dt className="text-stone-500">Email nhận hoá đơn:</dt>
          <dd className="break-all text-stone-800">{req.email ?? '—'}</dd>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
          <dt className="text-stone-500">Công ty:</dt>
          <dd className="font-medium text-stone-800">{req.companyName ?? '—'}</dd>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
          <dt className="text-stone-500">Địa chỉ:</dt>
          <dd className="min-w-0 break-words text-stone-800">{req.address ?? '—'}</dd>
        </div>
        {order.invoiceUrl && (
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <dt className="text-stone-500">Link hoá đơn:</dt>
            <dd className="min-w-0 break-all">
              {safeInvoiceUrl ? (
                <a href={safeInvoiceUrl} target="_blank" rel="noopener noreferrer" className="text-forest-700 underline hover:text-forest-800">
                  {order.invoiceUrl}
                </a>
              ) : (
                <span className="text-stone-800">{order.invoiceUrl}</span>
              )}
            </dd>
          </div>
        )}
      </dl>

      {(closed || refunded) && order.invoiceStatus !== 'ISSUED' && (
        <div className="mt-2">
          <Notice tone="warning">{closed ? 'Đơn đã huỷ/trả — không xuất hoá đơn VAT.' : 'Đơn đã hoàn tiền — không xuất hoá đơn VAT.'}</Notice>
        </div>
      )}

      {issuable && (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <Field label="Link hoá đơn điện tử (tuỳ chọn)" className="min-w-0 flex-1">
            <input
              type="url"
              aria-label="Link hoá đơn điện tử (tuỳ chọn)"
              placeholder="https://…"
              maxLength={INVOICE_URL_MAX}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              readOnly={mut.isPending}
              aria-busy={mut.isPending || undefined}
              className={`${INPUT_CLASS} min-h-[44px]`}
            />
          </Field>
          <button
            type="button"
            onClick={onIssue}
            aria-busy={mut.isPending || undefined}
            aria-disabled={mut.isPending || undefined}
            className="min-h-[44px] rounded-control bg-forest-600 px-4 text-sm font-medium text-stone-0 hover:bg-forest-700 aria-disabled:opacity-60"
          >
            {mut.isPending ? 'Đang ghi nhận…' : 'Đã xuất hoá đơn'}
          </button>
        </div>
      )}
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={`mt-2 text-xs ${msg.ok ? 'text-success-fg' : 'text-danger-fg'}`}>
          {msg.text}
        </p>
      )}
      {dialog}
    </section>
  );
}
