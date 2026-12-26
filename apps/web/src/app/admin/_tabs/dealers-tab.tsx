'use client';

import { useEffect, useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { settleWithin } from '@/lib/settle-within';
import { reloadWhenStale } from '@/lib/stale-write-rejection';
import { listDealerApps, reviewDealerApp, mergeQueuePages, nextPageParam, type DealerApp, invalidateInbox } from '@/lib/admin-client';
import { useConfirm } from '@/components/admin/confirm-dialog';
import { DealerTierSelect } from '@/components/admin/dealer-tier-select';
import { BTN_DANGER_OUTLINE, BTN_LINK, BTN_PRIMARY, chipClass, ListSkeleton, LoadError, Notice } from '@/components/admin/ui';
import { DealerAppImage } from '@/components/admin/dealer-app-image';
import { DealerTiersSection } from '@/components/admin/dealer-tiers-section';
import { SideDrawer } from '@/components/admin/side-drawer';
import { RowMenu } from '@/app/merchant/row-menu';
import { DEALER_APP_FILTERS, dealerAppStatusLabel } from '@/lib/dealer-applications';
import { actionErrorText } from '@/lib/admin-error-text';
import { QueueMoreNotice, Empty, LoadMoreButton, BUSY_CLASS } from './shared';

const PAPERS = [
  { has: 'hasCccdFront', field: 'cccdFront', label: 'CCCD trước' },
  { has: 'hasCccdBack', field: 'cccdBack', label: 'CCCD sau' },
  { has: 'hasStoreFront', field: 'storeFront', label: 'Mặt tiền cửa hàng' },
] as const;

export function DealersTab() {
  const [filter, setFilter] = useState('PENDING');
  // Lời lỗi của lệnh duyệt/từ chối nằm ở đây, ngoài từng hàng: tải lại danh sách làm hàng đã bị xử lý biến mất thì lời lỗi vẫn còn.
  const [reviewError, setReviewError] = useState<string | null>(null);
  // Phân trang thật + "Tải thêm": trước đây chỉ lấy 1 trang (limit 100) và vứt meta → quá 100 hồ sơ thì
  // phần cũ nhất (chờ lâu nhất) biến mất khỏi màn hình mà không ai biết.
  const q = useInfiniteQuery({
    queryKey: ['admin-dealers', filter],
    queryFn: ({ pageParam }) =>
      listDealerApps(filter || undefined, pageParam, undefined, filter === 'PENDING' ? 'asc' : undefined),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageParam(last.meta),
  });
  const pending = filter === 'PENDING';
  const view = mergeQueuePages(q.data?.pages, pending);
  const [tiers, setTiers] = useState<{ create: boolean } | null>(null);
  const [tierDirty, setTierDirty] = useState(false);
  const [tierSaving, setTierSaving] = useState(false);
  const closeTiers = () => {
    if (tierSaving) return;
    setTiers(null);
    setTierDirty(false);
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <div role="group" aria-label="Lọc hồ sơ đại lý theo trạng thái" className="flex min-w-0 flex-1 gap-2 overflow-x-auto">
          {DEALER_APP_FILTERS.map((f) => (
            <button key={f.value || 'all'} type="button" aria-pressed={filter === f.value} onClick={() => setFilter(f.value)} className={`${chipClass(filter === f.value)} shrink-0`}>
              {f.label}
            </button>
          ))}
        </div>
        {q.data && view.items.length > 0 && (
          <p className="order-last w-full text-xs text-stone-500 sm:order-none sm:w-auto">
            {view.label} hồ sơ{pending ? ' · cũ nhất trước' : ''}
          </p>
        )}
        <RowMenu
          showLabel
          label="Thêm"
          items={[
            { label: 'Bậc đại lý', onSelect: () => setTiers({ create: false }) },
            { label: 'Thêm bậc', onSelect: () => setTiers({ create: true }) },
          ]}
        />
      </div>
      {tiers && (
        <SideDrawer title="Bậc đại lý" onClose={closeTiers} dirty={tierDirty && !tierSaving}>
          <DealerTiersSection startCreating={tiers.create} onDirtyChange={setTierDirty} onSavingChange={setTierSaving} />
        </SideDrawer>
      )}
      <QueueMoreNotice pending={pending} view={view} noun="hồ sơ" />
      <div className="mt-2 space-y-2">
        {q.isError && <LoadError message="Không tải được danh sách hồ sơ đại lý." onRetry={() => q.refetch()} />}
        {reviewError && <p role="alert" className="text-sm text-danger-fg">{reviewError}</p>}
        {q.isLoading && <ListSkeleton label="Đang tải danh sách hồ sơ" rows={3} className="h-24" />}
        {view.items.map((a) => <DealerRow key={a.id} app={a} onReviewError={setReviewError} />)}
        {q.data && view.items.length === 0 && <Empty>{pending ? 'Chưa có hồ sơ nào chờ duyệt.' : 'Không có hồ sơ ở trạng thái này.'}</Empty>}
      </div>
      <LoadMoreButton
        hasMore={view.hasMore}
        loading={q.isFetchingNextPage}
        onClick={() => q.fetchNextPage()}
        error={q.isFetchNextPageError}
      />
    </div>
  );
}

function DealerRow({ app: a, onReviewError }: { app: DealerApp; onReviewError: (text: string | null) => void }) {
  const qc = useQueryClient();
  const [tierId, setTierId] = useState('');
  const [papersOpen, setPapersOpen] = useState(false);
  const papers = PAPERS.filter((p) => a[p.has]);
  const { ask, dialog } = useConfirm();
  // Ref vì `isPending` chỉ đúng sau lần vẽ kế: hai cú chạm sát nhau vẫn gửi cả hai lệnh. Giữ tới khi lệnh VÀ lần tải lại danh sách xong (`onSettled`).
  const acting = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // Số Chờ duyệt trên chip và hộp việc cùng đổi theo danh sách.
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['admin-dealers'] }), invalidateInbox(qc)]);
  const review = useMutation({
    mutationFn: ({ approve, reason }: { approve: boolean; reason?: string }) =>
      reviewDealerApp(a.id, approve, approve ? tierId.trim() || undefined : undefined, approve ? undefined : reason),
    onMutate: () => onReviewError(null),
    onSuccess: () => settleWithin(refresh()),
    onError: (e) => {
      // Lời lỗi ở cấp danh sách, không ở hàng: tải lại làm hàng đã bị xử lý biến mất thì lời lỗi vẫn còn.
      onReviewError(actionErrorText(e));
      // Hồ sơ đã bị admin khác xử lý (400 "Đơn đã được xử lý", 404, 409): chờ tải lại danh sách rồi mới nhả khoá, kẻo bấm lại ra đúng lỗi cũ. Lệnh này không có
      // DTO kiểm dữ liệu nhập (lý do chỉ @IsOptional, nút Duyệt cần chọn bậc) nên 400 vẫn là dữ liệu cũ. Quy tắc 400/404/409 chỉ quyết định việc CHỜ tải lại trước khi nhả khoá:
      // lỗi khác nhả ngay và ở đây chỉ hỏi lại hộp việc; trên production MutationCache vẫn làm cũ mọi khoá `admin-*` (kể cả danh sách hồ sơ) ở lỗi khác.
      const reload = reloadWhenStale(e, refresh);
      if (reload) return reload;
      void invalidateInbox(qc);
      return undefined;
    },
    onSettled: () => {
      acting.current = false;
    },
  });
  const approve = () => {
    if (acting.current) return;
    acting.current = true;
    review.mutate({ approve: true });
  };
  // Từ chối là trạng thái cuối và lý do được gửi nguyên văn cho người nộp, nên bắt admin tự viết.
  // API báo lỗi (vd hồ sơ vừa bị admin khác xử lý) thì mở lại hộp với lý do đã gõ, không bắt gõ lại, trừ khi tải lại đã làm hàng này biến mất.
  const askReject = async () => {
    if (acting.current) return;
    let initial = '';
    let error: string | undefined;
    for (;;) {
      const reason = await ask({
        title: 'Từ chối hồ sơ đại lý',
        message: `Từ chối hồ sơ "${a.businessName}"? Không mở lại được: người nộp phải nộp lại từ đầu và sẽ nhận lý do bạn nhập dưới đây.`,
        confirmLabel: 'Từ chối hồ sơ',
        cancelLabel: 'Giữ lại',
        tone: 'danger',
        input: { label: 'Lý do từ chối (gửi cho người nộp)', placeholder: 'Ví dụ: ảnh CCCD mặt sau bị mờ, nộp lại giúp', required: true, initial, error },
      });
      if (!reason) return;
      acting.current = true;
      try {
        await review.mutateAsync({ approve: false, reason });
        return;
      } catch (e) {
        if (!alive.current) return;
        initial = reason;
        error = actionErrorText(e);
      }
    }
  };

  return (
    <div className="rounded-card border border-stone-200 bg-stone-0 p-3">
      <div className="flex justify-between gap-2">
        <div className="min-w-0">
          <span className="block break-words font-medium text-stone-900">{a.businessName}</span>
          <div className="break-words text-sm text-stone-600">
            {a.ownerName} · {a.phone} <span className="hidden sm:inline">· </span>
            <span className="block sm:inline">{a.address}</span>
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end text-xs text-stone-500">
          {dealerAppStatusLabel(a.status)}
          {papers.length > 0 && (
            <button type="button" aria-expanded={papersOpen} onClick={() => setPapersOpen((v) => !v)} className={BTN_LINK}>
              {papersOpen ? 'Ẩn giấy tờ' : 'Xem giấy tờ'}
            </button>
          )}
        </div>
      </div>
      {a.applicantAffiliateRevoked && (
        <div className="mt-1">
          <Notice tone="warning">Người này từng bị thu hồi quyền CTV. Duyệt hồ sơ không mở lại quyền rút hoa hồng.</Notice>
        </div>
      )}
      {papersOpen && (
        <div className="mt-2 flex flex-wrap gap-3">
          {papers.map((p) => (
            <DealerAppImage key={p.field} appId={a.id} field={p.field} label={p.label} />
          ))}
        </div>
      )}
      {a.status === 'PENDING' && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <DealerTierSelect value={tierId} onChange={setTierId} className="min-w-0 flex-1" />
          <button
            onClick={approve}
            disabled={!tierId.trim()}
            aria-busy={review.isPending || undefined}
            aria-disabled={review.isPending || undefined}
            title={!tierId.trim() ? 'Cần chọn bậc đại lý để duyệt' : undefined}
            className={`${BTN_PRIMARY} ${BUSY_CLASS}`}
          >
            Duyệt
          </button>
          <button
            onClick={askReject}
            aria-busy={review.isPending || undefined}
            aria-disabled={review.isPending || undefined}
            className={`${BTN_DANGER_OUTLINE} ${BUSY_CLASS}`}
          >
            Từ chối
          </button>
        </div>
      )}
      {dialog}
    </div>
  );
}
