'use client';

import type { PickupOptionsResponse } from '@tubutree/shared-types';
import {
  PICKUP_QTY_MAX,
  draftFromRequestLines,
  pickupConfirmState,
  setItemQty,
  type PickupDraft,
} from '@tubutree/app-core/checkout-pickup-state';
import { pickupConfirmReasonLabel, pickupExistingLine, pickupItemList, pickupProgressView, pickupWeightView } from '@tubutree/app-core/checkout-pickup-view';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { Button, Chip, ProgressBar, QuantitySelector, Skeleton, Text } from '@/components/mini';
import { BottomSheet } from '@/components/mini/bottom-sheet';

export interface PickupSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  draft: PickupDraft | null;
  setDraft: (fn: (d: PickupDraft | null) => PickupDraft | null) => void;
  options: PickupOptionsResponse | undefined;
  optionsLoading: boolean;
  optionsError: boolean;
  onRetryOptions: () => void;
  onApply: (draft: PickupDraft) => void;
}

/** Tấm chọn món/kg của "Đổi rác kèm đơn": chỉ hiện khi mở nên tải riêng, không nằm trong JS tải đầu của trang thanh toán. */
export function PickupSheet({ open, onOpenChange, draft, setDraft, options, optionsLoading, optionsError, onRetryOptions, onApply }: PickupSheetProps) {
  return (
      <BottomSheet
        open={open}
        onClose={() => onOpenChange(false)}
        title={fillCopy('checkout.pickup.sheetTitle')}
        footer={
          <SheetFooter
            draft={draft}
            options={options}
            onDone={() => {
              if (!draft) return;
              onApply(draft);
              onOpenChange(false);
            }}
          />
        }
      >
        <div className="flex flex-col gap-3 tabular-nums" data-testid="checkout-pickup-sheet">
          {optionsError ? (
            <>
              <Text variant="body-sm" tone="danger">{fillCopy('checkout.pickup.loadFailed')}</Text>
              <Button variant="secondary" onPress={onRetryOptions}>Thử lại</Button>
            </>
          ) : optionsLoading || !options || !draft ? (
            <>
              <Skeleton height={56} />
              <Skeleton height={56} />
            </>
          ) : (
            <SheetBody draft={draft} options={options} setDraft={setDraft} />
          )}
        </div>
      </BottomSheet>
  );
}

function SheetFooter({ draft, options, onDone }: { draft: PickupDraft | null; options: PickupOptionsResponse | undefined; onDone: () => void }) {
  const state = draft && options ? pickupConfirmState(draft, options) : null;
  const reason = state ? pickupConfirmReasonLabel(state) : null;
  return (
    <div className="flex flex-col gap-2">
      {reason && (
        <Text variant="caption" tone="secondary" as="div" className="text-center">
          {reason}
        </Text>
      )}
      <Button fullWidth disabled={!state?.ok} onPress={onDone}>
        {fillCopy('checkout.pickup.done')}
      </Button>
    </div>
  );
}

function SheetBody({ draft, options, setDraft }: { draft: PickupDraft; options: PickupOptionsResponse; setDraft: (fn: (d: PickupDraft | null) => PickupDraft | null) => void }) {
  const state = pickupConfirmState(draft, options);
  const progress = pickupProgressView(state.points, options.minPoints);
  const weight = pickupWeightView(options.maxReturnWeightGrams);
  const list = pickupItemList(options.items, draft.qty);
  const existing = draft.requestId && options.existingRequest?.id === draft.requestId ? options.existingRequest : null;
  const update = (fn: (d: PickupDraft) => PickupDraft) => setDraft((d) => (d ? fn(d) : d));

  return (
    <>
      {existing ? (
        <div className="flex min-h-11 items-center justify-between gap-3">
          <Text variant="body-sm" className="min-w-0 truncate" style={{ fontWeight: 600 }}>{pickupExistingLine(existing)}</Text>
          <Button variant="ghost" onPress={() => update((d) => draftFromRequestLines(existing, d.returnWeightGrams))}>
            {fillCopy('checkout.pickup.change')}
          </Button>
        </div>
      ) : (
        <div>
          {list.rows.map((row) => {
            const item = options.items.find((i) => i.id === row.id)!;
            return (
              <div key={row.id} data-blocked={row.blocked || undefined} className="flex min-h-14 items-center justify-between gap-3 border-t border-[var(--color-border-subtle)] py-1 first:border-t-0 data-[blocked]:opacity-50">
                <div className="min-w-0 flex-1 break-words">
                  <Text variant="body-sm" as="div" style={{ fontWeight: 600 }}>{row.name}</Text>
                  <Text variant="caption" tone="tertiary" as="div" numeric>{row.detail}</Text>
                </div>
                <QuantitySelector
                  size="sm"
                  min={0}
                  max={PICKUP_QTY_MAX}
                  value={row.qty}
                  disabled={row.blocked}
                  itemLabel={row.name}
                  onChange={(n) => update((d) => setItemQty(d, item, n))}
                />
              </div>
            );
          })}
          {list.blockedNote && (
            <Text variant="caption" tone="warning" as="p" className="mt-2">
              {list.blockedNote}
            </Text>
          )}
        </div>
      )}
      <ProgressBar value={state.points} max={Math.max(1, options.minPoints)} label={progress.label} />
      <Text variant="label" tone="secondary" as="div">{fillCopy('checkout.pickup.kgTitle')}</Text>
      <div className="flex flex-wrap gap-2" role="group" aria-label={fillCopy('checkout.pickup.kgTitle')}>
        {weight.chips.map((c) => (
          <Chip key={c.grams} variant="choice" selected={draft.returnWeightGrams === c.grams} onPress={() => update((d) => ({ ...d, returnWeightGrams: c.grams }))}>
            {c.label}
          </Chip>
        ))}
      </div>
      <Text variant="caption" tone="secondary" as="p">{weight.note}</Text>
      {options.weightNote && <Text variant="caption" tone="warning" as="p">{options.weightNote}</Text>}
    </>
  );
}
