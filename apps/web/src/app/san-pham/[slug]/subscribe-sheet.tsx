'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import {
  MAX_START_DAYS_AHEAD,
  SUBSCRIPTION_PAYMENT_METHODS,
  createSubscription,
  getProgramWelcome,
  subscriptionIntervalLabel,
  type programOfferFor,
  type SubscriptionPaymentMethod,
} from '@tubutree/app-core/api/subscriptions';
import { CARD_MESSAGE_MAX, dayMonth, FLOWER_DELIVERY_SLOTS, foodDeliveryFor, isDayOff, nextOpenDay } from '@tubutree/shared-types';
import { Sheet } from '@/components/ui/sheet';
import { Field } from '@/components/ui/field';
import { LineItemSkeleton } from '@/components/ui/skeleton';
import { Chip } from '@/components/catalog/chip';
import { useLockedMutation } from '@/components/game/use-locked-mutation';
import { coreHttp } from '@/lib/core-http';
import { serverRejectedState } from '@/lib/server-rejected-state';
import { settleWithin } from '@/lib/settle-within';
import { getAddresses, getWallet } from '@/lib/shop-client';
import { formatVnd } from '@/lib/format-vnd';
import { bankPaymentHref } from '@/lib/order-view';
import { ui } from '@/lib/guest-ui';
import { usePublicConfig } from '@/lib/use-public-config';
import { subscribePct } from '@tubutree/app-core/commerce/pdp-info';
import { withoutPausedTransfer } from '@tubutree/app-core/commerce/transfer-pause';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import {
  programCtaText,
  programGroupNote,
  programSheetLines,
  type ProgramShipping,
} from '@tubutree/app-core/subscription-self-serve';
import {
  addressText,
  formatVnDate,
  isStartDateAllowed,
  startDateRange,
  subscriptionWalletBlockedReason,
} from '@/lib/subscription-options';
import { actionErrorText, loadErrorText } from '@/lib/error-text';
import { useRovingGroup } from '@/lib/use-roving-group';

const INTERVALS = [4, 6, 8, 10];
/** Gói chương trình đối tác không nhận chuyển khoản (khớp API): đơn kỳ tự đặt, khách không ở đó để chuyển. */
const PROGRAM_PAY_METHODS: readonly SubscriptionPaymentMethod[] = ['COD', 'WALLET'];

/** Lời mời của chương trình đối tác đang mở cho sản phẩm này (`programOfferFor`); không truyền = hàng Tubu. */
export type SubscribeProgramOffer = NonNullable<ReturnType<typeof programOfferFor>>;

const PAY_LABEL: Record<SubscriptionPaymentMethod, string> = {
  COD: 'Thanh toán khi nhận hàng (COD)',
  WALLET: 'Ví Tubu',
  BANK_TRANSFER: 'Chuyển khoản ngân hàng',
};
const PAY_HINT: Record<SubscriptionPaymentMethod, string> = {
  COD: 'Trả tiền mặt cho người giao hàng mỗi lần giao.',
  WALLET: 'Tự trừ Ví Tubu mỗi kỳ. Ví thiếu tiền thì gói tạm dừng và Tubu báo bạn.',
  BANK_TRANSFER: 'Mỗi kỳ Tubu tạo đơn chờ chuyển khoản, quá hạn chưa chuyển thì đơn tự huỷ.',
};

function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="mb-1 mt-4 text-sm font-semibold text-[color:var(--color-text-primary)]">{children}</div>;
}

function RadioRow({ checked, onSelect, title, hint, disabled = false }: { checked: boolean; onSelect: () => void; title: ReactNode; hint?: ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => {
        if (!checked) onSelect();
      }}
      className={`flex min-h-11 w-full items-center gap-3 py-2 text-left ${disabled ? 'cursor-not-allowed' : ''}`}
    >
      <span
        aria-hidden="true"
        className={`h-5 w-5 shrink-0 rounded-full border-2 ${checked ? 'border-[color:var(--color-border-selected)] bg-[var(--color-action-primary-bg)] ring-2 ring-inset ring-[color:var(--color-bg-surface)]' : 'border-[color:var(--color-border-strong)] bg-[var(--color-bg-surface)]'}`}
      />
      <span className="min-w-0 flex-1 tabular-nums">
        <span className={`block text-sm ${disabled ? 'text-[color:var(--color-text-tertiary)]' : 'text-[color:var(--color-text-primary)]'} ${checked ? 'font-semibold' : ''}`}>{title}</span>
        {hint && <span className="block text-xs text-[color:var(--color-text-secondary)]">{hint}</span>}
      </span>
    </button>
  );
}

