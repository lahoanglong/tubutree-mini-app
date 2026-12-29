'use client';

import { useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Search } from 'lucide-react';
import type {
  AdminWasteRequestQuery,
  AdminWasteRequestRowDTO,
  WasteMethod,
  WasteRequestStatus,
  WasteMatchInput,
  WasteReceiveResultDTO,
  WasteUnmatchedCandidateDTO,
  WasteUnmatchedDTO,
  WasteUnmatchedResolveRequest,
  WasteUnmatchedSuggestion,
  WasteUnmatchedStatus,
} from '@tubutree/shared-types';
import { WASTE_ONE_TAP_OVER_CAP_TEXT } from '@tubutree/shared-types';
import {
  createWasteUnmatched,
  listWasteRequests,
  listWasteUnmatched,
  lookupWasteRequests,
  receiveWasteRequest,
  rejectWasteRequest,
  resolveWasteUnmatched,
} from '@/lib/admin-client';
import { formatCount } from '@/lib/checkout-points';
import { formatDateTime } from '@/lib/format-date';
import {
  WASTE_CLOSE_REASON_LABELS,
  WASTE_METHOD_LABELS,
  WASTE_REQUEST_STATUS_LABELS,
  WASTE_UNMATCHED_REASON_LABELS,
} from '@/lib/waste-labels';
import { BTN_PRIMARY, BTN_SECONDARY, BTN_XS_PRIMARY, BTN_XS_SECONDARY, FIELD_CLASS, INPUT_CLASS, ListSkeleton, Notice, ScrollRegion, ToneBadge, TOUCH_H, LoadError } from './ui';
import { useOpsInbox } from './use-ops-inbox';
import { useConfirm } from './confirm-dialog';
import type { WasteSeed } from './waste-tab';
import { WasteRequestDetail } from './waste-request-detail';
import { actionErrorText } from '@/lib/admin-error-text';
import { canQuickCount, canQuickReceive, quickCountOverCap, useWasteQuickActions } from './waste-quick-actions';
import type { WasteBulkAction } from '@/lib/admin-waste-bulk-client';
import { useWasteBulkSelection, WasteBulkBar, wasteBulkSelectable, WasteSelectBox, type WasteBulkSelection } from './waste-bulk-bar';

export type WasteQueuePreset = 'toCount' | 'inTransit' | 'customerBlocked' | 'orderNotDelivered' | 'transitOverdue' | 'orderMismatch';

type QueueOption = {
  key: WasteQueuePreset | 'unmatched';
  label: string;
  query: AdminWasteRequestQuery;
  adminOnly: boolean;
  /** Khoá hộp việc đếm đúng hàng đợi này bằng cùng điều kiện ở máy chủ. */
  inbox?: string;
  /** Cách giao mà hàng đợi có thể có dòng (theo điều kiện ở máy chủ); bỏ trống là mọi cách. */
  methods?: readonly WasteMethod[];
};

/** Mang tới điểm nhận thì điểm nhận chốt luôn, không qua bước gửi hay kho nhận. */
const VIA_WAREHOUSE: readonly WasteMethod[] = ['MAIL_IN', 'PICKUP', 'HOME_PICKUP'];

const QUEUE_OPTIONS: readonly QueueOption[] = [
  { key: 'toCount', label: 'Kho cần đếm', query: { filter: 'TO_COUNT' }, adminOnly: false, inbox: 'wasteToCount', methods: VIA_WAREHOUSE },
  { key: 'unmatched', label: 'Hàng không rõ chủ', query: {}, adminOnly: false, inbox: 'wasteUnmatched' },
  { key: 'inTransit', label: 'Đang gửi về kho', query: { status: 'IN_TRANSIT' }, adminOnly: false, methods: VIA_WAREHOUSE },
  { key: 'customerBlocked', label: 'Chờ vì khách bị khoá', query: { filter: 'CUSTOMER_BLOCKED' }, adminOnly: false, inbox: 'wasteBlockedPending' },
  { key: 'orderNotDelivered', label: 'Chờ vì đơn chưa giao', query: { filter: 'ORDER_NOT_DELIVERED' }, adminOnly: false, methods: ['PICKUP'] },
  { key: 'transitOverdue', label: 'Gửi kho quá hạn xem lại', query: { filter: 'TRANSIT_OVERDUE' }, adminOnly: true, inbox: 'wasteTransitOverdue', methods: ['MAIL_IN', 'HOME_PICKUP'] },
  { key: 'orderMismatch', label: 'Mâu thuẫn với đơn', query: { filter: 'ORDER_MISMATCH' }, adminOnly: true, inbox: 'wasteOrderMismatch', methods: ['PICKUP'] },
];

const WAITING_LABELS = { CUSTOMER_BLOCKED: 'Chờ: khách bị khoá', ORDER_NOT_DELIVERED: 'Chờ: đơn chưa giao' } as const;
const METHOD_KEYS = Object.keys(WASTE_METHOD_LABELS) as WasteMethod[];

/** AWAITING = bộ lọc AWAITING_RECEIPT của máy chủ (Đang mở hoặc Đang gửi). */
type StatusPick = '' | 'AWAITING' | WasteRequestStatus;
const STATUS_OPTIONS: readonly { value: StatusPick; label: string }[] = [
  { value: '', label: 'Mọi trạng thái' },
  { value: 'AWAITING', label: 'Chờ tiếp nhận' },
  ...(['RECEIVED', 'COMPLETED', 'REJECTED', 'CANCELLED', 'EXPIRED', 'REVERSED'] as const).map((s) => ({ value: s, label: WASTE_REQUEST_STATUS_LABELS[s] })),
];

