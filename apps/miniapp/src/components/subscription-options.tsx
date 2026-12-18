import type { ReactNode } from 'react';
import { walletNegativeCheckoutReason } from '@tubutree/app-core/wallet-rules';
import { subscriptionIntervalLabel } from '@tubutree/app-core/api/subscriptions';
import { CARD_MESSAGE_MAX, FLOWER_DELIVERY_SLOTS } from '@tubutree/app-core/flower-zone';
import type { AddressDTO } from '../services/shop-api';
import {
  MAX_START_DAYS_AHEAD,
  SUBSCRIPTION_PAYMENT_METHODS,
  type SubscriptionDTO,
  type SubscriptionPaymentMethod,
} from '../services/subscriptions-api';
import { formatVnd } from '../utils/format';
import { haptic } from '../utils/haptic';
import { viSubscriptions } from '../i18n/vi-subscriptions';
import { Chip } from './ui/chip';
import { Radio } from './ui/form';
import { Input } from './ui/input';
import { rowKeyboardProps } from './ui/row-keyboard';
import { Text } from './ui/text';

const VN_OFFSET_MS = 7 * 3600 * 1000;

/** Ngày lịch giờ Việt Nam (YYYY-MM-DD) — API so ngày bắt đầu theo giờ VN, máy khách có thể khác múi giờ. */
export function vnDateOf(at: Date): string {
  return new Date(at.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
}

/** Khoảng được hẹn: từ ngày mai (hôm nay = "Giao ngay") tới hết `MAX_START_DAYS_AHEAD` ngày, như API. */
export function startDateRange(now: Date = new Date()): { min: string; max: string } {
  return {
    min: vnDateOf(new Date(now.getTime() + 864e5)),
    max: vnDateOf(new Date(now.getTime() + MAX_START_DAYS_AHEAD * 864e5)),
  };
}

export function isStartDateAllowed(date: string, now: Date = new Date()): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const { min, max } = startDateRange(now);
  return date >= min && date <= max;
}

/** Gói đối tác chỉ trả COD hoặc Ví (khớp `PROGRAM_PAYMENT_METHODS` của API). */
export const PARTNER_PAYMENT_METHODS: readonly SubscriptionPaymentMethod[] = ['COD', 'WALLET'];

/** Chu kỳ giao hợp lệ (tuần), khớp SUBSCRIPTION_INTERVAL_WEEKS của API. */
export const SUBSCRIPTION_INTERVAL_WEEKS = [4, 6, 8, 10] as const;

const startOfVnDayMs = (d: Date): number => Date.parse(`${vnDateOf(d)}T00:00:00+07:00`);

/**
 * Ngày giao kế tiếp sau khi đổi chu kỳ, cùng luật với API (intervalPatch): 0h VN của ngày đơn kỳ gần nhất + chu kỳ mới,
 * không sớm hơn 0h ngày mai giờ VN. Gói tạm dừng tính như gói đang chạy vì API ghi sẵn ngày đó để bật lại giữ đúng.
 * null = không tính được hoặc không có gì đổi (cùng chu kỳ, API cũ chưa trả lastOrderAt, gói chưa ra đơn mà ngày bắt đầu
 * đã qua). Gói chưa ra đơn nào giữ ngày bắt đầu đã hẹn.
 */
export function nextRunAfterIntervalChange(
  sub: Pick<SubscriptionDTO, 'intervalWeeks' | 'nextRunAt' | 'lastOrderAt'>,
  weeks: number,
  now: Date = new Date(),
): Date | null {
  if (weeks === sub.intervalWeeks || sub.lastOrderAt === undefined) return null;
  if (sub.lastOrderAt === null) {
    const kept = new Date(sub.nextRunAt);
    return kept >= now ? kept : null;
  }
  const due = new Date(startOfVnDayMs(new Date(sub.lastOrderAt)) + weeks * 7 * 864e5);
  const earliest = new Date(startOfVnDayMs(new Date(now.getTime() + 864e5)));
  return due < earliest ? earliest : due;
}

function ChipRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', padding: '4px 0' }}>
      {children}
    </div>
  );
}

/** `partnerWeeks`: nhịp của gói đối tác (1/2/4 tuần, chủ mở), nhãn "Mỗi tuần"; không có thì nhịp hàng Tubu. */
export function IntervalPicker({
  value,
  onChange,
  disabled = false,
  partnerWeeks,
}: {
  value: number;
  onChange: (weeks: number) => void;
  disabled?: boolean;
  partnerWeeks?: readonly number[];
}) {
  const t = viSubscriptions;
  return (
    <ChipRow label={t.intervalLabel}>
      {(partnerWeeks ?? SUBSCRIPTION_INTERVAL_WEEKS).map((w) => (
        <Chip key={w} selected={value === w} disabled={disabled} onPress={() => onChange(w)}>
          {partnerWeeks ? subscriptionIntervalLabel(w) : t.intervalOption(w)}
        </Chip>
      ))}
    </ChipRow>
  );
}

/** "2026-10-20" → "20/10/2026" (không qua Date để khỏi lệch ngày theo múi giờ máy). */
export function formatVnDate(date: string): string {
  const [y, m, d] = date.split('-');
  return `${d}/${m}/${y}`;
}

/** 'yyyy-mm-dd' cộng n ngày (tính trên ngày lịch). */
export const shiftDay = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

const WEEKDAY = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

