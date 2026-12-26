'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  cancelAdminMerchantPayout,
  createAdminMerchantPayout,
  getAdminMerchantStatement,
  getMerchantFulfilmentOverview,
  listAdminMerchantPayouts,
  markAdminMerchantPayoutPaid,
  updateAdminMerchantStoreTerms,
  type MerchantFulfilmentOverview,
  type MerchantPayout,
} from '@/lib/merchant-client';
import { formatVnd } from '@/lib/shop-client';
import { payoutStatus, payoutToTubu } from '@/lib/merchant-payout';
import { formatDate, formatDateTime } from '@/lib/format-date';
import { actionErrorText } from '@/lib/admin-error-text';
import { ApiError } from '@/lib/client-api';
import { errorStatus } from '@tubutree/app-core/api/error-status';
import { settleWithin } from '@/lib/settle-within';
import { reloadWhenStale } from '@/lib/stale-write-rejection';
import { ORDER_STATUS_LABELS } from '@/lib/export-csv';
import { BTN_XS_DANGER, BTN_XS_PRIMARY, BTN_XS_SECONDARY, DlRow, FIELD_XS, Notice, ScrollRegion, ToneBadge, chipClass, LoadError, ListSkeleton } from './ui';

/** Nút đang chạy báo bận bằng aria-disabled thay `disabled` DOM: Chromium thả focus về body khi nút đang giữ focus bị disabled. */
const BUSY_CLASS = 'aria-disabled:opacity-60';

/** Hàm của tab trả về Promise (làm mới, báo lỗi) để lệnh ghi giữ khoá của mình tới khi dữ liệu mới về. */
type Settled = Promise<void> | undefined;
import { ConsignmentExcludedList, SettlementTable, formatPct } from '@/components/settlement-table';
import { useNarrowScreen } from './side-drawer';
import { useConfirm } from './confirm-dialog';
import { mergeQueuePages, nextPageParam, setStorefrontPartner } from '@/lib/admin-client';
import { VND_AMOUNT_ERROR, vndInvalid, vndNum } from '@/lib/vnd-amount';
import { ROW_MENU_ITEM, ROW_MENU_ITEM_DANGER, RowMenu } from './row-menu';

const SLA_LABEL = { CONFIRM_OVERDUE: 'Quá hạn xác nhận', SHIP_OVERDUE: 'Quá hạn gửi hàng', DELIVER_OVERDUE: 'Quá hạn giao' } as const;

/**
 * Đơn quá hạn xác nhận vẫn ở CONFIRMED (Tubu đã nhận đơn, gian hàng chưa nhận): nhãn trạng thái chung "Đã xác nhận" đứng cạnh
 * "Quá hạn xác nhận" nghe như tự mâu thuẫn và không chỉ ra đơn đang kẹt ở gian hàng.
 */
export function overdueStatusText(d: { status: string; sla: { state: string | null } }): string {
  return d.sla.state === 'CONFIRM_OVERDUE' ? 'Chờ gian hàng xác nhận' : (ORDER_STATUS_LABELS[d.status] ?? d.status);
}
const signed = (n: number) => (n < 0 ? `−${formatVnd(-n)}` : formatVnd(n));

type OverviewStore = MerchantFulfilmentOverview['stores'][number];

/** "Sàn 15% (mặc định) · Giao hộ 2% + 3.400đ/đơn" — mức phí đang áp cho gian hàng. */
export function storeFeesText(s: OverviewStore, defaultPct: number): string {
  const commission = s.commissionPct == null ? `Sàn ${formatPct(defaultPct)} (mặc định)` : `Sàn ${formatPct(s.commissionPct)}`;
  const pct = s.consignmentFeePct ?? 0;
  const fixed = s.consignmentFeeFixed ?? 0;
  const ops = [pct > 0 ? formatPct(pct) : null, fixed > 0 ? `${formatVnd(fixed)}/đơn` : null].filter(Boolean);
  return `${commission} · Giao hộ ${ops.length ? ops.join(' + ') : 'không phí'}`;
}

/** Ô phần trăm (2,5) → phân số 4 chữ số (0,025); ô trống → null. */
export function pctInputToFraction(v: string): number | null {
  const t = v.trim().replace(',', '.');
  if (t === '') return null;
  return Math.round(Number(t) * 100) / 10_000;
}