/** Giá trị của ô "Trạng thái": một hàng đợi, một trạng thái, hoặc yêu cầu của khách mở từ ngăn người dùng. */
type ListPick = QueueOption['key'] | StatusPick | 'customer';

const methodsFor = (pick: ListPick) => (pick === 'RECEIVED' ? VIA_WAREHOUSE : QUEUE_OPTIONS.find((o) => o.key === pick)?.methods);

const TH = 'px-2 py-2 text-left text-xs font-medium text-stone-600';
// Dưới `lg` mỗi yêu cầu là một thẻ (bảng 960px giấu cột Thao tác ngoài màn hình): ô bảng thành khối trong thẻ, ô trống thì ẩn.
const TD = 'min-w-0 break-words text-sm text-stone-800 empty:hidden lg:table-cell lg:px-2 lg:py-2 lg:align-top lg:empty:table-cell';
const HALF = 'order-3 basis-[calc(50%-0.25rem)]';
const NO_REQUESTS_TEXT = 'Khách này chưa có yêu cầu đổi rác nào.';
const WEIGHT_ERROR ='Cân nặng là số nguyên từ 1 tới 100000 gram';

const initialPick = (isAdmin: boolean, seed?: WasteSeed | null): ListPick => {
  if (seed?.section !== 'requests') return 'toCount';
  const found = QUEUE_OPTIONS.find((p) => p.key === seed.preset);
  return found && (isAdmin || !found.adminOnly) ? found.key : 'toCount';
};

const canReceive = (r: AdminWasteRequestRowDTO) =>
  (r.method === 'MAIL_IN' || (r.method === 'PICKUP' && r.orderCode !== null)) && r.status !== 'CANCELLED';

const errText = (e: unknown) => (actionErrorText(e));

const baseQuery = (pick: ListPick, queue: QueueOption | undefined, customerId: string | null): AdminWasteRequestQuery => {
  if (queue) return queue.query;
  if (pick === 'customer') return customerId ? { userId: customerId } : {};
  if (pick === 'AWAITING') return { filter: 'AWAITING_RECEIPT' };
  return pick === '' ? {} : { status: pick as WasteRequestStatus };
};

