'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { EMPTY_SHOP_CTA, loadMoreFailed } from '@tubutree/app-core/client-copy';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useInfiniteQuery, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { clearReadNotifications, deleteNotification, markAllNotificationsRead, markNotificationRead, type NotificationCursor, type NotificationDTO } from '@tubutree/app-core/api/account';
import { NOTIFICATION_GROUP_TABS, NOTIFICATION_REORDER_LABEL, notificationDirectOrder, notificationGroup, notificationKeepsBody, notificationReorderOrder } from '@tubutree/app-core/notification-route';
import { ME_SUMMARY_KEY } from '@tubutree/app-core/api/me-summary';
import { fetchPurchasedItems, type OrderItemView } from '@tubutree/app-core/api/orders';
import { fetchOrder } from '@/lib/shop-client';
import { useReorder } from '@/components/reorder/use-reorder';
import { ConsultButton, useOrderingPaused } from '@/components/ordering-pause';
import { nextNotificationCursor, notificationsInfiniteQuery } from '@tubutree/app-core/queries/account';
import { reviewReminderQuery } from '@tubutree/app-core/review-reminder';
import { CART_WAITING_COPY, cartWaitingQuery } from '@tubutree/app-core/cart-waiting';
import { notificationAction, notificationMeta, relativeTime, resolveWebRoute } from '@/components/account/notification-view';
import { ReviewReminderCardView } from '@/components/account/review-reminder-card';
import { NotificationCardView } from '@/components/account/notification-card-view';
import { notificationCardView } from '@tubutree/app-core/notification-card';
import { useLockedMutation } from '@/components/game/use-locked-mutation';
import { AuthLoading, LoginRequired, SessionUnavailable } from '@/components/login-required';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader } from '@/components/ui/page-header';
import { Sheet } from '@/components/ui/sheet';
import { LineItemSkeleton } from '@/components/ui/skeleton';
import { EmptyState as MiniEmptyState } from '@/components/mini/empty-state';
import { ReorderSheet } from '@/components/reorder/reorder-sheet';
import { pickReminderItem, reorderReminderAction } from '@/components/reorder/reorder-reminder';
import type { ReorderSummary } from '@/components/reorder/reorder-summary';
import { reorderText } from '@/lib/home-text';
import { itemReorderTarget, orderReorderTarget, targetLines, type ReorderTarget } from '@/components/reorder/reorder-types';
import { useAuthPhase } from '@/lib/auth-phase';
import { usePressLock } from '@/lib/use-press-lock';
import { coreHttp } from '@/lib/core-http';
import { formatDate, formatDateTime } from '@/lib/format-date';
import { ui } from '@/lib/guest-ui';
import { PAGE_WIDE } from '@/lib/page-frame';
import { actionErrorText, loadErrorText } from '@/lib/error-text';
import { settleWithin } from '@/lib/settle-within';
import { useMeSummary } from '@/lib/use-me-summary';

const NOTICE_MS = 4000;
/** Tên riêng: màn lỗi tải danh sách cũng có nút "Thử lại", hai nút làm hai việc khác nhau. */
const RETRY_READ_ALL_LABEL = 'Thử lại đánh dấu đã đọc';

const errorText = loadErrorText;

