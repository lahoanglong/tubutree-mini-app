'use client';

import { useId, useRef, useState } from 'react';
import { registerRestockGuest } from '@tubutree/app-core/api/restock-guest';
import { fillLazyCopy } from '@tubutree/app-core/commerce/web-lazy-copy';
import { parseVnContactPhone } from '@tubutree/app-core/phone-input';
import { BottomSheet } from '@/components/mini/bottom-sheet';
import { Button } from '@/components/mini/button';
import { useLockedMutation } from '@/components/game/use-locked-mutation';
import { CheckMark, miniCheckbox, miniCheckboxWrap } from '@/components/order-mobile/mobile-ui';
import { Field } from '@/components/ui/field';
import { coreHttp } from '@/lib/core-http';
import { actionErrorText } from '@/lib/error-text';
import { guestDeviceId } from '@/lib/guest-checkout/keys';
import { ui } from '@/lib/guest-ui';

/** Khách chưa đăng nhập để lại số ở phân loại hết hàng: một ô số, một ô đồng ý (không chọn sẵn), một nút gửi. */
export function RestockGuestSheet({
  variationId,
  onClose,
  onLogin,
  onDone,
}: {
  variationId: string;
  onClose: () => void;
  onLogin: () => void;
  /** Nhận câu báo đã ghi số: chữ nằm trong mã tải lười của hộp này, không vào JS tải đầu của trang món. */
  onDone: (text: string) => void;
}) {
  const consentErrorId = useId();
  const [phone, setPhone] = useState('');
  const [consent, setConsent] = useState(false);
  const [checked, setChecked] = useState(false);
  const trapRef = useRef<HTMLInputElement>(null);
  const send = useLockedMutation({
    mutationFn: (normalized: string) =>
      registerRestockGuest(coreHttp, { variationId, phone: normalized, website: trapRef.current?.value ?? '' }, guestDeviceId()),
    onSuccess: () => onDone(fillLazyCopy('restock.guest.done')),
  });
  const normalized = parseVnContactPhone(phone);
  const phoneBad = checked && !normalized;
  const consentBad = checked && !consent;

  return (
    <BottomSheet open onClose={onClose} title={fillLazyCopy('restock.guest.title')}>
      <form
        noValidate
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          setChecked(true);
          if (normalized && consent) send.mutate(normalized);
        }}
      >
        <Field label={fillLazyCopy('restock.guest.phone')} error={phoneBad ? fillLazyCopy('restock.guest.phoneError') : undefined}>
          <input
            data-testid="restock-guest-phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            maxLength={20}
            aria-required="true"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className={phoneBad ? ui.fieldError : ui.field}
          />
        </Field>
        {/* Ô bẫy cho máy tự điền: ẩn khỏi người dùng và trình đọc màn hình, không nhận Tab. */}
        <div aria-hidden="true" className="sr-only">
          <label>
            Website
            <input ref={trapRef} name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
          </label>
        </div>
        <div>
          <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
            <span className={miniCheckboxWrap}>
              <input
                data-testid="restock-guest-consent"
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                aria-required="true"
                aria-invalid={consentBad || undefined}
                aria-describedby={consentBad ? consentErrorId : undefined}
                className={miniCheckbox}
              />
              <CheckMark />
            </span>
            <span className="min-w-0 text-sm text-[color:var(--color-text-primary)]">{fillLazyCopy('restock.guest.consent')}</span>
          </label>
          {consentBad && (
            <p id={consentErrorId} className={ui.error}>
              {fillLazyCopy('restock.guest.consentError')}
            </p>
          )}
          <p className="text-caption text-[color:var(--color-text-secondary)]">{fillLazyCopy('restock.guest.privacy')}</p>
        </div>
        {send.isError && (
          <p role="alert" className={ui.error}>
            {actionErrorText(send.error)}
          </p>
        )}
        <Button type="submit" fullWidth loading={send.isPending} data-testid="restock-guest-submit">
          {fillLazyCopy('restock.guest.submit')}
        </Button>
        <button type="button" data-testid="restock-guest-login" onClick={onLogin} className={`${ui.btnText} w-full`}>
          {fillLazyCopy('restock.guest.login')}
        </button>
      </form>
    </BottomSheet>
  );
}
