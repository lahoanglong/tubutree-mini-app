'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createCoupon,
  createCouponBatch,
  getCouponBatchCodes,
  getCouponClaimUrlBase,
  listCouponBatches,
  setCouponBatchActive,
  type ClaimLinkOptions,
  type CouponBatchSummary,
} from '@/lib/admin-client';
import { downloadCsvFile, generateClaimCodesCsv } from '@/lib/export-csv';
import { formatVnd } from '@/lib/shop-client';
import { COUPON_END_PAST_MESSAGE, isCouponEndPast } from '@/lib/admin-reports';
import { formatDate } from '@/lib/format-date';
import { INSERT_QR_CHANNELS, INSERT_QR_CHANNEL_LABEL } from '@/lib/insert-qr';
import { useConfirm } from './confirm-dialog';
import { MarketplaceCardNotice } from './marketplace-card-notice';
import { VnDateInput } from './vn-date-input';
import { BTN_PRIMARY, BTN_XS_SECONDARY, FIELD_CLASS, Field, Notice, TOUCH_H, ToneBadge, chipClass, LoadError } from './ui';
import { actionErrorText } from '@/lib/admin-error-text';
import { VND_AMOUNT_ERROR, couponValueProblem, vndInvalid, vndNum, vndNumOpt } from '@/lib/vnd-amount';

const BATCH_MAX = 2000;
type CouponType = 'PERCENT' | 'AMOUNT' | 'FREESHIP';
type Mode = 'batch' | 'shared';

/** Hạn thẻ in khi để trống ngày: luật đã chốt 60 ngày, vì thẻ còn nằm trong kho và trong hộp trước khi tới tay khách. */
const CLAIM_CARD_DEFAULT_DAYS = 60;

/**
 * Ngày chọn trên ô ngày là ngày giờ VN: ghép mốc +07:00 để "đến hết 31/12" không hết hạn lúc 7h sáng, kể cả khi máy admin
 * đặt múi giờ khác.
 */
function localDayIso(dayKey: string, endOfDay: boolean, fallbackMs: number): string {
  if (!dayKey) return new Date(fallbackMs).toISOString();
  return new Date(`${dayKey}T${endOfDay ? '23:59:59' : '00:00:00'}+07:00`).toISOString();
}

export function offerLabel(c: { type: CouponType; value: number; minOrder?: number | null; maxDiscount?: number | null }): string {
  const head =
    c.type === 'FREESHIP'
      ? 'Miễn phí ship'
      : c.type === 'PERCENT'
        ? `Giảm ${c.value}%${c.maxDiscount ? `, tối đa ${formatVnd(c.maxDiscount)}` : ''}`
        : `Giảm ${formatVnd(c.value)}`;
  return c.minOrder ? `${head} · đơn từ ${formatVnd(c.minOrder)}` : head;
}

/** Gốc link thẻ khi Mini App chưa Live; khớp WEB_CLAIM_BASE của API (admin-coupon-batch.service.ts). */
const WEB_CLAIM_BASE = 'https://tubutree.com';

const LINK_TOKEN = /^[a-z0-9][a-z0-9_-]{0,39}$/;

/** Cùng khuôn với `claimUrl` ở API (admin-coupon-batch.service.ts): trang đích, nhãn nguồn, đợt thẻ, rồi mã. */
export function claimLink(base: string, code: string, link: ClaimLinkOptions = {}): string {
  const params = new URLSearchParams();
  if (link.src) params.set('src', link.src);
  if (link.card) params.set('card', link.card);
  params.set('claim', code);
  const root = base.trim().replace(/\/+$/, '');
  // Gốc web: màn tích điểm đơn sàn của web là /quet-ma (/points/scan chỉ có trong Mini App).
  return `${root}${link.page === 'scan' ? (root === WEB_CLAIM_BASE ? '/quet-ma' : '/points/scan') : '/'}?${params.toString()}`;
}

const SRC_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'Không ghi nguồn' },
  ...INSERT_QR_CHANNELS.map((value) => ({ value, label: INSERT_QR_CHANNEL_LABEL[value] })),
];

/** Lô tạo khi thẻ còn dùng cho gói hàng sàn có thể không ghi nguồn, nên chỉ lô ghi rõ nơi dùng được phép mới bỏ cảnh báo. */
const ALLOWED_SRC: readonly string[] = INSERT_QR_CHANNELS;

