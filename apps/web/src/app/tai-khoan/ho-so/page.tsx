'use client';

import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { AVATAR_READ_FAILED } from '@tubutree/app-core/client-copy';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, Gift, Loader2 } from 'lucide-react';
import { formatDobDisplay, profileCopy } from '@tubutree/app-core/account-copy';
import { DOB_PLACEHOLDER, maskDobInput, validateDobVn } from '@tubutree/app-core/dob-input';
import { parseVnContactPhone } from '@tubutree/app-core/phone-input';
import { cleanProfileName, profileNameError } from '@tubutree/app-core/profile-name';
import { saveContactPhone, updateMe } from '@tubutree/app-core/api/account';
import { WASTE_QUERY_KEYS } from '@tubutree/app-core/api/waste';
import { meQuery } from '@tubutree/app-core/queries/account';
import { AvatarCropSheet } from '@/components/account/avatar-crop-sheet';
import { ProfileAvatar } from '@/components/account/profile-avatar';
import { ZaloVerifyCard } from '@/components/account/zalo-verify-card';
import { PhoneLinkCard } from '@/components/account/phone-link-card';
import { isCloudinaryConfigured, uploadToCloudinary } from '@/components/account/cloudinary-upload';
import { AuthLoading, LoginRequired, SessionUnavailable } from '@/components/login-required';
import { ErrorState } from '@/components/ui/error-state';
import { Field } from '@/components/ui/field';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/lib/auth-context';
import { useAuthPhase } from '@/lib/auth-phase';
import { coreHttp } from '@/lib/core-http';
import { ui } from '@/lib/guest-ui';
import { MAX_IMAGE_BYTES, isUsableImageFile, readAndCompressImage } from '@/lib/image-compress';
import { formatPhoneDisplay } from '@/lib/phone-display';
import { canLinkPhone } from '@/lib/phone-link';
import { usePressLock } from '@/lib/use-press-lock';
import { usePublicConfig } from '@/lib/use-public-config';
import { PAGE_WIDE } from '@/lib/page-frame';
import { loadErrorText } from '@/lib/error-text';
import { settleWithin } from '@/lib/settle-within';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const AVATAR_UPLOAD_FAILED = 'Chưa tải được ảnh lên nên ảnh đại diện chưa đổi. Bạn thử lại nhé.';
const AVATAR_NOT_SAVED = 'Đã lưu hồ sơ, riêng ảnh đại diện chưa lưu được. Bạn thử lại sau nhé.';

// Ảnh đã cắt là data URL; đổi sang Blob bằng atob thay vì fetch vì CSP connect-src của web không mở cho data:.
function dataUrlToBlob(dataUrl: string): Blob {
  const [head = '', body = ''] = dataUrl.split(',');
  const bytes = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: /^data:([^;]+)/.exec(head)?.[1] ?? 'image/jpeg' });
}

const errorText = loadErrorText;

/** Sửa hồ sơ (cùng PATCH /me với `edit-profile.tsx` của Mini App): họ tên, email, ngày sinh, ảnh đại diện; SĐT chỉ đọc. */
/** Ô nhập của Mini App cao khoảng 50px (Input của zmp-ui), cao hơn ô 44px của web. */
const FIELD_MINI = 'max-md:min-h-[50px]';

// Hàm ổn định (không tạo mới mỗi lần vẽ) để ref chỉ chạy lúc hộp xuất hiện, không giật focus ở các lần vẽ lại.
const focusOnMount = (el: HTMLElement | null) => el?.focus();

