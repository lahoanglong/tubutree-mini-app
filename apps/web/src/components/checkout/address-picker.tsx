'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { AlertTriangle, Plus } from 'lucide-react';
import { compactAddressView, readRecentAddressIds, sortAddressesForPicker } from '@tubutree/app-core/commerce/checkout-display';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { AddressFormLazy } from '@/components/checkout/checkout-panels-lazy';
import { addressToForm, isLegacyGeo } from '@/lib/address-form';
import { trackWebEvent } from '@/lib/analytics';
import { browserStorage } from '@/lib/recently-viewed';
import { ui } from '@/lib/guest-ui';
import { createAddress, updateAddress, type AddressDTO } from '@/lib/shop-client';

const AddressSheet = dynamic(() => import('./address-picker-sheet').then((m) => m.AddressSheet), { ssr: false, loading: () => null });

const LEGACY_TEXT = 'Địa chỉ theo địa giới cũ nên chưa giao được. Bạn chọn lại tỉnh/thành và phường/xã nhé.';
const MISMATCH_TEXT = 'Tỉnh/thành hoặc phường/xã chưa đúng nên chưa giao được. Bạn chọn lại nhé.';

const fullLine = (a: AddressDTO) => [a.street, a.ward, a.district, a.province].filter(Boolean).join(', ');

/**
 * Địa chỉ giao ở trang thanh toán (như AddressSection của Mini App): một dòng (tên, SĐT che bớt, địa chỉ cắt một dòng, "Đổi").
 * Chạm dòng mở tấm chọn (điện thoại: tấm đáy; từ md: hộp giữa màn) xếp mặc định trước rồi dùng gần nhất; chạm một địa chỉ là chọn và đóng,
 * nên đổi sang địa chỉ đã lưu khác mất 2 chạm và danh sách dài không đẩy khối thanh toán xuống.
 */
