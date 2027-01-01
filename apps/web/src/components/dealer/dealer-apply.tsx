'use client';

import { useEffect, useRef, useState } from 'react';
import { DEALER_REJECTED_RESUBMIT } from '@tubutree/app-core/client-copy';
import { Hourglass, Store } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { applyDealer, type DealerApplyInput } from '@tubutree/app-core/api/dealer';
import { errorCode } from '@tubutree/app-core/api/error-status';
import { dealerMeQuery } from '@tubutree/app-core/queries/dealer';
import {
  DEALER_APPLY_DRAFT_KEY,
  dealerPhoneHint,
  dealerTaxCodeForSubmit,
  dealerTaxCodeHint,
  isDealerTaxCodeOk,
  parseDealerApplyDraft,
  parseVnBusinessPhone,
  serializeDealerApplyDraft,
} from '@tubutree/app-core/dealer-apply-form';
import { coreHttp } from '@/lib/core-http';
import { usePublicConfig } from '@/lib/use-public-config';
import { settleWithin } from '@/lib/settle-within';
import { useAuth } from '@/lib/auth-context';
import { useLockedMutation } from '@/components/game/use-locked-mutation';
import {
  DEALER_BENEFITS,
  DEALER_BENEFITS_TITLE,
  DEALER_REQUIREMENTS,
  DEALER_REQUIREMENTS_TITLE,
  dealerReviewLine,
} from '@tubutree/app-core/dealer-apply-copy';
import { applyPitch, pendingBody } from '@/lib/dealer-view';
import { ui } from '@/lib/guest-ui';
import { IMAGES_UPLOADING } from '@/lib/image-compress';
import { useUploadBusy } from '@/lib/use-upload-busy';
import { phoneBodySm, phoneCaption } from '@/lib/phone-ui';
import { skin } from '@/components/pro-shared/mini-skin';
import { Field } from '@/components/ui/field';
import { BrandImageField } from '@/components/brand-owner/brand-image-field';
import { errText } from './dealer-shell';

/** sessionStorage có thể bị chặn (chế độ riêng tư, webview): nháp chỉ là tiện ích, đọc/ghi hỏng thì bỏ qua. */
function readDraft(): string | null {
  try {
    return window.sessionStorage.getItem(DEALER_APPLY_DRAFT_KEY);
  } catch {
    return null;
  }
}
function writeDraft(raw: string | null) {
  try {
    if (raw) window.sessionStorage.setItem(DEALER_APPLY_DRAFT_KEY, raw);
    else window.sessionStorage.removeItem(DEALER_APPLY_DRAFT_KEY);
  } catch {
    /* bỏ qua */
  }
}

/** Tiêu đề trang (h1 của `DealerShell` do `/dai-ly` dựng) khi hồ sơ đang chờ duyệt và khi đăng ký. */
export const DEALER_PENDING_TITLE = 'Hồ sơ đại lý';
export const DEALER_APPLY_TITLE = 'Đăng ký đại lý';

/** Hồ sơ đang chờ duyệt (thân trang, khung `DealerShell` do `/dai-ly` dựng). Số giờ chỉ hiện khi cấu hình thật đã về. */
export function DealerPending() {
  const config = usePublicConfig();
  return (
    <div role="status" className="py-12 text-center">
      <Hourglass className="mx-auto h-12 w-12 text-stone-900" strokeWidth={1.5} aria-hidden="true" />
      <h2 className="mt-3 font-display text-lg font-semibold text-stone-900">Hồ sơ đang được duyệt</h2>
      <p className="mx-auto mt-2 max-w-md text-sm tabular-nums text-stone-600">{pendingBody(config.isLoaded ? config.dealer?.reviewHours : null)}</p>
    </div>
  );
}