export default function EditProfilePage() {
  const { user, updateProfile, logout } = useAuth();
  const logoutLock = usePressLock(() => logout());
  const phase = useAuthPhase();
  const qc = useQueryClient();
  const meQ = useQuery({ ...meQuery(coreHttp), enabled: phase === 'authenticated' });

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [dobText, setDobText] = useState('');
  const [dobTouched, setDobTouched] = useState(false);
  // Chỉ nhận URL đã lưu (từ hồ sơ hoặc vừa tải lên Cloudinary): API không nhận base64 cho ảnh đại diện.
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [avatarChanged, setAvatarChanged] = useState(false);
  const [touched, setTouched] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [confirmingDob, setConfirmingDob] = useState(false);
  const [avatarMsg, setAvatarMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [cropSrc, setCropSrc] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [contactPhone, setContactPhone] = useState('');
  const [contactPhoneTouched, setContactPhoneTouched] = useState(false);
  const [contactPhoneErr, setContactPhoneErr] = useState<string | null>(null);
  // Vừa gắn số bằng mã: giữ ô (đang hiện lời xác nhận) dù /me mới về đã có số xác minh.
  const [phoneJustLinked, setPhoneJustLinked] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Khoá đồng bộ bằng ref: `isPending`/`uploadingAvatar` chỉ đúng sau lần vẽ kế, hai cú chạm sát nhau vẫn đều thấy "chưa bận".
  const saveBusy = useRef(false);
  const phoneBusy = useRef(false);
  const avatarBusy = useRef(false);
  const canChangeAvatar = isCloudinaryConfigured();

  const me = meQ.data;
  // Cấu hình công khai chỉ cần cho ô gắn số: tài khoản đã có số xác minh (hay hồ sơ chưa về) không gọi thêm.
  const cfg = usePublicConfig(undefined, { enabled: canLinkPhone(me, true) });
  useEffect(() => {
    if (!me) return;
    setFullName(me.fullName ?? '');
    setEmail(me.email ?? '');
    // `||` vì chuỗi rỗng cũng là chưa có ảnh; ảnh Zalo đã lưu vào user lúc đăng nhập.
    setAvatarUrl(me.avatarUrl || user?.avatarUrl || null);
    // Chỉ nạp lại khi /me đổi, không theo `user`: phiên đổi sau khi lưu không được ghi đè chữ khách đang gõ.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);

  // Ngày sinh chưa đặt mà khách vừa chọn: hỏi xác nhận trước khi lưu vì API không cho sửa lại.
  const dobEditable = !me?.dob;
  const dobCheck = validateDobVn(dobText);
  const dob = dobEditable ? (dobCheck.iso ?? '') : (me?.dob ?? '');
  const dobNew = dobEditable && dob !== '';
  const dobDisplay = formatDobDisplay(dob);
  const dobError = dobEditable && (dobTouched || dobText.length === 10) ? dobCheck.error : null;
  const emailInvalid = touched && email.trim() !== '' && !EMAIL.test(email.trim());
  const nameError = touched ? profileNameError(fullName) : null;
  const parsedContactPhone = parseVnContactPhone(contactPhone);
  const contactPhoneError =
    !me?.phone && contactPhoneTouched && !parsedContactPhone
      ? contactPhone.trim() === ''
        ? 'Nhập số điện thoại di động 10 số.'
        : 'Số điện thoại di động chưa đúng định dạng (đầu 03, 05, 07, 08, 09).'
      : null;

  const savePhone = useMutation({
    mutationFn: async (normalized: string) => saveContactPhone(coreHttp, normalized),
    onSuccess: (res) => {
      setContactPhoneErr(null);
      if (res) qc.setQueryData(['me'], res);
      setDone('Đã lưu số điện thoại liên hệ');
      return settleWithin(
        Promise.all([
          qc.invalidateQueries({ queryKey: ['me'] }),
          qc.invalidateQueries({ queryKey: WASTE_QUERY_KEYS.all }),
        ]),
      );
    },
    onError: (e) => {
      setDone(null);
      setContactPhoneErr(errorText(e));
      return settleWithin(qc.invalidateQueries({ queryKey: ['me'] }));
    },
    onSettled: () => {
      phoneBusy.current = false;
    },
  });

  const submitContactPhone = () => {
    setContactPhoneTouched(true);
    if (phoneBusy.current || saveBusy.current) return;
    if (!parsedContactPhone) return;
    phoneBusy.current = true;
    setDone(null);
    setContactPhoneErr(null);
    savePhone.mutate(parsedContactPhone);
  };

  const handleAvatarFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || avatarBusy.current) return;
    avatarBusy.current = true;
    setAvatarMsg(null);
    setUploadingAvatar(true);
    try {
      if (!isUsableImageFile(file) || file.size > MAX_IMAGE_BYTES) throw new Error('not-image');
      setCropSrc(await readAndCompressImage(file));
    } catch {
      setAvatarMsg({ kind: 'error', text: AVATAR_READ_FAILED });
    } finally {
      avatarBusy.current = false;
      setUploadingAvatar(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleConfirmCrop = async (croppedUrl: string) => {
    // Xem trước ngay bằng ảnh đã cắt, nhưng chỉ URL Cloudinary mới được giữ làm ảnh đại diện: tải lên lỗi thì nói thẳng
    // và giữ ảnh cũ, không báo "đã chọn" rồi âm thầm bỏ ảnh lúc lưu.
    if (avatarBusy.current) return;
    avatarBusy.current = true;
    setAvatarPreview(croppedUrl);
    setCropSrc(null);
    setUploadingAvatar(true);
    try {
      const secureUrl = await uploadToCloudinary(dataUrlToBlob(croppedUrl));
      if (secureUrl) {
        setAvatarUrl(secureUrl);
        setAvatarChanged(true);
        setAvatarMsg({ kind: 'ok', text: 'Đã chọn ảnh đại diện mới. Bấm "Lưu thay đổi" để lưu.' });
      } else {
        setAvatarMsg({ kind: 'error', text: AVATAR_UPLOAD_FAILED });
      }
    } catch {
      setAvatarMsg({ kind: 'error', text: AVATAR_UPLOAD_FAILED });
    } finally {
      avatarBusy.current = false;
      setAvatarPreview(null);
      setUploadingAvatar(false);
    }
  };

  const save = useMutation({
    mutationFn: async () => {
      // API chỉ cho đặt ngày sinh một lần và từ chối cả khi gửi lại đúng giá trị cũ, nên đã có thì không gửi.
      const base = { fullName: cleanProfileName(fullName), email: email.trim() || undefined, dob: !me?.dob && dob ? dob : undefined };
      try {
        return { avatarSkipped: false, res: await updateMe(coreHttp, { ...base, avatarUrl: avatarUrl ?? undefined }) };
      } catch (err) {
        // Ảnh cũ không hợp lệ không được chặn việc sửa tên/email/ngày sinh; việc bỏ ảnh được báo ở onSuccess.
        if (err instanceof Error && err.message.includes('avatarUrl')) return { avatarSkipped: true, res: await updateMe(coreHttp, base) };
        throw err;
      }
    },
    onSuccess: ({ res, avatarSkipped }) => {
      setSaveError(null);
      updateProfile({
        fullName: cleanProfileName(fullName) || user?.fullName || null,
        avatarUrl: avatarSkipped ? (user?.avatarUrl ?? null) : (avatarUrl ?? res?.avatarUrl ?? user?.avatarUrl ?? null),
      });
      if (res) qc.setQueryData(['me'], res);
      setDone(avatarSkipped && avatarChanged ? AVATAR_NOT_SAVED : 'Đã cập nhật hồ sơ');
      // Trả promise ra khỏi onSuccess: khoá giữ tới khi /me mới về, nếu không lần lưu kế gửi lại ngày sinh đã đặt.
      // Đánh đổi: có hạn 4 giây để mạng chậm không giữ nút lâu hơn lệnh đã xong; quá hạn mà /me chưa về thì khoá nhả với `me` cũ, và
      // lần lưu sau trong khoảng đó vẫn có thể gửi lại ngày sinh (API từ chối, khách thấy lời lỗi và /me được tải lại ở onError).
      return settleWithin(qc.invalidateQueries({ queryKey: ['me'] }));
    },
    onError: (e) => {
      setDone(null);
      setSaveError(errorText(e));
      // Phản hồi mất không có nghĩa là chưa ghi: tải lại /me để ngày sinh đã đặt chuyển sang chỉ đọc, lần lưu sau không gửi lại.
      // Khoá giữ tới khi /me về để lần thử lại không dùng số liệu cũ; cùng đánh đổi 4 giây như onSuccess (quá hạn thì nhả với `me` cũ).
      return settleWithin(qc.invalidateQueries({ queryKey: ['me'] }));
    },
    onSettled: () => {
      saveBusy.current = false;
    },
  });

  const submit = () => {
    setTouched(true);
    if (saveBusy.current || avatarBusy.current) return;
    if (profileNameError(fullName)) return;
    if (email.trim() !== '' && !EMAIL.test(email.trim())) return;
    if (dobEditable && dobCheck.error) {
      setDobTouched(true);
      return;
    }
    if (dobNew && !confirmingDob) {
      setConfirmingDob(true);
      return;
    }
    saveBusy.current = true;
    setDone(null);
    setSaveError(null);
    save.mutate();
  };

  const shell = (body: React.ReactNode) => (
    <main className={`${PAGE_WIDE} py-6 max-md:px-0 max-md:py-0`}>
      <PageHeader title="Sửa hồ sơ" backHref="/tai-khoan" backLabel="Quay lại tài khoản" />
      <div className="max-md:px-4">{body}</div>
    </main>
  );

  if (phase === 'loading') return shell(<AuthLoading />);
  if (phase === 'unavailable') return shell(<SessionUnavailable />);
  if (phase === 'guest' || !user) return shell(<LoginRequired message="Đăng nhập để sửa hồ sơ của bạn." returnTo="/tai-khoan/ho-so" />);

  if (meQ.isLoading) {
    return shell(
      <div className="mt-4 flex flex-col gap-3">
        <Skeleton height={100} />
        <Skeleton height={56} />
        <Skeleton height={56} />
        <Skeleton height={56} />
      </div>,
    );
  }
  // Chỉ khi chưa có hồ sơ để hiện: lần tải lại sau khi lưu lỗi mà hỏng không được thay cả form (và lời báo lỗi lưu) bằng màn lỗi.
  if (meQ.isError && !meQ.data) {
    return shell(
      <div className="mt-4">
        <ErrorState message={errorText(meQ.error)} onRetry={() => meQ.refetch()} />
      </div>,
    );
  }

  const shownAvatar = avatarPreview ?? avatarUrl;
  const avatarFigure = (
    <ProfileAvatar
      size={88}
      name={fullName}
      src={shownAvatar}
      className="border-[3px] border-[color:var(--color-bg-surface)] shadow-raised"
    />
  );
  const phoneText = formatPhoneDisplay(me?.phone);
  // Gắn số bằng mã (tubu-r60) thay cho ô SĐT liên hệ tự gõ và nút Zalo: mỗi lúc một lối xác minh số.
  const phoneLinkOpen = canLinkPhone(me, cfg.phoneLinkEnabled);

  return shell(
    <>
    <form
      noValidate
      className="mt-4 flex max-w-xl flex-col gap-4 max-md:max-w-none max-md:gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="flex flex-col items-center py-2">
        {canChangeAvatar ? (
          <>
            <input ref={fileInputRef} type="file" accept="image/*" hidden className="hidden min-h-11" aria-label="Chọn ảnh đại diện" onChange={(e) => void handleAvatarFile(e)} />
            <button
              type="button"
              disabled={confirmingDob}
              aria-busy={uploadingAvatar || undefined}
              aria-disabled={save.isPending || undefined}
              onClick={() => {
                if (avatarBusy.current || saveBusy.current) return;
                fileInputRef.current?.click();
              }}
              className="flex min-h-11 flex-col items-center"
            >
              <span className="relative inline-block">
                {avatarFigure}
                <span aria-hidden="true" className="absolute bottom-0 right-0 flex h-7 w-7 items-center justify-center rounded-full border-2 border-[color:var(--color-bg-surface)] bg-[var(--color-action-primary-bg)] text-[color:var(--color-text-inverse)] shadow-card">
                  <Camera className="h-3.5 w-3.5" />
                </span>
              </span>
              <span className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-[color:var(--color-action-secondary-fg)]">
                {uploadingAvatar ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Camera className="h-3.5 w-3.5" aria-hidden="true" />}
                {uploadingAvatar ? 'Đang xử lý ảnh…' : 'Chạm để chọn & cắt ảnh đại diện'}
              </span>
            </button>
          </>
        ) : (
          avatarFigure
        )}
        {/* Vùng báo luôn có mặt trong cây, chỉ đổi phần con: vùng live vừa gắn cùng chữ thường không được đọc ra. */}
        <div role="status">
          {avatarMsg && (
            <p role={avatarMsg.kind === 'error' ? 'alert' : undefined} className={`mt-2 text-center text-sm ${avatarMsg.kind === 'error' ? 'text-danger-fg' : 'text-success-fg'}`}>
              {avatarMsg.text}
            </p>
          )}
        </div>
      </div>

      <Field label="Họ và tên" error={nameError ?? undefined}>
        <input
          type="text"
          value={fullName}
          maxLength={120}
          autoComplete="name"
          readOnly={confirmingDob}
          onChange={(e) => setFullName(e.target.value)}
          onBlur={() => setTouched(true)}
          className={`${nameError ? ui.fieldError : ui.field} ${FIELD_MINI}`}
        />
      </Field>

      <Field label="Email" error={emailInvalid ? 'Email không hợp lệ' : undefined}>
        <input
          type="text"
          inputMode="email"
          autoComplete="email"
          value={email}
          readOnly={confirmingDob}
          onChange={(e) => setEmail(e.target.value)}
          onBlur={() => setTouched(true)}
          className={`${emailInvalid ? ui.fieldError : ui.field} ${FIELD_MINI}`}
        />
      </Field>

      <div>
        <Field label="Ngày sinh" error={dobError ?? undefined}>
          <input
            {...(dobEditable
              ? { type: 'text', inputMode: 'numeric', placeholder: DOB_PLACEHOLDER, autoComplete: 'bday', value: dobText }
              : { type: 'text', value: formatDobDisplay(me?.dob) || dob })}
            readOnly={!dobEditable || confirmingDob}
            aria-describedby="profile-dob-hint"
            aria-invalid={dobError ? true : undefined}
            onBlur={() => setDobTouched(true)}
            onChange={(e) => {
              const text = maskDobInput(e.target.value, dobText, (e.nativeEvent as InputEvent).inputType);
              setDobText(text);
              setConfirmingDob(false);
            }}
            className={`${dobError ? ui.fieldError : ui.field} ${FIELD_MINI} tabular-nums`}
          />
        </Field>
        {dobDisplay && dobNew && <p className="mt-1 text-xs tabular-nums text-[color:var(--color-text-primary)]">{profileCopy.dobPicked(dobDisplay)}</p>}
        <p id="profile-dob-hint" className="mt-1 flex items-center gap-1.5 text-xs text-[color:var(--color-text-secondary)]">
          <Gift className="h-3.5 w-3.5" aria-hidden="true" />
          <span>
            Nhận mã giảm giá quà tặng vào tháng sinh nhật.{me?.dob ? ' Ngày sinh chỉ đặt được một lần, cần chỉnh lại thì liên hệ CSKH.' : ''}
            {/* Mini App chỉ có placeholder; ở web định dạng nằm trong mô tả của ô (placeholder không phải nhãn và biến mất khi gõ). */}
            {dobEditable && <span className="sr-only"> Nhập theo dạng ngày/tháng/năm, ví dụ 25/12/1990.</span>}
          </span>
        </p>
      </div>

      <ZaloVerifyCard me={me} hideVerify={phoneLinkOpen} />

      {(phoneLinkOpen || phoneJustLinked) && (
        <PhoneLinkCard initialPhone={me?.phone} captchaSiteKey={cfg.turnstileSiteKey} onLinked={() => setPhoneJustLinked(true)} />
      )}

      {phoneLinkOpen ? null : phoneText ? (
        <dl className="rounded-control border border-[color:var(--color-border-subtle)] bg-[var(--color-bg-subtle)] px-3 py-2 text-sm max-md:hidden">
          <dt className="text-xs text-[color:var(--color-text-secondary)]">Số điện thoại</dt>
          <dd className="font-medium tabular-nums text-[color:var(--color-text-primary)]">{phoneText}</dd>
        </dl>
      ) : (
        <div className="space-y-2.5 rounded-card border border-[var(--color-border-subtle)] bg-[var(--color-bg-subtle)] p-3.5">
          <div>
            <p className="text-xs font-semibold text-[color:var(--color-text-secondary)]">Số điện thoại</p>
            <p className="text-sm font-medium text-[color:var(--color-text-primary)]">Chưa có số điện thoại</p>
            <p className="mt-0.5 text-xs text-[color:var(--color-text-secondary)]">
              Thêm số di động để bưu tá thu gom đồ tái chế tận nhà và cộng Điểm Xanh ngay trên Web.
            </p>
          </div>
          <Field label="Số điện thoại liên hệ" error={contactPhoneError ?? undefined}>
            <input
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="0912 345 678"
              value={contactPhone}
              readOnly={confirmingDob}
              onBlur={() => setContactPhoneTouched(true)}
              onChange={(e) => {
                setContactPhone(e.target.value);
                if (contactPhoneErr) setContactPhoneErr(null);
              }}
              className={`${contactPhoneError ? ui.fieldError : ui.field} tabular-nums`}
            />
          </Field>
          {contactPhoneErr && (
            <p role="alert" className={ui.error}>
              {contactPhoneErr}
            </p>
          )}
          <button
            type="button"
            disabled={confirmingDob}
            aria-busy={savePhone.isPending || undefined}
            aria-disabled={savePhone.isPending || undefined}
            onClick={submitContactPhone}
            className={`${ui.btnSecondary} w-full sm:w-auto`}
          >
            {savePhone.isPending ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                Đang lưu số điện thoại…
              </>
            ) : (
              'Lưu số điện thoại'
            )}
          </button>
        </div>
      )}

      <div role="alert">{saveError && <p className={ui.error}>{saveError}</p>}</div>
      <p role="status" className={done ? `text-sm ${done === AVATAR_NOT_SAVED ? 'text-warning-fg' : 'text-success-fg'}` : 'sr-only'}>
        {done ?? ''}
      </p>

      {confirmingDob && dobNew ? (
        <div ref={focusOnMount} tabIndex={-1} role="alertdialog" aria-label={profileCopy.dobConfirm(dobDisplay)} className="flex outline-none flex-col gap-2 rounded-card bg-[var(--color-bg-canvas)] p-3 max-md:bg-[var(--color-bg-subtle)]">
          <p className="text-sm tabular-nums text-[color:var(--color-text-primary)]">{profileCopy.dobConfirm(dobDisplay)}</p>
          <button type="submit" aria-busy={save.isPending ? 'true' : undefined} aria-disabled={save.isPending || undefined} className={`${ui.btnPrimary} w-full max-md:min-h-12`}>
            {profileCopy.dobConfirmYes}
          </button>
          <button type="button" disabled={save.isPending} className={`${ui.btnSecondary} w-full max-md:min-h-12`} onClick={() => setConfirmingDob(false)}>
            {profileCopy.dobConfirmNo}
          </button>
        </div>
      ) : (
        <button type="submit" aria-busy={save.isPending ? 'true' : undefined} aria-disabled={save.isPending || undefined} disabled={emailInvalid || !!nameError || uploadingAvatar} className={`${ui.btnPrimary} w-full max-md:min-h-12`}>
          {save.isPending ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              Lưu thay đổi
            </>
          ) : (
            'Lưu thay đổi'
          )}
        </button>
      )}

      <AvatarCropSheet open={cropSrc !== null} imageSrc={cropSrc} onClose={() => setCropSrc(null)} onConfirm={(url) => void handleConfirmCrop(url)} />
    </form>
    {/* Ngoài form để không bao giờ gửi hồ sơ. Bận bằng aria chứ không `disabled`: nút đang giữ focus mà `disabled` thì focus rơi về body. */}
    <button
      type="button"
      onClick={logoutLock.press}
      aria-busy={logoutLock.busy || undefined}
      aria-disabled={logoutLock.busy || undefined}
      className={`${ui.btnSecondary} mt-4 w-full max-w-xl max-md:max-w-none`}
    >
      Đăng xuất
    </button>
    </>,
  );
}
