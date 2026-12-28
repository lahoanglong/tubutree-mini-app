'use client';

import { useRef, useState } from 'react';
import { STOREFRONT_TEMPLATE_BUSY } from '@tubutree/app-core/client-copy';
import Link from 'next/link';
import { useMutationState, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { Check, Circle, Info, Plus, Trash2 } from 'lucide-react';
import { OTP_ONLY_ROLE_TEXT } from '@tubutree/app-core/api/affiliate';
import { PARTNER_SWITCH } from '@tubutree/app-core/ctv-dashboard';
import { useAuth } from '@/lib/auth-context';
import {
  SIGNUP_COPY,
  SIGNUP_STEPS,
  STOREFRONT_NOTE_MAX,
  STOREFRONT_REVIEW_PROMISE,
  signupConditionRows,
  signupGate,
  storefrontNeedsReview,
  storefrontPublishCopy,
  storefrontPublishedMessage,
  validateStorefrontInfo,
} from '@tubutree/app-core/storefront-signup';
import {
  applyStorefrontTemplate,
  createCollection,
  createStorefront,
  publishStorefront,
  removeItem,
  updateStorefront,
  type StorefrontCategory,
  type StorefrontEdit,
} from '@tubutree/app-core/api/storefront';
import { affiliateMeQuery } from '@tubutree/app-core/queries/affiliate';
import { storefrontCategoriesQuery, storefrontQuestsQuery } from '@tubutree/app-core/queries/storefront';
import { useLockedMutation } from '@/components/game/use-locked-mutation';
import { coreHttp } from '@/lib/core-http';
import { formatVnd } from '@/lib/format-vnd';
import { ui } from '@/lib/guest-ui';
import { phoneSecondary } from '@/lib/phone-ui';
import { serverRejectedState } from '@/lib/server-rejected-state';
import { settleWithin } from '@/lib/settle-within';
import { useStickyBarOffset } from '@/components/use-sticky-bar-offset';
import { IMAGES_UPLOADING } from '@/lib/image-compress';
import { useUploadBusy } from '@/lib/use-upload-busy';
import { ErrorState } from '@/components/ui/error-state';
import { Field } from '@/components/ui/field';
import { Sheet } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { StorefrontImageUpload } from './storefront-image-upload';
import { StorefrontPreview } from './storefront-preview';
import { PickerSheet, actErrText, errText, useFormFields } from './storefront-sheets';

const REMOVE_ITEM_KEY = ['storefront-signup-remove-item'] as const;

/**
 * Máy chủ từ chối hẳn lệnh (400/404/409/422): gian hàng đang hiện đã cũ (đã tạo ở máy khác, món đã bị xoá), bấm lại nhận đúng lỗi đó mãi, nên tải lại RỒI mới nhả khoá.
 * Mất mạng, quá hạn, 401, 403, 5xx không nói gì về gian hàng thật: trả undefined để nhả ngay, không tải lại.
 */
function reloadWhenRejected(qc: QueryClient, error: unknown): Promise<void> | undefined {
  return serverRejectedState(error) ? settleWithin(qc.invalidateQueries({ queryKey: ['my-storefront'] })) : undefined;
}

interface Props {
  /** null = chưa có gian hàng (API trả 404). */
  sf: StorefrontEdit | null;
  onOpenEditor: () => void;
}

/**
 * Luồng 4 bước mở gian hàng cho CTV, cùng bước và cùng chữ với Mini App: điều kiện, thông tin, sản phẩm, xem trước và gửi duyệt.
 * Bước cuối gọi lệnh đăng; máy chủ quyết gian hàng chờ duyệt hay hiện ngay theo storefront.require_approval.
 */
export function StorefrontSignupFlow({ sf, onOpenEditor }: Props) {
  const [step, setStep] = useState(sf ? 1 : 0);
  const last = SIGNUP_STEPS.length - 1;
  // Chỉ hỏi quyền ở đây: bước con hỏi lại cùng khoá thì mỗi lượt lỗi lại gỡ và gắn bước con, thành vòng gọi vô hạn.
  const meQ = useQuery({ ...affiliateMeQuery(coreHttp), enabled: !sf || step === 0, retry: false });
  const gate = signupGate(meQ.data);

  // Chờ biết quyền rồi mới vẽ các bước, để người không mở được khỏi thấy "Bước 1/4" chớp qua.
  if (!sf && meQ.isLoading) return <Skeleton height={160} />;
  if (!sf && gate === 'CANNOT_BE_CTV') return <CannotOpenStorefront otpOnly={meQ.data?.registerBlockedReason === 'OTP_ONLY'} />;

  const conditions = () => {
    if (meQ.isLoading) return <Skeleton height={160} />;
    if (meQ.isError) return <ErrorState message={errText(meQ.error)} onRetry={() => meQ.refetch()} />;
    return <ConditionsStep sf={sf} gate={gate} onStarted={() => setStep(1)} />;
  };

  return (
    <div className="pb-24">
      <div className="py-1">
        <div className="text-xs font-semibold text-forest-700">{SIGNUP_COPY.stepOf(step + 1, SIGNUP_STEPS.length)}</div>
        <h2 className="mt-0.5 font-display text-lg font-semibold text-stone-900">{SIGNUP_STEPS[step]!.title}</h2>
        <div
          role="progressbar"
          aria-valuemin={1}
          aria-valuemax={SIGNUP_STEPS.length}
          aria-valuenow={step + 1}
          aria-label="Tiến độ đăng ký"
          className="mt-2 h-1.5 overflow-hidden rounded-full bg-stone-200"
        >
          <div className="h-full rounded-full bg-forest-600" style={{ width: `${((step + 1) / SIGNUP_STEPS.length) * 100}%` }} />
        </div>
        <ol className="mt-1.5 flex justify-between">
          {SIGNUP_STEPS.map((s, i) => (
            <li key={s.key} aria-current={i === step ? 'step' : undefined} className={`text-xs ${i === step ? 'font-bold text-forest-700' : 'text-stone-600'}`}>
              {i < step ? '✓ ' : ''}
              {s.label}
            </li>
          ))}
        </ol>
      </div>

      <div className="mt-3 space-y-3">
        {step === 0 && conditions()}
        {step === 1 && sf && <InfoStep sf={sf} onBack={() => setStep(0)} onDone={() => setStep(2)} />}
        {step === 2 && sf && <ProductsStep sf={sf} onBack={() => setStep(1)} onDone={() => setStep(last)} />}
        {step === last && sf && <ReviewStep sf={sf} onBack={() => setStep(2)} />}
        {step >= 1 && !sf && <Skeleton height={120} />}
        {sf && step > 0 && (
          <div className="text-center">
            <button type="button" className={ui.btnText} onClick={onOpenEditor}>
              {SIGNUP_COPY.openFullEditor}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Đại lý, nhân viên: không có bước nào làm được, nên chỉ một câu giải thích và một lối đi tiếp. */
function CannotOpenStorefront({ otpOnly }: { otpOnly: boolean }) {
  const isDealer = useAuth().user?.role === 'DEALER';
  return (
    <section className={`${ui.card} p-8 text-center`}>
      <h2 className="font-display text-base font-semibold text-stone-900">{SIGNUP_COPY.cannotCtv}</h2>
      <p className="mx-auto mt-1 max-w-sm text-sm text-stone-600">{otpOnly ? OTP_ONLY_ROLE_TEXT : SIGNUP_COPY.cannotCtvHint}</p>
      <Link href={isDealer ? '/dai-ly' : '/tai-khoan'} className={`${ui.btnPrimary} mt-4`}>
        {isDealer ? PARTNER_SWITCH.toDealer : 'Về Tài khoản'}
      </Link>
    </section>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return <section className={`${ui.card} p-4`}>{children}</section>;
}

/**
 * Thanh nút đáy của các bước. Điện thoại: ghim vào đáy màn hình như StickyActionBar của Mini App, kể cả khi nội dung ngắn
 * (nếu chỉ `sticky` thì thanh nằm ngay dưới nội dung, giữa trang). Từ md: dính đáy khung trang như trước.
 */
function BottomBar({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useStickyBarOffset(ref);
  return (
    <div
      ref={ref}
      data-sticky-bar
      className="sticky bottom-0 z-10 -mx-4 mt-4 border-t border-stone-200 bg-stone-0 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] max-md:fixed max-md:inset-x-0 max-md:z-30 max-md:m-0 max-md:border-t-0 max-md:p-4 max-md:pb-[calc(16px+var(--safe-bottom))] max-md:[box-shadow:var(--elevation-3)]"
    >
      {children}
    </div>
  );
}

/**
 * Thanh hành động dính đáy: Quay lại + nút chính, cùng kiểu thanh dưới của trình dựng. Nút chính đang gửi (`loading`) giữ aria-busy chứ không `disabled`
 * (nút đang giữ focus mà bị vô hiệu thì Chromium thả focus về body); `disabled` thật chỉ khi chưa đủ điều kiện đi tiếp.
 */
function StepBar({
  onBack,
  backBusy,
  next,
  hint,
}: {
  onBack?: () => void;
  /** "Quay lại" báo bận bằng aria (không `disabled`: nút đang giữ focus) khi bước còn lệnh đang chạy; việc chặn nằm ở `onBack` của bước. */
  backBusy?: boolean;
  next: { label: string; onPress: () => void; loading?: boolean; disabled?: boolean };
  hint?: string;
}) {
  return (
    <BottomBar>
      {hint && <p className="mb-2 text-xs text-stone-700">{hint}</p>}
      <div className="mx-auto flex max-w-5xl gap-2">
        {onBack && (
          <button
            type="button"
            className={`${ui.btnSecondary} ${phoneSecondary}`}
            aria-busy={backBusy || undefined}
            aria-disabled={backBusy || undefined}
            onClick={onBack}
          >
            {SIGNUP_COPY.back}
          </button>
        )}
        <button
          type="button"
          className={`${ui.btnPrimary} min-w-0 flex-1`}
          disabled={next.disabled}
          aria-busy={next.loading || undefined}
          aria-disabled={next.loading || undefined}
          onClick={next.onPress}
        >
          {next.label}
        </button>
      </div>
    </BottomBar>
  );
}

function ConditionsStep({ sf, gate, onStarted }: { sf: StorefrontEdit | null; gate: ReturnType<typeof signupGate>; onStarted: () => void }) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const startMut = useLockedMutation({
    mutationFn: async () => {
      if (!sf) await createStorefront(coreHttp);
    },
    onMutate: () => setError(null),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['my-storefront'] });
      onStarted();
    },
    onError: (e) => setError(actErrText(e)),
  });

  return (
    <>
      <Card>
        <p className="mb-2.5 text-sm text-stone-600">{SIGNUP_COPY.conditionsIntro}</p>
        <ul className="flex flex-col gap-2">
          {signupConditionRows(gate, sf, !sf || storefrontNeedsReview(sf)).map((c) => {
            const MarkIcon = c.state === 'done' ? Check : c.state === 'info' ? Info : Circle;
            return (
              <li key={c.text} className="flex items-start gap-2 text-sm text-stone-900">
                <MarkIcon className={`mt-0.5 h-4 w-4 shrink-0 ${c.state === 'done' ? 'text-forest-700' : 'text-stone-500'}`} aria-hidden="true" />
                <span>
                  {c.statusLabel && <span className="sr-only">{c.statusLabel}: </span>}
                  {c.text}
                  {c.hint && <span className="block text-xs text-stone-600">{c.hint}</span>}
                </span>
              </li>
            );
          })}
        </ul>
      </Card>

      {gate === 'READY' && <p className="text-sm font-semibold text-forest-700">✓ {SIGNUP_COPY.isCtv}</p>}
      {gate === 'NEEDS_CTV' && (
        <Card>
          <p className="text-sm font-semibold text-stone-900">{SIGNUP_COPY.needsCtv}</p>
          <p className="mt-1 text-xs text-stone-600">{SIGNUP_COPY.registerHint}</p>
        </Card>
      )}
      {gate === 'CANNOT_BE_CTV' && (
        <Card>
          <p className="text-sm font-semibold text-stone-900">{SIGNUP_COPY.cannotCtv}</p>
          <p className="mt-1 text-xs text-stone-600">{SIGNUP_COPY.cannotCtvHint}</p>
        </Card>
      )}
      {error && (
        <p role="alert" className={ui.error}>
          {error}
        </p>
      )}

      {gate === 'READY' && <StepBar next={{ label: SIGNUP_COPY.start, loading: startMut.isPending, onPress: () => startMut.mutate() }} />}
      {gate === 'NEEDS_CTV' && (
        <BottomBar>
          <Link href="/ctv" className={`${ui.btnPrimary} w-full`}>
            {SIGNUP_COPY.registerCta}
          </Link>
        </BottomBar>
      )}
    </>
  );
}

function InfoStep({ sf, onBack, onDone }: { sf: StorefrontEdit; onBack: () => void; onDone: () => void }) {
  const qc = useQueryClient();
  // Ô chưa gõ đi theo gian hàng khi bản mới về: vào lại bước này lúc lần tải lại sau lệnh lưu trước còn chưa xong (hết hạn chờ 4 giây) thì form dựng từ bản cũ,
  // và Tiếp tục gửi giá trị cũ đè lên giá trị vừa lưu. Ô đã gõ là của khách.
  const [{ title, note, avatarUrl, coverUrl }, edit] = useFormFields({
    title: sf.title,
    note: sf.headerNote ?? '',
    avatarUrl: sf.avatarUrl ?? '',
    coverUrl: sf.coverUrl ?? '',
  });
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  // Sang bước sau lúc ảnh còn đang lên sẽ gửi ảnh cũ (hoặc rỗng), ảnh mới về sau mất cùng bước này.
  const { busy: imagesBusy, onBusyChange } = useUploadBusy();

  const saveMut = useLockedMutation({
    mutationFn: () => updateStorefront(coreHttp, { title: title.trim(), headerNote: note.trim(), avatarUrl: avatarUrl.trim(), coverUrl: coverUrl.trim() }),
    onSuccess: async () => {
      await settleWithin(qc.invalidateQueries({ queryKey: ['my-storefront'] }));
      onDone();
    },
    onError: (e) => {
      setSaveError(actErrText(e));
      return reloadWhenRejected(qc, e);
    },
    onSettled: () => {
      saving.current = false;
    },
  });
  // "Quay lại" bị chặn cho tới khi lệnh lưu (kể cả lần tải lại giữ khoá) xong: lệnh xong muộn sau khi khách đã lùi sẽ hoặc kéo khách đi tiếp ngoài ý muốn,
  // hoặc (nếu bị chặn thì bước thông tin dựng lại) để form dựng từ bản cũ gửi đè giá trị vừa lưu. Ref vì `isPending` chỉ đúng sau lần vẽ kế:
  // cú chạm cùng khung hình với Tiếp tục vẫn bị chặn. Ref bật trước `mutate`, nhả ở `onSettled` (cùng lúc `isPending` hết) nên phủ đúng khoảng lệnh còn bay.
  const saving = useRef(false);
  const goBack = () => {
    if (saving.current) return;
    onBack();
  };

  const next = () => {
    if (imagesBusy) return;
    const problem = validateStorefrontInfo({ title, headerNote: note });
    setError(problem);
    setSaveError(null);
    if (!problem) {
      saving.current = true;
      saveMut.mutate();
    }
  };

  return (
    <>
      <Card>
        <p className="mb-3 text-sm text-stone-600">{SIGNUP_COPY.infoIntro}</p>
        <div className="flex flex-col gap-3">
          <Field label={SIGNUP_COPY.titleLabel} error={error ?? undefined}>
            <input className={ui.field} value={title} maxLength={120} onChange={(e) => edit({ title: e.target.value })} />
          </Field>
          <div>
            <div className="text-sm font-medium text-stone-900">{SIGNUP_COPY.slugLabel}</div>
            <div className="text-sm text-stone-900">/s/{sf.slug}</div>
            <div className="text-xs text-stone-600">{SIGNUP_COPY.slugHint}</div>
          </div>
          <Field label={SIGNUP_COPY.noteLabel}>
            <textarea
              className={`${ui.field} py-2`}
              rows={3}
              maxLength={STOREFRONT_NOTE_MAX}
              placeholder={SIGNUP_COPY.notePlaceholder}
              value={note}
              onChange={(e) => edit({ note: e.target.value })}
            />
          </Field>
          <div className="-mt-2 text-xs text-stone-600">
            {note.length}/{STOREFRONT_NOTE_MAX}
          </div>
        </div>
      </Card>
      <Card>
        <h3 className={`${ui.sectionTitle} mb-2`}>{SIGNUP_COPY.imagesTitle}</h3>
        <StorefrontImageUpload label="Ảnh đại diện" value={avatarUrl} onChange={(url) => edit({ avatarUrl: url })} onBusyChange={onBusyChange} disabled={saveMut.isPending} maxDim={400} quality={0.8} />
        <StorefrontImageUpload label="Ảnh bìa" value={coverUrl} onChange={(url) => edit({ coverUrl: url })} onBusyChange={onBusyChange} disabled={saveMut.isPending} maxDim={1000} quality={0.75} />
      </Card>
      {saveError && (
        <p role="alert" className={ui.error}>
          {saveError}
        </p>
      )}
      <StepBar onBack={goBack} backBusy={saveMut.isPending} next={{ label: imagesBusy ? IMAGES_UPLOADING : SIGNUP_COPY.next, loading: saveMut.isPending || imagesBusy, onPress: next }} />
    </>
  );
}

function ProductsStep({ sf, onBack, onDone }: { sf: StorefrontEdit; onBack: () => void; onDone: () => void }) {
  const qc = useQueryClient();
  const [templateOpen, setTemplateOpen] = useState(false);
  const [pickerCol, setPickerCol] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Lỗi bỏ món nhớ theo từng món: `mutation.error` chỉ giữ lệnh sau cùng nên món A lỗi sau khi món B đã chạy sẽ mất lời báo.
  const [removeErrors, setRemoveErrors] = useState<ReadonlyMap<string, string>>(() => new Map());
  const items = sf.collections.flatMap((c) => c.items);
  const refresh = () => settleWithin(qc.invalidateQueries({ queryKey: ['my-storefront'] }));
  const fail = (e: unknown) => {
    setError(actErrText(e));
    return reloadWhenRejected(qc, e);
  };

  const templateMut = useLockedMutation({
    mutationFn: (categoryId: string) => applyStorefrontTemplate(coreHttp, categoryId),
    onMutate: () => setError(null),
    onSuccess: async () => {
      setTemplateOpen(false);
      await refresh();
    },
    onError: async (e) => {
      await fail(e);
      // Mẫu chỉ áp được lên gian hàng chưa có khối: gian hàng mới về đã có khối (máy khác thêm) thì tấm chọn mẫu hết chỗ dùng, đóng để lời báo ra trang.
      if ((qc.getQueryData<StorefrontEdit | null>(['my-storefront'])?.collections.length ?? 0) > 0) setTemplateOpen(false);
    },
  });
  const openPicker = useLockedMutation({
    mutationFn: async () => sf.collections[0]?.id ?? (await createCollection(coreHttp, { title: SIGNUP_COPY.defaultCollection })).id,
    onMutate: () => setError(null),
    onSuccess: (id) => setPickerCol(id),
    onError: fail,
  });
  // Khoá theo mã món: bỏ hai món khác nhau vẫn song song, chạm lặp vào cùng một món thì bỏ qua.
  const removeMut = useLockedMutation(
    {
      mutationKey: REMOVE_ITEM_KEY,
      mutationFn: (id: string) => removeItem(coreHttp, id),
      onMutate: (id) => setRemoveErrors((prev) => new Map([...prev].filter(([k]) => k !== id))),
      onSuccess: () => refresh(),
      onError: (e, id) => {
        setRemoveErrors((prev) => new Map(prev).set(id, actErrText(e)));
        return reloadWhenRejected(qc, e);
      },
    },
    (id) => id,
  );
  const removingIds = useMutationState({ filters: { mutationKey: REMOVE_ITEM_KEY, status: 'pending' }, select: (m) => m.state.variables as string });
  const catQ = useQuery({ ...storefrontCategoriesQuery(coreHttp), enabled: templateOpen });

  return (
    <>
      <p className="text-sm text-stone-600">{SIGNUP_COPY.productsIntro}</p>

      {sf.collections.length === 0 && (
        <Card>
          <h3 className={ui.sectionTitle}>{SIGNUP_COPY.templateTitle}</h3>
          <p className="mb-2.5 mt-0.5 text-xs text-stone-600">{SIGNUP_COPY.templateHint}</p>
          <button
            type="button"
            className={`${ui.btnSecondary} w-full`}
            onClick={() => {
              setError(null);
              setTemplateOpen(true);
            }}
          >
            Chọn danh mục
          </button>
        </Card>
      )}

      <Card>
        <h3 className={ui.sectionTitle}>{SIGNUP_COPY.selectedTitle(items.length)}</h3>
        {items.length === 0 ? (
          <p className="mt-1 text-xs text-stone-600">{SIGNUP_COPY.noProducts}</p>
        ) : (
          items.map((it) => {
            const removing = removingIds.includes(it.id);
            return (
              <div key={it.id} className="border-b border-stone-200 py-1.5">
                <div className="flex items-center">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm text-stone-900">{it.product?.name ?? 'Sản phẩm'}</div>
                    <div className="text-sm font-semibold tabular-nums text-stone-900">{formatVnd(it.product?.salePrice ?? it.product?.basePrice ?? 0)}</div>
                  </div>
                  <button
                    type="button"
                    aria-label={`Bỏ ${it.product?.name ?? 'sản phẩm'}`}
                    aria-busy={removing || undefined}
                    aria-disabled={removing || undefined}
                    onClick={() => removeMut.mutate(it.id)}
                    className={`inline-flex h-11 w-11 items-center justify-center rounded-full text-danger-fg hover:bg-stone-100 ${removing ? 'opacity-50' : ''}`}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
                {removeErrors.get(it.id) && (
                  <p role="alert" className={`mt-1 ${ui.error}`}>
                    {removeErrors.get(it.id)}
                  </p>
                )}
              </div>
            );
          })
        )}
        <button
          type="button"
          className={`${ui.btnSecondary} mt-2.5`}
          aria-busy={openPicker.isPending || undefined}
          aria-disabled={openPicker.isPending || undefined}
          onClick={() => openPicker.mutate()}
        >
          <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
          {SIGNUP_COPY.pickCta}
        </button>
      </Card>
      {error && !templateOpen && (
        <p role="alert" className={ui.error}>
          {error}
        </p>
      )}

      <StepBar
        onBack={onBack}
        hint={items.length === 0 ? SIGNUP_COPY.needProduct : undefined}
        next={{ label: SIGNUP_COPY.next, disabled: items.length === 0, onPress: onDone }}
      />

      <Sheet open={templateOpen} onClose={() => setTemplateOpen(false)} dismissible={!templateMut.isPending} title="Bắt đầu nhanh với 1 mẫu có sẵn" description={SIGNUP_COPY.templateHint}>
        {catQ.isLoading && <Skeleton height={120} />}
        {catQ.isError && <ErrorState message={errText(catQ.error)} onRetry={() => catQ.refetch()} />}
        {error && (
          <p role="alert" className={`mb-2 ${ui.error}`}>
            {error}
          </p>
        )}
        {catQ.data && (
          <div className="grid grid-cols-2 gap-2">
            {catQ.data.map((c: StorefrontCategory) => (
              <button
                key={c.id}
                type="button"
                aria-label={`Dùng mẫu ${c.name}`}
                aria-busy={(templateMut.isPending && templateMut.variables === c.id) || undefined}
                aria-disabled={templateMut.isPending || undefined}
                onClick={() => templateMut.mutate(c.id)}
                className="min-h-11 rounded-card border border-stone-200 bg-stone-0 p-3 text-center text-sm"
              >
                {templateMut.isPending && templateMut.variables === c.id ? STOREFRONT_TEMPLATE_BUSY : c.name}
              </button>
            ))}
          </div>
        )}
        <button type="button" className={`${ui.btnSecondary} mt-4 w-full`} aria-disabled={templateMut.isPending || undefined} onClick={() => !templateMut.isPending && setTemplateOpen(false)}>
          Để sau, tự chọn sản phẩm
        </button>
      </Sheet>
      <PickerSheet open={!!pickerCol} collectionId={pickerCol} onClose={() => setPickerCol(null)} onAdded={refresh} />
    </>
  );
}

function ReviewStep({ sf, onBack }: { sf: StorefrontEdit; onBack: () => void }) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const copy = storefrontPublishCopy(sf);
  const needsReview = storefrontNeedsReview(sf);
  const submitMut = useLockedMutation({
    mutationFn: () => publishStorefront(coreHttp, true),
    onMutate: () => setError(null),
    onSuccess: async (res) => {
      setDone(storefrontPublishedMessage(res, sf));
      void qc.invalidateQueries({ queryKey: storefrontQuestsQuery(coreHttp).queryKey });
      await settleWithin(qc.invalidateQueries({ queryKey: ['my-storefront'] }));
    },
    onError: (e) => setError(actErrText(e)),
  });

  return (
    <>
      <p className="text-sm text-stone-600">{SIGNUP_COPY.reviewIntro}</p>
      <StorefrontPreview sf={sf} />
      {needsReview && (
        <Card>
          <p className="text-sm font-semibold text-stone-900">{STOREFRONT_REVIEW_PROMISE}</p>
        </Card>
      )}
      <div role="status" aria-live="polite">
        {done && <p className="text-sm font-medium text-success-fg">{done}</p>}
      </div>
      {error && (
        <p role="alert" className={ui.error}>
          {error}
        </p>
      )}
      <StepBar onBack={onBack} next={{ label: copy.button, loading: submitMut.isPending, onPress: () => submitMut.mutate() }} />
    </>
  );
}
