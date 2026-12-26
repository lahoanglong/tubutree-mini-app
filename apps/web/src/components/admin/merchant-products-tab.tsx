'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Leaf, X } from 'lucide-react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  confirmMerchantConsignment,
  listLinkedMerchantProducts,
  listPendingMerchantProducts,
  reviewMerchantProduct,
  unlinkMerchantProduct,
  mergeQueuePages,
  nextPageParam,
  ADMIN_QUEUE_PAGE_SIZE,
  MERCHANT_PENDING_PAGE_SIZE,
  type AdminLinkedMerchantProduct,
  type AdminPendingProduct,
  type PancakeLinkPreview,
} from '@/lib/admin-client';
import { ApiError } from '@/lib/client-api';
import { errorStatus } from '@tubutree/app-core/api/error-status';
import { settleWithin } from '@/lib/settle-within';
import { isStaleWriteRejection, reloadWhenStale } from '@/lib/stale-write-rejection';
import { usePressLock } from '@/lib/use-press-lock';
import { AdminImage } from './admin-image';
import { formatVnd } from '@/lib/shop-client';
import { formatDate } from '@/lib/format-date';
import { BTN_SECONDARY, BTN_XS_DANGER, BTN_XS_PRIMARY, BTN_XS_SECONDARY, FIELD_XS, Notice, TOUCH_H, ToneBadge, chipClass, LoadError, Field, ListSkeleton } from './ui';
import { actionErrorText } from '@/lib/admin-error-text';

const BUSY_CLASS = 'aria-disabled:opacity-60';

/**
 * "Duyệt SP đối tác" — P0 A6-07 (docs/audit-2026-09/06-web.md): API `/admin/merchant-products/pending`
 * trả `{data, meta}` (paginated(), admin.service.ts) nhưng bản cũ khai kiểu mảng trần rồi gọi `.map`
 * thẳng lên response → TypeError, cả trang admin rơi vào app/error.tsx; tiêu đề luôn hiện "(0)".
 *
 * Tách riêng thành file này (như dealer-claims-tab.tsx/pos-screen.tsx) để test được độc lập, và sửa
 * ĐÚNG theo pattern đã dùng cho tab Đại lý/Đổi-Trả trong admin/page.tsx: `listPendingMerchantProducts`
 * giờ trả `Page<T>` thật (asPage() ở admin-client.ts) + useInfiniteQuery + mergeQueuePages + "Tải thêm".
 * Endpoint này không nhận tham số `order` (PaginationQuery thường, khác DealerAppsQuery/
 * ReturnRequestsQuery) nên không dùng "cũ nhất lên đầu" — chỉ mergeQueuePages(pages, false).
 */
export function MerchantProductsTab({ focusConsignment = false }: { focusConsignment?: boolean }) {
  const q = useInfiniteQuery({
    queryKey: ['admin-merchant-products-pending'],
    queryFn: ({ pageParam }) => listPendingMerchantProducts(pageParam, MERCHANT_PENDING_PAGE_SIZE),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageParam(last.meta),
  });
  const view = mergeQueuePages(q.data?.pages, false);
  const more = usePressLock(() => (q.isFetchingNextPage ? undefined : q.fetchNextPage()));
  const [conflict, setConflict] = useState<ReviewConflict | null>(null);
  const refreshing = q.isFetching && !q.isFetchingNextPage;
  // Dòng còn trên danh sách mới thì lời giải thích nằm ngay dưới nút của dòng đó; dòng đã biến mất (admin khác xử lý rồi) thì giữ lời giải thích ở đây.
  const conflictRowGone = !!conflict && !view.items.some((i) => i.id === conflict.id);

  return (
    <div>
      <h3 className="sr-only">Sản phẩm đối tác gửi duyệt{q.data ? ` (${view.total})` : ''}</h3>
      {conflict && conflictRowGone && (
        <div className="mb-4">
          <Notice tone="warning" role="alert">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0">
                <strong>{conflict.name}</strong>: {conflict.message}
              </span>
              <button type="button" onClick={() => setConflict(null)} className={BTN_XS_SECONDARY}>
                Đóng
              </button>
            </div>
          </Notice>
        </div>
      )}
      <div className="space-y-4">
        {q.isLoading && <ListSkeleton label="Đang tải danh sách sản phẩm gian hàng" rows={4} className="h-16" />}
        {q.isError && <LoadError onRetry={() => q.refetch({ cancelRefetch: false })} retrying={q.isFetching}>Không tải được danh sách sản phẩm đối tác.</LoadError>}
        {q.data && view.items.length === 0 && (
          <p className="py-2 text-sm text-stone-500">Không có sản phẩm đối tác nào đang chờ duyệt.</p>
        )}
        {view.items.map((p) => (
          <MerchantProductRow key={p.id} item={p} refreshing={refreshing} onConflict={setConflict} />
        ))}
      </div>
      {view.hasMore && (
        <div className="mt-3 text-center">
          <button
            type="button"
            onClick={more.press}
            aria-busy={more.busy || q.isFetchingNextPage || undefined}
            aria-disabled={more.busy || q.isFetchingNextPage || undefined}
            className={`${BTN_SECONDARY} ${BUSY_CLASS}`}
          >
            {q.isFetchingNextPage ? 'Đang tải…' : 'Tải thêm'}
          </button>
          {q.isFetchNextPageError && <p className="mt-1 text-xs text-danger-fg">Không tải thêm được, thử lại.</p>}
        </div>
      )}
      <LinkedMerchantProducts focusConsignment={focusConsignment} listSettled={!q.isLoading} />
    </div>
  );
}

