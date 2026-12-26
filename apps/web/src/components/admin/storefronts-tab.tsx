'use client';

import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import { useId, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Search } from 'lucide-react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  STOREFRONT_STATUS_FILTERS,
  STOREFRONT_TYPE_LABELS,
  approveStorefront,
  changeStorefrontOwner,
  getAdminStorefront,
  getStorefrontOwnerImpact,
  listAdminStorefronts,
  markStorefrontContentSeen,
  reinstateStorefront,
  takeDownStorefront,
  type AdminStorefrontRow,
  type StorefrontStatusFilter,
  type StorefrontTypeFilter,
} from '@/lib/admin-storefronts-client';
import { invalidateInbox, mergeQueuePages, nextPageParam } from '@/lib/admin-client';
import { useOpsInbox } from './use-ops-inbox';
import { formatDate, formatDateTime } from '@/lib/format-date';
import { useConfirm } from './confirm-dialog';
import { UserPicker } from './user-picker';
import type { PickedItem } from './search-picker';
import { SideDrawer } from './side-drawer';
import { USER_ROLE_LABELS } from './users-list';
import { BTN_DANGER_OUTLINE, BTN_PRIMARY, BTN_SECONDARY, BTN_XS_SECONDARY, FIELD_CLASS, Notice, TOUCH_H, ToneBadge, chipClass, LoadError, ListSkeleton } from './ui';
import { actionErrorText } from '@/lib/admin-error-text';
import { settleWithin } from '@/lib/settle-within';
import { reloadWhenStale } from '@/lib/stale-write-rejection';
import { usePressLock } from '@/lib/use-press-lock';

const REASON_MAX = 300;
const BUSY_CLASS = 'aria-disabled:opacity-60';

const CONTENT_CHANGED_TEXT = (at: string) => `Đổi tên, giới thiệu hoặc ảnh sau duyệt: ${formatDateTime(at)}`;

const CHANGED_AGAIN_TEXT = (at: string) => `Chủ vừa đổi thêm lúc ${formatDateTime(at)}, cần xem lại.`;

const errorText = (e: unknown) => actionErrorText(e);

function StatusBadge({ row }: { row: AdminStorefrontRow }) {
  if (row.takenDownAt) return <ToneBadge tone="danger">Đã gỡ đăng</ToneBadge>;
  if (!row.isPublished) return <ToneBadge tone="neutral">Nháp</ToneBadge>;
  if (!row.publicVisible) return <ToneBadge tone="warning">Đang ẩn</ToneBadge>;
  return <ToneBadge tone="success">Đang hiện</ToneBadge>;
}

/** Loại và tình trạng duyệt. Đối tác và nhãn hàng không qua bước duyệt nên chỉ ghi loại. */
function kindText(row: AdminStorefrontRow): string {
  if (!row.approved) return `${STOREFRONT_TYPE_LABELS[row.type]} · Chưa duyệt`;
  if (row.type !== 'CTV') return STOREFRONT_TYPE_LABELS[row.type];
  return row.isPartner ? 'CTV đối tác' : 'CTV · Đã duyệt';
}

/** Chủ đổi nội dung sau khi duyệt và chưa ai xem lại. Dấu còn sót trên gian hàng đã bỏ duyệt thì không tính. */
const changedAfterApproval = (row: AdminStorefrontRow) => !!row.contentChangedAt && !!row.approvedAt;

/**
 * "Đã xem" chỉ xoá dấu đến mốc admin đã thấy; chủ đổi thêm sau đó thì máy chủ giữ dấu mới. Nhớ lại gian hàng và mốc mới đó để
 * dòng nói rõ, nếu không dải cảnh báo chỉ đổi giờ và nút trông như không ăn.
 */
type ChangedAgain = { id: string; at: string };

function changedAgainOf(result: AdminStorefrontRow, sentAt?: string | null): ChangedAgain | null {
  if (!sentAt || !changedAfterApproval(result)) return null;
  return new Date(result.contentChangedAt!).getTime() > new Date(sentAt).getTime() ? { id: result.id, at: result.contentChangedAt! } : null;
}

/** Lời báo tính từ dữ liệu đang hiện: dấu được xoá hay bỏ duyệt ở đâu cũng làm nó tự mất. */
const showChangedAgain = (row: AdminStorefrontRow, mark: ChangedAgain | null): mark is ChangedAgain =>
  !!mark && mark.id === row.id && changedAfterApproval(row) && new Date(row.contentChangedAt!).getTime() === new Date(mark.at).getTime();

