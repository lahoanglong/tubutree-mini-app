'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BOX_MAX_ITEMS,
  createSubscriptionBox,
  getSubscriptionBoxes,
  setSubscriptionBoxStatus,
  skipSubscriptionBoxCycle,
  type SubscriptionBoxDTO,
  type SubscriptionPaymentMethod,
} from '@tubutree/app-core/api/subscriptions';
import { AuthLoading, LoginRequired } from '@/components/login-required';
import { ConsultButton, useOrderingPaused } from '@/components/ordering-pause';
import { useAuth } from '@/lib/auth-context';
import { actionErrorText } from '@/lib/error-text';
import { coreHttp } from '@/lib/core-http';
import { formatVnd } from '@/lib/format-vnd';
import { ui } from '@/lib/guest-ui';
import { getAddresses, getCart, getWallet } from '@/lib/shop-client';
import { boxPickProblem, estimateBoxCycle, walletChargePreview } from '@/lib/subscription-box-preview';
import { addressText, formatVnDate, vnDateOf } from '@/lib/subscription-options';
import { usePublicConfig } from '@/lib/use-public-config';
import { joinVariationLine, variationLabel } from '@/lib/variation-label';

const INTERVALS = [4, 6, 8, 10] as const;
const PAY: { key: Extract<SubscriptionPaymentMethod, 'COD' | 'WALLET'>; label: string }[] = [
  { key: 'WALLET', label: 'Ví Tubu' },
  { key: 'COD', label: 'Khi nhận hàng (COD)' },
];

export const BOX_COPY = {
  title: 'Hộp định kỳ',
  intro: 'Gom 2 tới 8 món vào một hộp, giao cùng lúc theo chu kỳ bạn chọn.',
  closed: 'Hộp nhiều món chưa mở. Bạn vẫn đặt định kỳ được từng món.',
  closedCta: 'Xem món đặt định kỳ',
  login: 'Đăng nhập để tạo và xem hộp định kỳ của bạn.',
  mine: 'Hộp của bạn',
  none: 'Bạn chưa có hộp nào.',
  create: 'Tạo hộp mới',
  pickHint: 'Chọn món từ giỏ hàng của bạn. Thêm món vào giỏ trước, rồi quay lại đây.',
  cartEmpty: 'Giỏ hàng đang trống.',
  goShop: 'Xem sản phẩm',
  every: 'Giao mỗi',
  weeks: 'tuần',
  payBy: 'Trả bằng',
  address: 'Địa chỉ giao',
  firstDate: 'Giao kỳ đầu',
  firstNow: 'Giao ngay',
  estimate: 'Ước tính mỗi kỳ',
  estimateNote: 'Số thật do Tubu tính lúc giao, có thể khác nếu giá hoặc hạng thành viên đổi.',
  submit: 'Tạo hộp',
  creating: 'Đang tạo…',
  created: 'Đã tạo hộp. Kỳ đầu sẽ giao ngay.',
  createdLater: 'Đã tạo hộp. Kỳ đầu giao vào ngày bạn chọn.',
  pause: 'Tạm dừng',
  resume: 'Tiếp tục',
  skip: 'Bỏ kỳ này',
  cancel: 'Huỷ hộp',
  confirmCancel: 'Huỷ hộp này? Các món trong hộp ngừng giao định kỳ.',
  walletEnough: 'Kỳ tới trừ Ví',
  walletShort: 'Ví chưa đủ cho kỳ tới. Cần nạp thêm',
  walletShortTail: 'nếu không hộp sẽ tạm dừng.',
} as const;