/** Khối "Tubu giao hộ" ở màn duyệt: biến thể Pancake và sản phẩm đang giữ nó sẽ bị chuyển khi bấm Duyệt (R2-MERCHANT-1). */
function PancakeLinkPanel({ link, storeTitle }: { link: PancakeLinkPreview; storeTitle: string }) {
  const v = link.variation;
  const o = link.origin;
  const brand = o ? (o.brandName ?? o.brand) : '';
  return (
    <div className="mt-3 space-y-2 border-t border-stone-200 pt-3 text-xs text-stone-700">
      <p>
        <strong className="text-stone-900">Mã Pancake {link.code}</strong>
        {v && (
          <>
            {' '}
            · biến thể {v.name} · giá {formatVnd(v.salePrice ?? v.retailPrice)} · tồn kho Tubu {v.stock} sp
          </>
        )}
      </p>
      {link.state === 'LINKED' && <p>Biến thể đã thuộc sản phẩm này (đối tác sửa nội dung, duyệt lại không chuyển gì).</p>}
      {link.state === 'UNAVAILABLE' && (
        <Notice tone="danger" role="alert">
          Không liên kết được: {link.reason} Hãy từ chối kèm lý do để đối tác nhập mã khác hoặc tự giao.
        </Notice>
      )}
      {o && link.state === 'AVAILABLE' && (
        <p>
          Đang thuộc sản phẩm Tubu không bán: <strong>{o.name}</strong> ({brand}). Duyệt thì biến thể chuyển sang gian hàng “{storeTitle}”.
        </p>
      )}
      {o && link.state === 'TAKEOVER' && (
        <Notice tone="warning" role="alert">
          <p>
            Duyệt sẽ chuyển biến thể đang bán của <strong>{o.name}</strong> (thương hiệu {brand}) sang gian hàng{' '}
            <strong>“{storeTitle}”</strong>: tồn kho {v?.stock ?? 0} sp, đã bán {o.sold}, {o.reviewCount} đánh giá.{' '}
            {o.otherVariations === 0
              ? 'Sản phẩm gốc không còn biến thể nào nên sẽ bị tắt bán (trang sản phẩm, đánh giá, yêu thích không còn hiện).'
              : `Sản phẩm gốc vẫn bán ${o.otherVariations} biến thể còn lại.`}
          </p>
          <p className="mt-1 font-semibold">
            {link.brandMatchesStore
              ? `Gian hàng là chủ thương hiệu ${brand}.`
              : `Gian hàng “${storeTitle}” không phải chủ thương hiệu ${brand}: chỉ duyệt khi đã có thoả thuận giao hàng này cho gian hàng.`}
          </p>
          <p className="mt-1">Gỡ liên kết sau này (hoặc từ chối khi đối tác sửa nội dung) trả biến thể về sản phẩm gốc.</p>
        </Notice>
      )}
    </div>
  );
}

