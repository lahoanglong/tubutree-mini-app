'use client';

import { useEffect, useState, type ReactNode } from 'react';
import type { OrderKind, OrderListExtra, OrderListPlatform, OrderOpsCounts, OrderPaymentFilter, OrderQueue } from '@/lib/admin-client';
import { paymentStatusLabel } from '@/lib/order-view';
import { BTN_SECONDARY, FIELD_CLASS, INPUT_CLASS, TOUCH_H } from './ui';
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

const ORDER_QUEUE_NOTES: Record<OrderQueue, string> = {
  bank_transfer_to_confirm: 'Đơn lẻ chuyển khoản chưa nhận tiền',
  partner_transfer_to_confirm: 'Đơn hoa chuyển khoản trước chưa nhận tiền',
  dealer_transfer_to_confirm: 'Đơn đại lý trả trước chưa nhận tiền',
  bank_transfer_overdue_cancelled: 'Đơn chuyển khoản hệ thống tự huỷ vì quá hạn',
  to_pack: 'Đơn cần đóng gói',
  stuck: 'Đơn để lâu chưa xử lý',
};
const sortNote = (v: OrderListExtra) =>
  v.order !== 'asc' ? 'mới nhất trước' : v.queue === 'partner_transfer_to_confirm' ? 'sắp hết hạn trước' : 'cũ nhất trước';

/** Bỏ khoá không có giá trị để ô "tất cả" trả về đúng object rỗng, không để lại `kind: undefined`. */
export const withoutExtra = (v: OrderListExtra, key: keyof OrderListExtra): OrderListExtra => {
  const { [key]: _drop, ...rest } = v;
  return rest;
};

const sourceLabel = (value: string, sources: OrderOpsCounts['entrySources']) =>
  sources?.find((s) => s.value === value)?.label ?? (value === '_none' ? 'Không rõ nguồn' : value);

export interface OrderFilterTag {
  key: keyof OrderListExtra;
  text: string;
}

/** Câu nói rõ đang lọc gì cho dòng "Đang lọc" trên danh sách đơn, mỗi bộ lọc đang bật một câu. */
export function orderFilterTags(
  v: OrderListExtra,
  names: { userLabel?: string; referrerLabel?: string; entrySources?: OrderOpsCounts['entrySources'] },
): OrderFilterTag[] {
  const kind = ORDER_KIND_OPTIONS.find((o) => o.k === v.kind)?.label;
  const platform = PLATFORM_OPTIONS.find((o) => o.k === v.platform)?.label;
  const tags: (OrderFilterTag | false | undefined | '')[] = [
    v.queue && { key: 'queue', text: `${ORDER_QUEUE_NOTES[v.queue]}, ${sortNote(v)}` },
    v.paymentUnlinked && {
      key: 'paymentUnlinked',
      text: `Đơn ${v.paymentUnlinked === 'closed' ? 'đã huỷ/trả' : 'còn mở'} mà Pancake báo đã thanh toán, chưa gắn đúng đơn, ${sortNote(v)}`,
    },
    v.userId && { key: 'userId', text: `Đơn của ${names.userLabel || 'một khách'}` },
    v.guest && { key: 'guest', text: 'Khách vãng lai' },
    kind && { key: 'kind', text: kind },
    v.payment && { key: 'payment', text: paymentStatusLabel(v.payment) },
    platform && { key: 'platform', text: `Đặt trên ${platform}` },
    v.flash && { key: 'flash', text: 'Đơn Giờ vàng' },
    v.entrySource && { key: 'entrySource', text: `Nguồn: ${sourceLabel(v.entrySource, names.entrySources)}` },
    v.referrerUserId && { key: 'referrerUserId', text: `CTV: ${names.referrerLabel || 'đang lọc'}` },
    v.storefront && { key: 'storefront', text: `Gian hàng: ${v.storefront}` },
    v.order === 'asc' && !v.queue && !v.paymentUnlinked && { key: 'order', text: 'Cũ nhất trước' },
  ];
  return tags.filter((t): t is OrderFilterTag => !!t);
}

