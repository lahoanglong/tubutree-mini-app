'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLockedMutation } from '@/components/game/use-locked-mutation';
import { reloadWhenStale } from '@/lib/stale-write-rejection';
import { createCoupon } from '@/lib/admin-client';
import { useToastedMessage, type AdminMsg } from '@/components/admin/admin-toast';
import { ClaimCampaignPanel } from '@/components/admin/claim-campaign-panel';
import { CouponList } from '@/components/admin/coupon-list';
import { CouponAbuseCard } from '@/components/admin/coupon-abuse-card';
import { VnDateInput } from '@/components/admin/vn-date-input';
import { BTN_PRIMARY, BTN_SECONDARY, FIELD_CLASS, Field, INPUT_CLASS, TOUCH_H } from '@/components/admin/ui';
import { COUPON_END_PAST_MESSAGE, isCouponEndPast } from '@/lib/admin-reports';
import { hasVisibleText } from '@/lib/admin-visible-text';
import { VND_AMOUNT_ERROR, couponValueProblem, vndInvalid, vndNum, vndNumOpt } from '@/lib/vnd-amount';
import { CreateDrawer, localDateIso } from './shared';

export function CouponsTab({ onOpenConfig }: { onOpenConfig?: () => void } = {}) {
  const qc = useQueryClient();
  // Việc hằng ngày (xem mã nào đang chạy, gia hạn, tắt) là màn chính; tạo mã mở ngăn bên, thẻ in là màn phụ.
  const [cards, setCards] = useState(false);
  const [creating, setCreating] = useState(false);
  const [msg, setMsg] = useState<AdminMsg | null>(null);
  const inline = useToastedMessage(msg);
  const refreshCoupons = () => qc.invalidateQueries({ queryKey: ['admin-coupons'] });

  if (cards) {
    return (
      <div className="space-y-3">
        <button type="button" onClick={() => setCards(false)} className={BTN_SECONDARY}>
          ← Mã đã tạo
        </button>
        <ClaimCampaignPanel onOpenConfig={onOpenConfig} />
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <CouponAbuseCard />
      {inline && <p role="status" className="text-sm text-success-fg">{inline.text}</p>}
      <CouponList
        actions={
          <>
            <button
              type="button"
              aria-label="Thẻ in tặng mã"
              onClick={() => {
                setMsg(null);
                setCards(true);
              }}
              className={BTN_SECONDARY}
            >
              Thẻ in<span className="hidden sm:inline">&nbsp;tặng mã</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMsg(null);
                setCreating(true);
              }}
              className={BTN_PRIMARY}
            >
              Tạo mã
            </button>
          </>
        }
      />
      {creating && (
        <CouponCreateDrawer
          refresh={refreshCoupons}
          onClose={() => setCreating(false)}
          onCreated={() => {
            setMsg({ ok: true, text: 'Đã tạo mã giảm giá!' });
            void refreshCoupons();
          }}
        />
      )}
    </div>
  );
}

const EMPTY_COUPON = {
  code: '',
  type: 'PERCENT',
  value: '10',
  startAt: '',
  endAt: '',
  scope: 'PUBLIC',
  minOrder: '',
  maxDiscount: '',
  usageLimit: '',
  perUserLimit: '1',
};