/** Thông báo (cùng nội dung với `notifications.tsx` của Mini App): danh sách, chấm chưa đọc, đọc một/đọc hết, chi tiết kèm nút hành động theo loại tin. */
export default function NotificationsPage() {
  const phase = useAuthPhase();
  const qc = useQueryClient();
  const router = useRouter();
  const [selected, setSelected] = useState<NotificationDTO | null>(null);
  // Nhóm đang lọc (Đơn hàng, Ưu đãi, Điểm & thưởng): lọc trên các tin đã nạp, không thêm lời gọi máy chủ.
  const [group, setGroup] = useState<(typeof NOTIFICATION_GROUP_TABS)[number]['key']>('all');
  // State ổn định (không dựng target trong JSX): ReorderSheet khởi tạo lại lựa chọn theo danh tính của target.
  const [reorderTarget, setReorderTarget] = useState<ReorderTarget | null>(null);
  const [reminderBusy, setReminderBusy] = useState(false);
  // Chặn chạm đúp đồng bộ (state chỉ cập nhật sau lần render kế tiếp).
  const reminderBusyRef = useRef(false);
  // Sheet đóng ngay khi thêm đủ nên báo kết quả ở trang (như snackbar "Xem giỏ" của Mini App), tự tắt sau vài giây.
  const [addedNotice, setAddedNotice] = useState<ReorderSummary | null>(null);
  useEffect(() => {
    if (!addedNotice) return;
    const t = setTimeout(() => setAddedNotice(null), NOTICE_MS);
    return () => clearTimeout(t);
  }, [addedNotice]);
  const selectedIdRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  selectedIdRef.current = selected?.id ?? null;
  const notifQ = useInfiniteQuery({
    ...notificationsInfiniteQuery(coreHttp),
    initialPageParam: undefined as NotificationCursor | undefined,
    getNextPageParam: (lastPage) => nextNotificationCursor(lastPage),
    enabled: phase === 'authenticated',
  });
  // Thẻ "Đánh giá món đã mua" (cờ reviews.reminder_card_enabled): cờ tắt, API cũ hay lỗi mạng thì không có thẻ, không ảnh hưởng danh sách.
  const reminderQ = useQuery({ ...reviewReminderQuery(coreHttp), enabled: phase === 'authenticated' });
  const reminderCard = reminderQ.data ? <ReviewReminderCardView card={reminderQ.data} /> : null;
  // Thẻ "Giỏ hàng đang chờ bạn" (cờ cart.waiting_card_enabled): cờ tắt, API cũ hay lỗi mạng thì không có thẻ, không ảnh hưởng danh sách.
  const cartWaitingQ = useQuery({ ...cartWaitingQuery(coreHttp), enabled: phase === 'authenticated' });
  const cartClosed = useOrderingPaused();
  const cartWaitingCard = cartWaitingQ.data && !cartClosed ? (
    <section aria-label={CART_WAITING_COPY.title} data-testid="cart-waiting" className="mt-4 rounded-card border border-[color:var(--color-action-secondary-border)] bg-[var(--color-action-secondary-bg)] p-3 shadow-card">
      <h2 className="text-sm font-semibold text-[color:var(--color-text-primary)]">{CART_WAITING_COPY.title}</h2>
      <p className="mt-0.5 text-sm text-[color:var(--color-text-secondary)]">{CART_WAITING_COPY.sub(cartWaitingQ.data)}</p>
      <Link href="/gio-hang" className="flex min-h-11 items-center text-sm font-semibold text-[color:var(--color-text-brand)]">
        {CART_WAITING_COPY.cta}
      </Link>
    </section>
  ) : null;
  // `isFetchingNextPage` chỉ đúng sau lần vẽ kế: hai cú bấm cùng khung hình vẫn gọi hai lần (lần sau huỷ lần trước rồi nạp lại). Khoá nhả khi trang mới về.
  const loadMore = usePressLock(() => (notifQ.isFetchingNextPage ? undefined : notifQ.fetchNextPage()));
  const list = notifQ.data?.pages.flat();
  // Đếm chưa đọc của cả hộp thư (tin chưa đọc có thể nằm ngoài các trang đã nạp), cùng nguồn /me/summary với chuông, Cá nhân và thanh đáy.
  // staleTime 0: summary Trang chủ vừa tải (mặc định tươi 10 giây) có thể chưa có tin mới mà danh sách ở đây đã có.
  const summaryUnread = useMeSummary({ enabled: phase === 'authenticated', select: (s) => s.unreadNotifications, staleTime: 0 }).data;

  // Đánh dấu đã đọc sửa thẳng cache danh sách (không nạp lại mọi trang đã cuộn của infinite query) và chỉ làm mới số chưa đọc.
  // Lệnh hỏng thì mới nạp lại danh sách để giao diện khớp lại với máy chủ; không báo lỗi vì đây là thao tác nền.
  const markReadInCache = (match: (n: NotificationDTO) => boolean) =>
    qc.setQueryData<InfiniteData<NotificationDTO[], NotificationCursor | undefined>>(notificationsInfiniteQuery(coreHttp).queryKey, (old) =>
      old && { ...old, pages: old.pages.map((p) => p.map((n) => (n.status !== 'READ' && match(n) ? { ...n, status: 'READ' as const } : n))) },
    );
  // Lần nạp đang bay (xem thêm, làm mới nền) có thể mang dữ liệu chụp trước lệnh đọc và ghi đè bản vừa sửa: nạp lại để lấy bản đúng.
  const refetchIfListBusy = () => {
    const key = notificationsInfiniteQuery(coreHttp).queryKey;
    if (qc.isFetching({ queryKey: key }) > 0) void qc.invalidateQueries({ queryKey: key });
  };
  // Trả lời hứa tải lại: khoá của lệnh nhả SAU khi số chưa đọc mới về, nếu không nút "Đọc tất cả" còn hiện theo số cũ và bấm được lần hai.
  // Có hạn 4 giây: mạng chậm không được giữ nút lâu hơn lệnh vừa thành công.
  // Lỗi thì tải lại danh sách; TubuQueryClient làm cũ /me/summary cùng lúc với ['notifications'] nên số chưa đọc cũng được tải lại.
  const settleRead = (failed: boolean) => settleWithin(qc.invalidateQueries({ queryKey: failed ? ['notifications'] : ME_SUMMARY_KEY }));

  // Khoá theo id tin: chạm đúp cùng một tin chưa đọc chỉ gửi một lệnh, hai tin khác nhau vẫn đọc song song.
  const readMut = useLockedMutation(
    {
      mutationFn: (id: string) => markNotificationRead(coreHttp, id),
      onSuccess: (_res, id) => {
        markReadInCache((n) => n.id === id);
        refetchIfListBusy();
      },
      // onSettled chứ không onSuccess: đánh dấu đã đọc hỏng thì số chưa đọc sai mãi mà không có tín hiệu nào.
      onSettled: (_res, err) => settleRead(err !== null),
    },
    (id) => id,
  );
  // Lời lỗi nằm ở state riêng chứ không đọc `readAllMut.error`: `isError` chỉ bật sau khi `onSettled` (tải lại, tới 4 giây) xong, mà lời báo phải hiện ngay.
  // Giữ qua lúc "Thử lại" đang chạy để khối không biến mất rồi hiện lại; `count` làm key dòng chữ để lần lỗi lặp lại (cùng câu) vẫn được đọc lại.
  const [readAllError, setReadAllError] = useState<{ message: string; count: number } | null>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const readAllMut = useLockedMutation({
    mutationFn: () => markAllNotificationsRead(coreHttp),
    onSuccess: () => {
      // "Thử lại" biến mất cùng khối lỗi: focus còn ở đó thì chuyển vào danh sách, không để rơi về <body>. Focus đã ở chỗ khác thì giữ nguyên.
      if (retryRef.current && document.activeElement === retryRef.current) listRef.current?.focus();
      setReadAllError(null);
      markReadInCache(() => true);
      refetchIfListBusy();
    },
    onError: (err) => setReadAllError((prev) => ({ message: actionErrorText(err), count: (prev?.count ?? 0) + 1 })),
    onSettled: (_res, err) => settleRead(err !== null),
  });
  // Xoá tin (ẩn mềm ở máy chủ): bỏ khỏi cache ngay khi máy chủ xác nhận; tin chưa đọc bị xoá làm đổi số chưa đọc nên làm mới /me/summary.
  const removeFromCache = (drop: (n: NotificationDTO) => boolean) =>
    qc.setQueryData<InfiniteData<NotificationDTO[], NotificationCursor | undefined>>(notificationsInfiniteQuery(coreHttp).queryKey, (old) =>
      old && { ...old, pages: old.pages.map((p) => p.filter((n) => !drop(n))) },
    );
  // Lời lỗi của lệnh xoá nằm ở state riêng (như readAllError): `isError` chỉ bật sau `onSettled` (tới 4 giây) mà lời báo phải hiện ngay.
  // Xoá một tin thì chi tiết còn mở nên lời báo nằm trong chi tiết; "Xoá tin đã đọc" thì nằm cạnh nút, không ở đầu trang.
  const [deleteError, setDeleteError] = useState<{ id: string; message: string } | null>(null);
  const [clearReadError, setClearReadError] = useState<string | null>(null);
  const deleteMut = useLockedMutation(
    {
      mutationFn: (id: string) => deleteNotification(coreHttp, id),
      onMutate: () => setDeleteError(null),
      onError: (err, id) => setDeleteError({ id, message: actionErrorText(err) }),
      onSuccess: (_res, id) => {
        removeFromCache((n) => n.id === id);
        setSelected((cur) => (cur?.id === id ? null : cur));
        refetchIfListBusy();
      },
      onSettled: (_res, err) => settleRead(err !== null),
    },
    (id) => id,
  );
  const clearedRef = useRef(false);
  const clearReadMut = useLockedMutation({
    mutationFn: () => clearReadNotifications(coreHttp),
    onMutate: () => setClearReadError(null),
    onError: (err) => setClearReadError(actionErrorText(err)),
    onSuccess: () => {
      clearedRef.current = true;
      removeFromCache((n) => n.status === 'READ');
      refetchIfListBusy();
    },
    onSettled: (_res, err) => settleRead(err !== null),
  });
  const unreadCount = summaryUnread ?? list?.filter((n) => n.status !== 'READ').length ?? 0;
  // Lệnh hết giờ mà máy chủ đã xoá xong: lần tải lại bỏ hết tin đã đọc, nút biến mất mà lời báo còn lại, không còn gì để thử lại.
  const hasRead = list?.some((n) => n.status === 'READ') ?? false;
  useEffect(() => {
    if (hasRead) return;
    setClearReadError(null);
    // Xoá xong nút biến mất: focus đã rơi về <body> thì đưa vào danh sách, đang ở chỗ khác thì giữ nguyên.
    if (clearedRef.current && document.activeElement === document.body) listRef.current?.focus({ preventScroll: true });
    clearedRef.current = false;
  }, [hasRead]);
  // Đóng chi tiết hay chọn tin khác thì bỏ lời báo xoá cũ: mở lại đúng tin đó không được hiện lại lỗi của lần trước.
  const selectedId = selected?.id ?? null;
  useEffect(() => {
    setDeleteError(null);
  }, [selectedId]);
  // Hết tin chưa đọc thì lỗi cũ hết ý nghĩa: bỏ hẳn, nếu không khi có tin mới khối "Thử lại" của lần trước sống lại.
  useEffect(() => {
    if (unreadCount === 0) setReadAllError(null);
  }, [unreadCount]);

  const onTap = (n: NotificationDTO) => {
    if (n.status !== 'READ') readMut.mutate(n.id);
    // Chi tiết của tin trả lời chỉ lặp lại một đoạn của câu trả lời; khách bấm vào là để đọc và nhắn tiếp.
    const chat = n.templateCode === 'SUPPORT_CHAT_REPLY' ? notificationAction(n.templateCode, n.payload.data) : null;
    const order = notificationDirectOrder(n.templateCode, n.payload.data);
    const to = chat?.to ?? (order ? resolveWebRoute(order) : null);
    if (to) router.push(to);
    else setSelected(n);
  };

  // Tra đúng variation trong payload qua purchased-items (đơn đã giao của chính khách). Lỗi / API cũ 404 / hết hàng → điều hướng dự phòng.
  const openReorderReminder = async (n: NotificationDTO, fallbackTo: string) => {
    if (reminderBusyRef.current) return;
    reminderBusyRef.current = true;
    setAddedNotice(null);
    setReminderBusy(true);
    try {
      const variationId = n.payload.data?.variation_id;
      const item = variationId
        ? await fetchPurchasedItems(coreHttp, { variationId, limit: 1 })
            .then((p) => pickReminderItem(p.items, variationId))
            .catch(() => null)
        : null;
      // Khách đã đóng chi tiết / đổi sang thông báo khác / rời trang trong lúc tra cứu → không mở sheet hay điều hướng muộn.
      if (!mountedRef.current || selectedIdRef.current !== n.id) return;
      const next = reorderReminderAction(fallbackTo, item);
      setSelected(null);
      if (next.kind === 'sheet') setReorderTarget(itemReorderTarget(next.item));
      else router.push(next.to);
    } finally {
      reminderBusyRef.current = false;
      if (mountedRef.current) setReminderBusy(false);
    }
  };

  // Mua lại cả đơn một chạm từ tin "Đã giao": mọi dòng với số lượng cũ (máy chủ kẹp theo tồn), đủ thì sang giỏ; thiếu món hay giá đổi thì đóng tin
  // và báo kết quả ở đầu trang như nhắc mua lại. Chạm lại khi lần trước chưa xong thì bỏ qua.
  const orderReorder = useReorder({ navigateToCart: true, source: 'notification' });
  const [orderReorderBusy, setOrderReorderBusy] = useState(false);
  const orderReorderRef = useRef(false);
  const [orderReorderError, setOrderReorderError] = useState<{ id: string; message: string } | null>(null);
  const reorderWholeOrder = async (n: NotificationDTO, orderCode: string) => {
    if (orderReorderRef.current) return;
    orderReorderRef.current = true;
    setOrderReorderBusy(true);
    setOrderReorderError(null);
    setAddedNotice(null);
    try {
      const o = await qc.fetchQuery({ queryKey: ['order', orderCode], queryFn: () => fetchOrder(orderCode), staleTime: 30_000 });
      const target = orderReorderTarget({ code: o.code, items: o.items as OrderItemView[] });
      const picks = targetLines(target).map((l) => ({ key: l.key, variationId: l.variationId, quantity: l.defaultQuantity }));
      const summary = await orderReorder.submit(target, picks, () => mountedRef.current && selectedIdRef.current === n.id);
      if (!mountedRef.current) return;
      // Khách đã mở tin khác trong lúc chờ: không đóng tin đó, chỉ báo kết quả.
      if (selectedIdRef.current === n.id) setSelected(null);
      setAddedNotice(summary);
    } catch (e) {
      if (mountedRef.current) setOrderReorderError({ id: n.id, message: actionErrorText(e) });
    } finally {
      orderReorderRef.current = false;
      if (mountedRef.current) setOrderReorderBusy(false);
    }
  };

  const shell = (body: ReactNode) => (
    <main className={`${PAGE_WIDE} py-6 max-md:px-0 max-md:py-0`}>
      <PageHeader
        title="Thông báo"
        backHref="/tai-khoan"
        backLabel="Quay lại tài khoản"
        actions={
          phase === 'authenticated' && unreadCount > 0 ? (
            // Nút đang giữ focus: bận thì aria-busy/aria-disabled, không `disabled` (Chromium thả focus về body).
            // Lề dọc âm: vùng chạm 44px lấn vào đệm 12px của dải tiêu đề. Không có thì dải cao thêm 14px mỗi khi nút hiện, cả trang nhảy theo.
            <button type="button" aria-busy={readAllMut.isPending || undefined} aria-disabled={readAllMut.isPending || undefined} onClick={() => readAllMut.mutate()} className={`${ui.btnText} text-[color:var(--color-text-link)] -my-2.5 max-md:text-[color:var(--color-text-brand)] max-md:no-underline`}>
              {readAllMut.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />}
              Đọc tất cả
            </button>
          ) : undefined
        }
      />
      {/* flow-root: lề trên của khung chờ / danh sách (mt-4) nằm trong khối này, không gộp ra ngoài. Nếu gộp, lúc khung chờ phiên (không lề) đổi sang
          khung chờ của trang (mt-4) cả khối tụt 16px (CLS 0,0158). */}
      <div className="flow-root max-md:px-4">
        {/* Hết tin chưa đọc (đọc lẻ từng tin, hoặc lệnh hết giờ mà máy chủ đã làm xong) thì không còn gì để thử lại: ẩn khối. */}
        {phase === 'authenticated' && readAllError && unreadCount > 0 && (
          <div role="alert" className="mt-3 flex items-center justify-between gap-3">
            <p key={readAllError.count} className={ui.error}>
              {readAllError.message}
            </p>
            <button
              ref={retryRef}
              type="button"
              aria-label={RETRY_READ_ALL_LABEL}
              aria-busy={readAllMut.isPending || undefined}
              aria-disabled={readAllMut.isPending || undefined}
              onClick={() => readAllMut.mutate()}
              className={`${ui.btnText} shrink-0 text-[color:var(--color-action-secondary-fg)]`}
            >
              {readAllMut.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />}
              Thử lại
            </button>
          </div>
        )}
        {body}
      </div>
    </main>
  );

  if (phase === 'loading') return shell(<AuthLoading />);
  if (phase === 'unavailable') return shell(<SessionUnavailable />);
  if (phase === 'guest') return shell(<LoginRequired message="Đăng nhập để xem thông báo của bạn." returnTo="/tai-khoan/thong-bao" />);

  if (notifQ.isLoading) {
    return shell(
      <div className="mt-4 flex flex-col gap-2" aria-busy="true">
        <LineItemSkeleton />
        <LineItemSkeleton />
      </div>,
    );
  }
  if (notifQ.isError && !notifQ.data) {
    return shell(
      <div className="mt-4">
        <ErrorState message={errorText(notifQ.error)} onRetry={() => notifQ.refetch()} />
      </div>,
    );
  }
  if (!list || list.length === 0) {
    return shell(
      <>
        {reminderCard}
        {cartWaitingCard}
        <MiniEmptyState art="leaf" heading="Chưa có thông báo nào" body="Cập nhật đơn hàng và ưu đãi sẽ hiện ở đây." ctaLabel={EMPTY_SHOP_CTA} onCta={() => router.push('/san-pham')} />
      </>,
    );
  }

  const shown = group === 'all' ? list : list.filter((n) => notificationGroup(n.templateCode) === group);
  return shell(
    <>
      <div
        role="status"
        aria-live="polite"
        className="fixed inset-x-4 z-50 md:left-auto md:right-6 md:w-96"
        style={{ bottom: 'calc(5rem + env(safe-area-inset-bottom, 0px))' }}
      >
        {addedNotice && (
          <p className="rounded-card border border-[color:var(--color-border-subtle)] bg-[var(--color-bg-surface)] p-3 text-sm font-medium text-success-fg shadow-card">
            {addedNotice.message}{' '}
            <Link href="/gio-hang" className="font-semibold text-[color:var(--color-text-link)] underline">
              {reorderText.viewCart}
            </Link>
          </p>
        )}
      </div>
      {reminderCard}
      <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="Lọc thông báo theo nhóm" data-notification-groups>
        {NOTIFICATION_GROUP_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            aria-pressed={group === t.key}
            onClick={() => setGroup(t.key)}
            className={`min-h-11 rounded-full border px-3 text-sm font-medium transition ${group === t.key ? 'border-[color:var(--color-border-selected)] bg-[var(--color-action-primary-bg)] text-[color:var(--color-text-inverse)]' : 'border-[color:var(--color-border-default)] bg-[var(--color-bg-surface)] text-[color:var(--color-text-primary)]'}`}
          >
            {t.label}
          </button>
        ))}
        {list.some((n) => n.status === 'READ') && (
          <button
            type="button"
            aria-busy={clearReadMut.isPending || undefined}
            aria-disabled={clearReadMut.isPending || undefined}
            onClick={() => clearReadMut.mutate()}
            className={`${ui.btnText} ml-auto text-[color:var(--color-text-secondary)]`}
          >
            Xoá tin đã đọc
          </button>
        )}
      </div>
      {clearReadError && (
        <p role="alert" className={`mt-2 ${ui.error}`}>
          {clearReadError}
        </p>
      )}
      {shown.length === 0 && (
        <p role="status" className="mt-4 rounded-card border border-[color:var(--color-border-subtle)] bg-[var(--color-bg-surface)] px-3 py-6 text-center text-sm text-[color:var(--color-text-secondary)]" data-notification-group-empty>
          Chưa có thông báo nào trong nhóm này{notifQ.hasNextPage ? ' trong các tin đã tải. Bấm “Xem thêm” để tìm tin cũ hơn' : ''}.
        </p>
      )}
      {cartWaitingCard}
      <ul ref={listRef} tabIndex={-1} className="mt-4 grid gap-2 tabular-nums outline-none">
        {shown.map((n) => {
          const m = notificationMeta(n.templateCode);
          const unread = n.status !== 'READ';
          const card = notificationCardView(n.payload.card);
          return (
            <li key={n.id}>
              <button
                type="button"
                onClick={() => onTap(n)}
                className={`flex min-h-11 w-full gap-3 rounded-card border p-3 text-left shadow-card transition active:scale-[0.99] ${
                  unread ? 'border-[color:var(--color-action-secondary-border)] bg-[var(--color-action-secondary-bg)]' : 'border-[color:var(--color-border-subtle)] bg-[var(--color-bg-surface)]'
                }`}
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-chip text-[color:var(--color-text-brand)] max-md:bg-[var(--color-bg-subtle)]">
                  <m.Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="text-sm font-semibold text-[color:var(--color-text-primary)]">{card ? card.title : m.title}</span>
                    {unread && <span role="img" aria-label="chưa đọc" className="h-2 w-2 rounded-full bg-[var(--color-action-primary-bg)]" />}
                  </span>
                  {card && <NotificationCardView card={card} />}
                  {(!card || notificationKeepsBody(n.templateCode)) && n.payload.body && (
                    <span className="mt-0.5 block text-sm text-[color:var(--color-text-primary)] max-md:text-[color:var(--color-text-secondary)]">{n.payload.body}</span>
                  )}
                  <span className="mt-1 block text-xs text-[color:var(--color-text-secondary)]">{relativeTime(n.sentAt)}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {notifQ.isFetchNextPageError && (
        <p role="alert" className={`mt-2 text-center ${ui.error}`}>
          {loadMoreFailed('thông báo')}
        </p>
      )}
      {notifQ.hasNextPage && (
        <div className="mt-3 text-center">
          <button type="button" aria-busy={loadMore.busy || notifQ.isFetchingNextPage || undefined} aria-disabled={loadMore.busy || notifQ.isFetchingNextPage || undefined} onClick={loadMore.press} className={`${ui.btnSecondary} min-w-40`}>
            {notifQ.isFetchingNextPage ? 'Đang tải…' : 'Xem thêm'}
          </button>
        </div>
      )}

      <Sheet open={selected !== null} onClose={() => setSelected(null)} title="Chi tiết thông báo">
        {selected && (
          <Detail
            n={selected}
            busy={reminderBusy}
            deleting={deleteMut.isPending}
            error={deleteError?.id === selected.id ? deleteError.message : orderReorderError?.id === selected.id ? orderReorderError.message : null}
            onDelete={() => deleteMut.mutate(selected.id)}
            onNavigate={() => setSelected(null)}
            onReorder={(to) => void openReorderReminder(selected, to)}
            orderReorderBusy={orderReorderBusy}
            onReorderOrder={(code) => void reorderWholeOrder(selected, code)}
          />
        )}
      </Sheet>
      <ReorderSheet target={reorderTarget} source="notification" onDone={setAddedNotice} onClose={() => setReorderTarget(null)} />
    </>,
  );
}

function Detail({
  n, busy, deleting, error, onDelete, onNavigate, onReorder, orderReorderBusy, onReorderOrder,
}: {
  n: NotificationDTO;
  busy: boolean;
  deleting: boolean;
  error: string | null;
  onDelete: () => void;
  onNavigate: () => void;
  onReorder: (fallbackTo: string) => void;
  orderReorderBusy: boolean;
  onReorderOrder: (orderCode: string) => void;
}) {
  const m = notificationMeta(n.templateCode);
  const paused = useOrderingPaused();
  const action = notificationAction(n.templateCode, n.payload.data, resolveWebRoute, paused);
  const reorderCode = notificationReorderOrder(n.templateCode, n.payload.data);
  return (
    <div className="flex flex-col gap-4 tabular-nums">
      <div className="flex items-center gap-3">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-chip text-[color:var(--color-text-brand)]">
          <m.Icon className="h-6 w-6" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-[color:var(--color-text-primary)]">{m.title}</p>
          <p className="mt-0.5 text-xs text-[color:var(--color-text-secondary)]">
            {formatDateTime(n.sentAt)}{relativeTime(n.sentAt) === formatDate(n.sentAt) ? '' : ` (${relativeTime(n.sentAt)})`}
          </p>
        </div>
      </div>
      <hr className="border-[color:var(--color-border-subtle)]" />
      <p className="whitespace-pre-line text-sm leading-relaxed text-[color:var(--color-text-primary)]">{n.payload.body || ''}</p>
      {paused && (action?.kind === 'reorder' || reorderCode) && <ConsultButton fullWidth />}
      {!paused && action?.kind === 'reorder' && (
        <button type="button" aria-busy={busy || undefined} aria-disabled={busy || undefined} onClick={() => onReorder(action.to)} className={`${ui.btnPrimary} w-full`}>
          {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />}
          {action.label}
        </button>
      )}
      {action?.kind === 'link' && !(paused && action.to.startsWith('/gio-hang')) && (
        <Link href={action.to} onClick={onNavigate} className={`${ui.btnPrimary} w-full`}>
          {action.label}
        </Link>
      )}
      {!paused && reorderCode && (
        <button
          type="button"
          aria-busy={orderReorderBusy || undefined}
          aria-disabled={orderReorderBusy || undefined}
          onClick={() => onReorderOrder(reorderCode)}
          className={`${ui.btnSecondary} w-full`}
        >
          {orderReorderBusy && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />}
          {NOTIFICATION_REORDER_LABEL}
        </button>
      )}
      {error && (
        <p role="alert" className={`text-center ${ui.error}`}>
          {error}
        </p>
      )}
      <button type="button" aria-busy={deleting || undefined} aria-disabled={deleting || undefined} onClick={onDelete} className={`${ui.btnText} self-center text-danger-fg`}>
        Xoá thông báo này
      </button>
    </div>
  );
}
