'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { PhoneOtpRequestBody, PhoneOtpRequestResponse, PhoneOtpZaloDelivery } from '@tubutree/app-core/api/phone-otp';
import { ApiError, apiFetch } from '@/lib/client-api';
import { useAuth } from '@/lib/auth-context';
import { customerErrorText, retryAfterSec, webLoginErrorMessage } from '@/lib/login-errors';
import { loginPhoneText as T } from '@/lib/login-phone-text';
import { ui } from '@/lib/guest-ui';
import { Field } from '@/components/ui/field';
import { resendLabel, useSecondsLeft } from './email-login-form';
import { TURNSTILE_FAILED, useTurnstile } from './use-turnstile';

const ERROR_ID = 'phone-login-error';
const SENT_ID = 'phone-login-sent';
const OTP_LENGTH = 6;
const DEFAULT_TTL_SEC = 600;
// Gửi qua Zalo có thể chậm (tra số, mời kết bạn): chờ lâu hơn mức chung để khách không thấy "quá lâu" trong khi mã vẫn đang tới.
const OTP_REQUEST_TIMEOUT_MS = 35_000;
// Khớp luật máy chủ (0 / 84 / +84 rồi đầu số di động 3/5/7/8/9 và 8 số); máy chủ vẫn là bên quyết định cuối.
const PHONE_SHAPE = /^(?:0|\+?84)[35789]\d{8}$/;
// Gồm cả 403/409 sau khi mã đã được dùng: mã đó hết giá trị, giữ ô cũ chỉ khiến bấm lần hai đổi câu hướng dẫn thành "mã hết hạn".
const OTP_FAILURES = new Set(['PHONE_OTP_WRONG', 'PHONE_OTP_LOCKED', 'PHONE_OTP_EXPIRED', 'PHONE_OTP_OTHER_BROWSER', 'PHONE_LOGIN_NOT_ALLOWED', 'PHONE_IN_USE_UNVERIFIED']);
const OTP_FIELD = `${ui.field.replace('text-sm', 'text-lg')} text-center font-semibold tracking-[0.4em] tabular-nums`;
const OTP_FIELD_ERROR = `${ui.fieldError.replace('text-sm', 'text-lg')} text-center font-semibold tracking-[0.4em] tabular-nums`;

const compact = (raw: string) => raw.replace(/[\s.\-()]/g, '');

/**
 * Đăng nhập bằng mã 6 số gửi qua Zalo tới số điện thoại, hai bước như form email: nhập số, rồi nhập mã (đủ 6 số là tự gửi). Chữ hướng dẫn kết bạn
 * giống nhau cho mọi số. Chỉ được dựng khi máy chủ báo `phoneLoginConfigured` và cờ `loginZaloFirst` bật (trang cha quyết định).
 */