const ownerName = (o: { fullName: string | null; phone: string | null }) => [o.fullName ?? 'Chưa đặt tên', o.phone].filter(Boolean).join(' · ');

/** Hàng chip chỉ giữ các trạng thái cần xem mỗi ngày; hai trạng thái này nằm trong ô chọn cạnh ô tìm. */
const RARE_STATUSES: readonly string[] = ['DRAFT', 'TAKEN_DOWN'];
const isRareStatus = (k: StorefrontStatusFilter | '') => RARE_STATUSES.includes(k);

function ownerLine(row: AdminStorefrontRow): string {
  if (!row.owner) return 'Không có chủ';
  return [row.owner.fullName ?? 'Chưa đặt tên', row.owner.phone].filter(Boolean).join(' · ');
}

/**
 * Tab "Gian hàng" (D3-02): kiểm duyệt gian hàng CTV/đối tác/nhãn hàng. Danh sách có lọc trạng thái, loại và tìm theo tên, mã hoặc
 * chủ; bấm "Xem" mở chi tiết với nút duyệt, gỡ đăng kèm lý do (chủ nhận thông báo) và đăng lại.
 */
export function StorefrontsTab({ initialStatus = '' }: { initialStatus?: StorefrontStatusFilter | '' } = {}) {
  const [status, setStatus] = useState<StorefrontStatusFilter | ''>(initialStatus);
  const pendingCount = useOpsInbox().data?.items.find((i) => i.key === 'storefrontsPending')?.count;
  const [changedOnly, setChangedOnly] = useState(false);
  const [type, setType] = useState<StorefrontTypeFilter | ''>('');
  const [draft, setDraft] = useState('');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const searchId = useId();
  const qc = useQueryClient();
  const [quickFailure, setQuickFailure] = useState<string | null>(null);
  const quickActing = useRef(false);
  const reloadList = () => Promise.all([invalidateInbox(qc), qc.invalidateQueries({ queryKey: ['admin-storefronts'] })]);
  const releaseQuick = () => {
    quickActing.current = false;
  };
  const quickApprove = useMutation({
    mutationFn: (id: string) => approveStorefront(id, true),
    onSuccess: () => {
      setQuickFailure(null);
      return settleWithin(reloadList());
    },
    onError: (e) => {
      setQuickFailure(errorText(e));
      return reloadWhenStale(e, reloadList);
    },
    onSettled: releaseQuick,
  });

  const [changedAgain, setChangedAgain] = useState<Record<string, ChangedAgain>>({});
  const seen = useMutation({
    mutationFn: (r: AdminStorefrontRow) => markStorefrontContentSeen(r.id, r.contentChangedAt),
    onSuccess: (result, r) => {
      setQuickFailure(null);
      setChangedAgain((prev) => {
        const { [r.id]: _old, ...rest } = prev;
        const mark = changedAgainOf(result, r.contentChangedAt);
        return mark ? { ...rest, [r.id]: mark } : rest;
      });
      return settleWithin(reloadList());
    },
    onError: (e) => {
      setQuickFailure(errorText(e));
      return reloadWhenStale(e, reloadList);
    },
    onSettled: releaseQuick,
  });
  const quickBusy = quickApprove.isPending || seen.isPending;
  const quick = (run: () => void) => {
    if (quickActing.current) return;
    quickActing.current = true;
    run();
  };

  const list = useInfiniteQuery({
    queryKey: ['admin-storefronts', status, type, q, changedOnly],
    queryFn: ({ pageParam }) => listAdminStorefronts(pageParam, { status, type, q, changedAfterApproval: changedOnly }),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageParam(last.meta),
  });
  const view = mergeQueuePages(list.data?.pages, false);
  const more = usePressLock(() => (list.isFetchingNextPage ? undefined : list.fetchNextPage()));
  const changedCount = list.data?.pages[0]?.changedAfterApproval;
  const [searchOpen, setSearchOpen] = useState(false);
  // Đang tìm hoặc đang lọc thì không giấu ô: danh sách ngắn đi phải thấy được vì sao.
  const showSearch = searchOpen || !!q || !!type || isRareStatus(status);
  const countText = (n: number | undefined) => (n ? ` (${n})` : '');
  const statusCount = (k: StorefrontStatusFilter | '') => {
    if (k === 'PENDING_APPROVAL' && pendingCount !== undefined) return pendingCount;
    return !changedOnly && status === k && list.data ? view.total : undefined;
  };

  return (
    <div>
      <div className="xl:flex xl:items-center xl:gap-3">
      <div className="flex min-w-0 items-center gap-2">
        <div role="group" aria-label="Lọc theo trạng thái" className="flex min-w-0 flex-1 gap-2 overflow-x-auto">
          {STOREFRONT_STATUS_FILTERS.filter((f) => !isRareStatus(f.k)).map((f) => (
            <button
              key={f.k || 'all'}
              type="button"
              aria-pressed={!changedOnly && status === f.k}
              onClick={() => {
                setChangedOnly(false);
                setStatus(f.k);
              }}
              className={`${chipClass(!changedOnly && status === f.k)} shrink-0`}
            >
              {f.label}
              {countText(statusCount(f.k))}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={changedOnly}
            onClick={() => {
              setChangedOnly(true);
              setStatus('');
            }}
            className={`${chipClass(changedOnly)} shrink-0`}
          >
            Đổi sau duyệt{countText(changedCount)}
          </button>
        </div>
        <button
          type="button"
          aria-label="Tìm và lọc"
          aria-expanded={showSearch}
          aria-controls={searchId}
          onClick={() => setSearchOpen((v) => !v)}
          className={`${BTN_XS_SECONDARY} inline-flex min-w-11 shrink-0 items-center justify-center lg:hidden`}
        >
          <Search aria-hidden="true" className="h-4 w-4" />
        </button>
      </div>

      <form
        id={searchId}
        className={`mt-2 min-w-0 flex-1 flex-wrap items-center gap-2 lg:flex lg:flex-nowrap xl:mt-0 ${showSearch ? 'flex' : 'hidden'}`}
        onSubmit={(e) => {
          e.preventDefault();
          setQ(draft);
        }}
      >
        <input
          type="search"
          aria-label="Tìm gian hàng"
          placeholder="Tên, mã, SĐT chủ"
          maxLength={100}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          className={`${FIELD_CLASS} ${TOUCH_H} min-w-0 flex-1 basis-[calc(100%-5rem)] sm:basis-40`}
        />
        <button type="submit" className={BTN_SECONDARY}>
          Tìm
        </button>
        <select aria-label="Loại gian hàng" value={type} onChange={(e) => setType(e.target.value as StorefrontTypeFilter | '')} className={`${FIELD_CLASS} ${TOUCH_H}`}>
          <option value="">Mọi loại</option>
          {(Object.keys(STOREFRONT_TYPE_LABELS) as StorefrontTypeFilter[]).map((t) => (
            <option key={t} value={t}>
              {STOREFRONT_TYPE_LABELS[t]}
            </option>
          ))}
        </select>
        <select
          aria-label="Trạng thái khác"
          value={isRareStatus(status) ? status : ''}
          onChange={(e) => {
            setChangedOnly(false);
            setStatus(e.target.value as StorefrontStatusFilter | '');
          }}
          className={`${FIELD_CLASS} ${TOUCH_H}`}
        >
          <option value="">Trạng thái</option>
          {STOREFRONT_STATUS_FILTERS.filter((f) => isRareStatus(f.k)).map((f) => (
            <option key={f.k} value={f.k}>
              {f.label}
            </option>
          ))}
        </select>
      </form>
      </div>

      <div className="mt-2 space-y-2">
        {quickFailure && <Notice tone="danger" role="alert">{quickFailure}</Notice>}
        {list.isLoading && <ListSkeleton label="Đang tải danh sách gian hàng" rows={4} className="h-20" />}
        {list.isError && <LoadError onRetry={() => list.refetch({ cancelRefetch: false })} retrying={list.isFetching}>Không tải được danh sách gian hàng.</LoadError>}
        {list.data && view.items.length === 0 && (
          <p className="py-2 text-sm text-stone-500">Không có gian hàng nào khớp bộ lọc.</p>
        )}
        {view.items.map((row) => (
          <article key={row.id} aria-label={row.title} className="rounded-card border border-stone-200 bg-stone-0 px-3 py-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <h3 className="min-w-0 break-words text-sm font-semibold text-stone-900">{row.title}</h3>
                  <StatusBadge row={row} />
                  {row.isSample && <span className="text-xs text-warning-fg">Mẫu</span>}
                </div>
                <p className="mt-0.5 break-words text-xs text-stone-600">
                  {ownerLine(row)} · {kindText(row)} · {row.itemCount} sản phẩm
                </p>
                {(row.takenDownReason || row.hiddenReason) && (
                  <p className="mt-0.5 break-words text-xs text-stone-600">{row.takenDownAt ? `Lý do gỡ: ${row.takenDownReason ?? '—'}` : row.hiddenReason}</p>
                )}
                {changedAfterApproval(row) && <p className="mt-0.5 break-words text-xs text-warning-fg">{CONTENT_CHANGED_TEXT(row.contentChangedAt!)}</p>}
              </div>
              <div className="flex shrink-0 gap-2">
                {changedAfterApproval(row) && (
                  <button
                    type="button"
                    onClick={() => quick(() => seen.mutate(row))}
                    aria-busy={(seen.isPending && seen.variables?.id === row.id) || undefined}
                    aria-disabled={quickBusy || undefined}
                    className={`${BTN_SECONDARY} ${BUSY_CLASS}`}
                  >
                    Đã xem
                  </button>
                )}
                {!row.approved && !row.takenDownAt && row.type === 'CTV' && !row.isPartner && (
                  <button
                    type="button"
                    onClick={() => quick(() => quickApprove.mutate(row.id))}
                    aria-busy={(quickApprove.isPending && quickApprove.variables === row.id) || undefined}
                    aria-disabled={quickBusy || undefined}
                    className={`${BTN_PRIMARY} ${BUSY_CLASS}`}
                  >
                    Duyệt
                  </button>
                )}
                <button type="button" onClick={() => setOpenId(row.id)} className={BTN_SECONDARY}>
                  Xem
                </button>
              </div>
            </div>
            {showChangedAgain(row, changedAgain[row.id] ?? null) && (
              <div className="mt-2">
                <Notice role="status">{CHANGED_AGAIN_TEXT(changedAgain[row.id]!.at)}</Notice>
              </div>
            )}
          </article>
        ))}
      </div>

      {view.hasMore && (
        <div className="mt-3 text-center">
          <button
            type="button"
            onClick={more.press}
            aria-busy={more.busy || list.isFetchingNextPage || undefined}
            aria-disabled={more.busy || list.isFetchingNextPage || undefined}
            className={`${BTN_SECONDARY} ${BUSY_CLASS}`}
          >
            {list.isFetchingNextPage ? 'Đang tải…' : `Tải thêm (${view.label})`}
          </button>
        </div>
      )}

      {openId && <StorefrontDrawer id={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="rounded-card border border-stone-200 bg-stone-0 p-3">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-500">{title}</h3>
      <div className="mt-2 text-sm text-stone-800">{children}</div>
    </section>
  );
}

function StorefrontDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const { confirm, ask, dialog } = useConfirm();
  const [failure, setFailure] = useState<string | null>(null);
  const detail = useQuery({ queryKey: ['admin-storefront', id], queryFn: () => getAdminStorefront(id) });
  const sf = detail.data;

  const acting = useRef(false);
  const reload = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['admin-storefronts'] }),
      invalidateInbox(qc),
      qc.invalidateQueries({ queryKey: ['admin-storefront', id] }),
    ]);
  const refresh = () => settleWithin(reload());
  const onError = (e: unknown, hasInput = false) => {
    setFailure(errorText(e));
    return reloadWhenStale(e, reload, hasInput);
  };
  const onSettled = () => {
    acting.current = false;
  };
  // Lý do do admin nhập: 400 (trống sau khi bỏ khoảng trắng, quá dài) là lỗi nhập, chỉ hiện trong ngăn để sửa; tải lại không giúp gì. Các lệnh còn lại không có ô nhập.
  const takeDown = useMutation({ mutationFn: (reason: string) => takeDownStorefront(id, reason), onSuccess: refresh, onError: (e) => onError(e, true), onSettled });
  const reinstate = useMutation({ mutationFn: () => reinstateStorefront(id), onSuccess: refresh, onError: (e) => onError(e), onSettled });
  const approve = useMutation({ mutationFn: (approved: boolean) => approveStorefront(id, approved), onSuccess: refresh, onError: (e) => onError(e), onSettled });
  const [changedAgain, setChangedAgain] = useState<ChangedAgain | null>(null);
  const seen = useMutation({
    mutationFn: (sentAt: string | null | undefined) => markStorefrontContentSeen(id, sentAt),
    onSuccess: (result, sentAt) => {
      setChangedAgain(changedAgainOf(result, sentAt));
      return refresh();
    },
    onError: (e) => onError(e),
    onSettled,
  });
  const [newOwner, setNewOwner] = useState<PickedItem | null>(null);
  const [ownerNotice, setOwnerNotice] = useState<string | null>(null);
  const changeOwner = useMutation({
    mutationFn: ({ label: _label, ...body }: { userId: string; expectedOwnerUserId: string | null; label: string }) => changeStorefrontOwner(id, body),
    onSuccess: (_r, v) => {
      setNewOwner(null);
      setOwnerNotice(`Đã giao "${sf?.title ?? 'gian hàng'}" cho ${v.label}.`);
      return refresh();
    },
    onError: (e) => onError(e),
    onSettled,
  });
  const busy = takeDown.isPending || reinstate.isPending || approve.isPending || seen.isPending || changeOwner.isPending;
  const busyAttrs = { 'aria-busy': busy || undefined, 'aria-disabled': busy || undefined };
  const exclusive = (run: () => void) => {
    if (acting.current) return;
    acting.current = true;
    run();
  };

  const onTakeDown = async () => {
    if (!sf || acting.current) return;
    const reason = await ask({
      title: 'Gỡ đăng gian hàng',
      message: `"${sf.title}" sẽ biến mất khỏi trang công khai và chủ không tự đăng lại được. Chủ nhận thông báo kèm lý do bạn nhập.`,
      confirmLabel: 'Gỡ đăng',
      tone: 'danger',
      input: { label: 'Lý do (chủ gian hàng đọc được)', placeholder: 'Ví dụ: dùng ảnh của nhãn khác', maxLength: REASON_MAX, required: true },
    });
    if (reason) {
      setFailure(null);
      exclusive(() => takeDown.mutate(reason));
    }
  };
  const onUnapprove = async () => {
    if (!sf || acting.current) return;
    const ok = await confirm({
      title: 'Bỏ duyệt gian hàng',
      message: `"${sf.title}" mất dấu tick xanh và nhãn "CTV tuyển chọn". Nếu hệ thống đang bắt duyệt trước khi đăng, gian hàng sẽ ẩn khỏi trang công khai.`,
      confirmLabel: 'Bỏ duyệt',
      tone: 'danger',
    });
    if (ok) {
      setFailure(null);
      exclusive(() => approve.mutate(false));
    }
  };
  const onReinstate = async () => {
    if (!sf || acting.current) return;
    const ok = await confirm({
      title: 'Đăng lại gian hàng',
      message: `"${sf.title}" được hiện lại với khách (nếu trước đó đang đăng) và chủ nhận thông báo.`,
      confirmLabel: 'Đăng lại',
    });
    if (ok) {
      setFailure(null);
      exclusive(() => reinstate.mutate());
    }
  };

  const onChangeOwner = async () => {
    if (!sf || !newOwner || acting.current) return;
    acting.current = true;
    setFailure(null);
    setOwnerNotice(null);
    let impact;
    try {
      impact = await getStorefrontOwnerImpact(id, newOwner.id);
    } catch (e) {
      acting.current = false;
      setFailure(errorText(e));
      return;
    }
    acting.current = false;
    // Còn đơn, khoản chưa lên phiếu hay phiếu chưa tất toán: không mở hộp xác nhận, nói rõ việc phải làm (máy chủ cũng từ chối đúng câu này).
    if (impact.blockedReason) {
      setFailure(impact.blockedReason);
      return;
    }
    // Người nhận đang có gian hàng khác: có dữ liệu thì không giao được (nói rõ), trống tự tạo thì được gỡ chủ khi giao.
    if (impact.userStore && !impact.userStore.releasable) {
      setFailure(`${newOwner.label} đang là chủ gian hàng "${impact.userStore.title}" đang có dữ liệu (sản phẩm, đơn, phiếu hoặc tài khoản ngân hàng). Mỗi người chỉ làm chủ một gian hàng: chọn người khác, hoặc xử lý gian hàng đó trước.`);
      return;
    }
    const bank = impact.bank
      ? `${[impact.bank.bankName, impact.bank.accountNoMasked].filter(Boolean).join(' ')}${impact.bank.accountName ? ` (${impact.bank.accountName})` : ''}`
      : 'chưa có tài khoản nào';
    const lines = [
      `Giao "${sf.title}" cho ${newOwner.label}.`,
      impact.currentOwner ? `${ownerName(impact.currentOwner)} không còn vào được gian hàng này ở Cổng người bán.` : 'Gian hàng chưa có chủ trước đó.',
      impact.currentOwner
        ? `Gian hàng không còn đơn hay phiếu đối soát nào dở. Tài khoản ngân hàng đang gắn với gian hàng (${bank}) sẽ bị XOÁ khi đổi chủ: ${newOwner.label} nhập tài khoản của mình ở Cổng người bán, tới lúc đó chưa lập được phiếu chuyển tiền.`
        : impact.bank
          ? `Gian hàng không còn đơn hay phiếu đối soát nào dở. Tiền đối soát sẽ chuyển vào tài khoản đang có: ${bank}.`
          : 'Gian hàng không còn đơn hay phiếu đối soát nào dở. Gian hàng chưa có tài khoản ngân hàng: người mới nhập tài khoản ở Cổng người bán trước khi lập phiếu chuyển tiền.',
    ];
    if (impact.userStore?.releasable) {
      lines.push(`${newOwner.label} đang có gian hàng trống tự tạo "${impact.userStore.title}": gian hàng đó chỉ được gỡ chủ (không xoá gì, giữ nguyên dữ liệu và đường dẫn), người này nhận lại khi mở Cổng người bán lần sau.`);
    }
    const ok = await confirm({ title: 'Giao gian hàng cho người khác', message: lines.join('\n'), confirmLabel: 'Giao gian hàng', tone: 'danger' });
    if (!ok) return;
    exclusive(() => changeOwner.mutate({ userId: newOwner.id, expectedOwnerUserId: impact.currentOwner?.id ?? null, label: newOwner.label }));
  };

  const canChangeOwner = !!sf && (sf.type === 'MERCHANT' || sf.isPartner);
  const canToggleApproval = !!sf && sf.type === 'CTV' && !sf.isPartner;

  return (
    <SideDrawer title={sf?.title ?? 'Gian hàng'} onClose={onClose}>
      {detail.isLoading && <ListSkeleton label="Đang tải chi tiết gian hàng" rows={3} className="h-12" />}
      {detail.isError && <LoadError onRetry={() => detail.refetch({ cancelRefetch: false })} retrying={detail.isFetching}>Không tải được chi tiết gian hàng.</LoadError>}
      {sf && (
        <div className="space-y-3">
          {failure && <Notice tone="danger" role="alert">{failure}</Notice>}
          <div className="flex flex-wrap items-center gap-2 text-xs text-stone-600">
            <StatusBadge row={sf} />
            {sf.isSample && <span className="text-warning-fg">Mẫu</span>}
            <span>{kindText(sf)}</span>
          </div>
          {sf.takenDownAt ? (
            <Notice tone="danger">
              Đã gỡ lúc {formatDateTime(sf.takenDownAt)}. Lý do: {sf.takenDownReason ?? '—'}
            </Notice>
          ) : (
            sf.hiddenReason && <Notice tone="warning">{sf.hiddenReason}</Notice>
          )}
          {showChangedAgain(sf, changedAgain) && <Notice role="status">{CHANGED_AGAIN_TEXT(changedAgain.at)}</Notice>}
          {changedAfterApproval(sf) && (
            <Notice tone="warning">
              {CONTENT_CHANGED_TEXT(sf.contentChangedAt!)}{' '}
              <button type="button" onClick={() => exclusive(() => seen.mutate(sf.contentChangedAt))} {...busyAttrs} className={`${BTN_XS_SECONDARY} ${BUSY_CLASS}`}>
                Đã xem
              </button>
            </Notice>
          )}

          <div className="flex flex-wrap gap-2">
            {sf.takenDownAt ? (
              <button type="button" onClick={() => void onReinstate()} {...busyAttrs} className={`${BTN_PRIMARY} ${BUSY_CLASS}`}>
                Đăng lại
              </button>
            ) : (
              <button type="button" onClick={() => void onTakeDown()} {...busyAttrs} className={`${BTN_DANGER_OUTLINE} ${BUSY_CLASS}`}>
                Gỡ đăng
              </button>
            )}
            {canToggleApproval &&
              (sf.approved ? (
                <button type="button" onClick={() => void onUnapprove()} {...busyAttrs} className={`${BTN_SECONDARY} ${BUSY_CLASS}`}>
                  Bỏ duyệt
                </button>
              ) : (
                <button type="button" onClick={() => exclusive(() => approve.mutate(true))} {...busyAttrs} className={`${BTN_PRIMARY} ${BUSY_CLASS}`}>
                  Duyệt gian hàng
                </button>
              ))}
            {sf.publicVisible && (
              <Link href={`/s/${sf.slug}`} target="_blank" className={`${BTN_SECONDARY} inline-flex items-center`}>
                Xem trang công khai
              </Link>
            )}
          </div>

          <Section title="Hồ sơ">
            <dl className="space-y-1 text-xs">
              <div><dt className="inline font-medium">Mã: </dt><dd className="inline break-all">/s/{sf.slug}</dd></div>
              <div><dt className="inline font-medium">Loại: </dt><dd className="inline">{STOREFRONT_TYPE_LABELS[sf.type]}{sf.isPartner ? ' (đối tác)' : ''}</dd></div>
              <div><dt className="inline font-medium">Chủ: </dt><dd className="inline">{ownerLine(sf)}{sf.owner ? ` · ${USER_ROLE_LABELS[sf.owner.role] ?? sf.owner.role}` : ''}{sf.owner?.isBlocked ? ' · đang bị khoá' : ''}</dd></div>
              <div><dt className="inline font-medium">Tạo: </dt><dd className="inline">{formatDate(sf.createdAt)}</dd></div>
              {sf.approvedAt && <div><dt className="inline font-medium">Duyệt: </dt><dd className="inline">{formatDateTime(sf.approvedAt)}</dd></div>}
            </dl>
            {canChangeOwner && (
              <div className="mt-2 space-y-1.5 border-t border-stone-100 pt-2" data-owner-change>
                <p className="text-xs font-medium">Giao cho người phụ trách khác</p>
                <UserPicker value={newOwner} onChange={setNewOwner} label="Chọn người làm chủ gian hàng" className="w-full" />
                <button type="button" onClick={() => void onChangeOwner()} disabled={!newOwner} {...busyAttrs} className={`${BTN_SECONDARY} ${BUSY_CLASS}`}>
                  Giao gian hàng
                </button>
                {ownerNotice && <Notice tone="success" role="status">{ownerNotice}</Notice>}
              </div>
            )}
            {sf.headerNote && <p className="mt-2 whitespace-pre-line break-words text-sm">{sf.headerNote}</p>}
            <div className="mt-2 flex items-center gap-3">
              {sf.avatarUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={sf.avatarUrl} src={sf.avatarUrl} alt={`Ảnh đại diện của ${sf.title}`} onError={hideBrokenImage} className="h-16 w-16 rounded-card border border-stone-200 object-cover" />
              )}
              {sf.coverUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={sf.coverUrl} src={sf.coverUrl} alt={`Ảnh bìa của ${sf.title}`} onError={hideBrokenImage} className="h-16 min-w-0 flex-1 rounded-card border border-stone-200 object-cover" />
              )}
              {!sf.avatarUrl && !sf.coverUrl && <p className="text-xs text-stone-500">Chưa có ảnh đại diện hay ảnh bìa.</p>}
            </div>
          </Section>

          <Section title={`Sản phẩm (${sf.itemCount})`}>
            {sf.collections.length === 0 || sf.itemCount === 0 ? (
              <p className="text-xs text-stone-500">Gian hàng chưa có sản phẩm nào.</p>
            ) : (
              <div className="space-y-2">
                {sf.collections.map((c) => (
                  <div key={c.id}>
                    <p className="text-xs font-semibold text-stone-700">{c.title}</p>
                    <ul className="mt-1 space-y-1">
                      {c.items.map((i) => (
                        <li key={i.id} className="break-words text-xs">
                          {i.productName}
                          {i.isHidden && ' · đang ẩn'}
                          {i.note && <span className="text-stone-500"> · “{i.note}”</span>}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </Section>
        </div>
      )}
      {dialog}
    </SideDrawer>
  );
}