/**
 * "Đang liên kết mã Pancake": chip "Chờ xác nhận ký gửi" lọc đúng các liên kết nhận lại hàng Tubu đang bán mà admin chưa xác nhận
 * (cùng điều kiện số trên "Việc cần xử lý"). `focusConsignment`: mở từ "Việc cần xử lý" hay từ bảng kê đối soát thì vào thẳng chip
 * này và cuộn tới đây — danh sách nằm dưới hàng sản phẩm chờ duyệt.
 */
function LinkedMerchantProducts({ focusConsignment, listSettled }: { focusConsignment: boolean; listSettled: boolean }) {
  const [filter, setFilter] = useState<'ALL' | 'PENDING'>(focusConsignment ? 'PENDING' : 'ALL');
  const [notice, setNotice] = useState<LinkNotice | null>(null);
  const section = useRef<HTMLElement>(null);
  // Chỉ cuộn khi danh sách chờ duyệt phía trên đã tải xong: cuộn lúc mount thì khối còn ở vị trí thấp hơn lúc sau và trượt khỏi màn hình điện thoại.
  useEffect(() => {
    if (!focusConsignment || !listSettled) return;
    const el = section.current;
    el?.focus?.({ preventScroll: true });
    el?.scrollIntoView?.({ block: 'start' });
  }, [focusConsignment, listSettled]);
  const q = useQuery({
    queryKey: ['admin-merchant-products-linked', filter],
    queryFn: () => listLinkedMerchantProducts(1, ADMIN_QUEUE_PAGE_SIZE, filter === 'PENDING' ? 'PENDING' : undefined),
  });
  const pendingQ = useQuery({
    queryKey: ['admin-merchant-products-linked', 'PENDING', 'count'],
    queryFn: () => listLinkedMerchantProducts(1, 1, 'PENDING'),
  });
  const rows = q.data?.data ?? [];
  const pendingCount = pendingQ.data?.meta.total ?? 0;
  const failed = q.isError || pendingQ.isError;
  if (!focusConsignment && filter === 'ALL' && rows.length === 0 && pendingCount === 0 && !failed && !notice) return null;
  return (
    <section ref={section} tabIndex={-1} className="mt-8 scroll-mt-20 outline-none lg:scroll-mt-4" aria-label="Sản phẩm đối tác đang liên kết mã Pancake">
      <h3 className="text-base font-semibold text-stone-900">
        {filter === 'PENDING' ? 'Hàng ký gửi chờ xác nhận' : 'Đang liên kết mã Pancake'}
        {q.data ? ` (${q.data.meta.total})` : ''}
      </h3>
      <p className="mt-1 text-xs text-stone-500">
        Sản phẩm đối tác &quot;Tubu giao hộ&quot; đang dùng chung mã hàng trong kho Tubu. Gỡ liên kết thì mã hàng trả về sản phẩm gốc và sản phẩm đối tác ngừng bán.
        Liên kết nhận lại hàng Tubu đang bán chỉ được tính tiền cho đối tác sau khi bạn xác nhận đó là hàng ký gửi.
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" aria-pressed={filter === 'ALL'} onClick={() => setFilter('ALL')} className={chipClass(filter === 'ALL')}>
          Tất cả
        </button>
        <button type="button" aria-pressed={filter === 'PENDING'} onClick={() => setFilter('PENDING')} className={chipClass(filter === 'PENDING')}>
          Chờ xác nhận ký gửi{pendingCount > 0 ? ` (${pendingCount})` : ''}
        </button>
      </div>
      {notice && (
        <div className="mt-2">
          <Notice tone="warning" role="alert">
            <strong>{notice.name}</strong>: {notice.message} Danh sách đã được tải lại.
          </Notice>
        </div>
      )}
      {q.isError && <LoadError onRetry={() => q.refetch({ cancelRefetch: false })} retrying={q.isFetching}>Không tải được danh sách đang liên kết.</LoadError>}
      {pendingQ.isError && !q.isError && <LoadError onRetry={() => pendingQ.refetch({ cancelRefetch: false })} retrying={pendingQ.isFetching}>Không đếm được hàng chờ xác nhận ký gửi.</LoadError>}
      {q.data && rows.length === 0 && (
        <p className="mt-2 text-sm text-stone-500">
          {filter === 'PENDING' ? 'Không còn liên kết nào chờ xác nhận hàng ký gửi.' : 'Chưa có sản phẩm đối tác nào liên kết mã Pancake.'}
        </p>
      )}
      <div className="mt-3 space-y-3">
        {rows.map((l) => (
          <LinkedRow key={l.id} link={l} onStale={setNotice} />
        ))}
      </div>
    </section>
  );
}

