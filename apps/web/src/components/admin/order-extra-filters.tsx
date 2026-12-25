'use client';

import { useEffect, useState } from 'react';
import type { OrderKind, OrderListExtra, OrderListPlatform, OrderOpsCounts, OrderPaymentFilter, OrderQueue } from '@/lib/admin-client';
import { paymentStatusLabel } from '@/lib/order-view';
import { BTN_SECONDARY, FIELD_CLASS, TOUCH_H } from './ui';
import type { PickedItem } from './search-picker';
import { UserPicker } from './user-picker';

const ORDER_KIND_OPTIONS: { k: OrderKind; label: string; hint: string }[] = [
  { k: 'retail', label: 'Đơn lẻ', hint: 'Khách tự mua, không qua CTV, gian hàng hay đại lý.' },
  {
    k: 'ctv',
    label: 'Qua CTV',
    hint: 'Đơn có mã người giới thiệu (CTV, đại lý; khách thường chia sẻ link cũng được ghi nhận nhưng không có hoa hồng). Không gồm đơn qua gian hàng hay CTV lên hộ.',
  },
  { k: 'dealer', label: 'Đơn đại lý', hint: 'Đại lý nhập hàng theo giá sỉ.' },
  { k: 'ctv_assisted', label: 'CTV lên đơn hộ', hint: 'CTV đặt thay khách; người mua chính là CTV.' },
  { k: 'storefront', label: 'Qua gian hàng', hint: 'Khách mua từ trang gian hàng của CTV hoặc đối tác.' },
];
const PAYMENT_OPTIONS: OrderPaymentFilter[] = ['UNPAID', 'PAID', 'REFUNDED', 'FAILED'];
const PLATFORM_OPTIONS: { k: OrderListPlatform; label: string }[] = [
  { k: 'miniapp', label: 'Mini App' },
  { k: 'web', label: 'Web' },
];

/** Câu giải thích hàng đợi đang lọc, dùng chung cho máy tính (dưới bộ lọc) và điện thoại (trên danh sách). */
export const ORDER_QUEUE_NOTES: Record<OrderQueue, string> = {
  bank_transfer_to_confirm: 'Đang xem đơn lẻ chuyển khoản chưa nhận tiền, cũ nhất trước.',
  partner_transfer_to_confirm: 'Đang xem đơn hoa chuyển khoản trước chưa nhận tiền, sắp hết hạn trước.',
  dealer_transfer_to_confirm: 'Đang xem đơn đại lý trả trước chưa nhận tiền, cũ nhất trước.',
  bank_transfer_overdue_cancelled: 'Đang xem đơn chuyển khoản hệ thống tự huỷ vì quá hạn, mới nhất trước.',
  to_pack: 'Đang xem đơn cần đóng gói, cũ nhất trước.',
  stuck: 'Đang xem đơn để lâu chưa xử lý, cũ nhất trước.',
};

/** Bỏ khoá không có giá trị để ô "tất cả" trả về đúng object rỗng, không để lại `kind: undefined`. */
const without = (v: OrderListExtra, key: keyof OrderListExtra): OrderListExtra => {
  const { [key]: _drop, ...rest } = v;
  return rest;
};

/**
 * Bộ lọc thêm của tab Đơn hàng (D1-17): loại đơn, tình trạng thanh toán, nền tảng, CTV hoặc gian hàng giới thiệu và thứ tự theo ngày
 * đặt. Cha giữ `value` (đúng tham số API) nên danh sách và nút "Xuất CSV" dùng chung một bộ lọc.
 */