/**
 * "Đơn đối tác & đối soát": admin theo dõi gian hàng tự giao (đơn đang xử lý, quá hạn SLA), lập phiếu đối soát từ bảng kê (cả
 * hàng Tubu giao hộ), đánh dấu đã chuyển (kèm mã giao dịch) hoặc huỷ phiếu chưa chuyển, sửa phí sàn/phí giao hộ của gian hàng
 * (docs/2026-10-14-merchant-fulfilment-design.md mục 7, 8). Phiếu mặc định chỉ hiện phiếu chờ chuyển/thu (việc admin phải làm,
 * khớp số trên "Việc cần xử lý"); chip "Tất cả" xem cả phiếu đã xong. `onOpenConsignmentConfirm` mở màn xác nhận hàng ký gửi.
 */
export function MerchantFulfilmentTab({ onOpenConsignmentConfirm, isAdmin = false, refreshes = 0 }: { onOpenConsignmentConfirm?: () => void; isAdmin?: boolean; /** Số lần bấm "Làm mới" ở đầu mục Đối tác: tăng thì bỏ lời lỗi cũ. */ refreshes?: number }) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const narrow = useNarrowScreen();
  const [slipFilter, setSlipFilter] = useState<'PENDING' | 'ALL'>('PENDING');
  const overviewQ = useQuery({ queryKey: ['admin-merchant-fulfilment'], queryFn: getMerchantFulfilmentOverview });
  const payoutsQ = useInfiniteQuery({
    queryKey: ['admin-merchant-payouts', slipFilter],
    queryFn: ({ pageParam }) => listAdminMerchantPayouts(pageParam, undefined, slipFilter === 'PENDING' ? 'PENDING' : undefined),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageParam(last.meta),
  });
  const slips = mergeQueuePages(payoutsQ.data?.pages, false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setError(null), [refreshes]);
  // Lệnh ghi giữ khoá tới khi tổng quan và danh sách phiếu làm mới về (tối đa 4 giây): nhả sớm thì hàng vừa lập/ghi sổ còn nút và bấm lại ra phiếu trùng hoặc lỗi "đã đổi".
  const reload = () =>
    Promise.all([qc.invalidateQueries({ queryKey: ['admin-merchant-fulfilment'] }), qc.invalidateQueries({ queryKey: ['admin-merchant-payouts'] })]);
  const refresh = (): Settled => {
    setError(null);
    void qc.invalidateQueries({ queryKey: ['admin-ops-inbox'] });
    return settleWithin(reload());
  };
  const showError = (e: unknown): undefined => {
    const text = actionErrorText(e);
    // Chữ của máy chủ không cho biết thao tác đã ghi hay chưa (5xx vẫn có thể mang lời tiếng Việt), nên khi lỗi không phải 4xx thì nhắc tải lại.
    const unsure = !(e instanceof ApiError) || e.status >= 500;
    setError(unsure ? `${text} Tải lại trang để xem trạng thái hiện tại.` : text);
    return undefined;
  };
  // Lập phiếu bị từ chối vì dữ liệu đang hiện đã cũ (400/404/409: tổng bảng kê vừa khác, không còn khoản nào) thì chờ tải lại rồi mới nhả khoá. Ghi sổ/huỷ phiếu chỉ 404/409 (phiếu đã đổi):
  // 400 của hai lệnh đó là lỗi nhập, PayoutRow tự xử lý. Lời lỗi ở state của tab nên không mất cùng hàng/phiếu bị gỡ.
  // Bật/tắt đối tác và lưu phí bị từ chối vì luật nghiệp vụ (còn việc dở, ngoài khoảng), không phải dữ liệu cũ: màn không chờ tải lại. Quy tắc 400/404/409 chỉ quyết định việc CHỜ tải lại
  // trước khi nhả khoá; trên production MutationCache vẫn làm cũ mọi khoá admin-* sau mỗi lệnh (kể cả lệnh lỗi), nên danh sách vẫn có thể tự tải lại.
  const onError = (e: unknown): Settled => {
    showError(e);
    return reloadWhenStale(e, reload);
  };
  // Ref vì `isPending` chỉ đúng sau lần vẽ kế: hai cú chạm sát nhau vẫn đều thấy nút rảnh.
  const creating = useRef(false);
  const createMut = useMutation({
    mutationFn: (s: { storefrontId: string; settleableAmount: number }) => createAdminMerchantPayout(s.storefrontId, s.settleableAmount),
    onSuccess: refresh,
    onError,
    onSettled: () => {
      creating.current = false;
    },
  });
  const onCreate = (s: OverviewStore) => {
    if (creating.current) return;
    creating.current = true;
    createMut.mutate(s);
  };
  const partnering = useRef(false);
  const partnerMut = useMutation({
    mutationFn: (v: { storefrontId: string; isPartner: boolean }) => setStorefrontPartner(v.storefrontId, v.isPartner),
    onSuccess: refresh,
    onError: showError,
    onSettled: () => {
      partnering.current = false;
    },
  });
  const onTogglePartner = async (s: OverviewStore) => {
    if (partnering.current) return;
    const next = !s.isPartner;
    const ok = await confirm({
      title: next ? 'Bật gian hàng đối tác' : 'Tắt gian hàng đối tác',
      message: next
        ? `Bật quyền đối tác cho "${s.title}"? Chủ gian hàng sẽ dùng được Cổng người bán (đăng sản phẩm, đơn tự giao, đối soát).`
        : `Tắt quyền đối tác của "${s.title}"? Hệ thống từ chối nếu gian hàng còn việc đối tác dở dang (đơn tự giao, khoản chờ đối soát, phiếu chưa chuyển, yêu cầu trả hàng, sản phẩm đang bán).`,
      confirmLabel: next ? 'Bật' : 'Tắt',
      cancelLabel: 'Đóng',
      tone: next ? 'default' : 'danger',
    });
    if (ok && !partnering.current) {
      partnering.current = true;
      partnerMut.mutate({ storefrontId: s.storefrontId, isPartner: next });
    }
  };
  const partnerToggle = isAdmin ? { onToggle: onTogglePartner, pending: partnerMut.isPending } : undefined;
  const [panel, setPanel] = useState<{ storefrontId: string; kind: 'lines' | 'fees' } | null>(null);
  const toggle = (storefrontId: string, kind: 'lines' | 'fees') =>
    setPanel((cur) => (cur?.storefrontId === storefrontId && cur.kind === kind ? null : { storefrontId, kind }));

  const o = overviewQ.data;
  const panelStore = panel ? o?.stores.find((s) => s.storefrontId === panel.storefrontId) : undefined;
  const defaultPct = o?.defaultCommissionPct ?? 0.15;
  return (
    <div className="space-y-4">
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      {overviewQ.isLoading && <ListSkeleton label="Đang tải tổng quan đơn đối tác" rows={3} className="h-16" />}
      {overviewQ.isError && <LoadError onRetry={() => void overviewQ.refetch()} retrying={overviewQ.isFetching}>Không tải được tổng quan đơn đối tác.</LoadError>}

      {o && o.stores.length > 0 && (
        <section className="space-y-2">
          <h3 className="sr-only">Gian hàng đối tác ({o.stores.length})</h3>
          {narrow ? (
            <ul aria-label="Gian hàng đối tác" className="space-y-2">
              {o.stores.map((s) => (
                <StoreCard
                  key={s.storefrontId}
                  store={s}
                  defaultPct={defaultPct}
                  creating={createMut.isPending}
                  open={panel?.storefrontId === s.storefrontId ? panel.kind : null}
                  onCreate={() => onCreate(s)}
                  onToggle={(kind) => toggle(s.storefrontId, kind)}
                  partner={partnerToggle}
                  canEditFees={isAdmin}
                />
              ))}
            </ul>
          ) : (
            <ScrollRegion label="Gian hàng đối tác" className="rounded-card border border-stone-200 bg-stone-0 shadow-card">
              <table className="w-full min-w-[760px] text-left text-xs">
                <thead className="bg-stone-50 text-stone-500">
                  <tr>
                    <th className="px-3 py-2 font-medium">Gian hàng</th>
                    <th className="px-3 py-2 text-right font-medium">Đang xử lý</th>
                    <th className="px-3 py-2 text-right font-medium">Quá hạn</th>
                    <th className="px-3 py-2 text-right font-medium">Chờ đối soát</th>
                    <th className="px-3 py-2 font-medium">Phí</th>
                    <th className="px-3 py-2 text-right font-medium">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {o.stores.map((s) => (
                    <StoreRow
                      key={s.storefrontId}
                      store={s}
                      defaultPct={defaultPct}
                      creating={createMut.isPending}
                      open={panel?.storefrontId === s.storefrontId ? panel.kind : null}
                      onCreate={() => onCreate(s)}
                      onToggle={(kind) => toggle(s.storefrontId, kind)}
                      partner={partnerToggle}
                      canEditFees={isAdmin}
                    />
                  ))}
                </tbody>
              </table>
            </ScrollRegion>
          )}
          {panel && panelStore && (
            <div className="space-y-2 rounded-card border border-stone-200 bg-stone-50 p-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-semibold text-stone-900">
                  {panel.kind === 'lines' ? `Khoản chờ lập phiếu · ${panelStore.title}` : `Phí của ${panelStore.title}`}
                </h4>
                <button type="button" aria-label="Đóng" onClick={() => setPanel(null)} className={`${BTN_XS_SECONDARY} inline-flex min-w-11 shrink-0 items-center justify-center sm:min-w-9`}>
                  <X aria-hidden="true" className="h-4 w-4" />
                </button>
              </div>
              {panel.kind === 'lines' ? (
                <StatementLines
                  storefrontId={panelStore.storefrontId}
                  title={panelStore.title}
                  onOpenConsignmentConfirm={isAdmin ? onOpenConsignmentConfirm : undefined}
                />
              ) : (
                <StoreTermsForm
                  key={panelStore.storefrontId}
                  store={panelStore}
                  defaultPct={defaultPct}
                  onSaved={() => {
                    setPanel(null);
                    return refresh();
                  }}
                  onError={showError}
                />
              )}
            </div>
          )}
          <p className="text-xs text-stone-500">
            Hạn: xác nhận {o.slaConfig.confirmHours} giờ · gửi {o.slaConfig.shipHours} giờ · giao {o.slaConfig.deliverDays} ngày
          </p>
        </section>
      )}

      {o && o.overdue.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-stone-900">Đơn quá hạn ({o.overdue.length})</h3>
          <ul className="space-y-2">
            {o.overdue.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-card border border-stone-200 bg-stone-0 px-3 py-2 text-xs">
                <span className="font-semibold text-stone-900">{d.code}</span>
                {d.sla.state && <ToneBadge tone="danger">{SLA_LABEL[d.sla.state]}</ToneBadge>}
                <span className="text-stone-600">{overdueStatusText(d)}</span>
                <span className="text-stone-600">
                  {d.fulfillerStorefront?.title}
                  {d.fulfillerStorefront?.owner?.phone ? ` · ${d.fulfillerStorefront.owner.phone}` : ''}
                </span>
                <span className="ml-auto text-stone-500">Đặt {formatDateTime(d.createdAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="mr-1 text-sm font-semibold text-stone-900">Phiếu đối soát</h3>
          <button type="button" aria-pressed={slipFilter === 'PENDING'} onClick={() => setSlipFilter('PENDING')} className={chipClass(slipFilter === 'PENDING')}>
            Chờ xử lý
          </button>
          <button type="button" aria-pressed={slipFilter === 'ALL'} onClick={() => setSlipFilter('ALL')} className={chipClass(slipFilter === 'ALL')}>
            Tất cả
          </button>
        </div>
        {payoutsQ.isError && <LoadError onRetry={() => void payoutsQ.refetch()} retrying={payoutsQ.isFetching}>Không tải được phiếu đối soát.</LoadError>}
        {payoutsQ.data && slips.items.length === 0 && (
          <p className="text-xs text-stone-500">
            {slipFilter === 'PENDING' ? 'Không có phiếu chờ xử lý.' : 'Chưa có phiếu nào.'}
          </p>
        )}
        <ul className="space-y-2">
          {slips.items.map((p) => (
            <PayoutRow key={p.id} payout={p} onDone={refresh} onError={onError} canConfirmToTubu={isAdmin} />
          ))}
        </ul>
        {slips.hasMore && (
          <div className="text-center">
            <p className="mb-2 text-xs text-stone-500">
              Đang hiện {slips.items.length}/{slips.total} phiếu
            </p>
            <button type="button" onClick={() => void payoutsQ.fetchNextPage()} disabled={payoutsQ.isFetchingNextPage} className={BTN_XS_SECONDARY}>
              {payoutsQ.isFetchingNextPage ? 'Đang tải…' : 'Tải thêm'}
            </button>
            {payoutsQ.isFetchNextPageError && <p className="mt-1 text-xs text-danger-fg">Không tải thêm được, thử lại.</p>}
          </div>
        )}
      </section>
      {dialog}
    </div>
  );
}

interface StoreRowProps {
  store: OverviewStore;
  defaultPct: number;
  creating: boolean;
  open: 'lines' | 'fees' | null;
  onCreate: () => void;
  onToggle: (kind: 'lines' | 'fees') => void;
  /** Chỉ ADMIN: nút bật/tắt cờ đối tác (chỉ gian hàng CTV, loại khác API từ chối). */
  partner?: { onToggle: (s: OverviewStore) => void; pending: boolean };
  /** Chỉ ADMIN: sửa phí sàn/phí giao hộ (PATCH terms). Kế toán đối soát được nhưng không đổi phí. */
  canEditFees?: boolean;
}

function StoreActions({ store: s, creating, open, onCreate, onToggle, partner, canEditFees }: StoreRowProps) {
  return (
    <>
      <button type="button" disabled={s.settleableLines === 0} aria-busy={creating || undefined} aria-disabled={creating || undefined} onClick={onCreate} className={`${BTN_XS_PRIMARY} ${BUSY_CLASS} whitespace-nowrap`}>
        Lập phiếu
      </button>
      <RowMenu label={`Việc khác với ${s.title}`} busy={partner?.pending}>
        <button type="button" disabled={s.settleableLines === 0} aria-expanded={open === 'lines'} onClick={() => onToggle('lines')} className={ROW_MENU_ITEM}>
          Xem khoản
        </button>
        {canEditFees && (s.isPartner || s.type === 'MERCHANT') && (
          <button type="button" aria-expanded={open === 'fees'} onClick={() => onToggle('fees')} className={ROW_MENU_ITEM}>
            Sửa phí
          </button>
        )}
        {partner && s.type === 'CTV' && (
          <button
            type="button"
            aria-busy={partner.pending || undefined}
            aria-disabled={partner.pending || undefined}
            onClick={() => partner.onToggle(s)}
            className={s.isPartner ? ROW_MENU_ITEM_DANGER : ROW_MENU_ITEM}
          >
            {s.isPartner ? 'Tắt đối tác' : 'Bật đối tác'}
          </button>
        )}
      </RowMenu>
    </>
  );
}

function SettleableText({ store: s }: { store: OverviewStore }) {
  const consignment = s.consignmentLines ?? 0;
  return (
    <>
      {s.settleableLines > 0 ? `${s.settleableLines} khoản · ${signed(s.settleableAmount)}` : '—'}
      {consignment > 0 && <div className="text-stone-500">trong đó {consignment} khoản Tubu giao hộ</div>}
    </>
  );
}

function StoreRow(props: StoreRowProps) {
  const { store: s, defaultPct } = props;
  return (
    <tr>
      <td className="px-3 py-2">
        <div className="font-medium text-stone-900">{s.title}</div>
        <div className="text-stone-500">{[s.owner?.fullName, s.owner?.phone].filter(Boolean).join(' · ')}</div>
      </td>
      <td className="px-3 py-2 text-right">{s.activeOrders}</td>
      <td className={`px-3 py-2 text-right ${s.overdueOrders > 0 ? 'font-semibold text-danger-fg' : ''}`}>{s.overdueOrders}</td>
      <td className="px-3 py-2 text-right">
        <SettleableText store={s} />
      </td>
      <td className="px-3 py-2 text-stone-600">{storeFeesText(s, defaultPct)}</td>
      <td className="px-3 py-2">
        <div className="flex justify-end gap-1">
          <StoreActions {...props} />
        </div>
      </td>
    </tr>
  );
}

/** Điện thoại: mỗi gian hàng một thẻ, nút "Lập phiếu đối soát" nằm ngay trong tầm nhìn thay vì ở cột cuối của bảng 760px. */
function StoreCard(props: StoreRowProps) {
  const { store: s, defaultPct } = props;
  return (
    <li className="rounded-card border border-stone-200 bg-stone-0 px-3 py-2 text-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="break-words text-sm font-medium text-stone-900">{s.title}</div>
          <div className="text-stone-500">{[s.owner?.fullName, s.owner?.phone].filter(Boolean).join(' · ')}</div>
        </div>
        <div className="flex shrink-0 gap-1">
          <StoreActions {...props} />
        </div>
      </div>
      <dl className="mt-1 space-y-0.5 text-stone-700">
        <div className="flex gap-4">
          <DlRow label="Đang xử lý">{s.activeOrders}</DlRow>
          <DlRow label="Quá hạn" className={s.overdueOrders > 0 ? 'font-semibold text-danger-fg' : ''}>
            {s.overdueOrders}
          </DlRow>
        </div>
        <DlRow label="Chờ đối soát">
          <SettleableText store={s} />
        </DlRow>
        <DlRow label="Phí">{storeFeesText(s, defaultPct)}</DlRow>
      </dl>
    </li>
  );
}

/** Bảng kê chờ lập phiếu của một gian hàng (đơn tự giao và từng món Tubu giao hộ) để admin xem trước khi lập phiếu. */
function StatementLines({
  storefrontId,
  title,
  onOpenConsignmentConfirm,
}: {
  storefrontId: string;
  title: string;
  onOpenConsignmentConfirm?: () => void;
}) {
  const q = useQuery({ queryKey: ['admin-merchant-statement', storefrontId], queryFn: () => getAdminMerchantStatement(storefrontId) });
  if (q.isLoading) return <ListSkeleton label="Đang tải bảng kê" rows={3} className="h-12" />;
  if (q.isError || !q.data) return <LoadError onRetry={() => void q.refetch()} retrying={q.isFetching}>Không tải được bảng kê.</LoadError>;
  return (
    <div className="space-y-3">
      {q.data.lines.length === 0 ? (
        <p className="text-stone-500">Không còn khoản nào chờ lập phiếu.</p>
      ) : (
        <SettlementTable
          lines={q.data.lines}
          label={`Khoản chờ lập phiếu của ${title}`}
          dateHeader="Ngày giao"
          dateOf={(l) => l.deliveredAt}
          viewer="admin"
        />
      )}
      <ConsignmentExcludedList data={q.data.consignmentExcluded} viewer="admin" storeTitle={title} onOpenConfirm={onOpenConsignmentConfirm} />
    </div>
  );
}

/** Admin đặt phí sàn riêng và phí "Tubu giao hộ" (% theo tiền khách trả cho món, cố định mỗi đơn) của gian hàng. */
function StoreTermsForm({
  store: s,
  defaultPct,
  onSaved,
  onError,
}: {
  store: OverviewStore;
  defaultPct: number;
  onSaved: () => Settled;
  onError: (e: unknown) => Settled;
}) {
  const asPct = (f: number | null | undefined) => (f == null ? '' : String(Math.round(f * 10_000) / 100));
  const [commission, setCommission] = useState(asPct(s.commissionPct));
  const [feePct, setFeePct] = useState(asPct(s.consignmentFeePct ?? 0));
  const [feeFixed, setFeeFixed] = useState(String(s.consignmentFeeFixed ?? 0));
  const saving = useRef(false);
  const mut = useMutation({
    mutationFn: () =>
      updateAdminMerchantStoreTerms(s.storefrontId, {
        commissionPct: pctInputToFraction(commission),
        consignmentFeePct: pctInputToFraction(feePct) ?? 0,
        consignmentFeeFixed: feeFixed.trim() === '' ? 0 : vndNum(feeFixed),
      }),
    onSuccess: onSaved,
    onError,
    onSettled: () => {
      saving.current = false;
    },
  });
  const id = (k: string) => `terms-${s.storefrontId}-${k}`;
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (saving.current) return;
        saving.current = true;
        mut.mutate();
      }}
    >
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor={id('commission')} className="block text-stone-700">Phí sàn riêng (%)</label>
          <input
            id={id('commission')}
            type="number"
            inputMode="decimal"
            min={0}
            max={50}
            step={0.01}
            value={commission}
            onChange={(e) => setCommission(e.target.value)}
            placeholder={`Mặc định ${formatPct(defaultPct)}`}
            className={`mt-1 block w-36 ${FIELD_XS}`}
          />
        </div>
        <div>
          <label htmlFor={id('fee-pct')} className="block text-stone-700">Phí Tubu giao hộ (%)</label>
          <input
            id={id('fee-pct')}
            type="number"
            inputMode="decimal"
            min={0}
            max={50}
            step={0.01}
            required
            value={feePct}
            onChange={(e) => setFeePct(e.target.value)}
            className={`mt-1 block w-28 ${FIELD_XS}`}
          />
        </div>
        <div>
          <label htmlFor={id('fee-fixed')} className="block text-stone-700">Phí Tubu giao hộ mỗi đơn (đ)</label>
          <input
            id={id('fee-fixed')}
            type="text"
            inputMode="numeric"
            required
            value={feeFixed}
            onChange={(e) => setFeeFixed(e.target.value)}
            className={`mt-1 block w-36 ${FIELD_XS}`}
          />
        </div>
        <button type="submit" disabled={vndInvalid(feeFixed)} aria-busy={mut.isPending || undefined} aria-disabled={mut.isPending || undefined} className={`${BTN_XS_PRIMARY} ${BUSY_CLASS}`}>
          Lưu phí
        </button>
      </div>
      {vndInvalid(feeFixed) && <p role="alert" className="text-xs text-danger-fg">{VND_AMOUNT_ERROR}</p>}
      <p className="text-stone-500">
        Để trống phí sàn: mức mặc định. Phí mỗi đơn chia cho các món giao hộ trong đơn. Mức mới chỉ áp cho đơn đặt từ lúc lưu. Đơn đã đặt giữ mức cũ, kể cả khi chưa vào phiếu.
      </p>
    </form>
  );
}

