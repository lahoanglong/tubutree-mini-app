'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { readRecentAddressIds, sortAddressesForPicker } from '@tubutree/app-core/commerce/checkout-display';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { displayProvinceName } from '@tubutree/app-core/province-display';
import { Badge } from '@/components/mini/badge';
import { BottomSheet } from '@/components/mini/bottom-sheet';
import { browserStorage } from '@/lib/recently-viewed';
import type { AddressDTO } from '@/lib/shop-client';

const fullLine = (a: AddressDTO) => [a.street, a.ward, a.district, displayProvinceName(a.province)].filter(Boolean).join(', ');

export interface AddressSheetProps {
  picking: boolean;
  onClose: () => void;
  addresses: AddressDTO[];
  selectedId: string | null | undefined;
  userId: string | null | undefined;
  onPick: (id: string) => void;
  addAction: ReactNode;
}

/** Tấm chọn địa chỉ: chỉ hiện khi khách chạm dòng địa chỉ nên tải riêng. */
export function AddressSheet({ picking, onClose, addresses, selectedId, userId, onPick, addAction }: AddressSheetProps) {
  return (
      <BottomSheet open={picking} onClose={onClose} title={fillCopy('checkout.addressSheetTitle')}>
        <div role="radiogroup" aria-label={fillCopy('checkout.addressSheetTitle')} className="space-y-2">
          {picking &&
            sortAddressesForPicker(addresses, readRecentAddressIds(browserStorage(), userId)).map((a) => {
              const active = a.id === selectedId;
              return (
                <button
                  key={a.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-ds="checkout-address-card"
                  onClick={() => onPick(a.id)}
                  className={`tubu-press block min-h-11 w-full rounded-control border-2 p-3 text-left text-sm ${
                    active ? 'border-[var(--color-border-selected)] bg-[var(--color-bg-subtle)]' : 'border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)]'
                  }`}
                >
                  <span className="flex items-center gap-x-1.5">
                    <span className="min-w-0 truncate font-semibold text-[color:var(--color-text-primary)]">
                      {a.recipient} · {a.phone}
                    </span>
                    {a.isDefault && (
                      <Badge tone="brand" className="shrink-0">
                        Mặc định
                      </Badge>
                    )}
                  </span>
                  <span className="mt-0.5 block break-words text-caption text-[color:var(--color-text-secondary)]">{fullLine(a)}</span>
                </button>
              );
            })}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-4">
          {addAction}
          <Link href="/tai-khoan/dia-chi" className="hidden min-h-11 items-center text-sm text-[color:var(--color-text-secondary)] hover:underline md:inline-flex">
            Quản lý sổ địa chỉ
          </Link>
        </div>
      </BottomSheet>
  );
}