function BoxCard({ box, walletBalance, onChanged }: { box: SubscriptionBoxDTO; walletBalance: number | undefined; onChanged: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const act = useMutation({
    mutationFn: (run: () => Promise<unknown>) => run(),
    onSuccess: () => {
      setError(null);
      onChanged();
    },
    onError: (e) => setError(actionErrorText(e)),
  });
  const paused = box.status === 'PAUSED';
  const wallet = box.paymentMethod === 'WALLET' && !paused && walletBalance !== undefined ? walletChargePreview(box.cycleGoods, box.estimatedShippingFee, walletBalance) : null;
  return (
    <li className={`${ui.card} p-4`} data-box={box.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-stone-900">
          {BOX_COPY.every} {box.intervalWeeks} {BOX_COPY.weeks}
        </p>
        <span className="text-xs text-stone-700">{paused ? 'Đang tạm dừng' : `Kỳ tới ${formatVnDate(vnDateOf(new Date(box.nextRunAt)))}`}</span>
      </div>
      <ul className="mt-2 space-y-1 text-sm text-stone-800">
        {box.items.map((it) => (
          <li key={it.subscriptionId} className="flex justify-between gap-2">
            <span className="min-w-0 break-words">
              {joinVariationLine(it.productName, variationLabel(it.variationName, 1, it.productName))} × {it.quantity}
            </span>
            <span className="shrink-0 tabular-nums">{formatVnd(it.unitPrice * it.quantity)}</span>
          </li>
        ))}
      </ul>
      {!paused && (
        <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-sm" data-box-cycle>
          <dt className="text-stone-700">Tiền hàng</dt>
          <dd className="text-right tabular-nums">{formatVnd(box.cycleSubtotal)}</dd>
          {box.cycleDiscount > 0 && (
            <>
              <dt className="text-stone-700">Giảm định kỳ</dt>
              <dd className="text-right tabular-nums">−{formatVnd(box.cycleDiscount)}</dd>
            </>
          )}
          <dt className="text-stone-700">Phí giao (ước tính)</dt>
          <dd className="text-right tabular-nums">{formatVnd(box.estimatedShippingFee)}</dd>
        </dl>
      )}
      {wallet && (
        <p role="status" className={`mt-2 text-sm ${wallet.enough ? 'text-stone-800' : 'text-danger-fg'}`} data-box-wallet>
          {wallet.enough ? `${BOX_COPY.walletEnough} ${formatVnd(wallet.charge)}, còn lại ${formatVnd(wallet.remaining)}.` : `${BOX_COPY.walletShort} ${formatVnd(wallet.shortfall)} ${BOX_COPY.walletShortTail}`}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={ui.btnSecondary} disabled={act.isPending} onClick={() => act.mutate(() => setSubscriptionBoxStatus(coreHttp, box.id, paused ? 'ACTIVE' : 'PAUSED'))}>
          {paused ? BOX_COPY.resume : BOX_COPY.pause}
        </button>
        {!paused && (
          <button type="button" className={ui.btnSecondary} disabled={act.isPending} onClick={() => act.mutate(() => skipSubscriptionBoxCycle(coreHttp, box.id, box.nextRunAt))}>
            {BOX_COPY.skip}
          </button>
        )}
        <button
          type="button"
          className={ui.btnSecondary}
          disabled={act.isPending}
          onClick={() => {
            if (window.confirm(BOX_COPY.confirmCancel)) act.mutate(() => setSubscriptionBoxStatus(coreHttp, box.id, 'CANCELLED'));
          }}
        >
          {BOX_COPY.cancel}
        </button>
      </div>
      {error && (
        <p role="alert" className={`mt-2 ${ui.error}`}>
          {error}
        </p>
      )}
    </li>
  );
}

function BoxForm({ discountPct, walletBalance, onCreated }: { discountPct: number; walletBalance: number | undefined; onCreated: () => void }) {
  const orderingPaused = useOrderingPaused();
  const cartQ = useQuery({ queryKey: ['cart', 'box-pick'], queryFn: getCart });
  const addrQ = useQuery({ queryKey: ['addresses'], queryFn: getAddresses });
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [interval, setIntervalWeeks] = useState<number>(4);
  const [pay, setPay] = useState<'WALLET' | 'COD'>('WALLET');
  const [addressId, setAddressId] = useState('');
  const [startDate, setStartDate] = useState('');
  const [done, setDone] = useState<'now' | 'later' | null>(null);
  const lines = cartQ.data?.items ?? [];
  const chosen = lines.filter((l) => picked[l.variationId]);
  const problem = boxPickProblem(chosen.length);
  const address = addressId || addrQ.data?.find((a) => a.isDefault)?.id || addrQ.data?.[0]?.id || '';
  const est = estimateBoxCycle(chosen, discountPct);
  const wallet = pay === 'WALLET' && walletBalance !== undefined && chosen.length > 0 ? walletChargePreview(est.goods, 0, walletBalance) : null;
  const create = useMutation({
    mutationFn: () =>
      createSubscriptionBox(coreHttp, {
        items: chosen.map((l) => ({ variationId: l.variationId, quantity: l.quantity })),
        intervalWeeks: interval,
        addressId: address,
        paymentMethod: pay,
        ...(startDate ? { startDate } : {}),
      }),
    onSuccess: () => {
      setDone(startDate ? 'later' : 'now');
      setPicked({});
      onCreated();
    },
  });

  return (
    <section className={`${ui.card} p-4`} aria-labelledby="box-create-title" data-box-form>
      <h2 id="box-create-title" className="text-sm font-bold text-stone-900">
        {BOX_COPY.create}
      </h2>
      <p className="mt-1 text-xs text-stone-700">{BOX_COPY.pickHint}</p>
      {lines.length === 0 && !cartQ.isLoading && (
        <p className="mt-3 text-sm text-stone-800">
          {BOX_COPY.cartEmpty}{' '}
          <Link href="/" className="font-semibold text-forest-700 underline">
            {BOX_COPY.goShop}
          </Link>
        </p>
      )}
      <ul className="mt-2 divide-y divide-stone-100">
        {lines.map((l) => {
          const checked = !!picked[l.variationId];
          const full = !checked && chosen.length >= BOX_MAX_ITEMS;
          return (
            <li key={l.variationId}>
              <label className={`flex min-h-11 items-center gap-3 py-2 text-sm ${full ? 'opacity-50' : ''}`}>
                <input type="checkbox" checked={checked} disabled={full} onChange={(e) => setPicked({ ...picked, [l.variationId]: e.target.checked })} className="h-5 w-5" />
                <span className="min-w-0 flex-1 break-words">
                  {joinVariationLine(l.productName, variationLabel(l.variationName, 1, l.productName))} × {l.quantity}
                </span>
                <span className="shrink-0 tabular-nums">{formatVnd(l.unitPrice * l.quantity)}</span>
              </label>
            </li>
          );
        })}
      </ul>
      {lines.length > 0 && problem && <p className="mt-1 text-xs text-stone-700">{problem}</p>}

      <fieldset className="mt-3">
        <legend className="text-sm font-semibold text-stone-900">{BOX_COPY.every}</legend>
        <div className="mt-1 flex flex-wrap gap-2" role="radiogroup" aria-label={BOX_COPY.every}>
          {INTERVALS.map((w) => (
            <button key={w} type="button" role="radio" aria-checked={interval === w} onClick={() => setIntervalWeeks(w)} className={`min-h-11 rounded-full border px-4 text-sm ${interval === w ? 'border-forest-600 bg-forest-50 font-semibold' : 'border-stone-300'}`}>
              {w} {BOX_COPY.weeks}
            </button>
          ))}
        </div>
      </fieldset>

      <label className="mt-3 block text-sm font-semibold text-stone-900">
        {BOX_COPY.address}
        <select value={address} onChange={(e) => setAddressId(e.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-stone-300 bg-white px-3 text-base font-normal">
          {(addrQ.data ?? []).map((a) => (
            <option key={a.id} value={a.id}>
              {a.recipient} · {addressText(a)}
            </option>
          ))}
        </select>
      </label>

      <fieldset className="mt-3">
        <legend className="text-sm font-semibold text-stone-900">{BOX_COPY.payBy}</legend>
        <div className="mt-1 flex flex-wrap gap-2" role="radiogroup" aria-label={BOX_COPY.payBy}>
          {PAY.map((p) => (
            <button key={p.key} type="button" role="radio" aria-checked={pay === p.key} onClick={() => setPay(p.key)} className={`min-h-11 rounded-full border px-4 text-sm ${pay === p.key ? 'border-forest-600 bg-forest-50 font-semibold' : 'border-stone-300'}`}>
              {p.label}
            </button>
          ))}
        </div>
      </fieldset>

      <label className="mt-3 block text-sm font-semibold text-stone-900">
        {BOX_COPY.firstDate}
        <input type="date" value={startDate} min={vnDateOf(new Date(Date.now() + 864e5))} onChange={(e) => setStartDate(e.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-stone-300 bg-white px-3 text-base font-normal" />
        <span className="mt-1 block text-xs font-normal text-stone-700">{startDate ? '' : BOX_COPY.firstNow}</span>
      </label>

      {chosen.length > 0 && (
        <div className="mt-3 rounded-xl bg-stone-50 p-3 text-sm" data-box-estimate>
          <p className="font-semibold text-stone-900">{BOX_COPY.estimate}</p>
          <p className="mt-1 tabular-nums">
            {formatVnd(est.subtotal)}
            {est.discount > 0 ? ` − ${formatVnd(est.discount)} giảm = ${formatVnd(est.goods)}` : ''}
          </p>
          {wallet && (
            <p className={`mt-1 ${wallet.enough ? '' : 'text-danger-fg'}`}>
              {wallet.enough ? `${BOX_COPY.walletEnough} khoảng ${formatVnd(wallet.charge)} (chưa gồm phí giao).` : `${BOX_COPY.walletShort} khoảng ${formatVnd(wallet.shortfall)} ${BOX_COPY.walletShortTail}`}
            </p>
          )}
          <p className="mt-1 text-xs text-stone-700">{BOX_COPY.estimateNote}</p>
        </div>
      )}

      {create.isError && (
        <p role="alert" className={`mt-2 ${ui.error}`}>
          {actionErrorText(create.error)}
        </p>
      )}
      {done && (
        <p role="status" className="mt-2 text-sm text-stone-800">
          {done === 'later' ? BOX_COPY.createdLater : BOX_COPY.created}
        </p>
      )}
      {orderingPaused ? <ConsultButton fullWidth className="mt-3" /> : (
      <button type="button" className={`${ui.btnPrimary} mt-3 w-full`} disabled={create.isPending || problem !== null || !address} onClick={() => { setDone(null); create.mutate(); }}>
        {create.isPending ? BOX_COPY.creating : BOX_COPY.submit}
      </button>
      )}
    </section>
  );
}

export default function BoxView() {
  const { status, initialized } = useAuth();
  const qc = useQueryClient();
  const cfg = usePublicConfig();
  const authed = status === 'authenticated';
  const enabled = cfg.subscriptionBoxEnabled === true;
  const boxesQ = useQuery({ queryKey: ['subscription-boxes'], queryFn: () => getSubscriptionBoxes(coreHttp), enabled: authed && enabled });
  const walletQ = useQuery({ queryKey: ['wallet'], queryFn: getWallet, enabled: authed && enabled });

  if (!initialized || status === 'loading') return <AuthLoading />;
  if (!cfg.isLoaded) return <AuthLoading />;
  if (!enabled) {
    return (
      <div className="py-16 text-center">
        <p className="text-stone-700">{BOX_COPY.closed}</p>
        <Link href="/san-pham?filter=subscription" className="tubu-hit-44 mt-2 inline-flex min-h-11 items-center font-semibold text-[color:var(--color-text-brand)] underline">
          {BOX_COPY.closedCta}
        </Link>
      </div>
    );
  }
  if (!authed) return <LoginRequired message={BOX_COPY.login} returnTo="/hop-dinh-ky" />;

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['subscription-boxes'] });
    void qc.invalidateQueries({ queryKey: ['wallet'] });
  };
  const boxes = boxesQ.data ?? [];
  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-xl font-semibold text-stone-900">{BOX_COPY.title}</h1>
        <p className="mt-1 text-sm text-stone-700">{BOX_COPY.intro}</p>
      </div>
      <section aria-labelledby="box-mine-title" className="space-y-2">
        <h2 id="box-mine-title" className="text-sm font-bold text-stone-900">
          {BOX_COPY.mine}
        </h2>
        {boxesQ.isSuccess && boxes.length === 0 && <p className="text-sm text-stone-700">{BOX_COPY.none}</p>}
        <ul className="space-y-2">
          {boxes.map((b) => (
            <BoxCard key={b.id} box={b} walletBalance={walletQ.data?.walletBalance} onChanged={refresh} />
          ))}
        </ul>
      </section>
      <BoxForm discountPct={cfg.subscribeDiscountPct} walletBalance={walletQ.data?.walletBalance} onCreated={refresh} />
    </div>
  );
}
