import { useEffect, useState } from 'react';
import { subscribePct } from '@tubutree/app-core/commerce/pdp-info';
import { withoutPausedTransfer } from '@tubutree/app-core/commerce/transfer-pause';
import {
  programCtaText,
  programGroupNote,
  programSheetLines,
  selfServeCopy,
  type ProgramShipping,
} from '@tubutree/app-core/subscription-self-serve';
import type { SubscribeProgram, SubscribeProgramOffer } from '@tubutree/app-core/api/subscriptions';
import { dayMonth, foodDeliveryFor, isDayOff, nextOpenDay } from '@tubutree/shared-types';
import { useNavigate, useSnackbar } from 'zmp-ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getAddresses } from '../services/shop-api';
import { getWallet } from '../services/account-api';
import {
  createSubscription,
  getProgramWelcome,
  isStaleSubscriptionError,
  MAX_START_DAYS_AHEAD,
  SUBSCRIPTION_PAYMENT_METHODS,
  type SubscriptionPaymentMethod,
} from '../services/subscriptions-api';
import { getErrorMessage, getLoadErrorMessage, isTargetGoneError } from '../services/api';
import { haptic } from '../utils/haptic';
import { settleWithin } from '../utils/settle-within';
import { usePublicConfig } from '../hooks/use-public-config';
import { vi } from '../i18n/vi';
import { viSubscriptions } from '../i18n/vi-subscriptions';
import { useLockedMutation } from './game/use-locked-mutation';
import { BottomSheet } from './ui/bottom-sheet';
import { Button } from './ui/button';
import { ConsultButton } from './consult/consult-button';
import { useOrderingPaused } from './consult/ordering-paused';
import { Chip } from './ui/chip';
import { Field } from './ui/form';
import { LineItemSkeleton } from './ui/skeleton';
import { Text } from './ui/text';
import {
  AddressPicker,
  FlowerExtras,
  formatVnDate,
  IntervalPicker,
  isStartDateAllowed,
  PARTNER_PAYMENT_METHODS,
  PaymentMethodPicker,
  subscriptionWalletBlockedReason,
  SectionLabel,
  startDateRange,
} from './subscription-options';