/** Lời báo khi lệnh trên một liên kết bị từ chối vì dữ liệu đã cũ: đứng ở cấp danh sách để còn đọc được sau khi dòng biến mất. */
interface LinkNotice {
  name: string;
  message: string;
}

function LinkedRow({ link: l, onStale }: { link: AdminLinkedMerchantProduct; onStale: (n: LinkNotice | null) => void }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const acting = useRef(false);
  const reload = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['admin-merchant-products-linked'] }),
      qc.invalidateQueries({ queryKey: ['admin-merchant-products-pending'] }),
    ]);
  const mut = useMutation({
    mutationFn: () => unlinkMerchantProduct(l.product.id, reason.trim()),
    onMutate: () => onStale(null),
    onSuccess: () => settleWithin(reload()),
    onError: (e) => {
      if (!isStaleWriteRejection(e)) return undefined;
      onStale({ name: l.product.name, message: actionErrorText(e) });
      return reloadWhenStale(e, reload);
    },
    onSettled: () => {
      acting.current = false;
    },
  });
  const submit = () => {
    if (acting.current || !reason.trim()) return;
    acting.current = true;
    mut.mutate();
  };
  return (
    <div className="rounded-card border border-stone-200 bg-stone-0 p-3 text-xs text-stone-700 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-stone-900">
            {l.product.name} · {l.product.storefront?.title ?? 'Gian hàng'}
          </p>
          <p className="mt-0.5">
            Mã {l.variation.pancakeId} ({l.variation.name}) · tồn kho Tubu {l.variation.stock} sp · liên kết{' '}
            {formatDate(l.linkedAt)}
          </p>
          <p className="mt-0.5 text-stone-500">
            Sản phẩm gốc:{' '}
            {l.originProduct ? `${l.originProduct.name} (${l.originProduct.brand})` : 'không rõ (liên kết cũ — gỡ tay cần kỹ thuật)'}
          </p>
        </div>
        {!open ? (
          <button type="button" onClick={() => setOpen(true)} className={BTN_XS_DANGER} disabled={!l.originProduct}>
            Gỡ liên kết
          </button>
        ) : (
          <div className="flex w-full flex-col gap-1.5 sm:w-auto">
            <Field label="Lý do gỡ (gửi đối tác)" className="w-full sm:w-56">
              <input
                type="text"
                aria-label="Lý do gỡ liên kết (gửi đối tác)"
                placeholder="Lý do gỡ (gửi đối tác)..."
                maxLength={300}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className={`${FIELD_XS} w-full`}
              />
            </Field>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={submit}
                disabled={!reason.trim()}
                aria-busy={mut.isPending || undefined}
                aria-disabled={mut.isPending || undefined}
                className={`${TOUCH_H} rounded-control bg-danger-fg px-2.5 py-1 text-xs font-semibold text-stone-0 hover:brightness-90 disabled:opacity-50 ${BUSY_CLASS}`}
              >
                {mut.isPending ? 'Đang gỡ…' : 'Xác nhận gỡ'}
              </button>
              <button type="button" onClick={() => setOpen(false)} className={BTN_XS_SECONDARY}>
                Huỷ
              </button>
            </div>
          </div>
        )}
      </div>
      {l.takeover && <ConsignmentConfirm link={l} onStale={onStale} />}
      {mut.isError && !isStaleWriteRejection(mut.error) && <p className="mt-2 text-danger-fg">{actionErrorText(mut.error)}</p>}
    </div>
  );
}

function ComparedImage({ src, alt }: { src: string | null; alt: string }) {
  if (!src) return <span className="text-stone-600">—</span>;
  return <AdminImage src={src} alt={alt} className="mt-1 inline-block h-16 w-16 rounded-control border border-stone-200 object-cover align-middle" />;
}