export function PhoneLoginForm({
  onStart,
  onLoggedIn,
  onUseEmail,
  captchaSiteKey,
}: {
  onStart: () => void;
  onLoggedIn: () => void;
  /** Máy chủ báo mã không tới được số này: trang cha mở form Email và đưa con trỏ vào ô email. */
  onUseEmail?: () => void;
  captchaSiteKey?: string | null;
}) {
  const { loginWithPhoneOtp } = useAuth();
  const captcha = useTurnstile(captchaSiteKey);
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [phone, setPhone] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [delivery, setDelivery] = useState<PhoneOtpZaloDelivery | undefined>(undefined);
  const [ttlMin, setTtlMin] = useState(DEFAULT_TTL_SEC / 60);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [resendAt, setResendAt] = useState(0);
  const secondsLeft = useSecondsLeft(resendAt);
  const codeRef = useRef<HTMLInputElement>(null);
  const lock = useRef(false);

  useEffect(() => {
    if (step === 'code') codeRef.current?.focus();
  }, [step]);

  const run = async (task: () => Promise<boolean>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    const keepLocked = await task();
    if (!keepLocked) {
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
        setError(customerErrorText(e, TURNSTILE_FAILED));
        return false;
      }
      try {
        const body: PhoneOtpRequestBody = captchaToken ? { phone: target, captchaToken } : { phone: target };
        const r = await apiFetch<PhoneOtpRequestResponse>('/auth/phone-otp/request', { method: 'POST', body, auth: false, timeoutMs: OTP_REQUEST_TIMEOUT_MS });
        setSentTo(r.phone);
        setDelivery(r.zaloDelivery);
        setTtlMin(Math.max(1, Math.round(r.expiresInSec / 60)));
        setResendAt(Date.now() + r.resendAfterSec * 1000);
        setCode('');
        setStep('code');
        setNotice(resend ? T.resentNotice : null);
      } catch (e) {
        // Mã không tới được số này: máy chủ đã huỷ mã, nên chỉ khách sang Email, không cho nhập mã.
        if (e instanceof ApiError && e.code === 'PHONE_OTP_USE_EMAIL') {
          setStep('phone');
          setError(onUseEmail ? T.useEmail : T.useOther);
          onUseEmail?.();
          return false;
        }
        const wait = retryAfterSec(e);
        if (wait) setResendAt(Date.now() + wait * 1000);
        // Vừa xin mã cho số này chưa tới một phút: mã trước còn hạn, sang bước nhập mã luôn.
        if (!resend && wait && e instanceof ApiError && e.code === 'PHONE_OTP_COOLDOWN') {
          setSentTo(compactToLocal(target));
          setDelivery(undefined);
          setTtlMin(DEFAULT_TTL_SEC / 60);
          setCode('');
          setNotice(null);
          setStep('code');
          return false;
        }
        // Lỗi máy chủ/mạng không có câu riêng cho khách: một câu hướng dẫn chung (kèm lối Google/Email), không in lỗi kỹ thuật.
        setError(e instanceof ApiError && e.code && /^(?:PHONE|CAPTCHA)_/.test(e.code) ? webLoginErrorMessage(e) : e instanceof ApiError && e.status >= 500 ? T.sendFailed : webLoginErrorMessage(e));
      }
      return false;
    });

  const verify = (value: string) =>
    run(async () => {
      try {
        await loginWithPhoneOtp(sentTo, value);
        onLoggedIn();
        return true;
      } catch (e) {
        setError(webLoginErrorMessage(e));
        if (e instanceof ApiError && e.code && OTP_FAILURES.has(e.code)) setCode('');
        codeRef.current?.focus();
        return false;
      }
    });

  const onSubmitPhone = (e: FormEvent) => {
    e.preventDefault();
    const value = compact(phone.trim());
    if (!value) {
      setError(T.phoneEmpty);
      return;
    }
    if (!PHONE_SHAPE.test(value)) {
      setError(T.phoneInvalid);
      return;
    }
    onStart();
    void sendCode(value, false);
  };

  const onSubmitCode = (e: FormEvent) => {
    e.preventDefault();
    if (code.length !== OTP_LENGTH) {
      setError(T.codeShort(OTP_LENGTH));
      return;
    }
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

  const errorLine = error && (
    <p id={ERROR_ID} role="alert" className={`mt-2 ${ui.error}`}>
      {error}
    </p>
  );
  const captchaBox = captcha.enabled ? <div ref={captcha.containerRef} data-testid="turnstile-box" className="mt-2 w-full empty:hidden" /> : null;
  const heading = (
    <>
      <h2 className="text-sm font-semibold text-stone-900">{T.title}</h2>
      <p className="mt-1 text-xs text-stone-600">{T.description}</p>
    </>
  );

  if (step === 'phone') {
    return (
      <>
        <form onSubmit={onSubmitPhone} noValidate className="w-full text-left" data-testid="phone-login">
          {heading}
          <div className="mt-3">
            <Field label={T.phoneLabel}>
              <input
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder={T.phonePlaceholder}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? ERROR_ID : undefined}
                className={error ? ui.fieldError : ui.field}
              />
            </Field>
          </div>
          <button type="submit" disabled={busy} className={`${ui.btnPrimary} mt-3 w-full`}>
            {busy ? T.sending : T.sendButton}
          </button>
          {errorLine}
          <p className="mt-2 text-xs text-stone-600">
            {T.consentBefore}
            <Link href="/chinh-sach/bao-mat" className="font-medium text-forest-700 underline underline-offset-2">
              {T.consentLink}
            </Link>
            {T.consentAfter}
          </p>
        </form>
        {captchaBox}
      </>
    );
  }

  return (
    <>
      <form onSubmit={onSubmitCode} noValidate className="w-full text-left" data-testid="phone-login">
        <p id={SENT_ID} className="text-sm text-stone-700">
          {delivery === 'invite' ? (
            T.inviteOnly
          ) : (
            <>
              {delivery === 'invite_and_message' ? T.sentToShort : T.sentTo(OTP_LENGTH)} <span className="font-semibold tabular-nums text-stone-900">{sentTo}</span>
              {delivery === 'invite_and_message' && `. ${T.inviteAlso}`}
            </>
          )}
        </p>
        <div className="mt-3">
          <Field label={T.codeLabel}>
            <input
              ref={codeRef}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
              // Không đặt maxLength: dán nguyên tin Zalo ("Mã … là 123456, …") sẽ bị cắt 6 ký tự đầu trước khi lọc số; onCodeChange tự lấy 6 số đầu.
              value={code}
              onChange={(e) => onCodeChange(e.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${SENT_ID} ${ERROR_ID}` : SENT_ID}
              className={error ? OTP_FIELD_ERROR : OTP_FIELD}
            />
          </Field>
        </div>
        <button type="submit" disabled={busy} className={`${ui.btnPrimary} mt-3 w-full`}>
          {busy ? T.verifying : T.verifyButton}
        </button>
        {errorLine}
        {notice && !error && (
          <p role="status" className="mt-2 text-sm text-stone-700">
            {notice}
          </p>
        )}
        <div className="mt-1 flex items-center justify-between gap-2">
          <button type="button" onClick={changePhone} disabled={busy} className={`${ui.btnText} text-forest-700`}>
            {T.changePhone}
          </button>
          <button type="button" onClick={() => void sendCode(sentTo, true)} disabled={busy || secondsLeft > 0} className={`${ui.btnText} text-forest-700 tabular-nums`}>
            {resendLabel(secondsLeft)}
          </button>
        </div>
        <p className="text-xs text-stone-600">{delivery === 'invite' || delivery === 'invite_and_message' ? T.ttlShort(ttlMin) : T.ttlHint(ttlMin)}</p>
      </form>
      {captchaBox}
    </>
  );
}

/** Dạng 0xxxxxxxxx để hiện và gửi lại; máy chủ trả số chuẩn hoá khi xin mã thành công. */
function compactToLocal(v: string): string {
  return v.replace(/^\+?84/, '0');
}