/**
 * Đặt định kỳ: cùng endpoint và body với Mini App (POST /me/subscriptions). `onNotice` nhận câu báo kết quả để trang hiện thay
 * cho snackbar của Mini App; lỗi hiện ngay trong sheet và sheet vẫn mở.
 */
export function SubscribeSheet({
  visible,
  onClose,
  onNotice,
  variationId,
  quantity,
  initialWeeks,
  offer,
  unitPrice,
  shipping,
}: {
  visible: boolean;
  onClose: () => void;
  onNotice: (text: string) => void;
  variationId: string;
  quantity: number;
  /** Chu kỳ chọn sẵn (gợi ý theo nhịp mua thật); không truyền thì 4 tuần như trước. */
  initialWeeks?: number;
  /** Gói chương trình đối tác: nhịp, % và loại (hoa có thêm khung giờ, lời chúc) lấy từ đây; thiếu thì hàng Tubu như trước. */
  offer?: SubscribeProgramOffer | null;
  /** Gói chương trình: giá một món (giá bán, không theo Giờ vàng, như đơn kỳ) và phí giao gian hàng để hiện tiền đơn đầu và từ đơn 2. */
  unitPrice?: number;
  shipping?: ProgramShipping | null;
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const payGroup = useRovingGroup();
  const addrGroup = useRovingGroup();
  const [weeks, setWeeks] = useState(() => (offer ? (offer.weeks.includes(initialWeeks ?? 0) ? (initialWeeks as number) : offer.weeks[0]!) : (initialWeeks ?? 4)));
  const [startMode, setStartMode] = useState<'now' | 'date'>('now');
  const [startDate, setStartDate] = useState('');
  const [payment, setPayment] = useState<SubscriptionPaymentMethod>('COD');
  const [addressId, setAddressId] = useState<string | undefined>();
  const [slot, setSlot] = useState<string | null>(null);
  const [card, setCard] = useState('');
  const cfg = usePublicConfig();
  const discountPct = offer ? subscribePct(offer.pct) : subscribePct(cfg.isLoaded ? cfg.subscribeDiscountPct : null);
  const isFlower = offer?.program === 'flower';
  const payMethods = withoutPausedTransfer(offer ? PROGRAM_PAY_METHODS : SUBSCRIPTION_PAYMENT_METHODS, cfg);
  // Chủ vừa tắt nhịp đang chọn (cấu hình tải lại khi sheet mở): về nhịp đầu còn mở thay vì gửi nhịp máy chủ sẽ từ chối.
  const sendWeeks = offer && !offer.weeks.includes(weeks) ? offer.weeks[0]! : weeks;
  const welcomeQ = useQuery({
    queryKey: ['subscribe-program-welcome'],
    queryFn: () => getProgramWelcome(coreHttp),
    enabled: visible && !!offer,
  });
  const lines =
    offer && unitPrice !== undefined
      ? programSheetLines({
          unitPrice,
          quantity,
          pct: offer.pct,
          weeks: sendWeeks,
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
  const walletBlocked = subscriptionWalletBlockedReason(walletQ.data?.walletBalance);
  const addresses = addrQ.data ?? [];
  const defaultAddr = addresses.find((a) => a.isDefault) ?? addresses[0];

  // Địa chỉ đang chọn không còn trong danh sách vừa tải lại (xoá ở tab khác, bị từ chối 400/404): về địa chỉ mặc định (hoặc bỏ chọn khi hết địa chỉ)
  // để nút Tạo không gửi lại id đã mất. Như apps/miniapp/src/components/subscribe-sheet.tsx:66-70.
  useEffect(() => {
    const gone = addrQ.isSuccess && addressId !== undefined && !(addrQ.data ?? []).some((a) => a.id === addressId);
    if (!addressId || gone) setAddressId(defaultAddr?.id);
  }, [addressId, defaultAddr, addrQ.isSuccess, addrQ.data]);

  const range = startDateRange();
  // Gói chương trình: ngày GIAO kỳ đầu, sớm nhất theo giờ chốt thực phẩm (hoa giao mai), nhảy qua ngày nghỉ của khu. Bỏ trống hoặc đúng ngày sớm nhất
  // thì không gửi `startDate` để máy chủ tự chốt (qua giờ chốt giữa chừng thì ngày đoán ở đây lệch và bị từ chối 400).
  const daysOff = offer ? cfg.zoneDaysOff?.[offer.program] : undefined;
  const earliest = offer?.program === 'food' ? foodDeliveryFor(new Date(), cfg.zoneCutoff ?? null, daysOff).date : nextOpenDay(range.min, daysOff);
  const startInRange = /^\d{4}-\d{2}-\d{2}$/.test(startDate) && startDate >= earliest && startDate <= range.max;
  const startDayOff = startInRange && isDayOff(startDate, daysOff);
  const programDateOk = startDate === '' || (startInRange && !startDayOff);
  const dateOk = offer ? programDateOk : startMode === 'now' || isStartDateAllowed(startDate);
  const chosenStart = offer ? (startDate !== '' && startDate !== earliest ? startDate : null) : startMode === 'date' ? startDate : null;
  const dateError = !dateOk && startDate !== '' ? (startDayOff ? `Ngày ${dayMonth(startDate)} nghỉ giao. Bạn chọn ngày khác nhé.` : offer ? `Chọn ngày giao từ ${formatVnDate(earliest)} tới ${MAX_START_DAYS_AHEAD} ngày tới.` : `Ngày bắt đầu phải từ ngày mai tới ${MAX_START_DAYS_AHEAD} ngày tới.`) : undefined;
  const slotMissing = isFlower && slot === null;

  // Lời lỗi ở state riêng: `create.isError` chỉ bật sau khi `onError` (tải lại, tới 4 giây) xong, mà lời báo phải hiện ngay.
  const [createError, setCreateError] = useState<{ value: unknown } | null>(null);
  const create = useLockedMutation({
    mutationFn: () =>
      createSubscription(coreHttp, {
        variationId,
        quantity,
        intervalWeeks: sendWeeks,
        addressId: addressId!,
        paymentMethod: payment,
        ...(chosenStart ? { startDate: chosenStart } : {}),
        ...(isFlower && slot ? { deliverySlot: slot, ...(card.trim() ? { cardMessage: card.trim() } : {}) } : {}),
      }),
    onMutate: () => setCreateError(null),
    onSuccess: (sub) => {
      void qc.invalidateQueries({ queryKey: ['subscriptions'] });
      void qc.invalidateQueries({ queryKey: ['subscribe-program-welcome'] });
      const first = sub.firstOrder;
      if (first) {
        void qc.invalidateQueries({ queryKey: ['orders'] });
        if (first.paymentMethod === 'WALLET') void qc.invalidateQueries({ queryKey: ['wallet'] });
      }
      onClose();
      if (first?.paymentMethod === 'BANK_TRANSFER' && first.status === 'PENDING_PAYMENT') {
        onNotice(`Đã tạo đơn đầu ${first.code}, bạn chuyển khoản để Tubu giao nhé`);
        router.push(bankPaymentHref(first.code));
        return;
      }
      // Giao ngay mà không có đơn đầu nghĩa là API trả lại gói y hệt đã có (bấm đúp/thử lại).
      onNotice(
        first
          ? `Đã tạo lịch định kỳ và đơn đầu ${first.code} 🌿`
          : chosenStart === null
            ? 'Bạn đã có lịch định kỳ này rồi, xem ở mục Định kỳ trong Đơn hàng 🌿'
            : `Đã tạo lịch định kỳ, đơn đầu giao từ ${formatVnDate(chosenStart)} 🌿`,
      );
    },
    // Máy khác vừa tạo gói trùng (409), địa chỉ không còn (400/404), Ví vừa hết tiền (400): gói, địa chỉ và số dư Ví trên sheet đang cũ, bấm lại chỉ nhận đúng lỗi đó.
    // Trả Promise từ onError (không phải onSettled, nơi nhả khoá) để nút giữ bận tới khi dữ liệu mới về (tối đa `settleWithin`), như Mini App (apps/miniapp/src/components/subscribe-sheet.tsx:102-110); web tải thêm Ví (Mini chỉ tải gói và địa chỉ) và tính cả 422. Mạng/401/403/5xx nhả ngay.
    // Không có ô nhập chữ: chu kỳ, cách trả là lựa chọn cố định, ngày bắt đầu đã bị `isStartDateAllowed` chặn, nên 400 là trạng thái.
    onError: (e) => {
      setCreateError({ value: e });
      if (!serverRejectedState(e)) return undefined;
      return settleWithin(
        Promise.all([
          qc.invalidateQueries({ queryKey: ['subscriptions'] }),
          qc.invalidateQueries({ queryKey: ['addresses'] }),
          qc.invalidateQueries({ queryKey: ['wallet'] }),
        ]),
      );
    },
  });

  // Sheet luôn gắn sẵn: lỗi của lần tạo trước không được nằm lại khi khách đóng, nạp Ví rồi mở lại.
  // Chỉ xoá khi sheet đang đóng: xoá cả lúc đang mở thì lời lỗi bị xoá ngay khi request thất bại (isPending hết).
  // Đang gửi thì giữ nguyên, nếu không nút mở khoá giữa chừng và khách bấm ra POST thứ hai.
  const resetCreate = create.reset;
  const creating = create.isPending;
  useEffect(() => {
    if (!visible && !creating) {
      resetCreate();
      setCreateError(null);
    }
  }, [visible, creating, resetCreate]);

  const noAddress = addrQ.isSuccess && addresses.length === 0;
  const busy = create.isPending;

  return (
    <Sheet
      open={visible}
      onClose={() => {
        if (!busy) onClose();
      }}
      dismissible={!busy}
      title={
        offer
          ? programCtaText(offer.pct)
          : discountPct === null
            ? fillCopy('pdp.subscribeSaveNoPct')
            : fillCopy('pdp.subscribeSave', { pct: discountPct })
      }
      numericTitle
      description="Tự giao lại theo chu kỳ bạn chọn. Tạm dừng hoặc huỷ lúc nào cũng được."
      size="full"
      footer={
        noAddress || addrFailed || addrWaiting ? undefined : (
          <div>
            {createError && (
              <p role="alert" className={`mb-2 ${ui.error}`}>
                {actionErrorText(createError.value)}
              </p>
            )}
            {/* Đang gửi giữ aria-busy/aria-disabled chứ không `disabled` DOM: Chromium thả focus về body khi nút đang giữ focus bị disabled. */}
            <button
              type="button"
              className={`${ui.btnPrimary} w-full`}
              disabled={!addressId || !dateOk || slotMissing || (payment === 'WALLET' && walletBlocked !== null)}
              aria-busy={busy || undefined}
              aria-disabled={busy || undefined}
              onClick={() => {
                if (busy || !addressId || !dateOk || slotMissing) return;
                create.mutate();
              }}
            >
              {create.isPending ? 'Đang tạo…' : 'Bắt đầu đặt định kỳ'}
            </button>
          </div>
        )
      }
    >
      <SectionLabel>Chu kỳ giao</SectionLabel>
      <div role="group" aria-label="Chu kỳ giao" className="flex flex-wrap gap-2 py-1">
        {(offer ? offer.weeks : INTERVALS).map((w) => (
          <Chip key={w} selected={sendWeeks === w} disabled={busy} onPress={() => setWeeks(w)}>
            {offer ? subscriptionIntervalLabel(w) : `${w} tuần`}
          </Chip>
        ))}
      </div>
      {offer && lines && (
        <div data-testid="subscribe-program-lines" className="mt-1">
          <p className="text-sm font-semibold tabular-nums text-[color:var(--color-text-primary)]">
            {lines.first}
          </p>
          <p className="text-xs tabular-nums text-[color:var(--color-text-secondary)]">
            {lines.next}
          </p>
          <p className="text-xs text-[color:var(--color-text-tertiary)]">
            {programGroupNote(offer.program)}
          </p>
        </div>
      )}

      {offer ? (
        <div className="mt-4">
          <Field label="Giao lần đầu" error={dateError}>
            <input
              type="date"
              value={startDate || earliest}
              min={earliest}
              max={range.max}
              disabled={busy}
              onChange={(e) => setStartDate(e.target.value)}
              className={dateError ? ui.fieldError : ui.field}
            />
          </Field>
          {!dateError && <p className="mt-1 text-xs tabular-nums text-[color:var(--color-text-secondary)]">Sớm nhất {formatVnDate(earliest)}, chọn trong {MAX_START_DAYS_AHEAD} ngày tới.</p>}
        </div>
      ) : (
        <>
          <SectionLabel>Đơn đầu tiên</SectionLabel>
          <div role="group" aria-label="Đơn đầu tiên" className="flex gap-2 py-1">
            <Chip selected={startMode === 'now'} disabled={busy} onPress={() => setStartMode('now')}>
              Giao ngay
            </Chip>
            <Chip
              selected={startMode === 'date'}
              disabled={busy}
              onPress={() => {
                setStartMode('date');
                if (!startDate) setStartDate(range.min);
              }}
            >
              Chọn ngày
            </Chip>
          </div>
          {startMode === 'now' ? (
            <p className="mt-1 text-xs text-[color:var(--color-text-secondary)]">Tubu tạo đơn đầu ngay khi bạn xác nhận.</p>
          ) : (
            <div className="mt-2">
              <Field label="Ngày bắt đầu giao" error={dateError}>
                <input
                  type="date"
                  value={startDate}
                  min={range.min}
                  max={range.max}
                  disabled={busy}
                  onChange={(e) => setStartDate(e.target.value)}
                  className={dateError ? ui.fieldError : ui.field}
                />
              </Field>
              {!dateError && <p className="mt-1 text-xs tabular-nums text-[color:var(--color-text-secondary)]">Chọn một ngày trong vòng {MAX_START_DAYS_AHEAD} ngày tới.</p>}
            </div>
          )}
        </>
      )}

      {isFlower && (
        <>
          <SectionLabel>Khung giờ giao</SectionLabel>
          <div role="group" aria-label="Khung giờ giao" className="flex flex-wrap gap-2 py-1">
            {FLOWER_DELIVERY_SLOTS.map((s) => (
              <Chip key={s} selected={slot === s} disabled={busy} onPress={() => setSlot(s)}>
                {s.replace('-', '–')}
              </Chip>
            ))}
          </div>
          <div className="mt-3">
            <Field label="Lời chúc trên thiệp (không bắt buộc)">
              <input
                type="text"
                value={card}
                maxLength={CARD_MESSAGE_MAX}
                disabled={busy}
                onChange={(e) => setCard(e.target.value)}
                className={ui.field}
              />
            </Field>
          </div>
        </>
      )}

      <SectionLabel>Thanh toán mỗi kỳ</SectionLabel>
      <div ref={payGroup.ref} onKeyDown={payGroup.onKeyDown} role="radiogroup" aria-label="Thanh toán mỗi kỳ">
        {payMethods.map((m) => (
          <RadioRow
            key={m}
            checked={payment === m}
            disabled={busy || (m === 'WALLET' && walletBlocked !== null)}
            onSelect={() => setPayment(m)}
            title={m === 'WALLET' && walletQ.data ? `Ví Tubu (${formatVnd(walletQ.data.walletBalance)})` : PAY_LABEL[m]}
            hint={m === 'WALLET' && walletBlocked ? walletBlocked : payment === m ? PAY_HINT[m] : undefined}
          />
        ))}
      </div>

      <SectionLabel>Giao tới</SectionLabel>
      {isFlower && <p className="text-xs text-[color:var(--color-text-secondary)]">Hoa giao cho người nhận ở địa chỉ này.</p>}
      {addrFailed || addrWaiting ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 py-1">
          <p className={`min-w-0 flex-1 ${ui.error}`}>{addrFailed ? loadErrorText(addrQ.error) : addrRetrying}</p>
          <button
            type="button"
            aria-busy={addrWaiting || undefined}
            onClick={() => {
              if (addrWaiting) return;
              setAddrRetrying(loadErrorText(addrQ.error));
              void addrQ.refetch();
            }}
            className={ui.btnSecondary}
          >
            Thử lại
          </button>
        </div>
      ) : addrQ.isLoading ? (
        <LineItemSkeleton />
      ) : noAddress ? (
        <div>
          <p className={ui.error}>Bạn cần thêm địa chỉ giao hàng trước.</p>
          <button
            type="button"
            className={`${ui.btnSecondary} mt-2 w-full`}
            onClick={() => {
              onClose();
              router.push('/tai-khoan/dia-chi');
            }}
          >
            Thêm địa chỉ
          </button>
        </div>
      ) : (
        <div ref={addrGroup.ref} onKeyDown={addrGroup.onKeyDown} role="radiogroup" aria-label="Giao tới">
          {addresses.map((a) => (
            <RadioRow
              key={a.id}
              checked={addressId === a.id}
              disabled={busy}
              onSelect={() => setAddressId(a.id)}
              title={`${a.recipient} · ${a.phone}`}
              hint={addressText(a)}
            />
          ))}
        </div>
      )}
    </Sheet>
  );
}