/** Bản sửa của sản phẩm ĐANG BÁN: khách vẫn thấy cột "Đang bán" cho tới khi admin duyệt cột "Bản sửa" (R3-MERCHANT-4). */
function EditComparison({ live, next }: { live: NonNullable<AdminPendingProduct['live']>; next: AdminPendingProduct }) {
  const rows: { label: string; before: string | null; after: string | null; image?: boolean }[] = [
    { label: 'Tên', before: live.name, after: next.name },
    { label: 'Mô tả ngắn', before: live.shortDesc, after: next.shortDesc ?? null },
    { label: 'Mô tả', before: live.description, after: next.description },
    { label: 'Ảnh', before: live.thumbnail, after: next.thumbnail, image: true },
  ];
  return (
    <div className="mt-3 border-t border-stone-200 pt-3 text-xs text-stone-700">
      <p className="mb-2 text-stone-500">Khách vẫn thấy nội dung &quot;Đang bán&quot; cho tới khi bạn duyệt bản sửa.</p>
      <div className="space-y-2">
        {rows
          .filter((r) => (r.before ?? '') !== (r.after ?? ''))
          .map((r) => (
            <div key={r.label} className="grid gap-1 sm:grid-cols-2 sm:gap-3">
              <p className="min-w-0 break-words">
                <strong className="text-stone-900">{r.label} · Đang bán:</strong>{' '}
                {r.image ? <ComparedImage src={r.before} alt="Ảnh đang bán" /> : <span className="line-clamp-3 text-stone-600">{r.before || '—'}</span>}
              </p>
              <p className="min-w-0 break-words rounded-control bg-warning-bg px-2 py-1 text-warning-fg">
                <strong>{r.label} · Bản sửa:</strong>{' '}
                {r.image ? <ComparedImage src={r.after} alt="Ảnh bản sửa" /> : <span className="line-clamp-3">{r.after || '—'}</span>}
              </p>
            </div>
          ))}
      </div>
    </div>
  );
}

/**
 * Liên kết nhận lại mã của sản phẩm Tubu đang bán: hàng đang có trong kho có thể là hàng Tubu đã mua, nên chỉ đối soát tự động
 * cho gian hàng sau khi admin đối chiếu tồn lúc liên kết và xác nhận đó là hàng ký gửi.
 */
function ConsignmentConfirm({ link: l, onStale }: { link: AdminLinkedMerchantProduct; onStale: (n: LinkNotice | null) => void }) {
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  const acting = useRef(false);
  const reload = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['admin-merchant-products-linked'] }),
      qc.invalidateQueries({ queryKey: ['admin-ops-inbox'] }),
    ]);
  const mut = useMutation({
    mutationFn: () => confirmMerchantConsignment(l.id),
    onMutate: () => onStale(null),
    onSuccess: () => settleWithin(reload()).then(() => setAsking(false)),
    onError: (e) => {
      if (!isStaleWriteRejection(e)) return undefined;
      onStale({ name: l.product.name, message: actionErrorText(e) });
      return reloadWhenStale(e, reload);
    },
    onSettled: () => {
      acting.current = false;
    },
  });
  const submit = () => {
    if (acting.current) return;
    acting.current = true;
    mut.mutate();
  };
  const store = l.product.storefront?.title ?? 'gian hàng';
  return (
    <div className="mt-2 rounded-control border border-stone-200 bg-stone-50 p-2.5">
      <p>
        Nhận lại mã của sản phẩm Tubu đang bán · Tồn lúc liên kết: {l.stockAtLink ?? '—'} sp
      </p>
      {l.consignmentConfirmedAt ? (
        <p className="mt-0.5 text-stone-500">
          Đã xác nhận hàng ký gửi {formatDate(l.consignmentConfirmedAt)} — đơn đặt từ mốc này vào đối soát của {store}.
        </p>
      ) : (
        <>
          <p className="mt-0.5 text-stone-500">
            Chưa đối soát tự động: xác nhận khi số hàng này là hàng ký gửi của {store}, không phải hàng Tubu đã mua.
          </p>
          {!asking ? (
            <button type="button" onClick={() => setAsking(true)} className={`${BTN_XS_SECONDARY} mt-2`}>
              Xác nhận hàng ký gửi
            </button>
          ) : (
            <div className="mt-2 space-y-1.5">
              <p className="font-medium text-stone-900">Đơn đặt từ lúc xác nhận sẽ vào đối soát của {store}. Không hoàn tác được.</p>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={submit}
                  aria-busy={mut.isPending || undefined}
                  aria-disabled={mut.isPending || undefined}
                  className={`${BTN_XS_PRIMARY} ${BUSY_CLASS}`}
                >
                  {mut.isPending ? 'Đang xác nhận…' : 'Xác nhận ký gửi'}
                </button>
                <button type="button" onClick={() => setAsking(false)} className={BTN_XS_SECONDARY}>
                  Huỷ
                </button>
              </div>
            </div>
          )}
        </>
      )}
      {mut.isError && !isStaleWriteRejection(mut.error) && <p className="mt-1 text-danger-fg">{actionErrorText(mut.error)}</p>}
    </div>
  );
}

