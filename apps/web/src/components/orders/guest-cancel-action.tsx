'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { cancelReasonBody, type CancelReasonCode } from '@tubutree/app-core/cancel-reasons';
import { parseVnContactPhone, parseVnPhoneInput } from '@tubutree/app-core/phone-input';
import { CancelReasonPicker } from '@/app/tai-khoan/don-hang/[code]/cancel-reason-picker';
import { GuestField } from '@/components/checkout/guest-field';
import { mini } from '@/components/order-mobile/mobile-ui';
import { Sheet } from '@/components/ui/sheet';
import { ApiError } from '@/lib/client-api';
import { guestCancelOrder, type GuestTrackedOrder } from '@/lib/guest-checkout/api';
import { guestCopy } from '@/lib/guest-checkout/copy';
import { lookupErrorText } from '@/lib/guest-checkout/lookup-error';
import { ui } from '@/lib/guest-ui';

/** Sai SĐT hay chạm trần thử: khách sửa hoặc chờ ngay trong hộp. Lỗi khác là đơn đã đổi hoặc chưa rõ kết quả: đóng hộp, tải lại đơn. */
const staysOpen = (e: unknown) => e instanceof ApiError && [404, 429].includes(e.status);

/**
 * Nút "Huỷ đơn" của trang theo dõi đơn đặt không đăng nhập. Khoá theo dõi nằm trong đường dẫn khách có thể đã gửi cho người khác, nên huỷ phải nhập
 * lại SĐT đặt hàng. Luôn được dựng (kể cả khi `available` tắt) để lời báo không mất theo nút sau khi đơn đổi trạng thái.
 */
export function GuestCancelAction({
  code,
  available,
  awaitingTransfer,
  othersRemain,
  onCancelled,
  onStale,
}: {
  code: string;
  available: boolean;
  awaitingTransfer: boolean;
  /** Lần đặt đã tách nhiều đơn và còn đơn khác chưa huỷ: lần huỷ này không đụng tới chúng. */
  othersRemain: boolean;
  onCancelled: (order: GuestTrackedOrder) => void;
  onStale: () => void;
}) {
  const ids = { phone: useId(), note: useId() };
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState('');
  const [reason, setReason] = useState<CancelReasonCode | null>(null);
  const [reasonText, setReasonText] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Ref: hai cú chạm cùng khung hình chưa kịp vẽ lại thì state `busy` còn cũ.
  const pending = useRef(false);
  const phoneRef = useRef<HTMLInputElement>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const showing = open && available;
  // Hộp đóng trả focus về nút, mà nút vừa biến mất theo đơn: đưa focus tới lời báo thay vì rơi về <body>.
  useEffect(() => {
    if (!showing && (done || error)) noticeRef.current?.focus();
  }, [showing, done, error]);

  const normalizedPhone = parseVnContactPhone(phone);
  const phoneError = touched && !normalizedPhone ? guestCopy('phoneInvalid') : undefined;

  const submit = async () => {
    if (pending.current) return;
    setTouched(true);
    if (!normalizedPhone) phoneRef.current?.focus();
    if (!normalizedPhone || !reason) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      const order = await guestCancelOrder({ orderCode: code, phone: normalizedPhone, ...cancelReasonBody(reason, reasonText) });
      setOpen(false);
      setDone(true);
      onCancelled(order);
    } catch (e) {
      setError(lookupErrorText(e));
      if (!staysOpen(e)) {
        setOpen(false);
        onStale();
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  return (
    <>
      {available && (
        <button
          type="button"
          data-testid="guest-cancel"
          onClick={() => {
            setError(null);
            setTouched(false);
            setOpen(true);
          }}
          className={`${ui.btnSecondary} ${mini.secondary} mt-2 w-full`}
        >
          {guestCopy('cancelCta')}
        </button>
      )}
      {done && (
        <p ref={noticeRef} tabIndex={-1} role="status" data-testid="guest-cancel-done" className="mt-3 rounded-control bg-success-bg px-3 py-2 text-sm text-success-fg outline-none">
          {guestCopy('cancelDone')}
        </p>
      )}
      {error && !showing && (
        <p ref={noticeRef} tabIndex={-1} role="alert" data-testid="guest-cancel-error" className="mt-2 text-center text-sm text-danger-fg outline-none">
          {error}
        </p>
      )}
      <Sheet
        open={showing}
        onClose={() => {
          setError(null);
          setOpen(false);
        }}
        title={guestCopy('cancelTitle')}
        role="alertdialog"
        dismissible={!busy}
        describedBy={ids.note}
        footer={
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setOpen(false);
              }}
              disabled={busy}
              className={ui.btnPrimary}
            >
              {guestCopy('cancelKeep')}
            </button>
            {/* Đang gửi dùng aria-disabled chứ không `disabled`: `disabled` làm Chromium thả focus về <body>. */}
            <button
              type="button"
              data-testid="guest-cancel-submit"
              onClick={() => void submit()}
              aria-busy={busy || undefined}
              aria-disabled={busy || undefined}
              className={`${ui.btnSecondary} border-danger-fg text-danger-fg`}
            >
              {guestCopy(busy ? 'cancelBusy' : 'cancelCta')}
            </button>
          </div>
        }
      >
        <div id={ids.note} className="space-y-2 text-sm text-[color:var(--color-text-secondary)]">
          <p>{guestCopy('cancelNote')}</p>
          {othersRemain && <p>{guestCopy('cancelOnlyThis', { code })}</p>}
          {awaitingTransfer && (
            <p role="note" className="rounded-control border border-warning-fg bg-warning-bg p-3 text-warning-fg">
              {guestCopy('cancelTransferNote')}
            </p>
          )}
        </div>
        <div className="mt-3">
          <GuestField id={ids.phone} label={guestCopy('phone')} hint={guestCopy('lookupPhoneHint')} error={phoneError}>
            <input
              ref={phoneRef}
              id={ids.phone}
              value={phone}
              maxLength={20}
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              aria-required="true"
              aria-invalid={phoneError ? true : undefined}
              aria-describedby={`${ids.phone}-hint${phoneError ? ` ${ids.phone}-err` : ''}`}
              onChange={(e) => {
                setPhone(e.target.value);
                setError(null);
              }}
              onBlur={() => setPhone((p) => parseVnPhoneInput(p) ?? p)}
              readOnly={busy}
              data-testid="guest-cancel-phone"
              className={`${phoneError ? ui.fieldError : ui.field} mt-1 tabular-nums`}
            />
          </GuestField>
        </div>
        <CancelReasonPicker code={reason} onCode={setReason} text={reasonText} onText={setReasonText} showError={touched} />
        {error && (
          <p role="alert" className={`mt-2 ${ui.error}`}>
            {error}
          </p>
        )}
      </Sheet>
    </>
  );
}