/** Đăng ký đại lý (thân trang, khung `DealerShell` do `/dai-ly` dựng). SĐT gõ tay như Mini App (web không có SĐT đã xác minh qua Zalo). */
export function DealerApply({ rejected, rejectionReason }: { rejected: boolean; rejectionReason: string | null }) {
  const config = usePublicConfig();
  const qc = useQueryClient();
  const [form, setForm] = useState<DealerApplyInput>({ businessName: '', ownerName: '', phone: '', address: '', cccdFrontUrl: '', cccdBackUrl: '' });
  const [done, setDone] = useState(false);
  // Gửi hồ sơ lúc ảnh CCCD còn đang lên (nhất là chọn lại ảnh mờ) sẽ gửi đi ảnh cũ để duyệt.
  const { busy: imagesBusy, onBusyChange } = useUploadBusy();

  // Hồ sơ đã nhận từ lần gửi trước: báo mức thông tin (không phải lỗi) ngay khi máy chủ trả lời. `mut.isError` chỉ bật sau khi lệnh làm mới bên dưới xong,
  // nên lời báo nằm ở state riêng thay vì đọc từ `mut.error`.
  const [info, setInfo] = useState<string | null>(null);

  // Gửi đúng bản hồ sơ lúc bấm lần đầu (biến mutate), không đọc `form` mới hơn. Lệnh trả Promise làm mới trạng thái hồ sơ nên nút và ô ảnh giữ khoá tới khi
  // hồ sơ mới về (tối đa `settleWithin`): nhả sớm thì form còn hiện với nút sáng lại, bấm lần nữa gửi hồ sơ thứ hai.
  const mut = useLockedMutation({
    mutationFn: (sent: DealerApplyInput) => applyDealer(coreHttp, sent),
    // `done` của lần gửi trước còn nguyên khi làm mới trạng thái hỏng (form còn hiện, nút sáng lại): xoá cùng `info` để lần gửi lại lỗi không hiện cả dòng "Đã gửi" lẫn lời báo lỗi.
    onMutate: () => {
      setInfo(null);
      setDone(false);
    },
    onSuccess: () => {
      setDone(true);
      writeDraft(null);
      return settleWithin(qc.invalidateQueries({ queryKey: dealerMeQuery(coreHttp).queryKey }));
    },
    // Mất phản hồi rồi bấm lại: hồ sơ đã nhận, làm mới trạng thái để sang màn chờ duyệt thay vì đứng ở form.
    onError: (e) => {
      if (errorCode(e) !== 'DEALER_APPLICATION_PENDING') return undefined;
      setInfo(errText(e));
      return settleWithin(qc.invalidateQueries({ queryKey: dealerMeQuery(coreHttp).queryKey }));
    },
  });
  const alreadyApplied = errorCode(mut.error) === 'DEALER_APPLICATION_PENDING';

  // Ô khách đã vào (bấm, bấm nhãn, Tab) hay đã gõ: tài khoản về muộn không điền, vì chữ đang gõ sẽ nối vào sau (tên thành đôi).
  const handled = useRef(new Set<keyof DealerApplyInput>());
  const press = (k: keyof DealerApplyInput) => () => void handled.current.add(k);
  const set = (k: keyof DealerApplyInput) => (e: { target: { value: string } }) => {
    handled.current.add(k);
    setForm((f) => ({ ...f, [k]: e.target.value }));
  };
  const [touched, setTouched] = useState<{ taxCode?: boolean; phone?: boolean }>({});
  const blur = (k: 'taxCode' | 'phone') => () => setTouched((t) => (t[k] ? t : { ...t, [k]: true }));

  // Nháp chữ (không gồm ảnh CCCD) giữ trong phiên của tab: lỡ tải lại hay quay lại trang không phải gõ lại. Đọc sau khi gắn để HTML máy chủ và lần vẽ đầu
  // khớp nhau; hiệu ứng này đứng TRƯỚC hiệu ứng điền sẵn từ tài khoản để nháp thắng, còn ô nháp trống mới lấy tên/SĐT tài khoản.
  // Nháp gắn id tài khoản: đổi tài khoản ngay trong tab thì xoá chữ của người trước rồi mới đọc nháp của người sau.
  const { user } = useAuth();
  const owner = user?.id ?? '';
  const [draftOwner, setDraftOwner] = useState<string | null>(null);
  useEffect(() => {
    handled.current.clear();
    const draft = parseDealerApplyDraft(readDraft(), owner);
    setForm((f) => ({ ...f, businessName: '', taxCode: '', ownerName: '', phone: '', address: '', ...draft }));
    setDraftOwner(owner);
  }, [owner]);

  // Điền sẵn tên và SĐT đã có trong tài khoản để khách không gõ lại; ô nào khách đã gõ thì giữ nguyên. Phiên chưa có SĐT thì bỏ trống.
  // Chạy lại khi đổi tài khoản: hiệu ứng nháp ở trên vừa xoá hai ô, mà tài khoản mới có thể trùng tên/SĐT tài khoản cũ.
  const accountName = user?.fullName?.trim() ?? '';
  const accountPhone = (user as { phone?: string | null } | null)?.phone?.trim() ?? '';
  useEffect(() => {
    const fill = (k: 'ownerName' | 'phone', current: string, value: string) => (current || handled.current.has(k) ? current : value);
    setForm((f) => ({ ...f, ownerName: fill('ownerName', f.ownerName, accountName), phone: fill('phone', f.phone, accountPhone) }));
  }, [owner, accountName, accountPhone]);

  // Chỉ ghi khi form đang là nháp của đúng tài khoản hiện tại, kẻo lần vẽ đầu (form trống) xoá mất nháp cũ hay chữ người trước ghi vào nháp người sau.
  useEffect(() => {
    if (draftOwner === owner && !done) writeDraft(serializeDealerApplyDraft(form, owner));
  }, [form, draftOwner, owner, done]);

  const valid = Boolean(
    form.businessName.trim() && form.ownerName.trim() && form.phone.trim() && form.address.trim() && form.cccdFrontUrl.trim() && form.cccdBackUrl.trim(),
  );
  const taxHint = dealerTaxCodeHint(form.taxCode ?? '', !!touched.taxCode);
  const phoneHint = dealerPhoneHint(form.phone, !!touched.phone);
  const formatOk = isDealerTaxCodeOk(form.taxCode ?? '') && parseVnBusinessPhone(form.phone) !== null;

  return (
    <div className="mx-auto max-w-xl">
      <div className="rounded-card bg-[var(--color-dealer-ink)] p-4 text-stone-0">
        <Store className="h-6 w-6" aria-hidden="true" />
        <h2 className="mt-1 font-display text-lg font-semibold">Trở thành đại lý Tubu</h2>
        <p className="mt-1 text-sm tabular-nums text-stone-100">{applyPitch(config.isLoaded ? config.dealer?.maxDiscountPct : null, config.orderingPaused === true)}</p>
      </div>

      <section data-testid="dealer-conditions" className="mt-3 tabular-nums rounded-card border border-stone-200 bg-stone-0 p-3 max-md:border-0">
        <h3 className={`text-sm font-semibold text-stone-900 ${phoneBodySm}`}>{DEALER_REQUIREMENTS_TITLE}</h3>
        <ul className={`mb-2 mt-1 list-disc pl-[18px] text-sm text-stone-600 ${phoneBodySm}`}>
          {DEALER_REQUIREMENTS.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <h3 className={`text-sm font-semibold text-stone-900 ${phoneBodySm}`}>{DEALER_BENEFITS_TITLE}</h3>
        <ul className={`mb-2 mt-1 list-disc pl-[18px] text-sm text-stone-600 ${phoneBodySm}`}>
          {DEALER_BENEFITS.filter((t) => config.orderingPaused !== true || !t.startsWith('Đặt hàng')).map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <p className={`text-xs text-stone-600 ${phoneCaption}`}>{dealerReviewLine(config.isLoaded ? config.dealer?.reviewHours : null)}</p>
      </section>

      {rejected && (
        <div className="mt-3 rounded-control bg-danger-bg p-3 text-sm text-danger-fg">
          <p>{DEALER_REJECTED_RESUBMIT}</p>
          {rejectionReason && <p className="mt-1 font-semibold">Lý do: {rejectionReason}</p>}
        </div>
      )}

      <form
        className="mt-4 flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid || imagesBusy) return;
          // Sai dáng MST/SĐT: hiện lời gợi ý ở đúng ô thay vì gửi đi nhận lỗi 400 chung chung.
          if (!formatOk) {
            setTouched({ taxCode: true, phone: true });
            return;
          }
          mut.mutate({ ...form, taxCode: dealerTaxCodeForSubmit(form.taxCode ?? '') });
        }}
      >
        <Field label="Tên doanh nghiệp / cửa hàng *">
          <input className={ui.field} value={form.businessName} onChange={set('businessName')} />
        </Field>
        <Field label="Mã số thuế" error={taxHint ?? undefined}>
          <input className={`${ui.field} tabular-nums`} inputMode="numeric" value={form.taxCode ?? ''} onChange={set('taxCode')} onBlur={blur('taxCode')} />
        </Field>
        <Field label="Người đại diện *">
          <input className={ui.field} value={form.ownerName} onChange={set('ownerName')} onFocus={press('ownerName')} />
        </Field>
        <Field label="Số điện thoại *" error={phoneHint ?? undefined}>
          <input className={`${ui.field} tabular-nums`} type="tel" inputMode="tel" value={form.phone} onChange={set('phone')} onFocus={press('phone')} onBlur={blur('phone')} />
        </Field>
        <Field label="Địa chỉ kinh doanh *">
          <input className={ui.field} value={form.address} onChange={set('address')} />
        </Field>
        <BrandImageField
          upload="inline"
          label="Ảnh CCCD mặt trước *"
          value={form.cccdFrontUrl}
          onChange={(url) => setForm((f) => ({ ...f, cccdFrontUrl: url }))}
          onBusyChange={onBusyChange}
          disabled={mut.isPending}
        />
        <BrandImageField
          upload="inline"
          label="Ảnh CCCD mặt sau *"
          value={form.cccdBackUrl}
          onChange={(url) => setForm((f) => ({ ...f, cccdBackUrl: url }))}
          onBusyChange={onBusyChange}
          disabled={mut.isPending}
        />
        <div role="status" aria-live="polite">
          {done && <p className="text-sm font-medium text-success-fg">Đã gửi hồ sơ đăng ký đại lý!</p>}
          {info && <p className="text-sm font-medium text-info-fg">{info}</p>}
        </div>
        {mut.isError && !alreadyApplied && (
          <p role="alert" className={ui.error}>
            {errText(mut.error)}
          </p>
        )}
        {/* Đang gửi giữ aria-busy/aria-disabled chứ không `disabled`: Chromium thả focus về body khi nút đang giữ focus bị vô hiệu. */}
        <button
          type="submit"
          disabled={!valid}
          aria-busy={mut.isPending || imagesBusy || undefined}
          aria-disabled={mut.isPending || imagesBusy || undefined}
          className={`${ui.btnPrimary} ${skin.dealerInkBtn} mt-2 w-full`}
        >
          {mut.isPending ? 'Đang gửi…' : imagesBusy ? IMAGES_UPLOADING : 'Gửi hồ sơ đăng ký'}
        </button>
      </form>
    </div>
  );
}
