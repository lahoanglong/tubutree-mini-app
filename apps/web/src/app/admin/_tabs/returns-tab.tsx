'use client';

import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { readSearchFor, readUrlChoice, urlSearchValue, useSearchPersistence, useUrlParams } from '@/lib/admin-url-filters';
import { mergeQueuePages, nextPageParam, listReturnRequests } from '@/lib/admin-client';
import { ReturnRow } from '@/components/admin/return-request-row';
import { useDebounced } from '@/lib/use-debounced';
import { searchEmptyHint } from '@/components/admin/search-empty-hint';
import { FIELD_CLASS, ListSkeleton, LoadError, TOUCH_H } from '@/components/admin/ui';
import { QueueMoreNotice, Empty, LoadMoreButton } from './shared';

export type ReturnsFilter = 'REQUESTED' | 'TO_RECEIVE' | 'APPROVED' | 'REJECTED' | '';

const RETURNS_FILTER_LABELS: Record<ReturnsFilter, string> = {
  REQUESTED: 'Chờ duyệt',
  TO_RECEIVE: 'Chờ nhận hàng về',
  APPROVED: 'Đã duyệt',
  REJECTED: 'Đã từ chối',
  '': 'Tất cả trạng thái',
};

export function ReturnsTab({
  ownerId,
  canReview = true,
  canReceive = true,
  initialFilter = 'REQUESTED',
  defaultFilter = 'REQUESTED',
}: {
  /** Tài khoản đang xem: chỉ chuỗi tìm đã giữ cho đúng tài khoản này mới được khôi phục. */
  ownerId?: string;
  canReview?: boolean;
  canReceive?: boolean;
  initialFilter?: ReturnsFilter;
  /** Bộ lọc tab dùng khi không có hạt giống từ hộp thư việc; khác `initialFilter` khi mở từ thẻ như "Chờ nhận hàng về". */
  defaultFilter?: ReturnsFilter;
}) {
  // Mục "Tất cả trạng thái" có giá trị rỗng, trên URL ghi là `all` để phân biệt với "chưa chọn".
  const [filter, setFilter] = useState<ReturnsFilter>(() => {
    const fromUrl = readUrlChoice('status', [...Object.keys(RETURNS_FILTER_LABELS).filter(Boolean), 'all'], '');
    return fromUrl === 'all' ? '' : fromUrl ? (fromUrl as ReturnsFilter) : initialFilter;
  });
  const [searchInput, setSearchInput] = useState(() => readSearchFor('returns', ownerId));
  const search = useDebounced(searchInput.trim(), 300);
  useSearchPersistence('returns', search);
  useUrlParams({ status: filter === defaultFilter ? '' : filter || 'all', q: urlSearchValue(search) });
  // Lời lỗi của Từ chối / "Đã nhận hàng về" nằm ở đây, ngoài từng hàng: tab lọc mặc định "Chờ duyệt", yêu cầu bị admin khác xử lý trước thì tải lại làm hàng rời bộ lọc và lời lỗi vẫn còn.
  const [actionError, setActionError] = useState<string | null>(null);
  // Trước đây 1 trang (mặc định 20 của BE) và vứt meta → quá 20 yêu cầu thì các yêu cầu CŨ NHẤT (sát hạn
  // 7 ngày nhất) biến mất im lặng. Nay "Tải thêm" + hiện tổng.
  const oldestFirst = filter === 'REQUESTED' || filter === 'TO_RECEIVE';
  const q = useInfiniteQuery({
    queryKey: ['admin-returns', filter, search],
    queryFn: ({ pageParam }) =>
      listReturnRequests(filter || undefined, pageParam, undefined, oldestFirst ? 'asc' : undefined, search || undefined),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageParam(last.meta),
  });
  const pending = oldestFirst;
  const view = mergeQueuePages(q.data?.pages, pending);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            aria-label="Tìm yêu cầu đổi/trả theo mã đơn hoặc SĐT khách"
            placeholder="Mã đơn hoặc SĐT khách"
            maxLength={100}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className={`${FIELD_CLASS} ${TOUCH_H} w-full sm:w-56`}
          />
          <select
            aria-label="Lọc yêu cầu đổi/trả theo trạng thái"
            value={filter}
            onChange={(e) => setFilter(e.target.value as ReturnsFilter)}
            className={`${FIELD_CLASS} ${TOUCH_H}`}
          >
            {(Object.keys(RETURNS_FILTER_LABELS) as ReturnsFilter[]).map((s) => (
              <option key={s} value={s}>
                {RETURNS_FILTER_LABELS[s]}
              </option>
            ))}
          </select>
        </div>
        <span className="text-xs text-stone-500">
          Khách trả theo dòng và số lượng. Duyệt: xem số tiền tính sẵn rồi xác nhận (hoàn tiền, đảo điểm/hoa hồng);
          bấm &quot;Đã nhận hàng về&quot; khi hàng về kho (kiểm tồn trên Pancake đã cộng lại hàng trả chưa; chỉ nhập kho trên Pancake nếu phiếu hoàn không tự cộng. Tồn kho Tubu lấy theo Pancake).
        </span>
      </div>
      {q.data && (
        <p className="mt-2 text-xs text-stone-500">
          {view.label} yêu cầu{pending ? ' · cũ nhất trước' : ''}
        </p>
      )}
      <QueueMoreNotice pending={pending} view={view} noun="yêu cầu" />

      <div className="mt-3 space-y-3">
        {q.isError && <LoadError message="Không tải được danh sách yêu cầu đổi/trả." onRetry={() => q.refetch()} />}
        {actionError && <p role="alert" className="text-sm text-danger-fg">{actionError}</p>}
        {q.isLoading && <ListSkeleton label="Đang tải danh sách yêu cầu" rows={3} className="h-24" />}
        {view.items.map((r) => <ReturnRow key={r.id} item={r} canReview={canReview} canReceive={canReceive} onActionError={setActionError} />)}
        {q.data && view.items.length === 0 && <Empty>{search ? `Không có yêu cầu đổi/trả nào khớp "${search}". ${searchEmptyHint(search, { phoneMasked: false }) ?? ''}`.trim() : 'Không có yêu cầu đổi/trả nào.'}</Empty>}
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
