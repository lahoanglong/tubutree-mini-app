import { useId } from 'react';
import {
  CARD_MESSAGE_MAX,
  FLOWER_CARD_TEMPLATES,
  FLOWER_DELIVERY_SLOTS,
  FLOWER_MAX_DAYS_AHEAD,
  flowerDateHint,
  flowerSlotAvailable,
  pickFlowerSlotForDate,
  validateFlowerOrder,
  type FlowerOrderInput,
} from '@tubutree/app-core/flower-zone';
import { flowerExpressCountdown } from '@tubutree/shared-types';
import { usePublicConfig } from '../hooks/use-public-config';
import { useServerNow } from '../hooks/use-server-now';
import { serverNow } from '../utils/server-clock';
import { Box } from './ui/box';
import { Chip } from './ui/chip';
import { Input } from './ui/input';
import { Text } from './ui/text';

const VN_OFFSET_MS = 7 * 3_600_000;
const vnIso = (now: Date, plusDays = 0) => new Date(now.getTime() + VN_OFFSET_MS + plusDays * 86_400_000).toISOString().slice(0, 10);

interface Props {
  value: FlowerOrderInput;
  onChange: (next: FlowerOrderInput) => void;
  /** Bật sau khi khách bấm đặt mà còn thiếu: hiện lỗi từng ô. */
  showErrors?: boolean;
  disabled?: boolean;
}

const Err = ({ children }: { children: string }) => (
  <div role="alert">
    <Text variant="caption" tone="danger">{children}</Text>
  </div>
);

/** Thiệp, người nhận, ngày và khung giao hoả tốc 2 giờ (08:00–20:00) của đơn Hoa. Logic kiểm ở app-core, dùng chung với web và máy chủ. */
export function FlowerOrderFields({ value, onChange, showErrors = false, disabled = false }: Props) {
  const id = useId();
  // Giờ máy chủ đã đồng bộ: khung bị khoá, dòng đếm ngược và lỗi ô cùng một mốc với luật máy chủ.
  const now = useServerNow();
  const off = usePublicConfig().zoneDaysOff?.flower;
  const result = validateFlowerOrder(value, now, off);
  const errors = showErrors && !result.ok ? result.errors : {};
  const set = (patch: Partial<FlowerOrderInput>) => onChange({ ...value, ...patch });
  const date = value.deliveryDate ?? '';
  const slot = value.deliverySlot ?? '';
  const card = value.cardMessage ?? '';
  const today = vnIso(now);
  // Ô ngày đã báo lỗi thì không nhắc lại cùng câu dưới khung giờ.
  const hint = errors.deliveryDate ? null : flowerDateHint(date, now, off);
  const counting = date === today && flowerExpressCountdown(now, off).open;
  const length = [...card].length;

  return (
    <Box p={4} mt={2} data-ds="checkout-flower" data-flower-fields style={{ background: 'var(--color-bg-surface)' }}>
      <Text variant="body-sm" as="div" style={{ fontWeight: 600, marginBottom: 'var(--space-stack-sm)' }}>Thiệp & giờ giao hoa</Text>

      <div role="group" aria-label="Câu chúc có sẵn" style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-stack-xs)' }}>
        {FLOWER_CARD_TEMPLATES.map((t) => (
          <Chip key={t.key} variant="choice" selected={card === t.text} disabled={disabled} onPress={() => set({ cardMessage: t.text })}>
            {t.label}
          </Chip>
        ))}
      </div>
      <Input.TextArea
        label="Lời chúc in thiệp (không bắt buộc)"
        rows={3}
        maxLength={CARD_MESSAGE_MAX + 40}
        value={card}
        disabled={disabled}
        status={errors.cardMessage ? 'error' : undefined}
        onChange={(e) => set({ cardMessage: e.target.value })}
      />
      <div aria-live="polite">
        <Text variant="caption" tone={length > CARD_MESSAGE_MAX ? 'danger' : 'secondary'}>
          {length}/{CARD_MESSAGE_MAX}
        </Text>
      </div>
      {errors.cardMessage && <Err>{errors.cardMessage}</Err>}

      <Input label="Tên người nhận hoa" autoComplete="off" value={value.recipientName ?? ''} disabled={disabled} status={errors.recipientName ? 'error' : undefined} onChange={(e) => set({ recipientName: e.target.value })} />
      {errors.recipientName && <Err>{errors.recipientName}</Err>}
      <Input label="Số điện thoại người nhận" type="tel" inputMode="tel" autoComplete="off" inputClassName="tubu-nums" value={value.recipientPhone ?? ''} disabled={disabled} status={errors.recipientPhone ? 'error' : undefined} onChange={(e) => set({ recipientPhone: e.target.value })} />
      {errors.recipientPhone && <Err>{errors.recipientPhone}</Err>}
      <Input label="Ngày giao" type="date" min={today} max={vnIso(now, FLOWER_MAX_DAYS_AHEAD)} value={date} disabled={disabled} status={errors.deliveryDate ? 'error' : undefined} onChange={(e) => set({ deliveryDate: e.target.value, deliverySlot: pickFlowerSlotForDate(e.target.value, slot, new Date(serverNow()), off) })} />
      {errors.deliveryDate && <Err>{errors.deliveryDate}</Err>}

      <div id={`${id}-slots`} style={{ marginTop: 'var(--space-stack-sm)' }}>
        <Text variant="body-sm" style={{ fontWeight: 500 }}>Khung giờ giao hoa</Text>
      </div>
      <div role="group" aria-labelledby={`${id}-slots`} style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-stack-xs)' }}>
        {FLOWER_DELIVERY_SLOTS.map((s) => (
          <Chip key={s} variant="choice" selected={slot === s} disabled={disabled || !flowerSlotAvailable(date, s, now, off)} onPress={() => set({ deliverySlot: s })}>
            {s.replace('-', ' – ')}
          </Chip>
        ))}
      </div>
      {hint && (
        <div role={counting ? 'timer' : 'status'} data-testid="flower-express-hint">
          <Text variant="caption" tone="secondary">{hint}</Text>
        </div>
      )}
      {errors.deliverySlot && <Err>{errors.deliverySlot}</Err>}
    </Box>
  );
}
