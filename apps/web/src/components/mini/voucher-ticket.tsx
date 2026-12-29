'use client';

// Nguồn: apps/miniapp/src/components/ui/voucher-ticket.tsx
import { Fragment, useId, useRef, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { Copy, Store, Tag, Truck, type LucideIcon } from 'lucide-react';
import type { VoucherView } from '@tubutree/app-core/commerce/voucher';
import { fillCopy } from '@tubutree/app-core/shop-copy';

export interface VoucherTicketProps {
  voucher: VoucherView;
  /** ticket: Ưu đãi, Mã giảm giá (~88px) · chip: PDP, giỏ, trang shop · row: chỗ chọn mã ở thanh toán · line: trang chiến dịch, cả dòng là nút chép mã (bỏ qua `onDetail`, `reason`, `selected`, `saving`). */
  variant: 'ticket' | 'chip' | 'row' | 'line';
  /**
   * Nút duy nhất của phiếu: Lưu mã / Dùng ngay. Bỏ qua ở mã đã dùng, hết hạn, hết lượt.
   * `ariaLabel`: tên đọc khi nhãn ngắn ("Dùng") không đủ phân biệt các phiếu cùng danh sách.
   * `busy`: nút này đang chạy (aria-busy); `disabled`: nơi gọi đang khoá cả danh sách vì thao tác khác đang chạy (aria-disabled, không aria-busy).
   */
  primary?: { label: string; onClick: () => void; busy?: boolean; disabled?: boolean; ariaLabel?: string };
  /** Có thì phần thân (tiêu đề, điều kiện, hạn) là nút mở chi tiết, đứng cạnh nút chính chứ không bao nó. */
  onDetail?: () => void;
  /**
   * Lý do chưa dùng được hoặc điều còn thiếu ("Mua thêm 50k để dùng"). Hiện ở mọi trạng thái trừ đã dùng, hết hạn, hết lượt (nhãn trạng thái đã nói đủ);
   * nút chỉ khoá khi trạng thái là ineligible, nên mã còn dùng được kèm lý do (sheet Ưu đãi: mua thêm mới dùng) vẫn bấm được.
   */
  reason?: string;
  /** Mã đang được chọn cho đơn: chữ "Đang dùng" (không chỉ màu); nút chính do nơi gọi đặt là "Bỏ chọn". */
  selected?: boolean;
  /** Mức giảm máy chủ báo cho đơn này ("Giảm 30.000đ cho đơn này"), tông thành công. */
  saving?: string;
  /** Sắp hết hạn: dòng hạn dùng tông cảnh báo (chữ vẫn là "Còn 2 ngày", không chỉ màu). */
  expiring?: boolean;
  /** Chỉ cho `ticket` không có `onDetail`: bấm đâu trên phiếu cũng là bấm nút chính, trừ chữ mã để khách chép (Quà của tôi). */
  wholeTap?: boolean;
}

const KIND: Record<VoucherView['kind'], { icon: LucideIcon; stubBg: string; stubFg: string; bodyBg: string; fg: string; edge: string }> = {
  discount: { icon: Tag, stubBg: 'var(--color-voucher-stub-bg)', stubFg: 'var(--color-voucher-stub-fg)', bodyBg: 'var(--color-voucher-bg)', fg: 'var(--color-voucher-fg)', edge: 'var(--color-voucher-edge)' },
  freeship: { icon: Truck, stubBg: 'var(--color-voucher-ship-bg)', stubFg: 'var(--color-voucher-ship-fg)', bodyBg: 'var(--color-status-success-bg)', fg: 'var(--color-status-success-fg)', edge: 'var(--color-voucher-ship-bg)' },
  shop: { icon: Store, stubBg: 'var(--color-voucher-shop-stub-bg)', stubFg: 'var(--color-voucher-shop-stub-fg)', bodyBg: 'var(--color-voucher-shop-bg)', fg: 'var(--color-voucher-shop-fg)', edge: 'var(--color-voucher-shop-edge)' },
};

const STAMP: Partial<Record<VoucherView['state'], () => string>> = {
  used: () => fillCopy('coupon.used'),
  expired: () => fillCopy('coupon.expired'),
  soldout: () => fillCopy('coupon.outOfQuota'),
};

const TITLE_CLAMP: CSSProperties = { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' };
const TITLE_ONE_LINE: CSSProperties = { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
// Mask chỉ đọc độ trong suốt nên màu là `black` (không phải màu vẽ, không đi qua token). Hai nửa vòng khuyết ở mép trên và dưới cuống (răng cưa vé): hai lớp mask phủ mỗi lớp nửa chiều cao, cộng lại thành một vé liền.
const NOTCH = 'radial-gradient(circle at 64px 0, transparent 6px, black 6.5px) top / 100% 51% no-repeat, radial-gradient(circle at 64px 100%, transparent 6px, black 6.5px) bottom / 100% 51% no-repeat';

/**
 * Phiếu mã giảm giá dùng chung (thay ba kiểu vẽ rời: coupon-card, chip PDP, phiếu trang thương hiệu). Một nút chính; răng cưa và
 * vạch đứt chỉ để trang trí (a11y B6), mọi thông tin quan trọng là chữ. Mã không dùng được viết lý do bằng chữ và nút `aria-disabled`
 * (vẫn Tab tới được, đọc được lý do) thay vì `disabled`.
 */
export function VoucherTicket({ voucher: v, variant, primary, onDetail, reason, selected, saving, expiring, wholeTap }: VoucherTicketProps) {
  const uid = useId();
  const palette = KIND[v.kind];
  const inactive = v.state === 'used' || v.state === 'expired' || v.state === 'soldout';
  const ineligible = v.state === 'ineligible';
  const stamp = STAMP[v.state]?.() ?? null;
  // Chip: tiêu đề + điều kiện cắt hai dòng (chữ phụ của khuyến mãi thương hiệu hay kết bằng "với mã X" và có thể dài hơn hai dòng), nên mã đứng ở hàng riêng dưới điều kiện, không nằm
  // trong phần bị cắt: phụ đề dài đến đâu mã vẫn thấy nguyên. Ticket/row thêm mã vào meta/hàng đáy: không cắt gì, hàng hẹp thì mã xuống dòng nguyên khối (không bao giờ "500…" làm khách đọc nhầm số).
  const chipCode = variant === 'chip' && Boolean(v.code);
  const showCode = variant !== 'chip' && Boolean(v.code);
  // Tên admin đặt là chữ tự do, có thể dài: chip một dòng không có chỗ cho nó. Ở ticket tên đứng ở hàng riêng NGAY DƯỚI nhãn, trước điều kiện (mảnh "cho 3 đơn" chỉ đọc được liền sau nhãn; đặt sau điều kiện thì khách đọc thành "Đơn từ 100k cho 3 đơn"), tối đa hai dòng, "…" khi quá; hàng chọn mã (row) giữ tên trong dòng meta, SAU điều kiện: tên đã bỏ phần đầu chép nhãn ("cho 3 đơn") là mảnh chữ thường chỉ đọc được
  // ngay dưới nhãn hoặc sau điều kiện, đứng đầu dòng thì thành mảnh lơ lửng.
  const name = variant !== 'chip' ? v.name : null;
  const ticket = variant === 'ticket';
  const metaName = ticket ? null : name;
  // Ở ticket mã đứng ở hàng đáy cạnh hạn dùng (để phiếu có tên, mã dài hay hạn dùng không cao hơn phiếu trơn quá một dòng); row giữ mã trong dòng meta.
  const codeInMeta = showCode && !ticket;
  const showMeta = Boolean(metaName) || Boolean(v.condition) || codeInMeta;
  const showExpiry = !inactive && v.expiry !== '';
  const showQuota = !inactive && variant !== 'chip' && Boolean(v.quota);
  const captionStyle: CSSProperties = { fontSize: 'var(--type-caption-size)', lineHeight: 'var(--type-caption-lh)' };
  const expiryNode = showExpiry && (
    <span data-testid="voucher-expiry" style={{ ...captionStyle, color: expiring ? 'var(--color-status-warning-fg)' : 'var(--color-text-tertiary)' }}>
      {v.expiry}
    </span>
  );
  const quotaNode = showQuota && (
    <span data-testid="voucher-quota" style={{ ...captionStyle, fontWeight: 600, color: 'var(--color-status-warning-fg)' }}>
      {v.quota}
    </span>
  );
  const showPrimary = primary && !inactive;
  const cover = Boolean(wholeTap && showPrimary && ticket && !onDetail);
  // Lớp phủ của `wholeTap` che hết chữ: mã phải nổi lên trên thì khách mới bôi đen, nhấn giữ để chép được. Đệm dọc chỉ nới chỗ đặt ngón tay, không đẩy dòng.
  // Mã đổi quà dài tới 23 ký tự, phải xuống dòng trong cột chữ: tràn ngang thì nó nằm đè lên nút và chặn cú bấm.
  const copyable: CSSProperties | null = cover ? { position: 'relative', zIndex: 1, padding: 'var(--p-space-2) 0', whiteSpace: 'normal', overflowWrap: 'anywhere', cursor: 'text', userSelect: 'text', WebkitUserSelect: 'text' } : null;
  const selecting = useRef(false);
  // Đang bôi đen mã mà bấm ra phần khác của phiếu là để bỏ chọn, không phải để dùng mã. Bấm đúng khung nút, hoặc bàn phím (detail 0), thì vẫn chạy.
  const onlyDeselects = (e: MouseEvent<HTMLButtonElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    const onButton = e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom;
    if (!cover || !selecting.current || e.detail === 0 || onButton) return false;
    window.getSelection()?.removeAllRanges();
    return true;
  };
  // Chip: mã ở hàng riêng trong thân hẹp (cạnh nút Sao chép), mã admin tới 40 ký tự không có chỗ ngắt nên phải được phép xuống dòng; không cắt "…" vì khách cần đọc đủ mã. Ticket giữ nguyên khối ở hàng đáy.
  const codeNode = (showCode || chipCode) && (
    <span data-testid="voucher-code" className={cover ? 'tubu-copy-text' : undefined} style={{ ...(chipCode ? { overflowWrap: 'anywhere' } : { whiteSpace: 'nowrap' }), ...copyable }}>
      {v.code}
    </span>
  );
  // Hàng đáy của ticket: hạn dùng · số lượt · mã. Mã (dài nhất, ví dụ 15 ký tự) đứng cuối để hàng hẹp chỉ gãy ở mã: hạn và số lượt đi cùng nhau trên một dòng, phiếu có cả ba cao nhiều nhất hai dòng đáy. Mỗi mục nguyên khối (nowrap) và dấu "·" dính đuôi mục trước, nên gãy dòng không cắt giữa mã hay dấu.
  const footItems: { key: string; node: ReactNode }[] = [];
  if (ticket) {
    if (expiryNode) footItems.push({ key: 'expiry', node: expiryNode });
    if (quotaNode) footItems.push({ key: 'quota', node: quotaNode });
    if (codeNode) footItems.push({ key: 'code', node: <span style={{ ...captionStyle, color: 'var(--color-text-tertiary)' }}>{codeNode}</span> });
  }
  const metaParts: ReactNode[] = [v.condition || null, metaName, codeInMeta ? codeNode : null].filter(Boolean);
  const metaNode = showMeta && (
    <span
      id={`${uid}-meta`}
      data-testid="voucher-meta"
      style={{ display: 'block', minWidth: 0, ...captionStyle, color: 'var(--color-text-tertiary)', ...(variant === 'chip' ? TITLE_CLAMP : null) }}
    >
      {metaParts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 ? ' · ' : null}
          {part}
        </Fragment>
      ))}
    </span>
  );
  // Không có `reason` thì không vẽ thêm dòng: điều kiện đã nằm ở dòng meta, nút trỏ aria-describedby về đó (không lặp chữ trên màn hình).
  const reasonText = inactive ? '' : reason ?? '';
  const blocked = ineligible || Boolean(primary?.busy) || Boolean(primary?.disabled);
  const describedBy = reasonText ? `${uid}-reason` : ineligible && v.condition ? `${uid}-meta` : undefined;

  const small = variant !== 'ticket';
  const text = inactive ? 'var(--color-text-tertiary)' : palette.fg;
  const body = (
    <>
      <span style={{ ...(small ? TITLE_ONE_LINE : TITLE_CLAMP), fontSize: small ? 'var(--type-label-size)' : 'var(--type-body-sm-size)', lineHeight: small ? 'var(--type-label-lh)' : 'var(--type-body-sm-lh)', fontWeight: 700, color: text }}>
        {v.title}
      </span>
      {ticket && name && (
        // Ticket: tên admin ở hàng riêng ngay dưới nhãn, trước điều kiện, rộng hết cột nội dung, cùng kiểu chữ với điều kiện; tối đa hai dòng ("…" khi quá), từ dài không dấu cách vẫn xuống dòng.
        <span data-testid="voucher-name" style={{ ...TITLE_CLAMP, minWidth: 0, overflowWrap: 'anywhere', ...captionStyle, color: 'var(--color-text-tertiary)' }}>
          {name}
        </span>
      )}
      {metaNode}
      {chipCode && <span style={{ display: 'block', ...captionStyle, color: 'var(--color-text-tertiary)' }}>{codeNode}</span>}
      {footItems.length > 0 && (
        <span data-testid="voucher-foot" style={{ display: 'flex', flexWrap: 'wrap', columnGap: 'var(--p-space-1)', ...captionStyle }}>
          {footItems.map((item, i) => (
            <span key={item.key} style={cover && item.key === 'code' ? { minWidth: 0 } : { whiteSpace: 'nowrap' }}>
              {item.node}
              {i < footItems.length - 1 && <span aria-hidden="true" style={{ ...captionStyle, color: 'var(--color-text-tertiary)' }}> ·</span>}
            </span>
          ))}
        </span>
      )}
      {!ticket && expiryNode && variant !== 'chip' && <span style={{ display: 'block' }}>{expiryNode}</span>}
      {!ticket && quotaNode && <span style={{ display: 'block' }}>{quotaNode}</span>}
      {selected && !inactive && (
        <span data-testid="voucher-selected" style={{ display: 'block', fontSize: 'var(--type-caption-size)', lineHeight: 'var(--type-caption-lh)', fontWeight: 600, color: 'var(--color-text-brand)' }}>
          {fillCopy('coupon.pickApplied')}
        </span>
      )}
      {saving && !inactive && (
        <span data-testid="voucher-saving" style={{ display: 'block', fontSize: 'var(--type-caption-size)', lineHeight: 'var(--type-caption-lh)', fontWeight: 600, color: 'var(--color-status-success-fg)' }}>
          {saving}
        </span>
      )}
      {reasonText && (
        <span id={`${uid}-reason`} data-testid="voucher-reason" style={{ display: 'block', fontSize: 'var(--type-caption-size)', lineHeight: 'var(--type-caption-lh)', color: 'var(--color-status-warning-fg)' }}>
          {reasonText}
        </span>
      )}
      {stamp && (
        <span data-testid="voucher-stamp" style={{ display: 'block', fontSize: 'var(--type-caption-size)', lineHeight: 'var(--type-caption-lh)', fontWeight: 600, color: 'var(--color-text-secondary)' }}>
          {stamp}
        </span>
      )}
    </>
  );
  const bodyStyle: CSSProperties = { flex: '1 1 auto', minWidth: 0, textAlign: 'left', padding: variant === 'ticket' ? '8px 4px 8px 12px' : '6px 0', ...(variant === 'ticket' ? { display: 'flex', flexDirection: 'column', justifyContent: 'center' } : null) };
  const bodyNode = onDetail ? (
    <button
      type="button"
      data-testid="voucher-body"
      className="tubu-press"
      onClick={onDetail}
      style={{ ...bodyStyle, border: 'none', background: 'transparent', font: 'inherit', cursor: 'pointer', color: 'inherit', alignSelf: 'stretch', minHeight: 44 }}
    >
      {body}
    </button>
  ) : (
    <div data-testid="voucher-body" style={bodyStyle}>
      {body}
    </div>
  );

  const primaryNode = showPrimary && (
    <button
      type="button"
      // Phủ cả phiếu thì cả phiếu co khi nhấn: nút tự co (transform) sẽ thành khung của lớp phủ, lớp phủ thu về bằng nút giữa lúc nhấn và mất cú bấm.
      className={cover ? 'tubu-hit-44' : 'tubu-press tubu-hit-44'}
      aria-disabled={blocked || undefined}
      aria-busy={primary.busy || undefined}
      aria-label={primary.ariaLabel}
      aria-describedby={describedBy}
      onPointerDown={cover ? () => { selecting.current = window.getSelection()?.isCollapsed === false; } : undefined}
      onClick={(e) => {
        if (onlyDeselects(e) || blocked) return;
        primary.onClick();
      }}
      style={{
        flex: '0 0 auto',
        alignSelf: 'center',
        minHeight: 36,
        minWidth: 44,
        padding: '0 12px',
        border: 'none',
        borderRadius: 'var(--radius-pill)',
        fontFamily: 'inherit',
        fontSize: 'var(--type-label-size)',
        lineHeight: 'var(--type-label-lh)',
        fontWeight: 600,
        whiteSpace: 'nowrap',
        cursor: blocked ? 'default' : 'pointer',
        background: blocked ? 'var(--color-action-primary-bg-disabled)' : 'var(--color-action-primary-bg)',
        color: blocked ? 'var(--color-text-secondary)' : 'var(--color-action-primary-fg)',
        marginRight: variant === 'ticket' ? 10 : 0,
        ...(cover ? { position: 'static' } : null),
      }}
    >
      {cover && <span data-testid="voucher-cover" aria-hidden="true" style={{ position: 'absolute', inset: 0 }} />}
      {primary.label}
    </button>
  );

  const label = [v.title, stamp].filter(Boolean).join(', ');

  if (variant === 'ticket') {
    const Icon = palette.icon;
    return (
      <div
        role="group"
        aria-label={label}
        className={cover && !blocked ? 'tubu-press-card' : undefined}
        style={{ position: 'relative', display: 'flex', alignItems: 'stretch', minHeight: 88, borderRadius: 'var(--radius-card)', overflow: 'hidden', background: inactive ? 'var(--color-bg-subtle)' : palette.bodyBg, WebkitMask: NOTCH, mask: NOTCH }}
      >
        <div
          data-testid="voucher-stub"
          style={{ flex: '0 0 64px', width: 64, display: 'flex', alignItems: 'center', justifyContent: 'center', background: inactive ? 'var(--color-bg-chip)' : palette.stubBg, color: inactive ? 'var(--color-text-tertiary)' : palette.stubFg }}
        >
          <Icon size={24} strokeWidth={1.75} aria-hidden="true" />
        </div>
        <div style={{ display: 'flex', flex: '1 1 auto', minWidth: 0, borderLeft: `1px dashed ${inactive ? 'var(--color-border-subtle)' : palette.edge}` }}>
          {bodyNode}
          {primaryNode}
        </div>
      </div>
    );
  }

  if (variant === 'line') {
    // Mức giảm, mã, điều kiện, hạn và số lượt không bao giờ bị cắt (trang chiến dịch không ghi chúng ở chỗ khác); chỉ tên admin, chữ tự do, cắt một dòng.
    // Cao 100%: các phiếu cùng hàng cuộn cao bằng nhau, không để khoảng trống dưới phiếu thấp.
    const parts: ReactNode[] = [
      v.code ? <span data-testid="voucher-code" style={{ fontWeight: 600, color: 'var(--color-text-primary)', overflowWrap: 'anywhere' }}>{v.code}</span> : null,
      v.condition || null,
      expiryNode || null,
      quotaNode || null,
    ].filter(Boolean);
    const lineStyle: CSSProperties = {
      display: 'flex', alignItems: 'center', gap: 'var(--space-inline-md)', width: '100%', height: '100%', minHeight: 'var(--p-space-10)', boxSizing: 'border-box', padding: 'var(--p-space-2) var(--p-space-4)', textAlign: 'left',
      font: 'inherit', borderRadius: 'var(--radius-control)', border: `1px dashed ${inactive ? 'var(--color-border-subtle)' : palette.edge}`, background: inactive ? 'var(--color-bg-subtle)' : palette.bodyBg,
    };
    const lineBody = (
      <span style={{ flex: '1 1 auto', minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 'var(--type-body-sm-size)', lineHeight: 'var(--type-body-sm-lh)', fontWeight: 700, color: text }}>{v.title}</span>{' '}
        {name && <span data-testid="voucher-name" style={{ ...TITLE_ONE_LINE, ...captionStyle, color: 'var(--color-text-secondary)' }}>{name}</span>}{' '}
        <span style={{ display: 'block', ...captionStyle, fontVariantNumeric: 'tabular-nums', color: 'var(--color-text-secondary)' }}>
          {parts.map((part, i) => (
            <Fragment key={i}>
              {i > 0 ? ' · ' : null}
              {part}
            </Fragment>
          ))}
        </span>{' '}
        {stamp && <span data-testid="voucher-stamp" style={{ display: 'block', ...captionStyle, fontWeight: 600, color: 'var(--color-text-secondary)' }}>{stamp}</span>}
      </span>
    );
    if (!showPrimary) return <div role="group" aria-label={label} style={lineStyle}>{lineBody}</div>;
    return (
      <button
        type="button"
        className="tubu-press tubu-hit-44"
        aria-disabled={blocked || undefined}
        aria-busy={primary.busy || undefined}
        onClick={() => {
          if (!blocked) primary.onClick();
        }}
        style={{ ...lineStyle, cursor: blocked ? 'default' : 'pointer' }}
      >
        {lineBody}
        <span style={{ flex: '0 0 auto', display: 'inline-flex', alignItems: 'center', gap: 'var(--p-space-2)', fontSize: 'var(--type-label-size)', lineHeight: 'var(--type-label-lh)', fontWeight: 600, color: blocked ? 'var(--color-text-secondary)' : 'var(--color-text-brand)' }}>
          <Copy size={16} strokeWidth={1.75} aria-hidden="true" />
          {primary.label}
        </span>
      </button>
    );
  }

  if (variant === 'chip') {
    return (
      <div
        role="group"
        aria-label={label}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minHeight: 44, maxWidth: '100%', boxSizing: 'border-box', padding: '0 4px 0 12px', borderRadius: 'var(--radius-control)', border: `1px dashed ${inactive ? 'var(--color-border-subtle)' : palette.edge}`, background: inactive ? 'var(--color-bg-subtle)' : palette.bodyBg }}
      >
        {bodyNode}
        {primaryNode}
      </div>
    );
  }

  return (
    <div
      role="group"
      aria-label={label}
      style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 56, padding: '6px 0', boxShadow: 'inset 0 -1px 0 var(--color-border-subtle)' }}
    >
      {bodyNode}
      {primaryNode}
    </div>
  );
}