function CouponCreateDrawer({ refresh, onClose, onCreated }: { refresh: () => Promise<unknown>; onClose: () => void; onCreated: () => void }) {
  const [f, setF] = useState(EMPTY_COUPON);
  const num = (v: string) => (v.trim() === '' ? undefined : Number(v));
  const money = vndNumOpt;
  const valueProblem = couponValueProblem(f.type, f.value);
  const moneyBad = vndInvalid(f.minOrder) || vndInvalid(f.maxDiscount);
  const [startPending, setStartPending] = useState(false);
  const [endPending, setEndPending] = useState(false);
  const endBeforeStart = !!f.endAt && !!f.startAt && f.endAt < f.startAt;
  const endAlreadyPast = isCouponEndPast(f.endAt);
  // Lỗi nằm ở state riêng: `create.error` chỉ lật sau khi Promise của onError (tải lại danh sách) xong.
  const [error, setError] = useState<unknown>(null);
  const create = useLockedMutation({
    mutationFn: () =>
      createCoupon({
        code: f.code,
        type: f.type as 'PERCENT' | 'AMOUNT' | 'FREESHIP',
        value: f.type === 'FREESHIP' ? 0 : vndNum(f.value),
        // BE coi các trường này thiếu = KHÔNG GIỚI HẠN: một mã PERCENT 30 không trần giảm và
        // không giới hạn lượt dùng nghĩa là đơn 10 triệu được giảm 3 triệu, lặp lại bao nhiêu
        // lần cũng được. Form cũ không thu bốn trường này nên mọi voucher tạo từ web đều vậy.
        minOrder: money(f.minOrder),
        maxDiscount: money(f.maxDiscount),
        usageLimit: num(f.usageLimit),
        perUserLimit: num(f.perUserLimit),
        startAt: localDateIso(f.startAt, false, Date.now()),
        endAt: localDateIso(f.endAt, true, Date.now() + 30 * 864e5),
        scope: f.scope as 'PUBLIC',
      }),
    onMutate: () => setError(null),
    onSuccess: () => {
      onCreated();
      onClose();
    },
    // Mã trùng (409) hay mã không còn (404): chờ tải lại danh sách mã rồi mới nhả khoá. 400 là lỗi nhập của form (mã sai dạng, giá trị, hạn): lời lỗi đã ở cạnh nút, không tải lại.
    // Lỗi mạng/5xx/401/403: lệnh không tự tải lại (trên production MutationCache vẫn làm cũ khoá `admin-*`).
    onError: (e) => {
      setError(e);
      return reloadWhenStale(e, refresh, true);
    },
  });
  const field = `${INPUT_CLASS} ${TOUCH_H}`;
  return (
    <CreateDrawer
      title="Tạo mã giảm giá"
      dirty={startPending || endPending || JSON.stringify(f) !== JSON.stringify(EMPTY_COUPON)}
      canSubmit={hasVisibleText(f.code) && !moneyBad && !valueProblem.blocked && !startPending && !endPending && !endBeforeStart && !endAlreadyPast}
      // Mã trùng: khoá còn giữ tới khi danh sách tải lại, nhưng lời lỗi đã hiện thì phải cho đóng ngăn.
      pending={create.isPending && !error}
      pendingLabel="Đang tạo…"
      error={error}
      onSubmit={() => create.mutate()}
      onClose={onClose}
    >
      <div className="space-y-2" data-testid="coupon-create-form">
        <Field label="Mã giảm giá">
          <input
            placeholder="Mã (vd WELCOME30)"
            aria-label="Mã giảm giá"
            maxLength={64}
            value={f.code}
            // Khách luôn nhập mã dạng HOA không khoảng trắng (Mini App/web tự đổi): lưu đúng dạng đó.
            onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase().replace(/\s+/g, '') })}
            className={field}
          />
        </Field>
        <div className="flex items-end gap-2">
          <Field label="Loại mã giảm giá">
            <select aria-label="Loại mã giảm giá" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} className={`${FIELD_CLASS} ${TOUCH_H}`}>
              <option value="PERCENT">% giảm</option>
              <option value="AMOUNT">Giảm tiền</option>
              <option value="FREESHIP">Freeship</option>
            </select>
          </Field>
          <Field label="Giá trị">
            <input type="text" inputMode="numeric" placeholder="Giá trị" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} className={`${FIELD_CLASS} ${TOUCH_H} w-28`} />
          </Field>
        </div>
        <div className="flex gap-2">
          <div className="min-w-0 flex-1">
            <Field label="Đơn tối thiểu (đ)">
              <input type="text" inputMode="numeric" placeholder="Đơn tối thiểu (đ)" value={f.minOrder} onChange={(e) => setF({ ...f, minOrder: e.target.value })} className={field} />
            </Field>
          </div>
          <div className="min-w-0 flex-1">
            <Field label="Giảm tối đa (đ)">
              <input type="text" inputMode="numeric" placeholder="Giảm tối đa (đ)" value={f.maxDiscount} onChange={(e) => setF({ ...f, maxDiscount: e.target.value })} className={field} />
            </Field>
          </div>
        </div>
        {valueProblem.message && <p role="alert" className="text-xs text-danger-fg">{valueProblem.message}</p>}
        {moneyBad && <p role="alert" className="text-xs text-danger-fg">{VND_AMOUNT_ERROR}</p>}
        <div className="flex gap-2">
          <div className="min-w-0 flex-1">
            <Field label="Tổng lượt dùng">
              <input type="number" placeholder="Tổng lượt dùng" value={f.usageLimit} onChange={(e) => setF({ ...f, usageLimit: e.target.value })} className={field} />
            </Field>
          </div>
          <div className="min-w-0 flex-1">
            <Field label="Lượt / khách">
              <input type="number" placeholder="Lượt / khách" value={f.perUserLimit} onChange={(e) => setF({ ...f, perUserLimit: e.target.value })} className={field} />
            </Field>
          </div>
        </div>
        <p className="text-xs text-stone-500">
          Bỏ trống = không giới hạn. Mã % nên đặt &quot;Giảm tối đa&quot; để đơn lớn không bị giảm quá tay.
        </p>
        <div className="flex gap-2">
          <div className="min-w-0 flex-1">
            <Field label="Bắt đầu từ ngày">
              <VnDateInput ariaLabel="Mã giảm giá bắt đầu từ ngày" value={f.startAt} onChange={(v) => setF({ ...f, startAt: v })} onPendingChange={setStartPending} className={field} />
            </Field>
          </div>
          <div className="min-w-0 flex-1">
            <Field label="Hết hạn ngày">
              <VnDateInput ariaLabel="Mã giảm giá hết hạn ngày" value={f.endAt} min={f.startAt || undefined} rangeMessage={null} onChange={(v) => setF({ ...f, endAt: v })} onPendingChange={setEndPending} className={field} />
            </Field>
          </div>
        </div>
        {endBeforeStart && <p role="alert" className="text-xs text-danger-fg">Ngày hết hạn không được sớm hơn ngày bắt đầu. Hãy chọn lại ngày hết hạn hoặc ngày bắt đầu để tạo mã.</p>}
        {endAlreadyPast && <p role="alert" className="text-xs text-danger-fg">{COUPON_END_PAST_MESSAGE}</p>}
      </div>
    </CreateDrawer>
  );
}
