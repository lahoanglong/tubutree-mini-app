'use client';

import { useEffect, useState } from 'react';
import type { AdminCoupon } from '@/lib/admin-client';
import { formatVnd } from '@/lib/shop-client';
import { formatDate } from '@/lib/format-date';
import { couponRoiText } from '@/lib/admin-roi';
import { COUPON_END_PAST_MESSAGE, vnTodayKey } from '@/lib/admin-reports';
import type { AdminMsg } from './admin-toast';
import { CouponListing } from './coupon-listing';
import { SideDrawer } from './side-drawer';
import { VnDateInput } from './vn-date-input';
import { BTN_DANGER_OUTLINE, BTN_SECONDARY, BTN_XS_SECONDARY, FIELD_XS, ToneBadge } from './ui';

export function couponValue(c: AdminCoupon): string {
  if (c.type === 'FREESHIP') return 'Miễn phí ship';
  if (c.type === 'PERCENT') return `Giảm ${c.value}%${c.maxDiscount ? `, tối đa ${formatVnd(c.maxDiscount)}` : ''}`;
  return `Giảm ${formatVnd(c.value)}`;
}

export const couponOffer = (c: AdminCoupon) => `${couponValue(c)}${c.minOrder ? ` · đơn từ ${formatVnd(c.minOrder)}` : ''}`;
export const couponDates = (c: AdminCoupon) => `${formatDate(c.startAt)} – ${formatDate(c.endAt)}`;
export const couponUsed = (c: AdminCoupon) => (c.usageLimit != null ? `Đã dùng ${c.redeemedCount}/${c.usageLimit} lượt` : `Đã dùng ${c.redeemedCount} lượt (không giới hạn)`);

export function couponState(c: AdminCoupon, now: number): { label: string; tone: 'success' | 'neutral' | 'danger' | 'warning' | 'info' } {
  if (!c.isActive) return { label: 'Đã tắt', tone: 'danger' };
  if (new Date(c.endAt).getTime() < now) return { label: 'Đã hết hạn', tone: 'neutral' };
  if (c.usageLimit != null && c.redeemedCount >= c.usageLimit) return { label: 'Hết lượt', tone: 'warning' };
  if (new Date(c.startAt).getTime() > now) return { label: 'Sắp diễn ra', tone: 'info' };
  return { label: 'Đang chạy', tone: 'success' };
}

/**
 * Đổi hạn dùng: ngày chọn nằm trong state cục bộ và chỉ gửi khi bấm "Lưu hạn" (hoặc Enter). Ô ngày của trình duyệt báo thay đổi
 * sau từng chữ số khi gõ tay, nên gửi theo onChange sẽ ghi một hạn nửa chừng (vd năm 0002) vào mã đang chạy.
 */
function EndDateForm({
  coupon: c,
  pending,
  onCommit,
  onDirtyChange,
}: {
  coupon: AdminCoupon;
  pending: boolean;
  onCommit: (c: AdminCoupon, dayKey: string, onDone: () => void) => void | Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [day, setDay] = useState('');
  const [partial, setPartial] = useState(false);
  const today = vnTodayKey();
  const past = !!day && day < today;
  const dirty = !!day || partial;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  return (
    <form
      className="flex flex-wrap items-center gap-1 text-xs text-stone-600"
      onSubmit={(e) => {
        e.preventDefault();
        if (!pending && !partial && !past) onCommit(c, day, () => setDay(''));
      }}
    >
      <label className="flex items-center gap-1">
        Đổi hạn đến
        <VnDateInput ariaLabel={`Đổi ngày hết hạn mã ${c.code}`} className={FIELD_XS} value={day} min={today} rangeMessage={COUPON_END_PAST_MESSAGE} disabled={pending} onChange={setDay} onPendingChange={setPartial} />
      </label>
      <button type="submit" className={BTN_XS_SECONDARY} disabled={pending || partial || past || !day}>
        Lưu hạn
      </button>
    </form>
  );
}

/**
 * Ngăn sửa một mã: số liệu đầy đủ, tắt/bật, đổi hạn, hiện ở mục Nhận mã. Mỗi phần lưu riêng như API.
 * Đang lưu thì chưa cho đóng, để lỗi trả về còn chỗ hiện.
 */
export function CouponEditDrawer({
  coupon: c,
  pending,
  msg,
  onToggle,
  onExtend,
  onSaveListing,
  onClose,
}: {
  coupon: AdminCoupon;
  pending: boolean;
  msg: AdminMsg | null;
  onToggle: (c: AdminCoupon) => void | Promise<void>;
  onExtend: (c: AdminCoupon, dayKey: string, onDone: () => void) => void | Promise<void>;
  onSaveListing: (c: AdminCoupon, next: { listed: boolean; title: string | null }) => void;
  onClose: () => void;
}) {
  const [dateDirty, setDateDirty] = useState(false);
  const [listingDirty, setListingDirty] = useState(false);
  const st = couponState(c, Date.now());
  const roi = couponRoiText(c);
  return (
    <SideDrawer
      title={`Mã ${c.code}`}
      dirty={(dateDirty || listingDirty) && !pending}
      onClose={() => {
        if (!pending) onClose();
      }}
    >
      <div className="space-y-4 text-sm">
        {msg && (
          <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'text-success-fg' : 'text-danger-fg'}>
            {msg.text}
          </p>
        )}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap gap-1">
              <ToneBadge tone={st.tone}>{st.label}</ToneBadge>
              {c.scope === 'CLAIM' && (c.listed ? <ToneBadge tone="success">Hiện ở mục Nhận mã</ToneBadge> : <ToneBadge tone="neutral">Ẩn · thẻ in</ToneBadge>)}
              {c.newCustomerOnly && <ToneBadge tone="info">Chỉ khách mới</ToneBadge>}
            </div>
            <p className="text-stone-700">{couponOffer(c)}</p>
            <p className="text-xs text-stone-500">
              {couponDates(c)}
              {c.claimedCount != null ? ` · Đã nhận ${c.claimedCount}` : ''} · {couponUsed(c)} · {c.perUserLimit > 0 ? `${c.perUserLimit} lượt/khách` : 'không giới hạn/khách'}
            </p>
            {roi && (
              <p data-testid="coupon-roi" className="break-words text-xs tabular-nums text-stone-600">
                {roi}
              </p>
            )}
          </div>
          <button type="button" className={`${c.isActive ? BTN_DANGER_OUTLINE : BTN_SECONDARY} shrink-0`} disabled={pending} onClick={() => void onToggle(c)}>
            {c.isActive ? 'Tắt mã' : 'Bật lại'}
          </button>
        </div>
        <EndDateForm coupon={c} pending={pending} onCommit={onExtend} onDirtyChange={setDateDirty} />
        {/* key theo giá trị đã lưu: lưu xong thì ô nhập dựng lại đúng với giá trị mới. */}
        <CouponListing key={`${c.listed}:${c.title ?? ''}`} coupon={c} pending={pending} onSave={(next) => onSaveListing(c, next)} onDirtyChange={setListingDirty} />
      </div>
    </SideDrawer>
  );
}
