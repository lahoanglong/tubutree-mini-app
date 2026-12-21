'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { BANK_CHECK_NETWORK, BANK_NOT_RECEIVED, BANK_TX_FAILED, bankCopied, bankCopyFailed } from '@tubutree/app-core/client-copy';
import Link from 'next/link';
import { CheckCircle2, Check, Clock, Copy, Download, Loader2, TriangleAlert } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { getBankQr, formatVnd, type BankQrDTO, type OrderDTO } from '@/lib/shop-client';
import { CopyButton } from '@/components/copy-button';
import { ui } from '@/lib/guest-ui';
import { formatDateTime } from '@/lib/format-date';
import { BANK_DEADLINE_LEAD, BANK_DEADLINE_TAIL, BANK_QR_HINT, BANK_QR_LOAD_FAILED, BANK_QR_SAVED, BANK_QR_SAVE_FAILED } from '@tubutree/app-core/bank-payment-copy';
import type { SaveImageResult } from '@tubutree/app-core/bridge';
import { platformBridge } from '@/lib/platform-bridge';
import { StickyActionBar } from '@/components/sticky-action-bar';
import { mini } from '@/components/order-mobile/mobile-ui';
import { useRemaining } from '@/lib/use-remaining';
import { usePressLock } from '@/lib/use-press-lock';
import { copyText } from '@/lib/copy-text';
import { ApiError, NetworkError } from '@/lib/client-api';
import { isBusinessMessage, loadErrorText } from '@/lib/error-text';
import { SupportHotline } from '@/components/support-hotline';
import { takeTransferQrDelay } from '@tubutree/app-core/commerce/checkout-display';
import { trackWebEvent } from '@/lib/analytics';
import { CodSwitchAction } from '@/components/orders/cod-switch-action';

export type BankPanelState = 'loading' | 'error' | 'ready' | 'paid' | 'closed';

// Chỉ các mã cho biết đơn không còn chờ tiền: dò lại hay bấm Thử lại không ra kết quả khác. 401/403 là phiên hết hạn khi refresh
// chưa xong (đơn vẫn chờ, phiên khôi phục xong dò lại là ra), 408/429 tạm thời, mạng/5xx khách vẫn đang chờ tiền về: QR phải còn đó.
const FINAL_REJECTION_STATUSES = new Set([400, 404, 409, 410, 422]);
const isFinalRejection = (e: unknown) => e instanceof ApiError && FINAL_REJECTION_STATUSES.has(e.status);

// 401/403 ở nút Kiểm tra: phiên đã hết và refresh bị từ chối. Không phải lỗi mạng nên không được báo "kiểm tra kết nối";
// đơn vẫn chờ tiền, khách chỉ cần đăng nhập lại rồi bấm lại.
const SESSION_EXPIRED_MESSAGE = 'Phiên đăng nhập đã hết hạn. Bạn đăng nhập lại rồi bấm Kiểm tra nhé.';
const isSessionExpired = (e: unknown) => e instanceof ApiError && (e.status === 401 || e.status === 403);
// Mã SESSION_EXPIRED của máy chủ: luôn câu của màn này. Lý do khác bằng tiếng Việt (vd. "Tài khoản đã bị khoá.") đáng hiện hơn câu chung về phiên.
const sessionExpiredText = (e: ApiError) =>
  e.code !== 'SESSION_EXPIRED' && isBusinessMessage(e.message) ? e.message : SESSION_EXPIRED_MESSAGE;

/** Nút dò tay sau khi khách chuyển xong: nói rõ bấm là kiểm ngay, không phải chờ nhịp dò nền. */
export const CHECK_LABEL = 'Tôi đã chuyển khoản — Kiểm tra ngay';

const EXPIRED_MESSAGE = 'Đơn đã quá hạn chuyển khoản. Nếu bạn đã chuyển tiền, Tubu sẽ hoàn lại cho bạn.';
// 503 kèm lý do (vd. chưa cấu hình tài khoản nhận tiền): lý do ấy là thứ khách cần đọc, như Mini App; lỗi khác theo loadErrorText.
const errorMessage = (e: unknown) =>
  (e instanceof ApiError && e.status === 503 && isBusinessMessage(e.message)) || e instanceof NetworkError ? (e as Error).message : loadErrorText(e);