/** Nhãn nhìn thấy; ẩn với trình đọc màn hình vì ô bên dưới đã có aria-label đầy đủ hơn. */
const FieldLabel = ({ children }: { children: ReactNode }) => (
  <span aria-hidden="true" className="mb-1 block text-xs font-medium text-stone-600">
    {children}
  </span>
);

/** Một chiều lọc trong ngăn "Lọc thêm": nhãn, ô chọn và câu giải thích của lựa chọn đang bật. */
export function FilterSelect<T extends string>({
  label,
  ariaLabel,
  value,
  options,
  onChange,
  hint,
}: {
  label: string;
  ariaLabel: string;
  value: T | '';
  options: readonly { k: T | ''; label: string }[];
  onChange: (v: T | '') => void;
  hint?: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <FieldLabel>{label}</FieldLabel>
      <select aria-label={ariaLabel} value={value} onChange={(e) => onChange(e.target.value as T | '')} className={`${INPUT_CLASS} ${TOUCH_H}`}>
        {options.map((o) => (
          <option key={o.k} value={o.k}>
            {o.label}
          </option>
        ))}
      </select>
      {hint && <p className="mt-1 text-xs text-stone-500">{hint}</p>}
    </div>
  );
}

/**
 * Nội dung ngăn "Lọc thêm" của tab Đơn hàng (D1-17): loại đơn, tình trạng thanh toán, nền tảng, nguồn khách, CTV hoặc gian hàng giới
 * thiệu và thứ tự theo ngày đặt; `children` là các ô lọc cha giữ riêng (Pancake, thu gom, hoá đơn). Cha giữ `value` (đúng tham số API) nên
 * danh sách, tệp xuất và phiếu in dùng chung một bộ lọc.
 */
