'use client';

import type { ReactNode } from 'react';
import { GIFT_FILTER_COPY, NO_GIFT_FILTER, type GiftFilter, type GiftPriceBand, type GiftRecipient } from '@tubutree/app-core/commerce/gift-filter';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { Chip, Text } from '@/components/mini';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset>
      <legend className="text-sm font-semibold text-[color:var(--color-text-secondary)]">{label}</legend>
      <div className="mt-2 flex flex-wrap gap-2">{children}</div>
    </fieldset>
  );
}

/** Hai hàng chip lọc combo quà. Chạm lại chip đang chọn để bỏ. Không có lựa chọn nào thu hẹp được danh sách thì không vẽ. */
export function GiftFilters({ bands, recipients, value, onChange, shown }: { bands: readonly GiftPriceBand[]; recipients: readonly GiftRecipient[]; value: GiftFilter; onChange: (next: GiftFilter) => void; shown: number }) {
  if (bands.length === 0 && recipients.length === 0) return null;
  const active = value.band !== null || value.recipient !== null;
  return (
    <div data-testid="gift-filters" className="flex flex-col gap-3">
      {bands.length > 0 && (
        <Row label={GIFT_FILTER_COPY.priceLabel}>
          {bands.map((b) => (
            <Chip key={b.key} variant="choice" selected={value.band === b.key} onPress={() => onChange({ ...value, band: value.band === b.key ? null : b.key })}>
              {b.label}
            </Chip>
          ))}
        </Row>
      )}
      {recipients.length > 0 && (
        <Row label={GIFT_FILTER_COPY.recipientLabel}>
          {recipients.map((r) => (
            <Chip key={r} variant="choice" selected={value.recipient === r} onPress={() => onChange({ ...value, recipient: value.recipient === r ? null : r })}>
              {GIFT_FILTER_COPY.recipients[r]}
            </Chip>
          ))}
        </Row>
      )}
      <div role="status">
        {active && shown > 0 && <span className="sr-only">{fillCopy('giftCombos.listLabel', { n: shown })}</span>}
        {active && shown === 0 && (
          <div data-testid="gift-filters-none">
            <Text variant="body-sm" tone="secondary">{GIFT_FILTER_COPY.none}</Text>
            <button type="button" onClick={() => onChange(NO_GIFT_FILTER)} className="block min-h-11 text-sm font-semibold underline" style={{ color: 'var(--color-text-link)' }}>
              {GIFT_FILTER_COPY.clear}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