/** "2026-12-24" thành "T4, 24/12" (thứ theo ngày lịch, không qua múi giờ máy). */
export function deliveryDayText(day: string): string {
  const [, m, d] = day.split('-');
  return `${WEEKDAY[new Date(`${day}T00:00:00Z`).getUTCDay()]}, ${d}/${m}`;
}

/** "10:00-12:00" thành "10:00 – 12:00", như màn thanh toán hoa. */
export const slotText = (slot: string): string => slot.replace('-', ' – ');

export function addressText(a: Pick<AddressDTO, 'street' | 'ward' | 'district'>): string {
  return [a.street, a.ward, a.district].filter(Boolean).join(', ');
}

function RadioRow({
  checked,
  onSelect,
  title,
  hint,
  disabled = false,
}: {
  checked: boolean;
  onSelect: () => void;
  title: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <div
      role="radio"
      aria-checked={checked}
      aria-disabled={disabled || undefined}
      {...rowKeyboardProps()}
      className={disabled ? undefined : 'tubu-press'}
      onClick={() => {
        if (checked || disabled) return;
        haptic('light');
        onSelect();
      }}
      style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', minHeight: 44, boxSizing: 'border-box', cursor: disabled ? 'not-allowed' : 'pointer' }}
    >
      {/* Chấm tròn chỉ để nhìn: chọn nằm ở onClick của hàng (role=radio), như hàng thanh toán ở checkout. */}
      <Radio checked={checked} disabled={disabled} onChange={() => {}} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <Text variant="body-sm" as="div" numeric tone={disabled ? 'tertiary' : 'primary'} style={{ fontWeight: checked ? 600 : 400 }}>
          {title}
        </Text>
        {hint && (
          <Text variant="caption" tone="tertiary" as="div" numeric>
            {hint}
          </Text>
        )}
      </div>
    </div>
  );
}

/**
 * Lý do không chọn được trả mỗi kỳ bằng Ví (null = chọn được): Ví đang âm vì đã thu hồi hoa hồng đơn trả hàng. Cùng câu với màn thanh
 * toán; kỳ giao trừ Ví lúc đó sẽ không đủ tiền và gói bị tạm dừng.
 */
export function subscriptionWalletBlockedReason(walletBalance: number | undefined): string | null {
  return walletBalance !== undefined && walletBalance < 0 ? walletNegativeCheckoutReason(formatVnd(-walletBalance)) : null;
}

export function PaymentMethodPicker({
  value,
  onChange,
  walletBalance,
  disabled = false,
  methods = SUBSCRIPTION_PAYMENT_METHODS,
}: {
  value: SubscriptionPaymentMethod;
  onChange: (m: SubscriptionPaymentMethod) => void;
  walletBalance?: number;
  disabled?: boolean;
  /** Gói đối tác chỉ nhận COD và Ví. */
  methods?: readonly SubscriptionPaymentMethod[];
}) {
  const t = viSubscriptions;
  const walletBlocked = subscriptionWalletBlockedReason(walletBalance);
  const label = (m: SubscriptionPaymentMethod) =>
    m === 'WALLET' && walletBalance !== undefined ? t.payWalletBalance(formatVnd(walletBalance)) : t.payLabel[m];
  const hint = (m: SubscriptionPaymentMethod) => (m === 'WALLET' && walletBlocked ? walletBlocked : value === m ? t.payHint[m] : undefined);
  return (
    <div role="radiogroup" aria-label={t.paymentLabel}>
      {methods.map((m) => (
        <RadioRow
          key={m}
          checked={value === m}
          disabled={disabled || (m === 'WALLET' && walletBlocked !== null)}
          onSelect={() => onChange(m)}
          title={label(m)}
          hint={hint(m)}
        />
      ))}
    </div>
  );
}

export function AddressPicker({
  addresses,
  value,
  onChange,
  disabled = false,
}: {
  addresses: AddressDTO[];
  value: string | undefined;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={viSubscriptions.addressLabel}>
      {addresses.map((a) => (
        <RadioRow
          key={a.id}
          checked={value === a.id}
          disabled={disabled}
          onSelect={() => onChange(a.id)}
          title={`${a.recipient} · ${a.phone}`}
          hint={addressText(a)}
        />
      ))}
    </div>
  );
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <Text variant="body-sm" as="div" style={{ fontWeight: 600, marginTop: 16, marginBottom: 4 }}>
      {children}
    </Text>
  );
}

/** Gói Hoa: khung giờ giao (bắt buộc) và lời chúc in thiệp một dòng (không bắt buộc). */
export function FlowerExtras({
  slot,
  card,
  onSlot,
  onCard,
  disabled = false,
}: {
  slot: string;
  card: string;
  onSlot: (slot: string) => void;
  onCard: (card: string) => void;
  disabled?: boolean;
}) {
  const t = viSubscriptions.partner;
  return (
    <>
      <SectionLabel>{t.slotLabel}</SectionLabel>
      <ChipRow label={t.slotLabel}>
        {FLOWER_DELIVERY_SLOTS.map((s) => (
          <Chip key={s} selected={slot === s} disabled={disabled} onPress={() => onSlot(s)}>
            {slotText(s)}
          </Chip>
        ))}
      </ChipRow>
      <SectionLabel>{t.cardLabel}</SectionLabel>
      <Input aria-label={t.cardLabel} value={card} maxLength={CARD_MESSAGE_MAX} disabled={disabled} onChange={(e) => onCard(e.target.value)} />
    </>
  );
}