export function OrderExtraFilters({
  value,
  onChange,
  referrerLabel,
  flashOrders,
  entrySources,
  children,
}: {
  value: OrderListExtra;
  /** `referrerLabel` đi kèm khi vừa chọn một CTV: cha giữ để ô CTV vẫn hiện tên khi ngăn kéo mở lại. */
  onChange: (v: OrderListExtra, referrerLabel?: string) => void;
  referrerLabel?: string;
  /** Số đơn Giờ vàng theo bộ lọc đang chọn. null/undefined = cờ tắt hay API cũ: không có ô lọc Giờ vàng (trừ khi đang lọc, để còn bỏ được). */
  flashOrders?: number | null;
  /** Nguồn khách có đơn theo bộ lọc đang chọn. undefined = chưa tải hay API cũ: không có ô lọc nguồn (trừ khi đang lọc, để còn bỏ được). */
  entrySources?: OrderOpsCounts['entrySources'];
  children?: ReactNode;
}) {
  const [storeInput, setStoreInput] = useState(value.storefront ?? '');
  // Ô gõ chỉ là bản nháp: theo giá trị đang áp mỗi khi cha đổi nó (bỏ lọc, "Xem tất cả đơn" từ hồ sơ khách).
  useEffect(() => setStoreInput(value.storefront ?? ''), [value.storefront]);
  const picked: PickedItem | null = value.referrerUserId ? { id: value.referrerUserId, label: referrerLabel || 'CTV đang lọc' } : null;
  const set = <K extends keyof OrderListExtra>(key: K, v: OrderListExtra[K] | '') => onChange(v ? { ...value, [key]: v } : withoutExtra(value, key));

  const submitStore = (e: React.FormEvent) => {
    e.preventDefault();
    set('storefront', storeInput.trim());
  };
  // Nút chính của ngăn chỉ đóng ngăn: rời ô mà không áp thì chữ vừa gõ mất, danh sách không lọc và không báo gì.
  const applyStoreDraft = () => {
    if (storeInput.trim() !== (value.storefront ?? '')) set('storefront', storeInput.trim());
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        {children}
        <FilterSelect
          label="Loại đơn"
          ariaLabel="Lọc đơn theo loại đơn"
          value={value.kind ?? ''}
          options={[{ k: '', label: 'Mọi loại đơn' }, ...ORDER_KIND_OPTIONS]}
          onChange={(v) => set('kind', v)}
          hint={ORDER_KIND_OPTIONS.find((o) => o.k === value.kind)?.hint}
        />
        <FilterSelect
          label="Thanh toán"
          ariaLabel="Lọc đơn theo tình trạng thanh toán"
          value={value.payment ?? ''}
          options={[{ k: '', label: 'Mọi tình trạng thanh toán' }, ...PAYMENT_OPTIONS.map((k) => ({ k, label: paymentStatusLabel(k) }))]}
          onChange={(v) => set('payment', v)}
        />
        <FilterSelect
          label="Nền tảng đặt"
          ariaLabel="Lọc đơn theo nền tảng đặt"
          value={value.platform ?? ''}
          options={[{ k: '', label: 'Mọi nền tảng' }, ...PLATFORM_OPTIONS]}
          onChange={(v) => set('platform', v)}
        />
        {(flashOrders != null || value.flash) && (
          <FilterSelect
            label="Giờ vàng"
            ariaLabel="Lọc đơn Giờ vàng"
            value={value.flash ?? ''}
            options={[
              { k: '', label: 'Mọi đơn' },
              { k: 'only', label: flashOrders ? `Chỉ đơn Giờ vàng (${flashOrders})` : 'Chỉ đơn Giờ vàng' },
            ]}
            onChange={(v) => set('flash', v)}
            hint={value.flash && 'Đang xem đơn có món Giờ vàng. Muốn soạn trước, chọn "Cũ nhất trước" và đặt khoảng ngày, giờ đúng khung Giờ vàng.'}
          />
        )}
        {(entrySources || value.entrySource) && (
          <FilterSelect
            label="Nguồn khách"
            ariaLabel="Lọc đơn theo nguồn khách"
            value={value.entrySource ?? ''}
            options={[
              { k: '', label: 'Mọi nguồn khách' },
              ...(value.entrySource && !entrySources?.some((s) => s.value === value.entrySource)
                ? [{ k: value.entrySource, label: sourceLabel(value.entrySource, entrySources) }]
                : []),
              ...(entrySources ?? []).map((s) => ({ k: s.value, label: `${s.label} (${s.count})` })),
            ]}
            onChange={(v) => set('entrySource', v)}
          />
        )}
        <FilterSelect
          label="Thứ tự"
          ariaLabel="Thứ tự sắp xếp theo ngày đặt"
          value={value.order ?? 'desc'}
          options={[
            { k: 'desc', label: 'Mới nhất trước' },
            { k: 'asc', label: 'Cũ nhất trước' },
          ]}
          onChange={(v) => set('order', v)}
        />
      </div>
      <div>
        <FieldLabel>CTV giới thiệu</FieldLabel>
        <UserPicker
          label="Lọc đơn theo CTV giới thiệu"
          value={picked}
          onChange={(p) => onChange(p ? { ...value, referrerUserId: p.id } : withoutExtra(value, 'referrerUserId'), p?.label)}
        />
      </div>
      <form onSubmit={submitStore}>
        <FieldLabel>Gian hàng</FieldLabel>
        <div className="flex items-center gap-2">
          <input
            type="text"
            aria-label="Lọc đơn theo gian hàng (tên hoặc mã ngắn của gian hàng)"
            placeholder="Tên hoặc mã ngắn"
            maxLength={100}
            value={storeInput}
            onChange={(e) => setStoreInput(e.target.value)}
            onBlur={applyStoreDraft}
            className={`${FIELD_CLASS} ${TOUCH_H} flex-1`}
          />
          <button type="submit" className={`${BTN_SECONDARY} whitespace-nowrap`}>
            Lọc gian hàng
          </button>
        </div>
      </form>
    </div>
  );
}