export function WasteRequestsSection({
  isAdmin,
  seed,
  initialUserId,
  inboxEnabled = false,
}: {
  isAdmin: boolean;
  seed?: WasteSeed | null;
  initialUserId?: string | null;
  inboxEnabled?: boolean;
}) {
  const customerId = isAdmin && initialUserId ? initialUserId : null;
  const [pick, setPick] = useState<ListPick>(() => (customerId ? 'customer' : initialPick(isAdmin, seed)));
  const [method, setMethod] = useState<WasteMethod | ''>('');
  const [code, setCode] = useState('');
  // Điện thoại: ô tra mã mở bằng nút kính lúp để yêu cầu đầu tiên lên cao; từ `md` ô luôn hiện.
  const [lookupOpen, setLookupOpen] = useState(false);
  const lookupInput = useRef<HTMLInputElement>(null);
  const lookupFormId = useId();
  const [receiving, setReceiving] = useState<AdminWasteRequestRowDTO | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const queues = QUEUE_OPTIONS.filter((p) => isAdmin || !p.adminOnly);
  const chosenQueue = queues.find((p) => p.key === pick);
  const view = pick === 'unmatched' ? 'unmatched' : 'queue';
  const base = baseQuery(pick, chosenQueue, customerId);
  const query: AdminWasteRequestQuery = method ? { ...base, method } : base;

  // Hộp việc đếm toàn hệ thống, nên đang lọc cách giao thì ẩn số để không lệch với danh sách.
  const inbox = useOpsInbox({ enabled: inboxEnabled }).data?.items;
  const queueLabel = (o: QueueOption) => {
    const n = method ? 0 : (inbox?.find((i) => i.key === o.inbox)?.count ?? 0);
    return n > 0 ? `${o.label} (${formatCount(n)})` : o.label;
  };

  const queue = useInfiniteQuery({
    queryKey: ['admin-waste-requests', query],
    queryFn: ({ pageParam }) => listWasteRequests(pageParam ? { ...query, cursor: pageParam } : query),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: view === 'queue',
  });
  const lookup = useMutation({ mutationFn: (c: string) => lookupWasteRequests(c), meta: { skipAdminInvalidate: true } });
  // Kết quả tra mã là một lần gọi, không nằm trong cache: nút một chạm xong thì vá dòng tại chỗ. Không tra lại, vì mã đơn/vận đơn chỉ
  // khớp yêu cầu chưa xong: tra lại sau khi cộng điểm sẽ ra 404 và ghi một LOOKUP_MISS dưới tên nhân viên.
  const [lookupPatch, setLookupPatch] = useState<Record<string, Partial<AdminWasteRequestRowDTO>>>({});
  const quick = useWasteQuickActions(setOpenId, (id, patch) => setLookupPatch((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } })));

  const queueRows = (queue.data?.pages ?? []).flatMap((p) => p.rows);
  const selection = useWasteBulkSelection(view === 'queue' ? JSON.stringify(query) : 'unmatched');
  // Đóng thất lạc hàng loạt chỉ ở hàng "Gửi kho quá hạn xem lại" và chỉ admin; máy chủ xét lại cả hai.
  const bulkActions: readonly WasteBulkAction[] =
    isAdmin && pick === 'transitOverdue' ? ['MARK_RECEIVED', 'CLOSE_LOST'] : ['MARK_RECEIVED'];
  const bulkPageRows = queueRows.filter(wasteBulkSelectable).map((r) => ({ id: r.id, code: r.code }));
  const lookupRows = (lookup.data ?? []).map((r) => (lookupPatch[r.id] ? { ...r, ...lookupPatch[r.id] } : r));

  // Hai ô lọc chồng nhau. Cặp không bao giờ có dòng (vd Kho cần đếm + Mang tới điểm nhận) thì ô vừa chọn thắng, ô kia về "Mọi…":
  // danh sách rỗng ở đây sẽ bị đọc nhầm thành hết việc.
  const choosePick = (next: ListPick) => {
    setPick(next);
    const allowed = methodsFor(next);
    if (next === 'unmatched' || (method && allowed && !allowed.includes(method))) setMethod('');
  };
  const chooseMethod = (next: WasteMethod | '') => {
    setMethod(next);
    const allowed = methodsFor(pick);
    if (next && allowed && !allowed.includes(next)) setPick('');
  };
  const submitLookup = () => {
    const c = code.trim();
    if (!c || lookup.isPending) return;
    setLookupPatch({});
    lookup.mutate(c);
  };

  return (
    <section className="space-y-2" aria-label="Yêu cầu đổi rác">
      <div className="flex flex-col gap-2 md:flex-row md:items-center">
        <div className="flex gap-1 sm:gap-2">
        <div className="flex min-w-0 flex-1 gap-1 sm:gap-2" role="group" aria-label="Lọc yêu cầu">
          <select className={`${FIELD_CLASS} ${TOUCH_H} min-w-0 flex-[6] md:flex-none`} aria-label="Trạng thái" value={pick} onChange={(e) => choosePick(e.target.value as ListPick)}>
            {customerId && <option value="customer">Yêu cầu của khách đang xem</option>}
            <optgroup label="Cần xử lý">
              {queues.map((o) => <option key={o.key} value={o.key}>{queueLabel(o)}</option>)}
            </optgroup>
            <optgroup label="Trạng thái">
              {STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </optgroup>
          </select>
          {view === 'queue' && (
            <select className={`${FIELD_CLASS} ${TOUCH_H} min-w-0 flex-[5] md:flex-none`} aria-label="Cách giao" value={method} onChange={(e) => chooseMethod(e.target.value as WasteMethod | '')}>
              <option value="">Mọi cách giao</option>
              {METHOD_KEYS.map((m) => <option key={m} value={m}>{WASTE_METHOD_LABELS[m]}</option>)}
            </select>
          )}
        </div>
        <button
          type="button"
          className={`${BTN_SECONDARY} inline-flex min-w-[44px] shrink-0 items-center justify-center md:hidden`}
          aria-label="Tra mã"
          aria-expanded={lookupOpen}
          aria-controls={lookupFormId}
          onClick={() => {
            flushSync(() => setLookupOpen(!lookupOpen));
            if (!lookupOpen) lookupInput.current?.focus();
          }}
        >
          <Search className="h-4 w-4" aria-hidden="true" />
        </button>
        </div>
        <form
          id={lookupFormId}
          className={`${lookupOpen ? 'flex' : 'hidden'} min-w-0 gap-2 md:ml-auto md:flex md:flex-1 md:justify-end`}
          onSubmit={(e) => {
            e.preventDefault();
            submitLookup();
          }}
        >
          <input
            ref={lookupInput}
            type="text"
            className={`${FIELD_CLASS} ${TOUCH_H} min-w-0 flex-1 md:max-w-xs`}
            aria-label="Mã yêu cầu, SĐT khách, mã đơn hoặc mã vận đơn"
            placeholder="Mã TR-, SĐT, mã đơn, vận đơn"
            maxLength={64}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <button type="submit" className={BTN_PRIMARY} disabled={lookup.isPending || !code.trim()}>Tra</button>
        </form>
      </div>
      {lookup.isError && <Notice tone="danger" role="alert">{errText(lookup.error)}</Notice>}
      {lookup.isSuccess && (
        <div data-lookup-results className="space-y-2">
          <h4 className="text-sm font-semibold text-stone-900">Kết quả tra mã</h4>
          {lookupRows.length === 0 ? (
            <p role="status" className="text-sm text-stone-600">{NO_REQUESTS_TEXT}</p>
          ) : (
            <RequestTable label="Kết quả tra mã" rows={lookupRows} receivingId={receiving?.id ?? null} onReceive={setReceiving} openId={openId} onOpen={setOpenId} quick={quick} />
          )}
        </div>
      )}

      {receiving && (
        <ReceivePanel key={receiving.id} row={receiving} onClose={() => setReceiving(null)} />
      )}

      {quick.flash && <Notice tone={quick.flash.tone} role={quick.flash.tone === 'danger' ? 'alert' : 'status'}>{quick.flash.text}</Notice>}
      {quick.dialog}

      {openId && <WasteRequestDetail key={openId} id={openId} isAdmin={isAdmin} onClose={() => setOpenId(null)} />}

      {view === 'unmatched' ? (
        <UnmatchedView isAdmin={isAdmin} />
      ) : (
        <>
          {queue.isError && <LoadError onRetry={() => void queue.refetch()} retrying={queue.isFetching}>Không tải được danh sách yêu cầu.</LoadError>}
          {queue.isPending && <ListSkeleton label="Đang tải yêu cầu" />}
          {queueRows.length > 0 && (
            <RequestTable
              label="Danh sách yêu cầu"
              rows={queueRows}
              receivingId={receiving?.id ?? null}
              onReceive={setReceiving}
              openId={openId}
              onOpen={setOpenId}
              quick={quick}
              selection={selection}
            />
          )}
          {queue.isSuccess && queueRows.length === 0 && <p role="status" className="py-2 text-sm text-stone-600">Không có yêu cầu nào trong danh sách này.</p>}
          {queue.hasNextPage && (
            <button type="button" className={BTN_SECONDARY} disabled={queue.isFetchingNextPage} onClick={() => void queue.fetchNextPage()}>
              Tải thêm
            </button>
          )}
          <WasteBulkBar selection={selection} actions={bulkActions} pageRows={bulkPageRows} />
        </>
      )}
    </section>
  );
}