/**
 * Thẻ QR tặng mã cho đơn web, bán tại quầy, hội chợ (D2-03): tạo mã ẩn (chỉ vào ví khách quét thẻ), thường kèm "chỉ khách mới".
 * Lô mã riêng: mỗi thẻ một mã, xuất CSV (code, url) cho nhà in. Mã chung: một mã cho cả đợt, giới hạn tổng lượt nhận.
 * Mọi mức tiền do chủ dự án nhập; tạo xong mới có mã chạy.
 */
export function ClaimCampaignPanel({ onOpenConfig }: { onOpenConfig?: () => void } = {}) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [mode, setMode] = useState<Mode>('batch');
  const [f, setF] = useState({
    prefix: '',
    quantity: '',
    code: '',
    claimLimit: '',
    type: 'AMOUNT' as CouponType,
    value: '',
    minOrder: '',
    maxDiscount: '',
    startAt: '',
    endAt: '',
    newCustomerOnly: true,
    linkSrc: '',
    linkCard: '',
  });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [startPending, setStartPending] = useState(false);
  const [endPending, setEndPending] = useState(false);
  const datePending = startPending || endPending;
  const num = vndNumOpt;

  const configQ = useQuery({ queryKey: ['admin-coupon-claim-url-base'], queryFn: getCouponClaimUrlBase });
  const base = configQ.data?.claimUrlBase?.trim() ?? '';
  // Mini App chưa Live trên Zalo: link thẻ là link web, link zalo.me/s/<id> chưa mở được cho khách.
  const webMode = configQ.data?.miniappLive === false;
  const batchesQ = useQuery({ queryKey: ['admin-coupon-batches'], queryFn: listCouponBatches });

  const cardOk = f.linkCard === '' || LINK_TOKEN.test(f.linkCard);
  const link = (): ClaimLinkOptions => ({
    page: 'home',
    ...(f.linkSrc ? { src: f.linkSrc } : {}),
    ...(f.linkCard ? { card: f.linkCard } : {}),
  });

  const money = () => ({
    type: f.type,
    value: f.type === 'FREESHIP' ? 0 : vndNum(f.value),
    minOrder: num(f.minOrder),
    maxDiscount: f.type === 'PERCENT' ? num(f.maxDiscount) : undefined,
    startAt: localDayIso(f.startAt, false, Date.now()),
    endAt: localDayIso(f.endAt, true, Date.now() + CLAIM_CARD_DEFAULT_DAYS * 864e5),
    newCustomerOnly: f.newCustomerOnly,
  });

  const createBatch = useMutation({
    mutationFn: () => createCouponBatch({ prefix: f.prefix, quantity: Number(f.quantity), ...money(), link: link() }),
    onSuccess: (res) => {
      downloadCsvFile(generateClaimCodesCsv(res.codes), `the-hop-hang-${res.batch}.csv`);
      setMsg({ ok: true, text: `Đã tạo ${res.created} mã lô ${res.batch} và tải file CSV để in QR.` });
      void qc.invalidateQueries({ queryKey: ['admin-coupon-batches'] });
    },
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });

  const createShared = useMutation({
    mutationFn: () =>
      createCoupon({ code: f.code, ...money(), usageLimit: num(f.claimLimit), perUserLimit: 1, scope: 'CLAIM' }),
    onSuccess: () => {
      setMsg({
        ok: true,
        text: base ? `Đã tạo mã ${f.code}. Link in QR: ${claimLink(base, f.code, link())}` : `Đã tạo mã ${f.code}. Đặt link Mini App để có link in QR.`,
      });
      void qc.invalidateQueries({ queryKey: ['admin-coupons'] });
    },
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });

  const exportBatch = useMutation({
    mutationFn: (batch: string) => getCouponBatchCodes(batch),
    meta: { skipAdminInvalidate: true },
    onSuccess: (res) => {
      downloadCsvFile(generateClaimCodesCsv(res.codes), `the-hop-hang-${res.batch}.csv`);
      if (!res.link) setMsg({ ok: true, text: `Lô ${res.batch} tạo trước khi lưu link: file CSV dùng link mở trang chủ (/?claim=), không có nguồn và đợt thẻ.` });
    },
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });

  const toggleBatch = useMutation({
    mutationFn: (v: { batch: string; isActive: boolean }) => setCouponBatchActive(v.batch, v.isActive),
    onSuccess: (res, v) => {
      setMsg({ ok: true, text: v.isActive ? `Đã bật lại ${res.updated} mã lô ${res.batch}.` : `Đã tắt ${res.updated} mã lô ${res.batch}.` });
      void qc.invalidateQueries({ queryKey: ['admin-coupon-batches'] });
    },
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });

  const askToggle = async (b: CouponBatchSummary) => {
    setMsg(null);
    const turnOff = b.active > 0;
    const ok = await confirm(
      turnOff
        ? {
            title: `Tắt lô ${b.batch}`,
            message: 'Mọi thẻ của lô không nhận và không áp được nữa (đơn đã đặt bằng mã vẫn giữ nguyên). Dùng khi thẻ bị lộ. Bật lại được.',
            confirmLabel: 'Tắt lô',
            tone: 'danger',
          }
        : {
            title: `Bật lại lô ${b.batch}`,
            message:
              'Mọi mã của lô bật lại, kể cả mã đã tắt riêng ở danh sách "Mã đã tạo". Mã nào cần giữ tắt thì tìm theo mã và tắt lại sau khi bật lô.',
            confirmLabel: 'Bật lại lô',
          },
    );
    if (!ok) return;
    toggleBatch.mutate({ batch: b.batch, isActive: !turnOff });
  };

  const endAlreadyPast = isCouponEndPast(f.endAt);
  const quantity = Number(f.quantity);
  const valueProblem = couponValueProblem(f.type, f.value);
  const valueMissing = valueProblem.blocked || (f.type !== 'FREESHIP' && !(vndNum(f.value) > 0));
  const moneyBad = vndInvalid(f.minOrder) || (f.type === 'PERCENT' && vndInvalid(f.maxDiscount));
  const batchReady = /^[A-Z0-9]{2,16}$/.test(f.prefix) && Number.isInteger(quantity) && quantity >= 1 && quantity <= BATCH_MAX && !valueMissing && !moneyBad && cardOk && !datePending && !endAlreadyPast;
  const claimLimit = Number(f.claimLimit);
  const sharedReady = /^[A-Z0-9_-]{3,40}$/.test(f.code) && Number.isInteger(claimLimit) && claimLimit >= 1 && !valueMissing && !moneyBad && cardOk && !datePending && !endAlreadyPast;
  const field = `${FIELD_CLASS} ${TOUCH_H} w-full`;

  return (
    <section aria-label="Thẻ in tặng mã" className="space-y-3 rounded-card border border-stone-200 bg-stone-0 p-4" data-testid="claim-campaign-panel">
      <div>
        <h2 className="font-display text-sm font-semibold text-stone-900">Thẻ in tặng mã (mã ẩn)</h2>
        <p className="mt-0.5 text-xs text-stone-600">
          Mã chỉ vào ví khách quét QR trên thẻ (hoặc gõ mã ở giỏ). Không hiện cho khách khác. Chưa tạo đợt nào thì không có mã nào chạy.
        </p>
      </div>
      {webMode && (
        <Notice tone="warning" role="status">
          <span data-testid="claim-web-mode">Mini App chưa Live trên Zalo nên link in trên thẻ trỏ về web ({WEB_CLAIM_BASE.replace('https://', '')}). Khách quét bằng camera điện thoại sẽ mở trang web. Chỉ dùng link Mini App sau khi Zalo duyệt và bật cờ miniapp.live_enabled.</span>
        </Notice>
      )}
      {configQ.isSuccess && !base && !webMode && (
        <Notice tone="warning" role="status">
          Chưa đặt link Mini App. Điền ở mục Cấu hình (dạng https://zalo.me/s/&lt;mã app&gt;). Chưa điền thì link trong file CSV
          chưa đầy đủ, chưa in QR được.
          {onOpenConfig && (
            <button type="button" onClick={onOpenConfig} className={`${BTN_XS_SECONDARY} ml-2 align-middle`}>
              Mở Cấu hình
            </button>
          )}
        </Notice>
      )}

      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-stone-900">Các lô đã tạo</h3>
        {batchesQ.isLoading && <p className="text-sm text-stone-500">Đang tải các lô...</p>}
        {batchesQ.isError && <LoadError onRetry={() => void batchesQ.refetch()} retrying={batchesQ.isFetching}>Không tải được các lô mã.</LoadError>}
        {batchesQ.data?.length === 0 && <p className="text-sm text-stone-500">Chưa có lô nào.</p>}
        <ul className="space-y-2">
          {batchesQ.data?.map((b) => (
            <li key={b.batch} className="rounded-control border border-stone-200 p-3 text-sm" data-testid={`claim-batch-${b.batch}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono font-semibold text-stone-900">{b.batch}</span>
                <div className="flex flex-wrap gap-1">
                  {b.newCustomerOnly && <ToneBadge tone="info">Chỉ khách mới</ToneBadge>}
                  {b.active === 0 ? <ToneBadge tone="danger">Đã tắt</ToneBadge> : <ToneBadge tone="success">Đang bật</ToneBadge>}
                </div>
              </div>
              <p className="mt-1 text-stone-700">{offerLabel(b)}</p>
              <p className="mt-0.5 text-xs text-stone-500">
                {formatDate(b.startAt)} – {formatDate(b.endAt)} · {b.total} thẻ · Đã nhận {b.claimed} · Đã dùng {b.used}
              </p>
              <p className="mt-0.5 text-xs text-stone-500" data-testid="batch-link">
                {b.link ? `Link: ${b.link.page === 'scan' ? 'Tích điểm đơn sàn' : 'Trang chủ'}${b.link.src ? ` · nguồn ${b.link.src}` : ''}${b.link.card ? ` · đợt ${b.link.card}` : ''}` : 'Lô cũ: link mở trang chủ, không ghi nguồn và đợt thẻ.'}
              </p>
              <div data-card-print className="mt-2 flex flex-wrap gap-2">
                {!ALLOWED_SRC.includes(b.link?.src ?? '') && <MarketplaceCardNotice />}
                {b.mine ? (
                  <button type="button" className={BTN_XS_SECONDARY} disabled={exportBatch.isPending} onClick={() => exportBatch.mutate(b.batch)}>
                    Tải lại CSV
                  </button>
                ) : (
                  <span className="self-center text-xs text-stone-500">Lô do người khác tạo</span>
                )}
                <button type="button" className={BTN_XS_SECONDARY} disabled={toggleBatch.isPending} onClick={() => void askToggle(b)}>
                  {b.active > 0 ? 'Tắt lô' : 'Bật lại lô'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <h3 className="text-sm font-semibold text-stone-900">Tạo đợt mới</h3>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Kiểu đợt thẻ">
        <button type="button" aria-pressed={mode === 'batch'} className={chipClass(mode === 'batch')} onClick={() => setMode('batch')}>
          Lô mã riêng (mỗi thẻ một mã)
        </button>
        <button type="button" aria-pressed={mode === 'shared'} className={chipClass(mode === 'shared')} onClick={() => setMode('shared')}>
          Một mã chung cho cả đợt
        </button>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {mode === 'batch' ? (
          <>
            <Field label="Tiền tố lô" hint="2–16 chữ in hoa/số, vd HOICHO12. Mã in ra: HOICHO12-XXXXXXXX.">
              <input
                aria-label="Tiền tố lô"
                maxLength={16}
                value={f.prefix}
                onChange={(e) => setF({ ...f, prefix: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })}
                className={field}
              />
            </Field>
            <Field label="Số thẻ" hint={`1–${BATCH_MAX} mã mỗi lô, mỗi mã một khách nhận, dùng một lần.`}>
              <input type="number" aria-label="Số thẻ" value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} className={field} />
            </Field>
          </>
        ) : (
          <>
            <Field label="Mã chung" hint="In cùng một mã lên mọi thẻ của đợt, vd HOICHOTHANG12.">
              <input
                aria-label="Mã chung"
                maxLength={64}
                value={f.code}
                onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase().replace(/\s+/g, '') })}
                className={field}
              />
            </Field>
            <Field label="Tổng lượt nhận" hint="Bắt buộc, từ 1 trở lên: mã chung lộ ra ngoài thì hết lượt là dừng. Mỗi khách nhận và dùng một lần.">
              <input type="number" aria-label="Tổng lượt nhận" value={f.claimLimit} onChange={(e) => setF({ ...f, claimLimit: e.target.value })} className={field} />
            </Field>
          </>
        )}
        <Field label="Loại ưu đãi">
          <select aria-label="Loại ưu đãi" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as CouponType })} className={field}>
            <option value="AMOUNT">Giảm tiền</option>
            <option value="PERCENT">% giảm</option>
            <option value="FREESHIP">Freeship</option>
          </select>
        </Field>
        {f.type !== 'FREESHIP' && (
          <Field label={f.type === 'PERCENT' ? 'Mức giảm (%)' : 'Mức giảm (đ)'}>
            <input type="text" inputMode="numeric" aria-label="Mức giảm" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} className={field} />
          </Field>
        )}
        <Field label="Đơn tối thiểu (đ)" hint="Bỏ trống = không yêu cầu.">
          <input type="text" inputMode="numeric" aria-label="Đơn tối thiểu" value={f.minOrder} onChange={(e) => setF({ ...f, minOrder: e.target.value })} className={field} />
        </Field>
        {f.type === 'PERCENT' && (
          <Field label="Giảm tối đa (đ)" hint="Bắt buộc với mã từ 50%.">
            <input type="text" inputMode="numeric" aria-label="Giảm tối đa" value={f.maxDiscount} onChange={(e) => setF({ ...f, maxDiscount: e.target.value })} className={field} />
          </Field>
        )}
        <Field label="Bắt đầu từ ngày" hint="Bỏ trống = từ hôm nay.">
          <VnDateInput ariaLabel="Thẻ bắt đầu từ ngày" value={f.startAt} onChange={(v) => setF({ ...f, startAt: v })} onPendingChange={setStartPending} className={field} />
        </Field>
        <Field label="Hết hạn ngày" hint={`Bỏ trống = ${CLAIM_CARD_DEFAULT_DAYS} ngày. Nên tính cả thời gian thẻ nằm trong kho.`}>
          <VnDateInput ariaLabel="Thẻ hết hạn ngày" value={f.endAt} min={f.startAt || undefined} onChange={(v) => setF({ ...f, endAt: v })} onPendingChange={setEndPending} className={field} />
        </Field>
        <Field label="Thẻ dùng ở đâu" hint="Ghi vào báo cáo nguồn khách.">
          <select aria-label="Nguồn trên link" value={f.linkSrc} onChange={(e) => setF({ ...f, linkSrc: e.target.value })} className={field}>
            {SRC_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Đợt thẻ trên link" hint={cardOk ? 'Vd 2611. Bỏ trống = không ghi đợt.' : 'Chỉ chữ thường không dấu, số, gạch ngang hoặc gạch dưới, tối đa 40 ký tự.'}>
          <input
            aria-label="Đợt thẻ trên link"
            maxLength={40}
            value={f.linkCard}
            onChange={(e) => setF({ ...f, linkCard: e.target.value.toLowerCase().trim() })}
            className={field}
          />
        </Field>
      </div>
      <p className="break-all rounded-lg bg-stone-50 p-2 text-xs text-stone-600" data-testid="link-preview">
        Link mẫu trên thẻ: {claimLink(base || 'https://zalo.me/s/<appId>', mode === 'batch' ? `${f.prefix || 'MA'}-XXXXXXXX` : f.code || 'MACHUNG', link())}
      </p>
      <label className={`flex items-center gap-2 text-sm text-stone-800 ${TOUCH_H}`}>
        <input type="checkbox" checked={f.newCustomerOnly} onChange={(e) => setF({ ...f, newCustomerOnly: e.target.checked })} className="h-5 w-5" />
        Chỉ khách mới (chưa có đơn nào tại Tubu Tree, trừ đơn huỷ)
      </label>

      {endAlreadyPast && <p role="alert" className="text-xs text-danger-fg">{COUPON_END_PAST_MESSAGE}</p>}
      {valueProblem.message && <p role="alert" className="text-xs text-danger-fg">{valueProblem.message}</p>}
      {moneyBad && <p role="alert" className="text-xs text-danger-fg">{VND_AMOUNT_ERROR}</p>}
      <div data-card-print className="space-y-2">
        <MarketplaceCardNotice />
        {mode === 'batch' ? (
          <button type="button" className={`${BTN_PRIMARY} w-full`} disabled={!batchReady || createBatch.isPending} onClick={() => createBatch.mutate()}>
            {createBatch.isPending ? 'Đang tạo lô...' : 'Tạo lô và tải CSV'}
          </button>
        ) : (
          <button type="button" className={`${BTN_PRIMARY} w-full`} disabled={!sharedReady || createShared.isPending} onClick={() => createShared.mutate()}>
            {createShared.isPending ? 'Đang tạo mã...' : 'Tạo mã chung'}
          </button>
        )}
      </div>
      {msg && (
        <p role="status" className={`break-words text-sm ${msg.ok ? 'text-success-fg' : 'text-danger-fg'}`}>
          {msg.text}
        </p>
      )}

      {dialog}
    </section>
  );
}