export function OrderExtraFilters({
  value,
  onChange,
  userLabel,
  referrerLabel,
  flashOrders,
  entrySources,
}: {
  value: OrderListExtra;
  /** `referrerLabel` đi kèm khi vừa chọn một CTV: cha giữ để ô CTV vẫn hiện tên khi component gắn lại (ngăn kéo điện thoại). */
  onChange: (v: OrderListExtra, referrerLabel?: string) => void;
  userLabel?: string;
  referrerLabel?: string;
  /** Số đơn Giờ vàng theo bộ lọc đang chọn. null/undefined = cờ tắt hay API cũ: không có ô lọc Giờ vàng (trừ khi đang lọc, để còn bỏ được). */
  flashOrders?: number | null;
  /** Nguồn khách có đơn theo bộ lọc đang chọn. undefined = chưa tải hay API cũ: không có ô lọc nguồn (trừ khi đang lọc, để còn bỏ được). */
  entrySources?: OrderOpsCounts['entrySources'];
}) {
  const [storeInput, setStoreInput] = useState(value.storefront ?? '');
  // Ô gõ chỉ là bản nháp: theo giá trị đang áp mỗi khi cha đổi nó (bỏ lọc, "Xem tất cả đơn" từ hồ sơ khách).
  useEffect(() => setStoreInput(value.storefront ?? ''), [value.storefront]);
  const picked: PickedItem | null = value.referrerUserId ? { id: value.referrerUserId, label: referrerLabel || 'CTV đang lọc' } : null;
  const set = <K extends keyof OrderListExtra>(key: K, v: OrderListExtra[K] | '') => onChange(v ? { ...value, [key]: v } : without(value, key));
  const hasFilter = !!(value.kind || value.payment || value.platform || value.queue || value.paymentUnlinked || value.guest || value.referrerUserId || value.userId || value.storefront || value.flash || value.entrySource);
  const kindHint = ORDER_KIND_OPTIONS.find((o) => o.k === value.kind)?.hint;

  const submitStore = (e: React.FormEvent) => {
    e.preventDefault();
    set('storefront', storeInput.trim());
  };

  return (
    <div className="space-y-2 rounded-card border border-stone-200 bg-stone-0 p-3 shadow-card">
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Lọc đơn theo loại đơn"
          value={value.kind ?? ''}
          onChange={(e) => set('kind', e.target.value as OrderKind | '')}
          className={`${FIELD_CLASS} ${TOUCH_H}`}
        >
          <option value="">Mọi loại đơn</option>
          {ORDER_KIND_OPTIONS.map((o) => (
            <option key={o.k} value={o.k}>
              {o.label}
            </option>
          ))}
        </select>
        <select
          aria-label="Lọc đơn theo tình trạng thanh toán"
          value={value.payment ?? ''}
          onChange={(e) => set('payment', e.target.value as OrderPaymentFilter | '')}
          className={`${FIELD_CLASS} ${TOUCH_H}`}
        >
          <option value="">Mọi tình trạng thanh toán</option>
          {PAYMENT_OPTIONS.map((p) => (
            <option key={p} value={p}>
              {paymentStatusLabel(p)}
            </option>
          ))}
        </select>
        <select
          aria-label="Lọc đơn theo nền tảng đặt"
          value={value.platform ?? ''}
          onChange={(e) => set('platform', e.target.value as OrderListPlatform | '')}
          className={`${FIELD_CLASS} ${TOUCH_H}`}
        >
          <option value="">Mọi nền tảng</option>
          {PLATFORM_OPTIONS.map((p) => (
            <option key={p.k} value={p.k}>
              {p.label}
            </option>
          ))}
        </select>
        {(flashOrders != null || value.flash) && (
          <select
            aria-label="Lọc đơn Giờ vàng"
            value={value.flash ?? ''}
            onChange={(e) => set('flash', e.target.value as 'only' | '')}
            className={`${FIELD_CLASS} ${TOUCH_H}`}
          >
            <option value="">Mọi đơn</option>
            <option value="only">{flashOrders != null ? `Chỉ đơn Giờ vàng (${flashOrders})` : 'Chỉ đơn Giờ vàng'}</option>
          </select>
        )}
        {(entrySources || value.entrySource) && (
          <select
            aria-label="Lọc đơn theo nguồn khách"
            value={value.entrySource ?? ''}
            onChange={(e) => set('entrySource', e.target.value)}
            className={`${FIELD_CLASS} ${TOUCH_H}`}
          >
            <option value="">Mọi nguồn khách</option>
            {value.entrySource && !entrySources?.some((s) => s.value === value.entrySource) && (
              <option value={value.entrySource}>{value.entrySource === '_none' ? 'Không rõ nguồn' : value.entrySource}</option>
            )}
            {entrySources?.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label} ({s.count})
              </option>
            ))}
          </select>
        )}
        <select
          aria-label="Thứ tự sắp xếp theo ngày đặt"
          value={value.order ?? 'desc'}
          onChange={(e) => onChange({ ...value, order: e.target.value as 'asc' | 'desc' })}
          className={`${FIELD_CLASS} ${TOUCH_H}`}
        >
          <option value="desc">Mới nhất trước</option>
          <option value="asc">Cũ nhất trước</option>
        </select>
        {hasFilter && (
          <button
            type="button"
            onClick={() => {
              setStoreInput('');
              onChange(value.order ? { order: value.order } : {});
            }}
            className={`${BTN_SECONDARY} whitespace-nowrap`}
          >
            Xoá bộ lọc
          </button>
        )}
      </div>
      {value.queue && (
        <p className="text-xs text-stone-500">
          {ORDER_QUEUE_NOTES[value.queue]} Bấm Xoá bộ lọc để xem tất cả.
        </p>
      )}
      {value.paymentUnlinked && (
        <p className="text-xs text-stone-500">
          Đang xem đơn {value.paymentUnlinked === 'closed' ? 'đã huỷ/trả' : 'còn mở'} mà Pancake báo đã thanh toán nhưng chưa gắn đúng đơn Pancake. Bấm Xoá bộ lọc để xem tất cả.
        </p>
      )}
      {value.flash && <p className="text-xs text-stone-500">Đang xem đơn có món Giờ vàng. Muốn soạn trước, chọn &quot;Cũ nhất trước&quot; và đặt khoảng ngày/giờ đúng khung Giờ vàng. Bấm Xoá bộ lọc để xem tất cả.</p>}
      {value.userId && <p className="text-xs text-stone-500">Đang xem đơn của {userLabel || 'một khách'}. Bấm Xoá bộ lọc để xem tất cả.</p>}
      {kindHint && <p className="text-xs text-stone-500">{kindHint}</p>}
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-[240px] flex-1">
          <UserPicker
            label="Lọc đơn theo CTV giới thiệu"
            value={picked}
            onChange={(p) => onChange(p ? { ...value, referrerUserId: p.id } : without(value, 'referrerUserId'), p?.label)}
          />
        </div>
        <form onSubmit={submitStore} className="flex min-w-[240px] flex-1 items-center gap-2">
          <input
            type="text"
            aria-label="Lọc đơn theo gian hàng (tên hoặc mã ngắn của gian hàng)"
            placeholder="Tìm theo gian hàng"
            maxLength={100}
            value={storeInput}
            onChange={(e) => setStoreInput(e.target.value)}
            className={`${FIELD_CLASS} ${TOUCH_H} flex-1`}
          />
          <button type="submit" className={`${BTN_SECONDARY} whitespace-nowrap`}>
            Lọc gian hàng
          </button>
        </form>
      </div>
    </div>
  );
}