function RequestTable({
  label,
  rows,
  receivingId,
  onReceive,
  openId,
  onOpen,
  quick,
  selection,
}: {
  label: string;
  rows: AdminWasteRequestRowDTO[];
  receivingId: string | null;
  onReceive: (row: AdminWasteRequestRowDTO) => void;
  openId: string | null;
  onOpen: (id: string) => void;
  quick: { busyId: string | null; receive: (r: AdminWasteRequestRowDTO) => void; count: (r: AdminWasteRequestRowDTO) => void };
  selection?: WasteBulkSelection;
}) {
  return (
    <ScrollRegion label={label}>
      <table className="relative block w-full border-collapse lg:table lg:min-w-[960px]">
        <thead className="sr-only lg:not-sr-only lg:table-header-group">
          <tr className="border-b border-stone-200">
            {selection && (
              <th className={`${TH} w-11`}>
                <span className="sr-only">Chọn</span>
              </th>
            )}
            <th className={TH}>Mã</th>
            <th className={`${TH} whitespace-nowrap`}>Cách giao</th>
            <th className={TH}>Điểm nhận</th>
            <th className={TH}>Khách</th>
            <th className={TH}>Vận đơn · đơn</th>
            <th className={TH}>Điểm</th>
            <th className={TH}>Tạo lúc</th>
            <th className={TH}>Thao tác</th>
          </tr>
        </thead>
        <tbody className="block space-y-2 lg:table-row-group">
          {rows.map((r) => {
            const tracking = [r.carrier, r.trackingCode].filter((x): x is string => x !== null && x !== '').join(' · ');
            return (
              <tr key={r.id} data-request={r.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-control border border-stone-200 bg-stone-0 p-3 lg:table-row lg:border-x-0 lg:border-t-0 lg:border-stone-100 lg:bg-transparent">
                {selection && (
                  <td className="order-1 -my-2 -ml-3 w-11 p-0 empty:hidden lg:table-cell lg:align-top lg:empty:table-cell">{wasteBulkSelectable(r) && <WasteSelectBox row={{ id: r.id, code: r.code }} selection={selection} />}</td>
                )}
                <td data-code-cell className={`${TD} order-1 grow basis-[40%] whitespace-nowrap font-mono font-medium text-stone-900`}>{r.code}</td>
                <td className={`${TD} ${HALF}`}>
                  <div>{WASTE_METHOD_LABELS[r.method]}</div>
                  <div className="text-xs text-stone-600">
                    {WASTE_REQUEST_STATUS_LABELS[r.status]}
                    {r.closeReason ? ` · ${WASTE_CLOSE_REASON_LABELS[r.closeReason]}` : ''}
                  </div>
                  {r.waitingReason && <div className="text-xs text-warning-fg">{WAITING_LABELS[r.waitingReason]}</div>}
                </td>
                <td className={`${TD} ${HALF}`}><span className="lg:hidden">Nhận tại </span>{r.pointName}</td>
                <td className={`${TD} ${HALF}`}>
                  <div>{r.customerName}</div>
                  {r.customerPhone !== null && <div className="text-xs text-stone-600">{r.customerPhone}</div>}
                </td>
                <td className={`${TD} ${HALF}`}>
                  {tracking && <div>{tracking}</div>}
                  {r.orderCode && <div className="text-xs text-stone-600">{r.orderCode}</div>}
                  {r.trackingConflict && <ToneBadge tone="warning">Trùng mã vận đơn</ToneBadge>}
                </td>
                <td className={`${TD} ${HALF}`}>
                  {r.pointsAwarded !== null ? `${formatCount(r.pointsAwarded)} điểm đã cộng` : `${formatCount(r.estimatedPoints)} điểm ước tính`}
                </td>
                <td className={`${TD} order-2`}><span className="text-xs text-stone-600"><span className="lg:hidden">Tạo </span>{formatDateTime(r.createdAt)}</span></td>
                <td className={`${TD} order-3 basis-full`}>
                  <div className="flex flex-wrap gap-1">
                    <button type="button" className={BTN_XS_SECONDARY} aria-pressed={openId === r.id} onClick={() => onOpen(r.id)}>
                      Mở
                    </button>
                    {canQuickReceive(r) ? (
                      <button type="button" data-quick="receive" className={BTN_XS_SECONDARY} disabled={quick.busyId !== null} onClick={() => quick.receive(r)}>
                        Nhận kiện
                      </button>
                    ) : (
                      canReceive(r) && (
                        <button type="button" className={BTN_XS_SECONDARY} aria-pressed={receivingId === r.id} onClick={() => onReceive(r)}>
                          Nhận kiện
                        </button>
                      )
                    )}
                    {canQuickCount(r) && !quickCountOverCap(r) && (
                      <button type="button" data-quick="count" className={BTN_XS_SECONDARY} disabled={quick.busyId !== null} onClick={() => quick.count(r)}>
                        Cộng điểm
                      </button>
                    )}
                  </div>
                  {canQuickCount(r) && quickCountOverCap(r) && (
                    <p data-quick-locked="count" className="mt-1 max-w-64 text-xs text-warning-fg">
                      {WASTE_ONE_TAP_OVER_CAP_TEXT}
                    </p>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </ScrollRegion>
  );
}

function ReceivePanel({ row, onClose }: { row: AdminWasteRequestRowDTO; onClose: () => void }) {
  const qc = useQueryClient();
  const isMail = row.method === 'MAIL_IN';
  const [parcelCode, setParcelCode] = useState('');
  const [phoneMatchConfirmed, setPhoneMatchConfirmed] = useState(false);
  const [parcelTracking, setParcelTracking] = useState('');
  const [weight, setWeight] = useState('');
  const [result, setResult] = useState<WasteReceiveResultDTO | null>(null);
  const [recorded, setRecorded] = useState(false);
  const [doorRejected, setDoorRejected] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const { ask, dialog } = useConfirm();
  // React Query re-renders only after a zero-delay timer, so a second synchronous click still sees the button enabled.
  const receiveInFlight = useRef(false);
  const doorInFlight = useRef(false);
  const unmatchedInFlight = useRef(false);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['admin-waste-requests'] });
    void qc.invalidateQueries({ queryKey: ['admin-waste-unmatched'] });
    void qc.invalidateQueries({ queryKey: ['admin-ops-inbox'] });
  };

  const receive = useMutation({
    mutationFn: (body: Parameters<typeof receiveWasteRequest>[1]) => receiveWasteRequest(row.id, body),
    onSuccess: (r) => {
      setResult(r);
      refresh();
    },
    onError: (e) => setErr(errText(e)),
    onSettled: () => {
      receiveInFlight.current = false;
    },
  });
  const rejectAtDoor = useMutation({
    mutationFn: (body: Parameters<typeof rejectWasteRequest>[1]) => rejectWasteRequest(row.id, body),
    onSuccess: () => {
      setDoorRejected(true);
      refresh();
    },
    onError: (e) => setErr(errText(e)),
    onSettled: () => {
      doorInFlight.current = false;
    },
  });
  const record = useMutation({
    mutationFn: () =>
      createWasteUnmatched({
        ...(row.carrier ? { carrier: row.carrier } : {}),
        ...(row.trackingCode ? { trackingCode: row.trackingCode } : {}),
        description: `Kiện thứ hai mang mã ${row.code}`,
      }),
    onSuccess: () => {
      setRecorded(true);
      refresh();
    },
    onError: (e) => setErr(errText(e)),
    onSettled: () => {
      unmatchedInFlight.current = false;
    },
  });

  const weightTrim = weight.trim();
  const weightValid = weightTrim === '' || (/^\d+$/.test(weightTrim) && Number(weightTrim) >= 1 && Number(weightTrim) <= 100000);
  const code = parcelCode.trim();
  const hasMatch = code !== '' || phoneMatchConfirmed;
  const ready = weightValid && (!isMail || hasMatch);

  const buildMatch = (): WasteMatchInput | null => {
    const match: WasteMatchInput = {};
    if (code !== '') match.parcelCode = code;
    else if (isMail) match.phoneMatchConfirmed = true;
    const tracking = parcelTracking.trim();
    if (isMail && tracking !== '') match.parcelTracking = tracking;
    return Object.keys(match).length > 0 ? match : null;
  };
  const submit = () => {
    if (receiveInFlight.current || receive.isPending || !ready) return;
    receiveInFlight.current = true;
    setErr(null);
    setResult(null);
    const body: Parameters<typeof receiveWasteRequest>[1] = {};
    const match = buildMatch();
    if (match) body.match = match;
    if (weightTrim !== '') body.receivedWeightGrams = Number(weightTrim);
    receive.mutate(body);
  };
  // RECEIVED parcels are refused from the request detail; at the door only a mail-in parcel still on its way, identified by its TR- code, can be refused.
  const canRejectAtDoor = (row.status === 'OPEN' || row.status === 'IN_TRANSIT') && isMail;
  const submitDoorReject = async () => {
    if (doorInFlight.current || rejectAtDoor.isPending || code === '') return;
    doorInFlight.current = true;
    const note = await ask({
      title: 'Từ chối tại cửa (chưa trả cước)',
      message: `Từ chối cả yêu cầu ${row.code} với lý do chưa trả đủ cước. Kiện sẽ không được nhận vào kho.`,
      confirmLabel: 'Từ chối kiện',
      tone: 'danger',
      input: { label: 'Ghi chú (tuỳ chọn)', maxLength: NOTE_MAX },
    });
    if (note === null) {
      doorInFlight.current = false;
      return;
    }
    setErr(null);
    const body: Parameters<typeof rejectWasteRequest>[1] = { rejectionReason: 'UNPAID_POSTAGE' };
    if (note !== '') body.rejectionNote = note;
    const tracking = parcelTracking.trim();
    body.match = tracking !== '' ? { parcelCode: code, parcelTracking: tracking } : { parcelCode: code };
    rejectAtDoor.mutate(body);
  };
  const submitUnmatched = () => {
    if (unmatchedInFlight.current || record.isPending || recorded) return;
    unmatchedInFlight.current = true;
    setErr(null);
    record.mutate();
  };

  return (
    <div data-receive-panel className="space-y-3 rounded-control border border-stone-200 bg-stone-0 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-stone-900">{`Nhận kiện ${row.code}`}</h4>
        <button type="button" className={BTN_XS_SECONDARY} onClick={onClose}>Đóng</button>
      </div>
      <label className="block text-xs">
        <span className="font-medium text-stone-700">Mã TR- trên kiện</span>
        <input name="parcelCode" type="text" className={`${INPUT_CLASS} mt-1`} maxLength={32} value={parcelCode} onChange={(e) => setParcelCode(e.target.value)} />
      </label>
      {isMail && (
        <>
          <label className="flex items-start gap-2 text-sm text-stone-800">
            <input
              name="phoneMatchConfirmed"
              type="checkbox"
              className="mt-1"
              checked={phoneMatchConfirmed}
              onChange={(e) => setPhoneMatchConfirmed(e.target.checked)}
            />
            <span>Không có mã TR-, số điện thoại người gửi trên nhãn khớp số đã che</span>
          </label>
          <label className="block text-xs">
            <span className="font-medium text-stone-700">Mã vận đơn trên kiện (nếu có)</span>
            <input
              name="parcelTracking"
              type="text"
              maxLength={64}
              className={`${INPUT_CLASS} mt-1`}
              value={parcelTracking}
              onChange={(e) => setParcelTracking(e.target.value)}
            />
          </label>
        </>
      )}
      <label className="block text-xs">
        <span className="font-medium text-stone-700">Cân nặng thực nhận (gram, tuỳ chọn)</span>
        <input
          name="receivedWeightGrams"
          type="text"
          inputMode="numeric"
          className={`${INPUT_CLASS} mt-1`}
          value={weight}
          onChange={(e) => setWeight(e.target.value)}
        />
      </label>
      {!weightValid && <Notice tone="danger" role="alert">{WEIGHT_ERROR}</Notice>}
      {isMail && !hasMatch && <p className="text-xs text-stone-600">Nhập mã TR- trên kiện hoặc tick đối chiếu số điện thoại</p>}
      {err && <Notice tone="danger" role="alert">{err}</Notice>}
      {result === null && !doorRejected && (
        <button type="button" className={BTN_PRIMARY} disabled={!ready || receive.isPending || rejectAtDoor.isPending} onClick={submit}>
          Xác nhận đã nhận kiện
        </button>
      )}
      {canRejectAtDoor && result === null && !doorRejected && (
        <button
          type="button"
          className={BTN_SECONDARY}
          disabled={code === '' || receive.isPending || rejectAtDoor.isPending}
          onClick={() => void submitDoorReject()}
        >
          Từ chối tại cửa (chưa trả cước)
        </button>
      )}
      {doorRejected && <Notice tone="success" role="status">Đã từ chối kiện tại cửa.</Notice>}
      {result?.outcome === 'RECEIVED' && (
        <Notice tone="success" role="status">{`Đã nhận kiện lúc ${formatDateTime(result.receivedAt).slice(0, 5)}. Mở màn đếm để đếm số thực nhận.`}</Notice>
      )}
      {result?.outcome === 'UNMATCHED' && (
        <Notice tone="warning" role="status">{`${WASTE_UNMATCHED_REASON_LABELS[result.reason]}: kiện đã chuyển vào hàng không rõ chủ`}</Notice>
      )}
      {result?.outcome === 'ALREADY_RECEIVED' && (
        <div className="space-y-2">
          <Notice tone="warning" role="status">
            {`Kiện này đã được nhận lúc ${formatDateTime(result.receivedAt).slice(0, 5)}. Nếu đây là kiện khác, hãy ghi vào hàng không rõ chủ.`}
          </Notice>
          {recorded ? (
            <Notice tone="success" role="status">Đã ghi vào hàng không rõ chủ.</Notice>
          ) : (
            <button type="button" className={BTN_SECONDARY} disabled={record.isPending} onClick={submitUnmatched}>
              Ghi vào hàng không rõ chủ
            </button>
          )}
        </div>
      )}
      {dialog}
    </div>
  );
}

const DESCRIPTION_MAX = 200;
const NOTE_MAX = 500;
const TR_CONFLICT_ADMIN_ONLY = 'Chỉ admin khớp được kiện này';
const SUGGESTION_LABELS: Record<WasteUnmatchedSuggestion, string> = { TRACKING: 'Trùng mã vận đơn', PHONE: 'Cùng SĐT khách' };

function UnmatchedView({ isAdmin }: { isAdmin: boolean }) {
  const qc = useQueryClient();
  const { ask, confirm, dialog } = useConfirm();
  const [status, setStatus] = useState<WasteUnmatchedStatus>('OPEN');
  const [matchingId, setMatchingId] = useState<string | null>(null);
  const [carrier, setCarrier] = useState('');
  const [trackingCode, setTrackingCode] = useState('');
  const [description, setDescription] = useState('');
  const [err, setErr] = useState<string | null>(null);
  // React Query re-renders only after a zero-delay timer, so a second synchronous click still sees the button enabled.
  const createInFlight = useRef(false);
  const resolveInFlight = useRef(false);

  const list = useQuery({
    queryKey: ['admin-waste-unmatched', status],
    queryFn: () => (status === 'OPEN' ? listWasteUnmatched() : listWasteUnmatched(status)),
  });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['admin-waste-unmatched'] });
    void qc.invalidateQueries({ queryKey: ['admin-waste-requests'] });
    void qc.invalidateQueries({ queryKey: ['admin-ops-inbox'] });
  };

  const create = useMutation({
    mutationFn: createWasteUnmatched,
    onSuccess: () => {
      setCarrier('');
      setTrackingCode('');
      setDescription('');
      refresh();
    },
    onError: (e) => setErr(errText(e)),
    onSettled: () => {
      createInFlight.current = false;
    },
  });
  const resolve = useMutation({
    mutationFn: ({ id, body }: { id: string; body: WasteUnmatchedResolveRequest }) => resolveWasteUnmatched(id, body),
    onSuccess: () => {
      setMatchingId(null);
      refresh();
    },
    onError: (e) => setErr(errText(e)),
    onSettled: () => {
      resolveInFlight.current = false;
    },
  });

  const descTrim = description.trim();
  const descTooLong = descTrim.length > DESCRIPTION_MAX;
  const canCreate = descTrim !== '' && !descTooLong;

  const submitCreate = () => {
    if (createInFlight.current || create.isPending || !canCreate) return;
    createInFlight.current = true;
    setErr(null);
    const body: Parameters<typeof createWasteUnmatched>[0] = { description: descTrim };
    if (carrier.trim() !== '') body.carrier = carrier.trim();
    if (trackingCode.trim() !== '') body.trackingCode = trackingCode.trim();
    create.mutate(body);
  };
  const submitResolve = (id: string, body: WasteUnmatchedResolveRequest) => {
    if (resolveInFlight.current || resolve.isPending) return;
    resolveInFlight.current = true;
    setErr(null);
    resolve.mutate({ id, body });
  };
  const closeParcel = async (id: string) => {
    const note = await ask({
      title: 'Đóng kiện không rõ chủ',
      message: 'Kiện sẽ rời hàng đợi.',
      confirmLabel: 'Đóng kiện',
      input: { label: 'Ghi chú', required: true, maxLength: NOTE_MAX },
    });
    if (note) submitResolve(id, { action: 'CLOSE', note });
  };
  const quickMatch = async (id: string, c: WasteUnmatchedCandidateDTO) => {
    const ok = await confirm({
      title: 'Khớp & nhận kiện',
      message: `Kiện sẽ khớp với ${c.code} (${SUGGESTION_LABELS[c.basis].toLowerCase()}) và yêu cầu chuyển sang Đã nhận. Đếm vỏ và cộng điểm vẫn làm ở chi tiết yêu cầu.`,
      confirmLabel: 'Khớp & nhận',
    });
    if (ok) submitResolve(id, { action: 'MATCH', requestId: c.requestId, note: `Khớp nhanh theo gợi ý: ${SUGGESTION_LABELS[c.basis].toLowerCase()} ${c.code}`, suggestion: c.basis });
  };

  const rows = list.data ?? [];

  return (
    <div className="space-y-2">
      <details className="group rounded-control border border-stone-200 bg-stone-0 px-3">
      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 text-sm font-semibold text-stone-900 sm:min-h-9">
        Ghi kiện không rõ chủ
        <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <form
        data-unmatched-form
        className="space-y-3 pb-3"
        onSubmit={(e) => {
          e.preventDefault();
          submitCreate();
        }}
      >
        <p className="text-xs text-stone-600">Chỉ mô tả kiện, không ghi tên hay số điện thoại người gửi.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block text-xs">
            <span className="font-medium text-stone-700">Hãng vận chuyển (tuỳ chọn)</span>
            <input name="carrier" type="text" className={`${INPUT_CLASS} mt-1`} maxLength={60} value={carrier} onChange={(e) => setCarrier(e.target.value)} />
          </label>
          <label className="block text-xs">
            <span className="font-medium text-stone-700">Mã vận đơn (tuỳ chọn)</span>
            <input name="trackingCode" type="text" className={`${INPUT_CLASS} mt-1`} maxLength={64} value={trackingCode} onChange={(e) => setTrackingCode(e.target.value)} />
          </label>
        </div>
        <label className="block text-xs">
          <span className="font-medium text-stone-700">Mô tả kiện</span>
          <input name="description" type="text" className={`${INPUT_CLASS} mt-1`} maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        {descTooLong && <p className="text-xs text-danger-fg">{`Mô tả tối đa ${DESCRIPTION_MAX} ký tự`}</p>}
        <button type="submit" className={BTN_PRIMARY} disabled={!canCreate || create.isPending}>Ghi kiện</button>
      </form>
      </details>

      {err && <Notice tone="danger" role="alert">{err}</Notice>}

      <label className="flex items-center gap-2 text-sm text-stone-800">
        <input
          name="showResolved"
          type="checkbox"
          checked={status === 'RESOLVED'}
          onChange={(e) => {
            setMatchingId(null);
            setStatus(e.target.checked ? 'RESOLVED' : 'OPEN');
          }}
        />
        <span>Xem kiện đã xử lý</span>
      </label>

      {list.isError && <LoadError onRetry={() => void list.refetch()} retrying={list.isFetching}>Không tải được danh sách kiện không rõ chủ.</LoadError>}
      {list.isSuccess && rows.length === 0 && (
        <p className="text-sm text-stone-600">{status === 'OPEN' ? 'Không có kiện nào đang chờ xử lý.' : 'Chưa có kiện nào đã xử lý.'}</p>
      )}
      <ul className="space-y-2">
        {rows.map((r) => (
          <UnmatchedRow
            key={r.id}
            row={r}
            isAdmin={isAdmin}
            matching={matchingId === r.id}
            busy={resolve.isPending}
            onMatch={() => setMatchingId(matchingId === r.id ? null : r.id)}
            onClose={() => void closeParcel(r.id)}
            onSubmitMatch={(requestId, note) => submitResolve(r.id, { action: 'MATCH', requestId, note })}
            onQuickMatch={(c) => void quickMatch(r.id, c)}
          />
        ))}
      </ul>
      {dialog}
    </div>
  );
}

function UnmatchedRow({
  row,
  isAdmin,
  matching,
  busy,
  onMatch,
  onClose,
  onSubmitMatch,
  onQuickMatch,
}: {
  row: WasteUnmatchedDTO;
  isAdmin: boolean;
  matching: boolean;
  busy: boolean;
  onMatch: () => void;
  onClose: () => void;
  onSubmitMatch: (requestId: string, note: string) => void;
  onQuickMatch: (c: WasteUnmatchedCandidateDTO) => void;
}) {
  const tracking = [row.carrier, row.trackingCode].filter((x): x is string => x !== null && x !== '').join(' · ');
  const open = row.status === 'OPEN';
  const adminOnly = row.reason === 'TR_TRACKING_CONFLICT' && !isAdmin;
  const candidates = row.candidates ?? [];
  return (
    <li data-unmatched={row.id} className="space-y-2 rounded-control border border-stone-200 bg-stone-0 p-3 text-sm text-stone-800">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium text-stone-900">{formatDateTime(row.receivedAt)}</span>
        {tracking && <span>{tracking}</span>}
      </div>
      <div>{row.description}</div>
      <div className="text-xs text-stone-600">{WASTE_UNMATCHED_REASON_LABELS[row.reason]}</div>
      {!open && (
        <div className="text-xs text-stone-600">
          {row.resolvedAt ? `Đã xử lý lúc ${formatDateTime(row.resolvedAt)}` : 'Đã xử lý'}
          {row.resolveNote ? ` · ${row.resolveNote}` : ''}
        </div>
      )}
      {open && (
        <div className="flex flex-wrap items-center gap-2">
          {adminOnly ? (
            <span className="text-xs text-stone-600">{TR_CONFLICT_ADMIN_ONLY}</span>
          ) : (
            <button type="button" className={BTN_XS_SECONDARY} aria-pressed={matching} onClick={onMatch}>Khớp yêu cầu</button>
          )}
          <button type="button" className={BTN_XS_SECONDARY} disabled={busy} onClick={onClose}>Đóng kiện</button>
        </div>
      )}
      {open && !adminOnly && candidates.length > 0 && (
        <div data-unmatched-candidates className="space-y-1 rounded-control border border-stone-200 bg-stone-50 p-2">
          <p className="text-xs font-medium text-stone-700">Gợi ý yêu cầu khớp</p>
          <ul className="space-y-1">
            {candidates.map((c) => (
              <li key={c.requestId} data-candidate={c.code} className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0">
                  <span className="font-mono font-medium text-stone-900">{c.code}</span>
                  {` · ${WASTE_METHOD_LABELS[c.method]} · ${WASTE_REQUEST_STATUS_LABELS[c.status]} · ${c.customerName}`}
                  {c.customerPhone !== null ? ` · ${c.customerPhone}` : ''}{' '}
                  <ToneBadge tone="info">{SUGGESTION_LABELS[c.basis]}</ToneBadge>
                </span>
                <button
                  type="button"
                  className={BTN_XS_PRIMARY}
                  disabled={busy}
                  aria-label={`Khớp & nhận kiện với ${c.code}`}
                  onClick={() => onQuickMatch(c)}
                >
                  Khớp & nhận
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {open && matching && !adminOnly && <MatchPanel busy={busy} onSubmit={onSubmitMatch} />}
    </li>
  );
}

function MatchPanel({ busy, onSubmit }: { busy: boolean; onSubmit: (requestId: string, note: string) => void }) {
  const [code, setCode] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const lookup = useMutation({
    mutationFn: (c: string) => lookupWasteRequests(c),
    meta: { skipAdminInvalidate: true },
    onMutate: () => setPicked(null),
  });
  const found = lookup.data ?? [];
  const noteTrim = note.trim();
  const ready = picked !== null && noteTrim !== '' && !busy;

  const submitLookup = () => {
    const c = code.trim();
    if (c && !lookup.isPending) lookup.mutate(c);
  };

  return (
    <div data-match-panel className="space-y-3 rounded-control border border-stone-200 bg-stone-50 p-3">
      <div className="flex flex-wrap items-end gap-2">
        <input
          name="matchCode"
          type="text"
          className={`${FIELD_CLASS} w-72 max-w-full`}
          aria-label="Mã yêu cầu, mã đơn hoặc mã vận đơn để khớp"
          placeholder="Mã yêu cầu, mã đơn hoặc mã vận đơn"
          maxLength={64}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submitLookup();
            }
          }}
        />
        <button type="button" className={BTN_SECONDARY} disabled={lookup.isPending || !code.trim()} onClick={submitLookup}>Tra</button>
      </div>
      {lookup.isError && <Notice tone="danger" role="alert">{errText(lookup.error)}</Notice>}
      {lookup.isSuccess && found.length === 0 && <p role="status" className="text-sm text-stone-600">{NO_REQUESTS_TEXT}</p>}
      {found.length > 0 && (
        <fieldset data-match-results className="space-y-1">
          <legend className="text-xs font-medium text-stone-700">Chọn yêu cầu của kiện này</legend>
          {found.map((r) => (
            <label key={r.id} className="flex items-start gap-2 text-sm text-stone-800">
              <input type="radio" name="matchRequest" className="mt-1" value={r.id} checked={picked === r.id} onChange={() => setPicked(r.id)} />
              <span>
                {`${r.code} · ${WASTE_METHOD_LABELS[r.method]} · ${WASTE_REQUEST_STATUS_LABELS[r.status]} · ${r.customerName}`}
                {r.customerPhone !== null ? ` · ${r.customerPhone}` : ''}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <label className="block text-xs">
        <span className="font-medium text-stone-700">Ghi chú *</span>
        <textarea
          name="resolveNote"
          required
          rows={2}
          maxLength={NOTE_MAX}
          className={`${INPUT_CLASS} mt-1`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <button
        type="button"
        className={BTN_PRIMARY}
        disabled={!ready}
        onClick={() => {
          if (picked !== null && noteTrim !== '') onSubmit(picked, noteTrim);
        }}
      >
        Xác nhận khớp
      </button>
    </div>
  );
}
