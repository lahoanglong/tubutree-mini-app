'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { CheckCircle2 } from 'lucide-react';
import type { PhoneLinkRequestBody, PhoneOtpRequestResponse } from '@tubutree/app-core/api/phone-otp';
import { resendLabel, useSecondsLeft } from '@/app/dang-nhap/email-login-form';
import { TURNSTILE_FAILED, useTurnstile } from '@/app/dang-nhap/use-turnstile';
import { Field } from '@/components/ui/field';
import { useAuth } from '@/lib/auth-context';
import { ApiError, apiFetch } from '@/lib/client-api';
import { ui } from '@/lib/guest-ui';
import { customerErrorText, retryAfterSec, webLoginErrorMessage } from '@/lib/login-errors';
import { formatPhoneDisplay } from '@/lib/phone-display';
import { PHONE_LINK_ANCHOR, phoneLinkCopy as T } from '@/lib/phone-link';

const OTP_LENGTH = 6;
const DEFAULT_TTL_SEC = 600;
// Như form đăng nhập bằng số: gửi qua Zalo có thể chậm (tra số, mời kết bạn).
const OTP_REQUEST_TIMEOUT_MS = 35_000;
const PHONE_SHAPE = /^(?:0|\+?84)[35789]\d{8}$/;
const SUPPORT_PATH = '/ho-tro/chat';
// Mã đã bị dùng (máy chủ xoá mã trước khi xét gắn) hay hỏng: giữ ô cũ chỉ khiến bấm lần hai ra câu "mã hết hạn".
const OTP_FAILURES = new Set([
  'PHONE_OTP_WRONG',
  'PHONE_OTP_LOCKED',
  'PHONE_OTP_EXPIRED',
  'PHONE_OTP_OTHER_BROWSER',
  'PHONE_LINKED_ELSEWHERE',
  'PHONE_LINK_HAS_OTHER_PHONE',
  'PHONE_LINK_NOT_ALLOWED',
  'PHONE_LINK_RETRY',
]);
// Khách không tự xử lý được (số thuộc tài khoản khác, tài khoản đã có số khác, số bị chặn gắn): kèm lối nhắn Tubu Tree.
const NEEDS_SUPPORT = new Set(['PHONE_LINKED_ELSEWHERE', 'PHONE_LINK_HAS_OTHER_PHONE', 'PHONE_LINK_NOT_ALLOWED']);
const OTP_FIELD = `${ui.field.replace('text-sm', 'text-lg')} text-center font-semibold tracking-[0.4em] tabular-nums`;
const OTP_FIELD_ERROR = `${ui.fieldError.replace('text-sm', 'text-lg')} text-center font-semibold tracking-[0.4em] tabular-nums`;

const compact = (raw: string) => raw.replace(/[\s.\-()]/g, '');

type ErrorLine = { text: string; support: boolean };

/** Enter trong ô gõ chạy bước này. Không dùng <form>: trang hồ sơ đã là một form, form lồng nhau không hợp lệ và Enter sẽ lưu nhầm hồ sơ. */
const enterTo = (action: () => void) => (e: KeyboardEvent<HTMLInputElement>) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  action();
};

/** Câu máy chủ viết sẵn (mã PHONE_*, CAPTCHA_*) thì in nguyên; lỗi máy chủ không mã hay tính năng đã tắt (404) thì một câu chung. */
function errorOf(e: unknown, serverFallback: string): ErrorLine {
  if (!(e instanceof ApiError)) return { text: webLoginErrorMessage(e), support: false };
  const code = e.code ?? '';
  if (e.status === 404) return { text: T.generic, support: false };
  if (e.status >= 500 && !/^(?:PHONE|CAPTCHA)_/.test(code)) return { text: serverFallback, support: false };
  return { text: webLoginErrorMessage(e), support: NEEDS_SUPPORT.has(code) };
}

/**
 * Ô "Gắn số điện thoại" (tubu-r60) ở trang hồ sơ và Kho quà: nhập số, nhận mã 6 số qua Zalo, nhập đủ 6 số là tự gắn. Trang cha quyết định có
 * dựng ô hay không (`canLinkPhone`). `embedded`: nằm trong một thẻ khác đã có lời dẫn (Kho quà), bỏ khung và tiêu đề riêng.
 * Gắn xong thì auth-context nhận cặp token mới và làm mới mọi dữ liệu; `onLinked` báo số vừa gắn để trang cha hiện lời xác nhận.
 */