export function SubscribeSheet({
  visible,
  onClose,
  variationId,
  quantity,
  initialWeeks = 4,
  offer,
  unitPrice,
  shipping,
}: {
  visible: boolean;
  onClose: () => void;
  variationId: string;
  quantity: number;
  /** Chu kỳ chọn sẵn khi sheet dựng (gợi ý theo nhịp mua chọn sẵn nhịp đó). */
  initialWeeks?: number;
  /** Chương trình Đặt định kỳ của gian hàng đối tác (Thực phẩm, Hoa): nhịp, % và cách trả theo chương trình; không có = hàng Tubu. */
  offer?: (SubscribeProgramOffer & { program: SubscribeProgram }) | null;
  /** Gói chương trình: giá một món (giá bán, không theo Giờ vàng, như đơn kỳ) và phí giao gian hàng để hiện tiền đơn đầu và từ đơn 2. */
  unitPrice?: number;
  shipping?: ProgramShipping | null;
}) {
  const paused = useOrderingPaused();
  const t = viSubscriptions;
  const L = offer ? t.partner : t;
  const { openSnackbar } = useSnackbar();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [weeks, setWeeks] = useState<number | undefined>();
  const [startMode, setStartMode] = useState<'now' | 'date'>('now');
  const [startDate, setStartDate] = useState('');
  const [payment, setPayment] = useState<SubscriptionPaymentMethod>('COD');
  const [addressId, setAddressId] = useState<string | undefined>();
  const [slot, setSlot] = useState('');
  const [card, setCard] = useState('');
  const cfg = usePublicConfig();
  const discountPct = offer ? subscribePct(offer.pct) : cfg.isLoaded ? subscribePct(cfg.subscribeDiscountPct) : null;
  // Gói đối tác chọn sẵn nhịp ngắn nhất chủ mở; nhịp đã chọn mà chủ vừa đóng thì về nhịp đó.
  const chosenWeeks = weeks !== undefined && (!offer || offer.weeks.includes(weeks)) ? weeks : (offer?.weeks[0] ?? initialWeeks);
  const needSlot = offer?.program === 'flower';
  const welcomeQ = useQuery({ queryKey: ['subscribe-program-welcome'], queryFn: getProgramWelcome, enabled: visible && !!offer });
  const lines =
    offer && unitPrice !== undefined
      ? programSheetLines({
          unitPrice,
          quantity,
          pct: offer.pct,
          weeks: chosenWeeks,
          shipping,
          welcome: welcomeQ.data?.[offer.program] === true,
        })
      : null;
  const addrQ = useQuery({ queryKey: ['addresses'], queryFn: getAddresses, enabled: visible });
  const walletQ = useQuery({ queryKey: ['wallet'], queryFn: getWallet, enabled: visible });
  // Truy vấn lỗi mà chưa có dữ liệu bị react-query đặt về pending lúc tải lại và xoá lỗi; giữ vùng lỗi + nút Thử lại đứng yên
  // (không mất focus) tới khi lượt tải lại có kết quả (isPending hết). Giá trị là câu lỗi cũ để vẫn hiện chữ trong lúc chờ.
  const [addrRetrying, setAddrRetrying] = useState<string | null>(null);
  const addrFailed = addrQ.isError && !addrQ.data;
  const addrWaiting = addrRetrying !== null && addrQ.isPending;
  const addresses = addrQ.data ?? [];
  const defaultAddr = addresses.find((a) => a.isDefault) ?? addresses[0];

  // Địa chỉ đang chọn không còn trong danh sách vừa tải lại (xoá ở máy khác, bị từ chối 400/404): về địa chỉ mặc định để nút Tạo không gửi lại id đã mất.
  useEffect(() => {
    const gone = addrQ.isSuccess && addressId !== undefined && !(addrQ.data ?? []).some((a) => a.id === addressId);
    if (!addressId || gone) setAddressId(defaultAddr?.id);
  }, [addressId, defaultAddr, addrQ.isSuccess, addrQ.data]);

  const range = startDateRange();
  // Khu có ngày nghỉ: ngày sớm nhất tính như máy chủ (giờ chốt rồi nhảy qua ngày nghỉ), nếu không ô ngày mặc định "mai" sẽ bị từ chối 400.
  const daysOff = offer ? cfg.zoneDaysOff?.[offer.program] : undefined;
  if (daysOff) range.min = offer?.program === 'food' ? foodDeliveryFor(new Date(), cfg.zoneCutoff, daysOff).date : nextOpenDay(range.min, daysOff);
  const earliestText = daysOff && range.min !== startDateRange().min ? selfServeCopy('earliestOn', { date: dayMonth(range.min) }) : null;
  const dateOk = startMode === 'now' || (isStartDateAllowed(startDate) && startDate >= range.min && !isDayOff(startDate, daysOff));
  const dateError =
    startMode === 'date' && startDate !== '' && !dateOk
      ? isStartDateAllowed(startDate) && isDayOff(startDate, daysOff)
        ? selfServeCopy('dayOff', { date: dayMonth(startDate) })
        : (earliestText ?? L.startDateInvalid(MAX_START_DAYS_AHEAD))
      : undefined;

  // Payload dựng ở onPress (closure của lần render vừa commit) rồi truyền vào mutate: mutationFn trong options chỉ
  // được cập nhật ở effect, chạm ngay khi địa chỉ mặc định vừa hiện có thể gửi addressId cũ (undefined).
  const create = useLockedMutation({
    mutationFn: (input: Parameters<typeof createSubscription>[0]) => createSubscription(input),
    onSuccess: (sub, input) => {
      haptic('medium');
      void qc.invalidateQueries({ queryKey: ['subscriptions'] });
      void qc.invalidateQueries({ queryKey: ['subscribe-program-welcome'] });
      const first = sub.firstOrder;
      if (first) {
        void qc.invalidateQueries({ queryKey: ['orders'] });
        if (first.paymentMethod === 'WALLET') void qc.invalidateQueries({ queryKey: ['wallet'] });
      }
      onClose();
      if (first?.paymentMethod === 'BANK_TRANSFER' && first.status === 'PENDING_PAYMENT') {
        openSnackbar({ text: t.createdAwaitTransfer(first.code), type: 'success' });
        navigate(`/bank-payment/${first.code}`);
        return;
      }
      // Giao ngay mà không có đơn đầu = API trả lại gói y hệt đã có (bấm đúp/thử lại).
      const text = first
        ? t.createdNow(first.code)
        : !input.startDate
          ? t.createdExisting
          : t.createdScheduled(formatVnDate(input.startDate));
      openSnackbar({ text, type: 'success' });
    },
    onError: (e) => {
      openSnackbar({ text: getErrorMessage(e), type: 'error' });
      // Máy khác vừa tạo gói trùng (409) hoặc địa chỉ không còn (400/404): danh sách gói và địa chỉ của sheet đang cũ, bấm lại chỉ nhận lại đúng lỗi đó.
      // Trả Promise từ onError (không phải onSettled, vốn chạy sau và là nơi nhả khoá) để nút tạo giữ khoá tới khi dữ liệu mới về.
      if (!isStaleSubscriptionError(e)) return undefined;
      const held = settleWithin(
        Promise.all([qc.invalidateQueries({ queryKey: ['subscriptions'] }), qc.invalidateQueries({ queryKey: ['addresses'] })]),
      );
      // Sheet có ô người dùng chọn (chu kỳ, ngày, địa chỉ): chỉ đóng khi sản phẩm không còn hoặc vừa đổi (404, 409 không phải trùng gói), đóng SAU khi dữ liệu mới về;
      // 400 và 409 trùng gói là lỗi ở lựa chọn (địa chỉ không hợp lệ, đã có gói tới địa chỉ này, hết hàng, Ví thiếu), giữ sheet để sửa. `dismissible` khoá việc đóng tay suốt lúc lệnh bay và lúc giữ khoá nên không đóng nhầm sheet khác.
      return isTargetGoneError(e) ? held.then(() => onClose()) : held;
    },
  });

  const noAddress = addrQ.isSuccess && addresses.length === 0;
  const busy = create.isPending;

  return (
    <BottomSheet
      open={visible}
      onClose={() => {
        if (!busy) onClose();
      }}
      dismissible={!busy}
      title={offer ? programCtaText(offer.pct) : t.sheetTitle(discountPct)}
      numericTitle
      description={t.sheetBody}
      size="full"
      footer={
        paused ? <ConsultButton fullWidth /> : noAddress || addrFailed || addrWaiting ? undefined : (
          <Button
            fullWidth
            loading={create.isPending}
            disabled={!addressId || !dateOk || (needSlot && !slot) || (payment === 'WALLET' && subscriptionWalletBlockedReason(walletQ.data?.walletBalance) !== null)}
            onPress={() => {
              if (!addressId || (needSlot && !slot)) return;
              create.mutate({
                variationId,
                quantity,
                intervalWeeks: chosenWeeks,
                addressId,
                paymentMethod: payment,
                ...(startMode === 'date' ? { startDate } : {}),
                ...(needSlot ? { deliverySlot: slot, ...(card.trim() ? { cardMessage: card.trim() } : {}) } : {}),
              });
            }}
          >
            {t.createCta}
          </Button>
        )
      }
    >
      <SectionLabel>{t.intervalLabel}</SectionLabel>
      <IntervalPicker
        value={chosenWeeks}
        onChange={setWeeks}
        disabled={busy}
        partnerWeeks={offer?.weeks}
      />
      {offer && lines && (
        <div data-testid="subscribe-program-lines" style={{ marginTop: 'var(--space-stack-xs)' }}>
          <Text variant="body-sm" as="p" numeric style={{ fontWeight: 600 }}>
            {lines.first}
          </Text>
          <Text variant="caption" tone="secondary" as="p" numeric>
            {lines.next}
          </Text>
          <Text variant="caption" tone="tertiary" as="p">
            {programGroupNote(offer.program)}
          </Text>
        </div>
      )}

      <SectionLabel>{L.startLabel}</SectionLabel>
      <div role="group" aria-label={L.startLabel} style={{ display: 'flex', gap: 8, padding: '4px 0' }}>
        <Chip selected={startMode === 'now'} disabled={busy} onPress={() => setStartMode('now')}>
          {L.startNow}
        </Chip>
        <Chip
          selected={startMode === 'date'}
          disabled={busy}
          onPress={() => {
            setStartMode('date');
            if (!startDate) setStartDate(range.min);
          }}
        >
          {t.startPick}
        </Chip>
      </div>
      {startMode === 'now' ? (
        <Text variant="caption" tone="tertiary" as="p" style={{ marginTop: 4 }}>
          {earliestText ?? L.startNowHint}
        </Text>
      ) : (
        <div style={{ marginTop: 8 }}>
          <Field label={L.startDateLabel} error={dateError}>
            <input
              type="date"
              value={startDate}
              min={range.min}
              max={range.max}
              disabled={busy}
              onChange={(e) => setStartDate(e.target.value)}
              style={{
                width: '100%',
                minHeight: 44,
                padding: '10px 12px',
                borderRadius: 'var(--radius-control)',
                border: '1px solid var(--color-border-subtle)',
                background: 'var(--color-bg-surface)',
                color: 'var(--color-text-primary)',
                fontFamily: 'inherit',
                fontSize: 16,
                boxSizing: 'border-box',
              }}
            />
          </Field>
          {!dateError && (
            <Text variant="caption" tone="tertiary" as="p" numeric style={{ marginTop: 4 }}>
              {t.startDateHint(MAX_START_DAYS_AHEAD)}
            </Text>
          )}
        </div>
      )}

      {needSlot && <FlowerExtras slot={slot} card={card} onSlot={setSlot} onCard={setCard} disabled={busy} />}

      <SectionLabel>{t.paymentLabel}</SectionLabel>
      <PaymentMethodPicker
        value={payment}
        onChange={setPayment}
        walletBalance={walletQ.data?.walletBalance}
        disabled={busy}
        methods={withoutPausedTransfer(offer ? PARTNER_PAYMENT_METHODS : SUBSCRIPTION_PAYMENT_METHODS, cfg)}
      />

      <SectionLabel>{t.addressLabel}</SectionLabel>
      {addrFailed || addrWaiting ? (
        <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', padding: '0.25rem 0' }}>
          <Text variant="body-sm" tone="danger" as="div" style={{ flex: 1, minWidth: 0 }}>
            {addrFailed ? getLoadErrorMessage(addrQ.error) : addrRetrying}
          </Text>
          <Button
            variant="secondary"
            loading={addrWaiting}
            onPress={() => {
              setAddrRetrying(getLoadErrorMessage(addrQ.error));
              return addrQ.refetch();
            }}
          >
            {vi.common.retry}
          </Button>
        </div>
      ) : addrQ.isLoading ? (
        <LineItemSkeleton />
      ) : noAddress ? (
        <div>
          <Text variant="body-sm" tone="danger" as="p">
            {t.needAddress}
          </Text>
          <Button
            fullWidth
            variant="secondary"
            style={{ marginTop: 8 }}
            onPress={() => {
              onClose();
              navigate('/addresses');
            }}
          >
            {t.addAddress}
          </Button>
        </div>
      ) : (
        <AddressPicker addresses={addresses} value={addressId} onChange={setAddressId} disabled={busy} />
      )}
    </BottomSheet>
  );
}