/** Lời giải thích khi API trả 409: danh sách đã tự tải lại nên câu nào cũng chốt bằng việc kiểm tra lại rồi mới duyệt. */
const REVIEW_CONFLICT_COPY: Record<string, string> = {
  MERCHANT_PRODUCT_ALREADY_REVIEWED: 'Sản phẩm này đã được admin khác xử lý (duyệt hoặc từ chối). Danh sách đã được tải lại.',
  MERCHANT_PRODUCT_CONTENT_CHANGED:
    'Đối tác vừa sửa sản phẩm này sau lúc bạn mở danh sách. Danh sách đã được tải lại — xem lại nội dung mới rồi mới duyệt.',
  MERCHANT_PRODUCT_EDIT_STALE:
    'Bản sửa này đã được xử lý hoặc đối tác vừa sửa tiếp. Danh sách đã được tải lại — xem lại bản mới (nếu còn) rồi mới duyệt.',
};

export interface ReviewConflict {
  id: string;
  name: string;
  message: string;
}

/**
 * `Product.ingredients` là cột Json: dòng cũ có thể là chuỗi, mảng chuỗi, mảng {name, percentage} hay object lạ. Luôn trả chuỗi để
 * render, không bao giờ để object/mảng thành React child làm vỡ cả tab duyệt.
 */
export function ingredientsText(value: unknown): string {
  const part = (v: unknown): string => {
    if (typeof v === 'string') return v.trim();
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    if (v === null || v === undefined || typeof v === 'boolean') return '';
    if (typeof v === 'object' && !Array.isArray(v)) {
      const { name, percentage } = v as { name?: unknown; percentage?: unknown };
      if (typeof name === 'string' && name.trim()) {
        const pct = part(percentage);
        return pct ? `${name.trim()} (${pct})` : name.trim();
      }
    }
    return JSON.stringify(v).slice(0, 200);
  };
  return (Array.isArray(value) ? value : [value]).map(part).filter(Boolean).join(', ');
}

function reviewConflictMessage(e: ApiError): string {
  const known = e.code ? REVIEW_CONFLICT_COPY[e.code] : undefined;
  if (known) return known;
  const detail = e.message.trim().replace(/[.!]$/, '');
  return `${detail || 'Sản phẩm vừa thay đổi'}. Danh sách đã được tải lại — kiểm tra lại rồi mới duyệt.`;
}