/**
 * A2-02 = A6-01 (docs/audit-2026-09): web cho chọn "Chuyển khoản ngân hàng" nhưng trước đây sau
 * khi đặt đơn KHÔNG BAO GIỜ hiện QR/STK/nội dung CK ở đâu — khách không có cách nào trả tiền.
 * Mirror apps/miniapp/src/pages/bank-payment.tsx: cùng contract GET /payments/bank-qr/:code, cùng
 * cách dò trạng thái (poll 4s + nút kiểm tra tay). Không render gì cho phương thức khác.
 *
 * Tách riêng khỏi page.tsx (không gộp vào component nội bộ của trang) vì Next.js App Router chỉ
 * cho phép page.tsx export đúng tập tên dành riêng (default, metadata, generateStaticParams...);
 * export thêm một component thường sẽ FAIL tsc (kiểm tra kiểu sinh ra trong .next/types/app cho
 * từng trang).
 */
export function BankTransferPanel({
  order,
  onPaid,
  paidFooter,
  showHeading = true,
  onState,
  orderHref,
  stickyCheck = false,
  loadingFallback,
  fetchQr,
  codSwitch,
}: {
  order: Pick<OrderDTO, 'code' | 'paymentMethod'>;
  onPaid?: () => void;
  /** Lối đi tiếp ở khung "Đã nhận thanh toán" (trang chuyển khoản cho nút tới đơn); trang chi tiết đơn không cần. */
  paidFooter?: ReactNode;
  /** Trang riêng của đơn đã có tiêu đề "Quét QR để chuyển khoản" ở đầu trang (như PageHeader của Mini App) nên tắt tiêu đề trong khung. */
  showHeading?: boolean;
  /** Trang chứa chỉ ghi "Quét QR" khi thật sự có QR để quét (như bank-payment.tsx của Mini App). */
  onState?: (state: BankPanelState) => void;
  /** Có thì khối lỗi và khối "không còn chờ chuyển khoản" dẫn về đơn (trang riêng của đơn); trang chi tiết đơn đã ở đó nên không truyền. */
  orderHref?: string;
  /** Trang riêng của đơn: ở điện thoại nút Kiểm tra dính đáy như StickyActionBar của Mini App; từ md vẫn nằm trong dòng chảy. */
  stickyCheck?: boolean;
  /** Khung chờ thay cho dòng "Đang tải…": trang riêng của đơn truyền khung cao gần bằng khung QR để lúc QR về nội dung bên dưới không nhảy. */
  loadingFallback?: ReactNode;
  /** Đơn đặt không đăng nhập: lấy QR bằng khoá theo dõi (GET /checkout/guest/orders/:code/bank-qr) thay cho phiên đăng nhập. */
  fetchQr?: (code: string) => Promise<BankQrDTO>;
  /**
   * Nút phụ đổi sang trả tiền khi nhận, hiện khi máy chủ báo `codSwitchable`: `run` là lời gọi đổi (khách đăng nhập hay khoá theo dõi), `onSettled`
   * cho trang chứa chuyển trang hay tải lại đơn. Không truyền: không có nút.
   */
  codSwitch?: { run: () => Promise<unknown>; onSettled: (result: 'switched' | 'stale') => void };
}) {
  const isBankTransfer = order.paymentMethod === 'BANK_TRANSFER';
  const copyToast = useCopyToast();
  const { data, isLoading, refetch, isFetching, error } = useQuery({
    queryKey: fetchQr ? ['bank-qr', order.code, 'guest'] : ['bank-qr', order.code],
    queryFn: () => (fetchQr ?? getBankQr)(order.code),
    enabled: isBankTransfer,
    // Thanh toán đã tải sẵn QR ngay khi có mã đơn: trang QR mở ra dùng luôn bản vừa về, không gọi lại lần hai. Chỉ áp lúc gắn panel;
    // quay lại tab và dò định kỳ vẫn như cũ.
    refetchOnMount: (q) => Date.now() - q.state.dataUpdatedAt > 3_000,
    // Pancake/ngân hàng đối soát chuyển khoản → webhook lật PAID; FE tự dò mỗi 4s tới khi thấy tiền về.
    refetchInterval: (q) => (q.state.data?.paymentStatus === 'PAID' || isFinalRejection(q.state.error) ? false : 4000),
  });
  const [checkResult, setCheckResult] = useState<'unpaid' | 'failed' | 'error' | null>(null);
  const [checkError, setCheckError] = useState(BANK_CHECK_NETWORK);
  const [qrSaved, setQrSaved] = useState<SaveImageResult | null>(null);
  const [savingQr, setSavingQr] = useState(false);
  // Ghi URL ảnh đã lỗi (không phải cờ chung) để khi đơn đổi mã QR (trả thêm tiền) ảnh mới được thử lại.
  const [failedQr, setFailedQr] = useState<string | null>(null);
  const qrFailed = failedQr !== null && failedQr === data?.qrImageUrl;
  // Ref: hai lần chạm liền nhau chưa kịp vẽ lại thì state `savingQr` còn cũ.
  const savingQrNow = useRef(false);

  // Trang chứa khung này (chi tiết đơn) cần tải lại trạng thái đơn khi tiền về, nếu không thì
  // khung báo "Đã nhận thanh toán" còn nhãn đơn vẫn là "Chờ thanh toán".
  const remaining = useRemaining(data?.paymentDeadline);
  const paid = data?.paymentStatus === 'PAID';
  useEffect(() => {
    if (paid) onPaid?.();
  }, [paid, onPaid]);

  const closedMessage = paid ? null : isFinalRejection(error) ? errorMessage(error) : remaining.expired ? EXPIRED_MESSAGE : null;
  const panelState: BankPanelState = isLoading ? 'loading' : paid ? 'paid' : closedMessage ? 'closed' : data ? 'ready' : 'error';
  useEffect(() => {
    if (isBankTransfer) onState?.(panelState);
  }, [isBankTransfer, panelState, onState]);

  // Cờ riêng cho lần khách bấm tay: `isFetching` còn bật theo nhịp dò nền 4s, gắn vào nút thì nút khoá/nhấp nháy đúng lúc khách chạm.
  // Nút Kiểm tra trong dòng chảy và nút dính đáy chung một khoá; khoá là ref nên hai cú chạm cùng khung hình chỉ dò một lần.
  const check = usePressLock(async () => {
    setCheckResult(null);
    try {
      const res = await refetch({ throwOnError: true });
      const status = res.data?.paymentStatus;
      setCheckResult(status === 'PAID' ? null : status === 'FAILED' || status === 'REFUNDED' ? 'failed' : 'unpaid');
    } catch (e) {
      setCheckError(isFinalRejection(e) ? errorMessage(e) : isSessionExpired(e) ? sessionExpiredText(e as ApiError) : BANK_CHECK_NETWORK);
      setCheckResult('error');
    }
  });
  const checking = check.busy;
  const retry = usePressLock(() => refetch());

  if (!isBankTransfer) return null;

  const checkResultText =
    checkResult === 'error'
      ? checkError
      : checkResult === 'failed'
        ? BANK_TX_FAILED
        : BANK_NOT_RECEIVED;

  const handleSaveQr = async (url: string, orderCode: string) => {
    if (savingQrNow.current) return;
    savingQrNow.current = true;
    setSavingQr(true);
    try {
      setQrSaved(await platformBridge.saveImage(url, `tubu-qr-${orderCode}.png`));
    } catch {
      // saveImage tự bắt lỗi của nó; đây là lúc nạp mô-đun lưu ảnh hỏng (mất chunk, mạng chập chờn).
      setQrSaved('failed');
    } finally {
      savingQrNow.current = false;
      setSavingQr(false);
    }
  };

  if (isLoading) {
    if (loadingFallback) return <>{loadingFallback}</>;
    return (
      <section className={`mt-4 p-6 text-center ${ui.card}`}>
        <p className="text-sm text-[color:var(--color-text-secondary)]">Đang tải thông tin chuyển khoản…</p>
      </section>
    );
  }

  // PAID xét trước lỗi: khung xác nhận tiền là điều khách đã thấy, một lần dò lại hỏng (mất mạng, đơn sau đó bị hủy nên
  // API từ chối QR) không được thay nó bằng báo lỗi. React Query giữ `data` cũ khi refetch lỗi.
  if (data?.paymentStatus === 'PAID') {
    return (
      <section role="status" className="mt-4 rounded-card border border-[color:var(--color-action-secondary-border)] bg-[var(--color-action-secondary-bg)] p-6 text-center">
        <CheckCircle2 className="mx-auto h-9 w-9 text-success-fg" aria-hidden="true" />
        <p className="mt-2 font-semibold text-[color:var(--color-action-secondary-fg)]">Đã nhận thanh toán!</p>
        <p className="text-sm text-[color:var(--color-action-secondary-fg)]">Đơn {data.orderCode} đã được xác nhận. Cảm ơn bạn.</p>
        {paidFooter}
      </section>
    );
  }

  if (closedMessage) {
    return (
      <section role="status" className="mt-4 px-6 py-10 text-center">
        <TriangleAlert className="mx-auto h-9 w-9 text-danger-fg" aria-hidden="true" />
        <p className="mt-3 text-base font-semibold text-[color:var(--color-text-primary)]">Đơn không còn chờ chuyển khoản</p>
        <p className="mt-1 text-sm text-[color:var(--color-text-secondary)]">{closedMessage}</p>
        {orderHref && (
          <Link href={orderHref} className={`${ui.btnPrimary} mt-6 w-full`}>
            Xem đơn hàng
          </Link>
        )}
      </section>
    );
  }

  // Một lần dò nền lỗi (mất mạng chớp nhoáng) không được thay khung QR đang hiện: React Query giữ `data` cũ,
  // khách vẫn quét/chuyển được. Chỉ báo lỗi cả khung khi chưa từng có dữ liệu.
  if (!data) {
    return (
      <section role="alert" className="mt-4 flex flex-col items-center gap-2.5 px-6 py-10 text-center">
        <span aria-hidden="true" className="grid h-14 w-14 place-items-center rounded-full bg-warning-bg">
          <TriangleAlert className="h-7 w-7 text-warning-fg" />
        </span>
        <p className="text-base font-semibold text-[color:var(--color-text-primary)]">Chưa tải được thông tin thanh toán</p>
        <p className="max-w-xs text-sm text-[color:var(--color-text-secondary)]">{errorMessage(error)}</p>
        {/* Nút đang giữ focus: bận thì aria-busy/aria-disabled, không `disabled` (Chromium thả focus về body). Khoá chạm đúp là ref trong usePressLock. */}
        <button
          type="button"
          aria-busy={isFetching || undefined}
          aria-disabled={isFetching || undefined}
          onClick={() => {
            if (!isFetching) retry.press();
          }}
          className={ui.btnSecondary}
        >
          Thử lại
        </button>
        {orderHref && (
          <Link href={orderHref} className={ui.btnSecondary}>
            Xem đơn hàng
          </Link>
        )}
        <SupportHotline />
      </section>
    );
  }

  return (
    <section className={`mt-4 p-4 ${ui.card} max-md:contents`}>
      {showHeading && (
        <>
          <h2 className={`text-center ${ui.sectionTitle}`}>Quét QR để chuyển khoản</h2>
          <p className="mt-1 text-center text-xs text-[color:var(--color-text-secondary)] md:hidden">{BANK_QR_HINT}</p>
        </>
      )}

      <div
        data-bank-card
        className="max-md:mx-2 max-md:mt-2 max-md:rounded-card max-md:bg-[var(--color-bg-surface)] max-md:p-3 max-md:text-center max-md:shadow-[var(--elevation-1)]"
      >
        <div className="mt-3 flex flex-col items-center gap-2 text-center max-md:mt-0 max-md:gap-0">
          {qrFailed ? (
            <p role="status" data-testid="bank-qr-failed" className="text-sm text-[var(--color-text-secondary)]">
              {BANK_QR_LOAD_FAILED}
            </p>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={data.qrImageUrl}
              alt="VietQR"
              width={240}
              height={240}
              onError={() => setFailedQr(data.qrImageUrl)}
              onLoad={() => {
                // Chỉ đơn vừa đặt ở trang thanh toán có mốc: mở lại từ chi tiết đơn không đếm.
                const msSinceOrder = takeTransferQrDelay(data.orderCode, Date.now());
                if (msSinceOrder !== null) trackWebEvent('transfer_qr_shown', { msSinceOrder });
              }}
              className="h-56 w-56 rounded-card border border-[color:var(--color-border-subtle)] bg-[var(--color-bg-surface)] object-contain max-md:h-60 max-md:w-60 max-md:max-w-[70%] max-md:rounded-none max-md:border-0"
            />
          )}
          <div className="flex items-center justify-center gap-1.5 max-md:mt-2 max-md:py-1.5">
            <p className="text-xl font-bold text-[color:var(--color-text-primary)] max-md:text-lg max-md:font-semibold max-md:text-success-fg">{formatVnd(data.amount)}</p>
            <span className="md:hidden">
              <CopyControls text={String(data.amount)} name="số tiền" iconOnly onCopied={copyToast.show} />
            </span>
          </div>
          {!!data.paidSoFar && data.paidSoFar > 0 && (
            <p data-testid="paid-so-far" className="text-xs text-warning-fg max-md:mt-1 max-md:text-sm">
              Đã nhận {formatVnd(data.paidSoFar)}, còn thiếu {formatVnd(data.amount)}. Mã QR đã trừ phần này.
            </p>
          )}
          {!qrFailed && (
            <button
              type="button"
              onClick={() => void handleSaveQr(data.qrImageUrl, data.orderCode)}
              aria-busy={savingQr || undefined}
              aria-disabled={savingQr || undefined}
              className={`${ui.btnSecondary} ${mini.secondary} gap-2 max-md:mt-2 max-md:w-full`}
            >
              <Download className="h-4 w-4 max-md:hidden" aria-hidden="true" />
              Lưu mã QR
            </button>
          )}
          {qrSaved && (
            <p role="status" data-testid="bank-qr-saved" className="text-xs text-[color:var(--color-text-primary)]">
              {qrSaved === 'saved'
                ? BANK_QR_SAVED
                : BANK_QR_SAVE_FAILED}
            </p>
          )}
        </div>

        <div className="mt-3 space-y-1 text-sm max-md:mt-2 max-md:space-y-0 max-md:text-left">
          <PanelRow label="Ngân hàng" value={data.bank.name} stacked />
          <div data-bank-row className={ROW}>
            <span className={LABEL}>Số tài khoản</span>
            <span className="flex flex-wrap items-center justify-end gap-2 font-mono font-semibold text-[color:var(--color-text-primary)] max-md:gap-1.5 max-md:font-ui">
              {data.bank.accountNo}
              <CopyControls text={data.bank.accountNo} name="số tài khoản" onCopied={copyToast.show} />
            </span>
          </div>
          <PanelRow label="Chủ tài khoản" value={data.bank.accountName} stacked />
          {/* Điện thoại: số tiền đã ở giữa thẻ kèm nút chép (như Mini App) nên bỏ dòng lặp. */}
          <div data-bank-row className={`${ROW} max-md:hidden`}>
            <span className={LABEL}>Số tiền</span>
            <span className="flex flex-wrap items-center justify-end gap-2 font-semibold text-[color:var(--color-text-primary)] max-md:gap-1.5">
              {formatVnd(data.amount)}
              <CopyControls text={String(data.amount)} name="số tiền" onCopied={copyToast.show} />
            </span>
          </div>
          <div data-bank-row className={ROW}>
            <span className={LABEL}>Nội dung CK</span>
            <span className="flex flex-wrap items-center justify-end gap-2 font-semibold text-[color:var(--color-action-secondary-fg)] max-md:gap-1.5 max-md:text-success-fg">
              {data.memo}
              <CopyControls text={data.memo} name="nội dung chuyển khoản" onCopied={copyToast.show} />
            </span>
          </div>
        </div>

        {/* Hướng dẫn trước khi chuyển, chưa phải lỗi: khối lưu ý cùng màu với khung hạn thay cho chữ đỏ nhỏ. */}
        <p data-testid="memo-note" className="mt-2 rounded-control bg-warning-bg p-3 text-left text-sm text-warning-fg">
          <TriangleAlert className="mr-1 inline h-4 w-4 align-text-bottom" aria-hidden="true" />
          Giữ nguyên nội dung <b>{data.memo}</b> để hệ thống tự xác nhận.
        </p>
      </div>
      {data.paymentDeadline && (
        <div className={DEADLINE_BOX}>
          <p role="note" className="mt-1 text-center text-xs font-medium text-warning-fg max-md:mt-0 max-md:text-left max-md:text-sm max-md:text-[color:var(--color-status-warning-fg)]">
            {BANK_DEADLINE_LEAD} <b>{formatDateTime(data.paymentDeadline)}</b> {BANK_DEADLINE_TAIL}
          </p>
          {/* Không phải vùng đọc tự động: đồng hồ đổi mỗi 15 giây, đọc lại liên tục sẽ làm phiền người dùng trình đọc màn hình. */}
          {remaining.text && (
            <p
              data-testid="payment-countdown"
              className="mt-1 text-center text-xs font-semibold text-warning-fg max-md:mt-1.5 max-md:text-left max-md:text-sm"
            >
              {`${remaining.text} để chuyển khoản`}
            </p>
          )}
        </div>
      )}

      {/* Dòng trạng thái dò nền: không phải vùng đọc-to (role=status) vì đổi chữ mỗi 4 giây. */}
      <div data-testid="bank-poll-status" className="mt-3 flex items-center justify-center gap-1.5 text-xs text-[color:var(--color-text-secondary)] max-md:mx-2 max-md:mt-3.5 max-md:text-sm max-md:text-[color:var(--color-text-tertiary)]">
        {isFetching ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        ) : (
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        <span>{isFetching ? 'Đang kiểm tra…' : 'Đang chờ thanh toán… tự cập nhật khi nhận được tiền'}</span>
      </div>

      <button
        type="button"
        onClick={check.press}
        aria-busy={checking || undefined}
        aria-disabled={checking || undefined}
        className={`${ui.btnPrimary} mt-4 w-full max-md:mx-2 max-md:mt-3 max-md:w-[calc(100%-16px)] ${stickyCheck ? 'max-md:hidden' : ''}`}
      >
        {checking ? 'Đang kiểm tra…' : CHECK_LABEL}
      </button>
      {checkResult && (
        <p
          role="status"
          data-testid="bank-check-result"
          className={`${checkResultClass(checkResult)} mt-2 text-center text-xs ${stickyCheck ? 'max-md:hidden' : ''}`}
        >
          {checkResultText}
        </p>
      )}
      {codSwitch && data.codSwitchable && (
        <CodSwitchAction total={data.amount} switchToCod={codSwitch.run} onSettled={codSwitch.onSettled} className="mt-3 px-2 md:px-0" />
      )}
      {stickyCheck && (
        <StickyActionBar label="Kiểm tra thanh toán">
          {/* Nút dính đáy: lời báo trong trang sẽ nằm dưới mép màn, nên hiện ngay trên nút (như snackbar trên đầu của Mini App). */}
          {checkResult && (
            <p role="status" data-testid="bank-check-result-sticky" className={`${checkResultClass(checkResult)} mb-2 text-center text-sm`}>
              {checkResultText}
            </p>
          )}
          <button type="button" onClick={check.press} aria-busy={checking || undefined} aria-disabled={checking || undefined} className={`${ui.btnPrimary} w-full`}>
            {checking ? 'Đang kiểm tra…' : CHECK_LABEL}
          </button>
        </StickyActionBar>
      )}
      {/* Chép xong: hộp nổi trên đầu màn như snackbar "Đã sao chép …" của Mini App (bank-payment.tsx), ở mọi khổ, gọi đúng tên dòng vừa chép. Vùng luôn có
          mặt, chỉ đổi phần con: vùng gắn cùng lúc với chữ thì trình đọc màn hình thường không đọc. */}
      <div role="status" data-testid="bank-copy-toast" className="pointer-events-none fixed inset-x-4 top-4 z-50 mx-auto flex max-w-sm justify-center">
        {copyToast.text && (
          <span
            key={copyToast.seq}
            data-surface="inverse"
            className="rounded-control bg-[var(--color-bg-inverse)] px-4 py-2.5 text-center text-sm font-semibold text-[color:var(--color-text-inverse)]"
          >
            <Check className="mr-1.5 inline h-4 w-4 align-text-bottom" aria-hidden="true" />
            {copyToast.text}
          </span>
        )}
      </div>
    </section>
  );
}

const COPY_TOAST_MS = 2000;

/**
 * Hộp nổi "Đã sao chép {tên}" của khung chuyển khoản: hiện 2 giây tính từ lần chép cuối. Mỗi lần chép gắn lại phần con (`seq` làm `key`) nên chép lại đúng
 * dòng vừa chép (cùng câu) trình đọc màn hình vẫn đọc lại.
 */
function useCopyToast(): { text: string | null; seq: number; show: (name: string) => void } {
  const [toast, setToast] = useState<{ text: string; seq: number } | null>(null);
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const show = useCallback((name: string) => {
    seq.current += 1;
    setToast({ text: bankCopied(name), seq: seq.current });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), COPY_TOAST_MS);
  }, []);
  return { text: toast?.text ?? null, seq: toast?.seq ?? 0, show };
}