export function PhoneLinkCard({
  initialPhone,
  captchaSiteKey,
  embedded = false,
  onLinked,
}: {
  initialPhone?: string | null;
  captchaSiteKey?: string | null;
  embedded?: boolean;
  onLinked?: (phone: string) => void;
}) {
  const { linkPhoneWithOtp } = useAuth();
  const captcha = useTurnstile(captchaSiteKey);
  const [step, setStep] = useState<'phone' | 'code' | 'done'>('phone');
  const [phone, setPhone] = useState(initialPhone ?? '');
  const [sentTo, setSentTo] = useState('');
  const [ttlMin, setTtlMin] = useState(DEFAULT_TTL_SEC / 60);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorLine | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [resendAt, setResendAt] = useState(0);
  const secondsLeft = useSecondsLeft(resendAt);
  const codeRef = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  const idBase = embedded ? `${PHONE_LINK_ANCHOR}-embedded` : PHONE_LINK_ANCHOR;
  const errorId = `${idBase}-error`;
  const sentId = `${idBase}-sent`;
  const titleId = `${idBase}-title`;

  useEffect(() => {
    if (step === 'code') codeRef.current?.focus();
  }, [step]);

  const run = async (task: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      await task();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const sendCode = (target: string, resend: boolean) =>
    run(async () => {
      let captchaToken: string | null;
      try {
        captchaToken = await captcha.getToken();
      } catch (e) {
        setError({ text: customerErrorText(e, TURNSTILE_FAILED), support: false });
        return;
      }
      try {
        const body: PhoneLinkRequestBody = captchaToken ? { phone: target, captchaToken } : { phone: target };
        const r = await apiFetch<PhoneOtpRequestResponse>('/auth/phone-link/request', { method: 'POST', body, timeoutMs: OTP_REQUEST_TIMEOUT_MS });
        setSentTo(r.phone);
        setTtlMin(Math.max(1, Math.round(r.expiresInSec / 60)));
        setResendAt(Date.now() + r.resendAfterSec * 1000);
        setCode('');
        setStep('code');
        setNotice(resend ? T.resentNotice : null);
      } catch (e) {
        const wait = retryAfterSec(e);
        if (wait) setResendAt(Date.now() + wait * 1000);
        // Không nhảy sang bước nhập mã khi bị chờ (khác form đăng nhập): thời gian chờ tính chung với mã đăng nhập của số này, mã đó không gắn
        // được số, khách gõ vào chỉ đốt lượt nhập.
        setError(errorOf(e, T.sendFailed));
      }
    });

  const verify = (value: string) =>
    run(async () => {
      try {
        await linkPhoneWithOtp(sentTo, value);
        setStep('done');
        onLinked?.(sentTo);
      } catch (e) {
        setError(errorOf(e, T.generic));
        if (e instanceof ApiError && e.code && OTP_FAILURES.has(e.code)) setCode('');
        codeRef.current?.focus();
      }
    });

  const onSubmitPhone = () => {
    const value = compact(phone.trim());
    if (!value) return setError({ text: T.phoneEmpty, support: false });
    if (!PHONE_SHAPE.test(value)) return setError({ text: T.phoneInvalid, support: false });
    void sendCode(value, false);
  };

  const onSubmitCode = () => {
    if (code.length !== OTP_LENGTH) return setError({ text: T.codeShort, support: false });
    void verify(code);
  };

  const onCodeChange = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, OTP_LENGTH);
    setCode(digits);
    if (digits.length === OTP_LENGTH) void verify(digits);
  };

  const changePhone = () => {
    setStep('phone');
    setCode('');
    setError(null);
    setNotice(null);
  };

  if (step === 'done') {
    return (
      <p role="status" data-testid="phone-link-done" className="m-0 flex items-start gap-2 rounded-card bg-[var(--color-action-secondary-bg)] p-3.5 text-sm font-medium text-success-fg">
        <CheckCircle2 className="mt-0.5 h-4 w-4 flex-none" aria-hidden="true" />
        {T.linked(formatPhoneDisplay(sentTo) || sentTo)}
      </p>
    );
  }

  const errorLine = error && (
    <div id={errorId} role="alert" data-testid="phone-link-error" className={ui.error}>
      <p className="m-0">{error.text}</p>
      {error.support && (
        <Link href={SUPPORT_PATH} data-testid="phone-link-support" className="inline-flex min-h-11 items-center font-semibold text-[color:var(--color-text-link)] underline underline-offset-2">
          {T.supportLink}
        </Link>
      )}
    </div>
  );
  const captchaBox = captcha.enabled ? <div ref={captcha.containerRef} data-testid="phone-link-turnstile" className="w-full empty:hidden" /> : null;

  const form =
    step === 'phone' ? (
      <div className="space-y-2.5" data-testid="phone-link-form">
        <Field label={T.phoneLabel}>
          <input
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            onKeyDown={enterTo(onSubmitPhone)}
            placeholder={T.phonePlaceholder}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            className={`${error ? ui.fieldError : ui.field} tabular-nums`}
          />
        </Field>
        {errorLine}
        <button type="button" onClick={onSubmitPhone} disabled={busy} className={`${ui.btnPrimary} w-full sm:w-auto`}>
          {busy ? T.sending : T.sendButton}
        </button>
        <p className="m-0 text-xs text-[color:var(--color-text-secondary)]">
          {T.consentBefore}
          <Link href="/chinh-sach/bao-mat" className="font-medium text-[color:var(--color-text-link)] underline underline-offset-2">
            {T.consentLink}
          </Link>
          {T.consentAfter}
        </p>
      </div>
    ) : (
      <div className="space-y-2.5" data-testid="phone-link-form">
        <p id={sentId} className="m-0 text-sm text-[color:var(--color-text-secondary)]">
          {T.sentTo} <span className="font-semibold tabular-nums text-[color:var(--color-text-primary)]">{formatPhoneDisplay(sentTo) || sentTo}</span>
        </p>
        <Field label={T.codeLabel}>
          <input
            ref={codeRef}
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            // Không maxLength: dán nguyên tin Zalo thì onCodeChange tự lấy 6 số đầu.
            value={code}
            onChange={(e) => onCodeChange(e.target.value)}
            onKeyDown={enterTo(onSubmitCode)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${sentId} ${errorId}` : sentId}
            className={error ? OTP_FIELD_ERROR : OTP_FIELD}
          />
        </Field>
        {errorLine}
        {notice && !error && (
          <p role="status" className="m-0 text-sm text-[color:var(--color-text-secondary)]">
            {notice}
          </p>
        )}
        <button type="button" onClick={onSubmitCode} disabled={busy} className={`${ui.btnPrimary} w-full sm:w-auto`}>
          {busy ? T.verifying : T.verifyButton}
        </button>
        <div className="flex items-center justify-between gap-2">
          <button type="button" onClick={changePhone} disabled={busy} className={`${ui.btnText} text-[color:var(--color-action-secondary-fg)]`}>
            {T.changePhone}
          </button>
          <button type="button" onClick={() => void sendCode(sentTo, true)} disabled={busy || secondsLeft > 0} className={`${ui.btnText} text-[color:var(--color-action-secondary-fg)] tabular-nums`}>
            {resendLabel(secondsLeft)}
          </button>
        </div>
        <p className="m-0 text-xs text-[color:var(--color-text-secondary)]">{T.ttlHint(ttlMin)}</p>
      </div>
    );

  if (embedded) {
    return (
      <div data-testid="phone-link-card" className="space-y-2.5">
        {form}
        {captchaBox}
      </div>
    );
  }
  return (
    <section id={PHONE_LINK_ANCHOR} aria-labelledby={titleId} data-testid="phone-link-card" className="space-y-2.5 rounded-card border border-[color:var(--color-action-secondary-border)] bg-[var(--color-action-secondary-bg)] p-3.5">
      <div>
        <h2 id={titleId} className="m-0 text-sm font-semibold text-[color:var(--color-text-primary)]">
          {T.title}
        </h2>
        <p className="mt-0.5 text-xs text-[color:var(--color-text-secondary)]">{T.body}</p>
      </div>
      {form}
      {captchaBox}
    </section>
  );
}
