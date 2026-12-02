import { useId, useState, type CSSProperties } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  GIFT_AI_BUDGETS,
  GIFT_AI_RECIPIENTS,
  giftAiComboQuery,
  giftAiComboViews,
  giftAiCopy,
  type GiftAiBudget,
  type GiftAiRecipient,
} from '@tubutree/app-core/commerce/gift-ai-combo';
import { serverNow } from '@tubutree/app-core/server-clock';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { getLoadErrorMessage } from '../../services/api';
import { coreHttp } from '../../services/core-http';
import { useBundleAdd } from '../product/use-bundle-add';
import { BottomSheet } from '../ui/bottom-sheet';
import { Chip } from '../ui/chip';
import { ComboCard } from '../ui/combo-card';
import { EmptyState, ErrorState } from '../ui/empty-state';
import { Skeleton } from '../ui/skeleton';
import { Text } from '../ui/text';

export interface GiftAiSheetProps {
  open: boolean;
  onClose: () => void;
}

const ROW: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 'var(--space-inline-sm)', padding: 'var(--space-stack-xs) 0' };
const LIST: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 'var(--space-stack-md)', marginTop: 'var(--space-stack-md)', fontVariantNumeric: 'tabular-nums' };
const recipientLabel = (r: GiftAiRecipient) => giftAiCopy(`recipient.${r}`);
const budgetLabel = (b: GiftAiBudget) => giftAiCopy(`budget.${b}`);

interface ChoiceRowProps<T extends string> {
  label: string;
  options: readonly T[];
  value: T | null;
  labelOf: (v: T) => string;
  onChange: (v: T) => void;
}

/** Một nhóm chip chọn một (nút `aria-pressed`), nhãn nhóm đọc kèm khi Tab vào. */
function ChoiceRow<T extends string>({ label, options, value, labelOf, onChange }: ChoiceRowProps<T>) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} style={{ marginTop: 'var(--space-stack-sm)' }}>
      <Text variant="field-label" tone="secondary" as="p" style={{ margin: 0 }}>
        <span id={id}>{label}</span>
      </Text>
      <div style={ROW}>
        {options.map((o) => (
          <Chip key={o} variant="choice" selected={value === o} onPress={() => onChange(o)}>
            {labelOf(o)}
          </Chip>
        ))}
      </div>
    </div>
  );
}

/**
 * Tấm "AI lắp combo quà Tết" của trang Bộ quà tặng, nạp lười khi khách chạm lối vào (không vào gói đầu, không vào chunk trang). Khách chọn người nhận và
 * ngân sách là máy chủ lắp ngay, không thêm nút "Lắp": mỗi combo là một `ComboCard` với đúng một nút "Thêm cả combo" (một lệnh, tất cả hoặc không món nào),
 * dưới thẻ là câu vì sao hợp người nhận và mã giảm giá gợi ý. Không có "Xem từng món": tên món đã nằm trong thẻ, tấm giữ một hành động. Cùng luật, cùng chữ
 * với `GiftAiSheet` của web.
 */
export function GiftAiSheet({ open, onClose }: GiftAiSheetProps) {
  const [recipient, setRecipient] = useState<GiftAiRecipient | null>(null);
  const [budget, setBudget] = useState<GiftAiBudget | null>(null);
  const ready = recipient !== null && budget !== null;
  const q = useQuery({ ...giftAiComboQuery(coreHttp, recipient ?? 'family', budget ?? 'under500k'), enabled: open && ready });
  const { add, busyId } = useBundleAdd();
  const views = ready ? giftAiComboViews(q.data, serverNow()) : [];
  const waiting = ready && q.isFetching && !q.data;

  return (
    <BottomSheet open={open} onClose={onClose} title={giftAiCopy('sheetTitle')}>
      <div style={{ padding: '0 var(--space-inset-page) var(--space-stack-lg)' }}>
        <ChoiceRow label={giftAiCopy('recipientLabel')} options={GIFT_AI_RECIPIENTS} value={recipient} labelOf={recipientLabel} onChange={setRecipient} />
        <ChoiceRow label={giftAiCopy('budgetLabel')} options={GIFT_AI_BUDGETS} value={budget} labelOf={budgetLabel} onChange={setBudget} />
        <div role="status" data-testid="gift-ai-status" style={{ marginTop: 'var(--space-stack-sm)' }}>
          {!ready ? (
            <Text variant="body-sm" tone="secondary" as="p">
              {giftAiCopy('hint')}
            </Text>
          ) : waiting ? (
            <Text variant="body-sm" tone="secondary" as="p">
              {giftAiCopy('loading')}
            </Text>
          ) : q.data?.source === 'pick' && views.length > 0 ? (
            <Text variant="caption" tone="secondary" as="p">
              {giftAiCopy('pickNote')}
            </Text>
          ) : null}
        </div>
        {!ready ? null : waiting ? (
          <div style={LIST} aria-hidden="true">
            <Skeleton height={248} radius="var(--radius-card)" />
          </div>
        ) : q.isError && !q.data ? (
          <div style={{ marginTop: 'var(--space-stack-md)' }}>
            <ErrorState variant="inline" message={getLoadErrorMessage(q.error)} onRetry={() => void q.refetch()} />
          </div>
        ) : views.length === 0 ? (
          <div style={{ marginTop: 'var(--space-stack-md)' }}>
            <EmptyState variant="inline" art="basket" heading={giftAiCopy('empty')} />
          </div>
        ) : (
          <section aria-label={giftAiCopy('listLabel', { n: views.length })} data-testid="gift-ai-list" style={LIST}>
            {views.map((v) => (
              <div key={v.id}>
                <ComboCard
                  title={v.title}
                  items={v.items}
                  pct={0}
                  total={v.total}
                  comboTotal={v.total}
                  busy={busyId === v.id}
                  onAddAll={() => add({ id: v.id, lines: v.lines, errorKey: 'shop.comboError', successText: fillCopy('shop.comboAdded') })}
                />
                {v.reason && (
                  <Text variant="body-sm" tone="secondary" as="p" style={{ paddingTop: 'var(--space-stack-xs)' }}>
                    {v.reason}
                  </Text>
                )}
                {v.couponText && (
                  <Text variant="caption" tone="brand" as="p" numeric data-testid="gift-ai-coupon" style={{ paddingTop: 'var(--space-stack-xs)', fontWeight: 600 }}>
                    {v.couponText}
                  </Text>
                )}
              </div>
            ))}
          </section>
        )}
      </div>
    </BottomSheet>
  );
}

export default GiftAiSheet;