export function MerchantProductRow({
  item: p,
  refreshing = false,
  onConflict,
}: {
  item: AdminPendingProduct;
  /** Danh sách đang tải lại (sau 409 hoặc bấm Làm mới): khoá nút để không duyệt trên dòng cũ. */
  refreshing?: boolean;
  onConflict?: (conflict: ReviewConflict | null) => void;
}) {
  const qc = useQueryClient();
  const errorRef = useRef<HTMLDivElement>(null);
  const acting = useRef(false);
  const [stale, setStale] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [showRejectInput, setShowRejectInput] = useState(false);
  const link = p.pancakeLink ?? null;
  const ingredients = ingredientsText(p.ingredients);
  const takeover = link?.state === 'TAKEOVER';
  const originId = takeover ? (link?.origin?.id ?? null) : null;
  // Tích xác nhận gắn với đúng mã và sản phẩm đang bán đang hiện: danh sách tải lại mà mã hoặc sản phẩm sẽ bị chuyển đã khác thì phải tích lại.
  const originKey = originId ? `${link?.code ?? ''}|${originId}` : null;
  const [confirmedOrigin, setConfirmedOrigin] = useState<string | null>(null);
  const confirmTakeover = !!originKey && confirmedOrigin === originKey;
  const approveBlocked = link?.state === 'UNAVAILABLE' || (takeover && !confirmTakeover);

  const reviewMut = useMutation({
    mutationFn: ({ approve, reason }: { approve: boolean; reason?: string }) =>
      reviewMerchantProduct(
        p.id,
        approve,
        reason,
        approve && takeover ? confirmTakeover : undefined,
        p.isEdit ? p.editVersion : undefined,
        p.isEdit
          ? undefined
          : {
              pancakeCode: p.pancakeLinkCode ?? '',
              takeoverProductId: approve && confirmTakeover ? originId : undefined,
              updatedAt: p.updatedAt,
            },
      ),
    onMutate: () => {
      setStale(null);
      onConflict?.(null);
    },
    onSuccess: () =>
      settleWithin(
        Promise.all([
          qc.invalidateQueries({ queryKey: ['admin-merchant-products-pending'] }),
          qc.invalidateQueries({ queryKey: ['admin-merchant-products-linked'] }),
        ]),
      ),
    onError: (e) => {
      // 400 ở đây là luật nghiệp vụ (mã Pancake không dùng được), không phải dữ liệu cũ: giữ nguyên dòng để admin đọc lời và sửa.
      if (!isStaleWriteRejection(e) || errorStatus(e) === 400) return undefined;
      const message = reviewConflictMessage(e as ApiError);
      setStale(message);
      onConflict?.({ id: p.id, name: p.name, message });
      return reloadWhenStale(e, () => qc.invalidateQueries({ queryKey: ['admin-merchant-products-pending'] }));
    },
    onSettled: () => {
      acting.current = false;
    },
  });
  const busy = reviewMut.isPending || refreshing;
  const review = (vars: { approve: boolean; reason?: string }) => {
    if (acting.current || refreshing) return;
    acting.current = true;
    reviewMut.mutate(vars);
  };
  const reviewError = stale ?? reviewMut.error?.message ?? null;
  const reviewConflicted = stale !== null;

  useEffect(() => {
    if (reviewMut.error || stale) errorRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [reviewMut.error, stale]);

  return (
    <div className="rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 gap-3">
          {p.thumbnail ? (
            <AdminImage src={p.thumbnail} alt={p.name} className="h-20 w-20 shrink-0 rounded-control border border-stone-200 object-cover" />
          ) : (
            <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-control bg-forest-50 text-forest-600">
              <Leaf className="h-8 w-8" aria-hidden />
            </div>
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="break-words font-semibold text-stone-900">{p.name}</h3>
              <ToneBadge tone="warning">{p.isEdit ? 'Bản sửa chờ duyệt' : 'Chờ duyệt'}</ToneBadge>
              <ToneBadge tone={p.pancakeLinkCode ? 'info' : 'neutral'} wrap>
                {p.pancakeLinkCode ? `Tubu giao hộ · mã Pancake ${p.pancakeLinkCode}` : 'Gian hàng tự giao'}
              </ToneBadge>
            </div>
            <p className="break-words text-xs text-stone-500">Slug: /{p.slug} · Thương hiệu: {p.brand || 'Riêng'} · Danh mục: {p.category}</p>
            {p.storefront && (
              <p className="mt-1 break-words text-xs font-medium text-forest-700">
                Gian hàng: {p.storefront.title} {p.storefront.subdomain ? `(${p.storefront.subdomain}.tubutree.com)` : ''}
              </p>
            )}
            <div className="mt-1 flex items-center gap-3 text-xs">
              <span className="font-bold text-stone-900">{formatVnd(p.salePrice ?? p.basePrice)}</span>
              {p.salePrice && <span className="text-stone-500 line-through">{formatVnd(p.basePrice)}</span>}
              {!p.pancakeLinkCode && p.variations && p.variations.length > 0 && (
                <span className="text-stone-500">Tồn kho: {p.variations[0]?.stock ?? 0} sp</span>
              )}
            </div>
          </div>
        </div>

        {/* Hành động duyệt / từ chối */}
        <div className="flex flex-col gap-2">
          {takeover && (
            <label className="flex max-w-[16rem] items-start gap-2 text-xs text-stone-700">
              <input
                type="checkbox"
                checked={confirmTakeover}
                onChange={(e) => setConfirmedOrigin(e.target.checked ? originKey : null)}
                className="mt-0.5 h-4 w-4 accent-forest-600"
              />
              <span>Tôi đã xem sản phẩm đang bán ở dưới và đồng ý chuyển nó sang gian hàng này</span>
            </label>
          )}
          <button
            onClick={() => review({ approve: true })}
            disabled={approveBlocked}
            aria-busy={busy || undefined}
            aria-disabled={busy || undefined}
            className={`${TOUCH_H} inline-flex items-center justify-center gap-1 rounded-control bg-forest-600 px-4 py-1.5 text-xs font-semibold text-stone-0 shadow-card hover:bg-forest-700 disabled:opacity-50 ${BUSY_CLASS}`}
          >
            {reviewMut.isPending && stale === null ? (
              'Đang xử lý...'
            ) : (
              <>
                <Check className="h-3.5 w-3.5" aria-hidden /> {p.isEdit ? 'Duyệt bản sửa' : 'Duyệt xuất bản'}
              </>
            )}
          </button>
          {!showRejectInput ? (
            <button
              onClick={() => {
                if (!busy) setShowRejectInput(true);
              }}
              aria-disabled={busy || undefined}
              className={`${BTN_XS_DANGER} inline-flex items-center justify-center gap-1 ${BUSY_CLASS}`}
            >
              <X className="h-3.5 w-3.5" aria-hidden /> Từ chối
            </button>
          ) : (
            <div className="flex flex-col gap-1.5 pt-1">
              <Field label="Lý do từ chối" className="w-full sm:w-48">
                <input
                  type="text"
                  aria-label="Lý do từ chối"
                  placeholder="Lý do từ chối..."
                  maxLength={500}
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  className={`${FIELD_XS} w-full`}
                />
              </Field>
              <div className="flex gap-1.5">
                <button
                  onClick={() => review({ approve: false, reason: rejectReason.trim() || undefined })}
                  aria-busy={busy || undefined}
                  aria-disabled={busy || undefined}
                  className={`${TOUCH_H} rounded-control bg-danger-fg px-2.5 py-1 text-xs font-semibold text-stone-0 hover:brightness-90 ${BUSY_CLASS}`}
                >
                  Xác nhận từ chối
                </button>
                <button onClick={() => setShowRejectInput(false)} className={BTN_XS_SECONDARY}>
                  Huỷ
                </button>
              </div>
            </div>
          )}
        </div>
        {reviewError && (
          <div ref={errorRef} className="w-full">
            <Notice tone={reviewConflicted ? 'warning' : 'danger'} role="alert">
              {reviewError}
            </Notice>
          </div>
        )}
      </div>

      {p.isEdit && p.live && <EditComparison live={p.live} next={p} />}

      {link && <PancakeLinkPanel link={link} storeTitle={p.storefront?.title ?? 'đối tác'} />}

      {/* Chi tiết chứng nhận & thành phần xanh */}
      {(ingredients || (p.certifications && p.certifications.length > 0) || (p.ecoBadges && p.ecoBadges.length > 0) || p.description) && (
        <div className="mt-3 border-t border-stone-200 pt-2 text-xs text-stone-600">
          {ingredients && (
            <p><strong className="text-stone-700">Thành phần:</strong> {ingredients}</p>
          )}
          {p.certifications && p.certifications.length > 0 && (
            <p className="mt-1"><strong className="text-stone-700">Chứng nhận:</strong> {p.certifications.join(', ')}</p>
          )}
          {p.ecoBadges && p.ecoBadges.length > 0 && (
            <p className="mt-1"><strong className="text-stone-700">Tiêu chí xanh:</strong> {p.ecoBadges.join(', ')}</p>
          )}
          {p.description && (
            <p className="mt-1 line-clamp-2 text-stone-500"><strong className="text-stone-700">Mô tả:</strong> {p.description}</p>
          )}
        </div>
      )}
    </div>
  );
}