const checkResultClass = (r: 'unpaid' | 'failed' | 'error') => (r === 'error' || r === 'failed' ? 'text-danger-fg' : 'text-[color:var(--color-text-primary)]');

// Dòng thông tin ngân hàng: từ md khoảng đệm trơn; ở điện thoại có đường kẻ phía trên như Row của bank-payment.tsx.
const ROW = 'flex items-center justify-between py-1 max-md:border-t max-md:border-[var(--color-border-subtle)] max-md:py-1.5';
const LABEL = 'text-[color:var(--color-text-secondary)] max-md:text-[color:var(--color-text-tertiary)]';
// Mini App: hạn chuyển khoản là hộp nền cảnh báo ngoài thẻ QR.
const DEADLINE_BOX = 'max-md:mx-2 max-md:mt-2 max-md:rounded-control max-md:bg-[var(--color-status-warning-bg)] max-md:p-3';

/**
 * Sao chép: nút chữ có viền từ md; ở điện thoại chỉ là icon không viền (IconButton sm của Mini App). Chép được thật thì báo `onCopied` (hộp nổi "Đã sao chép …"
 * của khung); chép không được thì lời báo chép tay hiện ngay dưới dòng ở mọi khổ.
 */
function CopyControls({ text, name, iconOnly = false, onCopied }: { text: string; name: string; iconOnly?: boolean; onCopied: (name: string) => void }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  // Khoá riêng từng dòng chép: hai cú chạm cùng nhịp vào một dòng chỉ ghi clipboard một lần, còn chạm sang dòng khác vẫn chạy.
  const copying = useRef(false);
  // Chép lại trong 2 giây vẫn giữ dấu "đã chép" đủ 2 giây tính từ lần cuối; rời trang thì huỷ hẹn giờ.
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (resetTimer.current) clearTimeout(resetTimer.current);
  }, []);
  const report = (ok: boolean) => {
    setFailed(!ok);
    setCopied(ok);
    if (resetTimer.current) clearTimeout(resetTimer.current);
    if (!ok) return;
    resetTimer.current = setTimeout(() => setCopied(false), 2000);
    onCopied(name);
  };
  const copy = async () => {
    if (copying.current) return;
    copying.current = true;
    try {
      // Chỉ báo "Đã sao chép" khi thật sự vào clipboard: báo sai thì khách dán số tài khoản cũ vào app ngân hàng.
      report(await copyText(text));
    } finally {
      copying.current = false;
    }
  };
  return (
    <>
      {!iconOnly && (
        <span className="max-md:hidden">
          <CopyButton text={text} label="Sao chép" onResult={report} />
        </span>
      )}
      {/* Điện thoại: chép xong nút đổi dấu tích trên nền xanh 2 giây, nhìn là biết đã vào clipboard, không thêm chữ làm xô dòng. */}
      <button
        type="button"
        onClick={() => void copy()}
        aria-label={`Sao chép ${name}`}
        data-copied={copied || undefined}
        className={`-my-1.5 -mr-2.5 inline-flex h-11 w-11 items-center justify-center rounded-full transition-colors md:hidden ${
          copied ? 'bg-success-bg text-success-fg' : 'text-[color:var(--color-text-primary)]'
        }`}
      >
        {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
      </button>
      {failed && (
        <span role="alert" className="basis-full text-xs text-danger-fg">
          {bankCopyFailed(name)}
        </span>
      )}
    </>
  );
}

function PanelRow({ label, value, stacked = false }: { label: string; value: string; stacked?: boolean }) {
  return (
    <div data-bank-row className={`${ROW}${stacked ? ' max-md:flex-col max-md:items-start' : ''}`}>
      <span className={LABEL}>{label}</span>
      <span className="font-medium text-[color:var(--color-text-primary)] max-md:font-semibold">{value}</span>
    </div>
  );
}