export function AddressPicker({
  heading,
  notice,
  addresses,
  selectedId,
  quoteOutdated,
  loadFailed,
  autoOpen = false,
  userId,
  onSelect,
  onCreated,
  onUpdated,
}: {
  /** Tiêu đề khối; nút "Sửa" đứng cùng hàng, bên phải. */
  heading: ReactNode;
  /** Dòng lỗi tải sổ địa chỉ, nằm ngay dưới tiêu đề. */
  notice?: ReactNode;
  addresses: AddressDTO[];
  selectedId: string | null;
  quoteOutdated: boolean;
  /** Danh sách không tải được: đã có dòng lỗi riêng, không được nói "chưa thêm địa chỉ". */
  loadFailed: boolean;
  /** Sổ địa chỉ đã tải xong và trống: mở sẵn form một lần (như Mini App). Đang tải thì false, kẻo mở nhầm khi sổ có địa chỉ. */
  autoOpen?: boolean;
  userId?: string;
  onSelect: (id: string) => void;
  onCreated: (a: AddressDTO) => void;
  onUpdated: (a: AddressDTO) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const autoOpened = useRef(false);
  useEffect(() => {
    if (!autoOpen || autoOpened.current) return;
    autoOpened.current = true;
    setAdding(true);
  }, [autoOpen]);

  const selected = addresses.find((a) => a.id === selectedId) ?? null;
  const editing = addresses.find((a) => a.id === editingId) ?? null;
  const view = selected ? compactAddressView(selected) : null;
  const legacy = selected ? isLegacyGeo(selected) : false;
  const pick = (id: string) => {
    setPicking(false);
    if (id === selectedId) return;
    setEditingId(null);
    trackWebEvent('checkout_address_switched', { from: 'sheet' });
    onSelect(id);
  };
  const openAdd = () => {
    setPicking(false);
    setEditingId(null);
    setAdding(true);
  };

  return (
    <>
    <div className="flex items-center justify-between gap-3">
      {heading}
      {/* Sửa một chạm ngay tại thanh toán (BUYERWEB-14), ở hàng tiêu đề để không đứng cạnh "Đổi". Lề dọc âm: vùng chạm 44px không làm hàng cao thêm. */}
      {selected && view && !editing && (
        <button
          type="button"
          onClick={() => {
            setAdding(false);
            setEditingId(selected.id);
          }}
          aria-label={`Sửa địa chỉ của ${selected.recipient}`}
          className="-my-3 -mr-2 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center px-2 text-sm font-semibold text-[color:var(--color-text-brand)] transition active:scale-[0.97] motion-reduce:active:scale-100"
        >
          Sửa
        </button>
      )}
    </div>
    {notice}
    {/* mt-3 ở điện thoại: tiêu đề cao 22px nên nút "Sửa" 44px thò xuống 11px, cách 8px thì đè lên vùng chạm của "Đổi". */}
    <div className="mt-3 space-y-2 md:mt-2">
      {addresses.length === 0 && !adding && !loadFailed && (
        <p data-testid="address-empty" className="text-sm leading-[var(--type-body-sm-lh)] text-[color:var(--color-text-tertiary)]">
          {fillCopy('checkout.addressEmpty')}
        </p>
      )}

      {selected && view && !editing && (
        <div data-testid="checkout-address-row">
          <div className="flex items-center">
          <button
            type="button"
            data-ds="checkout-address-card"
            aria-haspopup="dialog"
            onClick={() => setPicking(true)}
            className="tubu-press flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-control py-1 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--color-border-focus)]"
          >
            <span className="min-w-0 flex-1">
              <span className="block break-words text-sm font-semibold leading-[var(--type-body-sm-lh)] text-[color:var(--color-text-primary)]">{view.title}</span>
              <span className="mt-0.5 block break-words text-caption text-[color:var(--color-text-secondary)]">{view.line}</span>
            </span>
            <span aria-hidden="true" className="shrink-0 text-sm font-semibold text-[color:var(--color-text-brand)]">
              {fillCopy('checkout.addressChange')}
            </span>
            <span className="sr-only">{fillCopy('checkout.addressChangeAria')}</span>
          </button>
          </div>
          {(legacy || quoteOutdated) && (
            <div role="alert" className="mt-2 flex flex-col gap-2 rounded-control bg-warning-bg p-3">
              <span className="flex items-start gap-1.5 text-sm text-warning-fg">
                <AlertTriangle className="mt-0.5 h-4 w-4 flex-none" aria-hidden="true" />
                {legacy ? LEGACY_TEXT : MISMATCH_TEXT}
              </span>
              <button
                type="button"
                onClick={() => {
                  setAdding(false);
                  setEditingId(selected.id);
                }}
                className={`${ui.btnSecondary} self-start`}
              >
                {legacy ? 'Cập nhật địa chỉ' : 'Sửa địa chỉ'}
              </button>
            </div>
          )}
        </div>
      )}

      {editing && (
        <AddressFormLazy
          key={editing.id}
          title="Sửa địa chỉ"
          submitLabel="Lưu"
          initial={addressToForm(editing)}
          userId={userId}
          onSubmit={async (payload) => {
            const saved = await updateAddress(editing.id, payload);
            setEditingId(null);
            onUpdated(saved);
          }}
          onCancel={() => setEditingId(null)}
        />
      )}

      {adding ? (
        <AddressFormLazy
          title="Thêm địa chỉ"
          userId={userId}
          submitLabel="Lưu"
          onSubmit={async (payload) => {
            const created = await createAddress(payload);
            setAdding(false);
            onCreated(created);
          }}
          onCancel={() => setAdding(false)}
        />
      ) : (
        addresses.length === 0 && !loadFailed && <AddAddressButton onClick={openAdd} />
      )}

      <AddressSheet
        picking={picking}
        onClose={() => setPicking(false)}
        addresses={addresses}
        selectedId={selectedId}
        userId={userId}
        onPick={pick}
        addAction={<AddAddressButton onClick={openAdd} />}
      />
    </div>
    </>
  );
}

function AddAddressButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-[color:var(--color-text-brand)] hover:underline">
      <span
        aria-hidden="true"
        className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-dashed border-[var(--color-action-primary-bg)]"
      >
        <Plus className="h-4 w-4" strokeWidth={1.75} />
      </span>
      {fillCopy('checkout.addressAddNew')}
    </button>
  );
}