function PayoutRow({
  payout: p,
  onDone,
  onError,
  canConfirmToTubu,
}: {
  payout: MerchantPayout;
  onDone: () => Settled;
  onError: (e: unknown) => Settled;
  canConfirmToTubu: boolean;
}) {
  const [bankRef, setBankRef] = useState('');
  const [refMissing, setRefMissing] = useState(false);
  const refErrorId = useId();
  // Mã giao dịch và lý do huỷ là ô người dùng nhập: máy chủ chỉ trả 400 khi ô trống hoặc quá dài (phiếu đã đổi là 404/409). Lỗi nhập hiện ngay trong dòng này,
  // không tải lại danh sách (không sửa được lỗi nhập) và không lên đầu tab, xa dòng đang làm.
  const [rowError, setRowError] = useState<string | null>(null);
  const onRowError = (e: unknown): Settled => {
    if (errorStatus(e) !== 400) return onError(e);
    setRowError(actionErrorText(e));
    return undefined;
  };
  // Ghi sổ và Huỷ phiếu loại trừ nhau trên một phiếu và đều không rút lại được: ref vì `isPending` chỉ đúng sau lần vẽ kế.
  const acting = useRef(false);
  const releaseActing = () => {
    acting.current = false;
  };
  const clearRowError = () => setRowError(null);
  const paidMut = useMutation({ mutationFn: () => markAdminMerchantPayoutPaid(p.id, bankRef.trim()), onMutate: clearRowError, onSuccess: onDone, onError: onRowError, onSettled: releaseActing });
  const cancelMut = useMutation({ mutationFn: (reason: string) => cancelAdminMerchantPayout(p.id, reason), onMutate: clearRowError, onSuccess: onDone, onError: onRowError, onSettled: releaseActing });
  const { confirm, ask, dialog } = useConfirm();
  const busy = paidMut.isPending || cancelMut.isPending;
  const bank = p.bankInfo;
  const toTubu = payoutToTubu(p);
  const status = payoutStatus(p, 'admin');
  const cancelled = p.status === 'CANCELLED';
  const askCancel = async () => {
    if (acting.current) return;
    const reason = await ask({
      title: 'Huỷ phiếu đối soát?',
      message: `Phiếu ${signed(p.amount)} của ${p.storefront?.title ?? 'gian hàng'} (${p.lines.length} khoản) sẽ bị huỷ và các khoản quay lại bảng kê để lập phiếu mới. Gian hàng đã được báo có phiếu sẽ nhận thông báo huỷ kèm lý do bên dưới.`,
      confirmLabel: 'Huỷ phiếu',
      tone: 'danger',
      input: { label: 'Lý do huỷ (gian hàng sẽ đọc được)', placeholder: 'Vd: sai tài khoản nhận, lập nhầm kỳ', maxLength: 300, required: true },
    });
    if (reason && !acting.current) {
      acting.current = true;
      cancelMut.mutate(reason);
    }
  };
  // Ghi sổ đối soát là không rút lại được; Enter trong ô mã giao dịch cũng gửi form nên bước hỏi phải nằm ở đây, không ở nút.
  const askPaid = async () => {
    if (acting.current) return;
    const ref = bankRef.trim();
    // `required` của trình duyệt cho qua ô toàn dấu cách, còn API từ chối mã rỗng.
    if (!ref) {
      setRefMissing(true);
      return;
    }
    const store = p.storefront?.title ?? 'gian hàng';
    const amount = formatVnd(Math.abs(p.amount));
    const target = !toTubu
      ? bank?.accountNo
        ? `Tài khoản nhận: ${bank.bankName ?? ''} ${bank.accountNo} (${bank.accountName ?? ''})`
        : 'Gian hàng chưa khai tài khoản nhận đối soát.'
      : '';
    const ok = await confirm({
      title: toTubu ? 'Xác nhận đã thu của đối tác?' : 'Xác nhận đã chuyển cho đối tác?',
      message: [
        toTubu ? `Đối tác ${store} đã nộp ${amount} cho Tubu.` : `Tubu đã chuyển ${amount} cho đối tác ${store}.`,
        target,
        `Mã giao dịch: ${ref}`,
        'Phiếu sẽ chuyển sang đã xong và không sửa lại được.',
      ]
        .filter(Boolean)
        .join('\n'),
      confirmLabel: toTubu ? 'Đã thu' : 'Đã chuyển',
      tone: 'danger',
    });
    if (ok && !acting.current) {
      acting.current = true;
      paidMut.mutate();
    }
  };
  const cancelButton = (className: string) => (
    <button type="button" aria-busy={cancelMut.isPending || undefined} aria-disabled={busy || undefined} onClick={() => void askCancel()} className={className}>
      Huỷ phiếu
    </button>
  );
  return (
    <li className="space-y-1.5 rounded-card border border-stone-200 bg-stone-0 px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-semibold text-stone-900">{p.storefront?.title ?? p.storefrontId}</span>
        <span className={`font-semibold ${cancelled ? 'text-stone-500 line-through' : ''}`}>{signed(p.amount)}</span>
        <ToneBadge tone={status.tone}>{status.label}</ToneBadge>
        {p.status === 'PENDING' && toTubu && p.dueAt && new Date(p.dueAt).getTime() < Date.now() && <ToneBadge tone="danger">Quá hạn nộp</ToneBadge>}
        <span className="text-stone-500">
          {cancelled ? `${p.cancelledLineCount ?? p.lines.length} khoản lúc huỷ` : `${p.lines.length} khoản`} · lập {formatDate(p.createdAt)}
          {p.bankRef ? ` · mã GD ${p.bankRef}` : ''}
        </span>
      </div>
      {p.note && <p className="text-stone-600">Ghi chú lúc lập: {p.note}</p>}
      {cancelled && (
        <p className="rounded-control bg-stone-100 px-3 py-2 text-stone-700">
          Huỷ {p.cancelledAt ? formatDate(p.cancelledAt) : ''}
          {p.cancelledBy ? ` bởi ${p.cancelledBy}` : ''}: {p.cancelReason ?? 'không ghi lý do (phiếu huỷ trước khi có lý do)'}
        </p>
      )}
      {p.lines.length > 0 && (
        <details>
          <summary className="flex min-h-[44px] cursor-pointer items-center font-medium text-forest-700 sm:min-h-6">
            {cancelled ? `Xem ${p.lines.length} khoản lúc huỷ` : `Xem ${p.lines.length} khoản`}
          </summary>
          <div className="mt-2">
            <SettlementTable
              lines={p.lines}
              label={`Các khoản của phiếu ${p.storefront?.title ?? p.storefrontId} lập ${formatDate(p.createdAt)}`}
              dateHeader="Vào phiếu"
              dateOf={(l) => l.createdAt ?? l.deliveredAt}
              viewer="admin"
            />
          </div>
        </details>
      )}
      {p.status === 'PENDING' && (
        <>
          <p className="text-stone-600">
            {!toTubu
              ? bank?.accountNo
                ? `Chuyển vào ${bank.bankName ?? ''} ${bank.accountNo} (${bank.accountName ?? ''})`
                : 'Gian hàng chưa khai tài khoản nhận: nhắc khai trước khi chuyển.'
              : `Đối tác nộp ${formatVnd(-p.amount)} cho Tubu${p.transferMemo ? `, nội dung "${p.transferMemo}"` : ''}${p.dueAt ? `, hạn ${formatDate(p.dueAt)}` : ''}. ${canConfirmToTubu ? 'Đối chiếu sao kê trước.' : 'Chờ quản trị viên xác nhận đã thu.'}`}
          </p>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void askPaid();
            }}
          >
            {(!toTubu || canConfirmToTubu) && (
              <>
                <div>
                  <label className="text-stone-700">
                    {toTubu ? 'Mã giao dịch đối tác nộp' : 'Mã giao dịch ngân hàng'}
                    <input
                      value={bankRef}
                      onChange={(e) => {
                        setBankRef(e.target.value);
                        setRefMissing(false);
                      }}
                      required
                      maxLength={100}
                      aria-invalid={refMissing ? true : undefined}
                      aria-describedby={refMissing ? refErrorId : undefined}
                      className={`mt-1 block w-36 sm:w-48 ${FIELD_XS}`}
                    />
                  </label>
                  {refMissing && (
                    <p id={refErrorId} role="alert" className="mt-1 text-danger-fg">
                      Nhập mã giao dịch trước khi ghi sổ.
                    </p>
                  )}
                </div>
                <button type="submit" aria-busy={paidMut.isPending || undefined} aria-disabled={busy || undefined} className={`${BTN_XS_PRIMARY} ${BUSY_CLASS}`}>
                  {toTubu ? 'Đã thu' : 'Đã chuyển'}
                </button>
              </>
            )}
            {!toTubu || canConfirmToTubu ? (
              <RowMenu label={`Việc khác với phiếu ${p.storefront?.title ?? p.storefrontId}`} busy={cancelMut.isPending}>
                {cancelButton(ROW_MENU_ITEM_DANGER)}
              </RowMenu>
            ) : (
              cancelButton(`${BTN_XS_DANGER} ${BUSY_CLASS}`)
            )}
          </form>
        </>
      )}
      {rowError && (
        <p role="alert" className="text-danger-fg">
          {rowError}
        </p>
      )}
      {dialog}
    </li>
  );
}
