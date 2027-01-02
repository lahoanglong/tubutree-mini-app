import { useState, useEffect, useRef } from 'react';
import { EMPTY_SHOP_CTA, loadMoreFailed } from '@tubutree/app-core/client-copy';
import { Page, useNavigate, useSnackbar } from 'zmp-ui';
import { useInfiniteQuery, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { ME_SUMMARY_KEY } from '@tubutree/app-core/api/me-summary';
import {
  CheckCircle2, Truck, PackageCheck, Receipt, FileText, Coins,
  ShoppingBag, Gift, Leaf, Zap, Bell, ChevronLeft, Store, TriangleAlert, Repeat, Undo2, PackageOpen, XCircle, UserPlus, Recycle, MessageCircle, Star, Tag, Users, type LucideIcon,
} from 'lucide-react';
import {
  markNotificationRead,
  markAllNotificationsRead,
  deleteNotification,
  clearReadNotifications,
  type NotificationDTO,
} from '../services/account-api';
import {
  notificationAction as coreAction,
  notificationNote as coreNote,
  notificationOrderLink,
  notificationTitle,
  notificationGroup,
  notificationReorderOrder,
  NOTIFICATION_GROUP_TABS,
  NOTIFICATION_REORDER_LABEL,
  notificationDirectOrder,
  notificationKeepsBody,
} from '@tubutree/app-core/notification-route';
import { nextNotificationCursor, notificationsInfiniteQuery } from '@tubutree/app-core/queries/account';
import { reviewReminderQuery } from '@tubutree/app-core/review-reminder';
import { ReviewReminderCardView } from '../components/notifications/review-reminder-card';
import { NotificationCardView } from '../components/notifications/notification-card-view';
import { notificationCardView } from '@tubutree/app-core/notification-card';
import { CART_WAITING_COPY, cartWaitingQuery } from '@tubutree/app-core/cart-waiting';
import { coreHttp } from '../services/core-http';
import type { NotificationCursor } from '@tubutree/app-core/api/account';
import { getErrorMessage, getLoadErrorMessage, isStaleStateError } from '../services/api';
import { trackEvent } from '../services/analytics';
import { LineItemSkeleton } from '../components/ui/skeleton';
import { EmptyState, ErrorState } from '../components/ui/empty-state';
import { haptic } from '../utils/haptic';
import { settleWithin } from '../utils/settle-within';
import { SUBSCRIPTIONS_IN_MINIAPP } from '../utils/features';
import { isHiddenSubscriptionPath } from '../utils/subscription-links';
import { useLockedMutation } from '../components/game/use-locked-mutation';
import { useHasSubscription } from '../hooks/use-has-subscription';
import { useMeSummary } from '../hooks/use-me-summary';
import { AuthGate } from '../components/ui/auth-gate';
import { useAuthPhase } from '../hooks/use-auth-phase';
import { usePublicConfig } from '../hooks/use-public-config';
import { vi } from '../i18n/vi';
import { fetchOrder, fetchPurchasedItems } from '../services/shop-api';
import { trackReorderClicked, trackReorderReminderCta } from '../services/buy-flow-events';
import { useReorder } from '../hooks/use-reorder';
import { formatDate, formatDateTime } from '../utils/format';
import { Button as DsButton } from '../components/ui/button';
import { ConsultButton } from '../components/consult/consult-button';
import { useOrderingPaused } from '../components/consult/ordering-paused';
import { Box } from '../components/ui/box';
import { Card } from '../components/ui/card';
import { Chip } from '../components/ui/chip';
import { Icon } from '../components/ui/icon';
import { IconButton } from '../components/ui/icon-button';
import { PageHeader } from '../components/ui/page-header';
import { rowKeyboardProps } from '../components/ui/row-keyboard';
import { SectionTitle } from '../components/ui/section-title';
import { Heading, Text } from '../components/ui/text';
import { ReorderSheet } from '../components/reorder/reorder-sheet';
import { itemReorderTarget, orderReorderTarget, targetLines, type ReorderTarget } from '../components/reorder/reorder-types';
import { pickReminderItem, reorderReminderAction } from '../components/reorder/reorder-reminder';

/** Icon theo templateCode; tiêu đề và nút đi tiếp lấy chung với web ở app-core (`notification-route`). */
function notificationIcon(code: string): LucideIcon {
  if (code.startsWith('ORDER_CONFIRMED')) return CheckCircle2;
  if (code.startsWith('ORDER_SHIPPING')) return Truck;
  if (code.startsWith('ORDER_DELIVERED')) return PackageCheck;
  if (code === 'RETURN_REQUESTED') return Undo2;
  if (code.startsWith('RETURN_APPROVED')) return CheckCircle2;
  if (code === 'RETURN_RECEIVED') return PackageOpen;
  if (code === 'RETURN_REJECTED') return XCircle;
  if (code.startsWith('ORDER') || code === 'MERCHANT_ORDER_CANCELLED_BY_SELLER') return Receipt;
  if (code.startsWith('MERCHANT_')) return Store;
  if (code.startsWith('INVOICE')) return FileText;
  if (code.startsWith('REFUND_')) return Undo2;
  if (code.startsWith('COMMISSION')) return Coins;
  if (code.startsWith('CASHBACK')) return ShoppingBag;
  if (code.startsWith('BIRTHDAY') || code.startsWith('VOUCHER') || code.endsWith('_VOUCHER') || code.startsWith('GOODWILL_')) return Gift;
  if (code.startsWith('REFERRAL_')) return UserPlus;
  if (code.startsWith('POINTS') || code === 'XU_CONVERTED' || code === 'TIER_DROP_NOTICE' || code === 'TIER_UPGRADED' || code === 'TIER_UPGRADE_GIFT' || code.startsWith('EXTERNAL_POINTS_') || code.startsWith('CHAT_ORDER_POINTS_')) return Leaf;
  if (code.startsWith('STOREFRONT')) return Store;
  if (code.startsWith('REORDER_REMINDER')) return Repeat;
  if (code === 'REVIEW_REQUEST' || code === 'REVIEW_SHOP_REPLY') return Star;
  if (code.startsWith('FLASH')) return Zap;
  if (code === 'PRICE_DROP_ALERT' || code === 'BRAND_FOLLOW_DIGEST' || code === 'VIEWED_PRICE_NOTICE') return Tag;
  if (code === 'CART_ABANDONED') return ShoppingBag;
  if (code.startsWith('GAME_')) return Leaf;
  if (code.startsWith('GROUP_BUY_')) return Users;
  if (code.startsWith('SUBSCRIPTION_')) return Repeat;
  if (code.startsWith('COMMUNITY_')) return MessageCircle;
  if (code.startsWith('DEALER')) return Store;
  if (code.startsWith('WASTE') || code.startsWith('REFILL')) return Recycle;
  if (code === 'SUPPORT_CHAT_REPLY') return MessageCircle;
  if (code.startsWith('OPS_')) return TriangleAlert;
  return Bell;
}

/** Icon + nhãn nhóm theo templateCode (§4.10). */
export function notificationMeta(code: string): { Icon: LucideIcon; title: string } {
  return { Icon: notificationIcon(code), title: notificationTitle(code) };
}

export { notificationOrderLink };

/** Câu thêm dưới nội dung tin (chỉ dẫn sang web khi Mini App không có màn tương ứng); null khi không cần. */
export const notificationNote = (templateCode: string): string | null => coreNote(templateCode, 'miniapp');

export type NotificationAction =
  | { kind: 'reorder'; label: string }
  | { kind: 'link'; label: string; to: string; state?: { reviewOrderId: string } };

/**
 * Nút đi tiếp trong chi tiết thông báo, quyết định theo LOẠI tin (templateCode) và dữ liệu có cấu trúc
 * trong payload (luật chung với web ở app-core). `hasSubscription`: khách đã có gói định kỳ (đặt trên web), để tin gói có nút mở tab Định kỳ.
 */
export function notificationAction(
  templateCode: string,
  data: Record<string, string> | undefined,
  opts: { hasSubscription?: boolean } = {},
): NotificationAction | null {
  const a = coreAction(templateCode, data, { platform: 'miniapp', hasSubscription: opts.hasSubscription || SUBSCRIPTIONS_IN_MINIAPP });
  if (!a || a.kind === 'direct') return null;
  if (a.kind === 'reorder') return { kind: 'reorder', label: vi.reorder.reminderCta };
  if (a.kind === 'review') return { kind: 'link', label: a.label, to: `/product/${encodeURIComponent(a.productSlug)}`, state: { reviewOrderId: a.orderId } };
  if (isHiddenSubscriptionPath(a.to)) return null;
  return a;
}

function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'Vừa xong';
  if (min < 60) return `${min} phút trước`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} giờ trước`;
  const day = Math.floor(hr / 24);
  if (day < 7) return `${day} ngày trước`;
  return formatDate(iso);
}

export default function NotificationsPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  // Nhóm đang lọc (Đơn hàng, Ưu đãi, Điểm & thưởng): lọc trên các tin đã nạp, không thêm lời gọi máy chủ.
  const [group, setGroup] = useState<(typeof NOTIFICATION_GROUP_TABS)[number]['key']>('all');
  const [selectedNotif, setSelectedNotif] = useState<NotificationDTO | null>(null);
  const orderingPaused = useOrderingPaused();
  // Trang mở thẳng từ thông báo đẩy: tự đọc cấu hình, không chờ đường lùi ở gốc app.
  usePublicConfig();
  const [reorderTarget, setReorderTarget] = useState<ReorderTarget | null>(null);
  const [reminderBusy, setReminderBusy] = useState(false);
  const reminderBusyRef = useRef(false); // chặn double-tap đồng bộ (state chỉ cập nhật sau render)
  // Kết quả tra cứu về muộn phải bỏ qua nếu khách đã rời chi tiết thông báo (hoặc rời trang) trong lúc chờ.
  const selectedIdRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Trang này là CỬA VÀO từ push của Zalo: mở app từ thông báo thì restore() chưa kịp xong,
  // fetch ngay sẽ 401 và (retry:false cho 4xx) kẹt màn lỗi vĩnh viễn dù ~200ms sau đã có phiên.
  // Mọi trang /me/* khác đều đã gate như vậy; riêng đây bị sót.
  const phase = useAuthPhase();
  const notifQ = useInfiniteQuery({
    ...notificationsInfiniteQuery(coreHttp),
    initialPageParam: undefined as NotificationCursor | undefined,
    getNextPageParam: (lastPage) => nextNotificationCursor(lastPage),
    enabled: phase === 'authenticated',
  });
  const list = notifQ.data?.pages.flat();
  // Thẻ "Đánh giá món đã mua" (cờ reviews.reminder_card_enabled): cờ tắt, API cũ hay lỗi mạng thì không có thẻ, không ảnh hưởng danh sách.
  const reminderQ = useQuery({ ...reviewReminderQuery(coreHttp), enabled: phase === 'authenticated' });
  // Thẻ "Giỏ hàng đang chờ bạn" (cờ cart.waiting_card_enabled): cờ tắt, API cũ hay lỗi mạng thì không có thẻ, không ảnh hưởng danh sách.
  const cartWaitingQ = useQuery({ ...cartWaitingQuery(coreHttp), enabled: phase === 'authenticated' });
  const cartWaitingCard = cartWaitingQ.data && !orderingPaused ? (
    <section aria-label={CART_WAITING_COPY.title} data-testid="cart-waiting">
      <Card variant="outline">
        <SectionTitle>{CART_WAITING_COPY.title}</SectionTitle>
        <Text variant="body-sm" tone="secondary" as="div">
          {CART_WAITING_COPY.sub(cartWaitingQ.data)}
        </Text>
        <DsButton variant="secondary" onPress={() => navigate('/cart')}>
          {CART_WAITING_COPY.cta}
        </DsButton>
      </Card>
    </section>
  ) : null;
  // Đếm chưa đọc của cả hộp thư (tin chưa đọc có thể nằm ngoài các trang đã nạp), cùng nguồn /me/summary với chuông, Cá nhân và thanh đáy.
  // staleTime 0: summary Trang chủ vừa tải (mặc định tươi 10 giây) có thể chưa có tin mới mà danh sách ở đây đã có.
  const summaryUnread = useMeSummary({ enabled: phase === 'authenticated', select: (s) => s.unreadNotifications, staleTime: 0 }).data;
  selectedIdRef.current = selectedNotif?.id ?? null;
  // Tin gói định kỳ chỉ có nút "Xem gói" khi khách đã có gói (đặt trên web): tra khi mở đúng loại tin đó.
  const { hasSubscription } = useHasSubscription(phase === 'authenticated' && !!selectedNotif?.templateCode.startsWith('SUBSCRIPTION'));

  // Đánh dấu đã đọc sửa thẳng cache danh sách (không nạp lại mọi trang đã cuộn của infinite query) và chỉ làm mới số chưa đọc.
  // Lệnh hỏng thì mới nạp lại danh sách để giao diện khớp lại với máy chủ; không hiện toast vì đây là thao tác nền.
  const markReadInCache = (match: (n: NotificationDTO) => boolean) =>
    qc.setQueryData<InfiniteData<NotificationDTO[], NotificationCursor | undefined>>(notificationsInfiniteQuery(coreHttp).queryKey, (old) =>
      old && { ...old, pages: old.pages.map((p) => p.map((n) => (n.status !== 'READ' && match(n) ? { ...n, status: 'READ' as const } : n))) },
    );
  // Lần nạp đang bay (xem thêm, làm mới nền) có thể mang dữ liệu chụp trước lệnh đọc và ghi đè bản vừa sửa: nạp lại để lấy bản đúng.
  const refetchIfListBusy = () => {
    const key = notificationsInfiniteQuery(coreHttp).queryKey;
    if (qc.isFetching({ queryKey: key }) > 0) void qc.invalidateQueries({ queryKey: key });
  };
  // Máy chủ từ chối vì tin không còn khớp (400/404/409): giữ khoá tới khi danh sách mới về để cú chạm kế tiếp không gửi lại đúng lệnh vừa bị từ chối
  // trên dữ liệu cũ. Phải làm ở `onError` chứ không `onSettled`: useLockedMutation nhả khoá ngay đầu `onSettled`, trước cả lời hứa trả về từ đó.
  const refreshAfterRejection = (error: unknown) =>
    isStaleStateError(error) ? settleWithin(qc.invalidateQueries({ queryKey: ['notifications'] })) : undefined;
  // Mất mạng, quá hạn, 401, 5xx cũng tải lại danh sách nhưng nhả khoá ngay để khách thử lại liền; lỗi "không còn khớp" đã tải lại ở `onError`.
  const settleRead = (error: unknown) => {
    if (isStaleStateError(error)) return;
    void qc.invalidateQueries({ queryKey: error !== null ? ['notifications'] : ME_SUMMARY_KEY });
  };

  // Khoá theo id tin: chạm đúp cùng một tin chưa đọc chỉ gửi một lệnh, hai tin khác nhau vẫn đọc song song.
  const readMut = useLockedMutation(
    {
      mutationFn: (id: string) => markNotificationRead(id),
      onSuccess: (_res, id) => {
        markReadInCache((n) => n.id === id);
        refetchIfListBusy();
      },
      onError: refreshAfterRejection,
      // onSettled chứ không onSuccess: đánh dấu đã đọc hỏng thì huy hiệu chưa-đọc ở trang chủ sai vĩnh viễn mà không có tín hiệu nào.
      onSettled: (_res, err) => settleRead(err),
    },
    (id) => id,
  );

  // Giữ qua lúc "Thử lại" đang chạy (không theo isError) để khối báo lỗi không biến mất rồi hiện lại; chỉ xoá khi thành công.
  // `count` đếm số lần lỗi: làm key của dòng chữ để lần lỗi lặp lại (cùng câu) vẫn được trình đọc màn hình đọc lại.
  const [readAllError, setReadAllError] = useState<{ message: string; count: number } | null>(null);
  // Mutation có khoá đồng bộ: isPending chỉ đổi sau lần vẽ kế tiếp, hai chạm sát nhau vẫn gửi hai lệnh.
  const readAllMut = useLockedMutation({
    mutationFn: () => markAllNotificationsRead(),
    onSuccess: () => {
      setReadAllError(null);
      markReadInCache(() => true);
      refetchIfListBusy();
    },
    onError: (err) => {
      setReadAllError((prev) => ({ message: getErrorMessage(err), count: (prev?.count ?? 0) + 1 }));
      return refreshAfterRejection(err);
    },
    onSettled: (_res, err) => settleRead(err),
  });
  const readAll = () => {
    haptic('light');
    readAllMut.mutate();
  };
  // Xoá tin (ẩn mềm ở máy chủ): bỏ khỏi cache khi máy chủ xác nhận; tin chưa đọc bị xoá làm đổi số chưa đọc nên làm mới /me/summary.
  const removeFromCache = (drop: (n: NotificationDTO) => boolean) =>
    qc.setQueryData<InfiniteData<NotificationDTO[], NotificationCursor | undefined>>(notificationsInfiniteQuery(coreHttp).queryKey, (old) =>
      old && { ...old, pages: old.pages.map((p) => p.filter((n) => !drop(n))) },
    );
  // Lời lỗi của lệnh xoá: xoá một tin thì nằm trong chi tiết (còn mở), "Xoá tin đã đọc" thì nằm dưới hàng lọc nhóm, cạnh nút. State riêng vì `isError` chỉ bật sau `onSettled`.
  const [deleteError, setDeleteError] = useState<{ id: string; message: string } | null>(null);
  const [clearReadError, setClearReadError] = useState<string | null>(null);
  const deleteMut = useLockedMutation(
    {
      mutationFn: (id: string) => deleteNotification(id),
      onMutate: () => setDeleteError(null),
      onSuccess: (_res, id) => {
        removeFromCache((n) => n.id === id);
        refetchIfListBusy();
        if (selectedIdRef.current === id) {
          if (window.history.state?.notifDetail) window.history.back();
          else setSelectedNotif(null);
        }
      },
      onError: (err, id) => {
        setDeleteError({ id, message: getErrorMessage(err) });
        return refreshAfterRejection(err);
      },
      onSettled: (_res, err) => settleRead(err),
    },
    (id) => id,
  );
  const clearReadMut = useLockedMutation({
    mutationFn: () => clearReadNotifications(),
    onMutate: () => setClearReadError(null),
    onSuccess: () => {
      removeFromCache((n) => n.status === 'READ');
      refetchIfListBusy();
    },
    onError: (err) => {
      setClearReadError(getErrorMessage(err));
      return refreshAfterRejection(err);
    },
    onSettled: (_res, err) => settleRead(err),
  });
  const unreadCount = summaryUnread ?? list?.filter((n) => n.status !== 'READ').length ?? 0;
  // Lệnh hết giờ mà máy chủ đã xoá xong: lần tải lại bỏ hết tin đã đọc, nút biến mất mà lời báo còn lại, không còn gì để thử lại.
  const hasRead = list?.some((n) => n.status === 'READ') ?? false;
  useEffect(() => {
    if (!hasRead) setClearReadError(null);
  }, [hasRead]);
  // Đóng chi tiết hay chọn tin khác thì bỏ lời báo xoá cũ: mở lại đúng tin đó không được hiện lại lỗi của lần trước.
  const selectedId = selectedNotif?.id ?? null;
  useEffect(() => {
    setDeleteError(null);
  }, [selectedId]);

  // Sync với popstate (nút back cứng / vuốt back của Zalo) để đóng detail overlay khi back
  useEffect(() => {
    if (!selectedNotif) return;
    const handlePopState = () => {
      setSelectedNotif(null);
    };
    window.history.pushState({ notifDetail: true }, '');
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [selectedNotif]);

  // Mở chi tiết đã đẩy một mục lịch sử (notifDetail) để nút back cứng đóng được lớp phủ. Đi tiếp thì thay đúng mục đó
  // bằng màn đích, nếu không lùi từ màn đích phải qua thêm hai lần mới ra khỏi trang thông báo.
  const goFromDetail = (to: string, state?: unknown) => {
    const inDetail = Boolean(window.history.state?.notifDetail);
    setSelectedNotif(null);
    if (inDetail) navigate(to, { replace: true, state });
    else if (state !== undefined) navigate(to, { state });
    else navigate(to);
  };

  // Mua lại cả đơn một chạm từ tin "Đã giao": thêm mọi dòng với số lượng cũ (máy chủ kẹp theo tồn, nêu món thiếu) rồi mở giỏ thay chỗ lớp phủ,
  // như nút "Mua lại đơn này" ở chi tiết đơn. Chạm lại khi lần trước chưa xong thì bỏ qua.
  const { openSnackbar } = useSnackbar();
  const orderReorder = useReorder('notification', { navigateToCart: true, goToCart: () => goFromDetail('/cart') });
  const [orderReorderBusy, setOrderReorderBusy] = useState(false);
  const orderReorderTap = useRef(false);
  const reorderWholeOrder = async (orderCode: string, notifId: string) => {
    if (orderReorderTap.current) return;
    orderReorderTap.current = true;
    setOrderReorderBusy(true);
    haptic('light');
    trackReorderClicked({ source: 'notification', orderCode });
    try {
      const o = await qc.fetchQuery({ queryKey: ['order', orderCode], queryFn: () => fetchOrder(orderCode), staleTime: 30_000 });
      const target = orderReorderTarget(o);
      const picks = targetLines(target).map((l) => ({ key: l.key, variationId: l.variationId, quantity: l.defaultQuantity }));
      // Lỗi khi thêm giỏ đã có snackbar của useReorder. Khách đã đóng tin trong lúc chờ: không nhảy sang giỏ, snackbar có nút "Xem giỏ".
      await orderReorder.submit(target, picks, () => mountedRef.current && selectedIdRef.current === notifId).catch(() => undefined);
    } catch (e) {
      if (mountedRef.current) openSnackbar({ text: getErrorMessage(e), type: 'error' });
    } finally {
      orderReorderTap.current = false;
      if (mountedRef.current) setOrderReorderBusy(false);
    }
  };

  const handleCloseDetail = () => {
    haptic('light');
    if (window.history.state?.notifDetail) {
      window.history.back();
    } else {
      setSelectedNotif(null);
    }
  };

  // Tra đúng variation trong payload qua purchased-items (đơn DELIVERED của chính khách). Lỗi / API cũ
  // 404 → coi như không tìm thấy, rơi về điều hướng dự phòng (Ruling 8).
  const openReorderReminder = async (n: NotificationDTO) => {
    if (reminderBusyRef.current) return;
    reminderBusyRef.current = true;
    try {
      trackReorderReminderCta(n.id);
      haptic('light');
      setReminderBusy(true);
      const variationId = n.payload.data?.variation_id;
      const item = variationId
        ? await fetchPurchasedItems({ variationId, limit: 1 })
            .then((p) => pickReminderItem(p.items, variationId))
            .catch(() => null)
        : null;
      // Khách đã đóng chi tiết / đổi sang thông báo khác / rời trang trong lúc tra cứu → không mở sheet hay điều hướng muộn.
      if (!mountedRef.current || selectedIdRef.current !== n.id) return;
      const action = reorderReminderAction(n.payload.data, item);
      if (action.kind === 'sheet') {
        // Sheet mở ngay trên trang này nên không có màn đích để thay mục notifDetail: gỡ nó, nếu không khách phải lùi hai lần mới rời trang tin.
        if (window.history.state?.notifDetail) window.history.back();
        setSelectedNotif(null);
        setReorderTarget(itemReorderTarget(action.item));
      } else goFromDetail(action.to);
    } finally {
      // Luôn trả cờ bận (kể cả khi tracking/haptic ném lỗi) để CTA không chết vĩnh viễn.
      reminderBusyRef.current = false;
      if (mountedRef.current) setReminderBusy(false);
    }
  };

  const shown = list ? (group === 'all' ? list : list.filter((n) => notificationGroup(n.templateCode) === group)) : [];

  const onTap = (n: NotificationDTO) => {
    void trackEvent('notification_opened', 'miniapp', { notificationId: n.id, templateCode: n.templateCode });
    haptic('light');
    if (n.status !== 'READ') readMut.mutate(n.id);
    // Chi tiết của tin trả lời chỉ lặp lại một đoạn của câu trả lời; khách bấm vào là để đọc và nhắn tiếp.
    const to = n.templateCode === 'SUPPORT_CHAT_REPLY' ? '/chat' : notificationDirectOrder(n.templateCode, n.payload.data);
    if (to) navigate(to);
    else setSelectedNotif(n);
  };

  return (
    <Page style={{ background: 'var(--color-bg-canvas)' }}>
      <PageHeader
        title="Thông báo"
        actions={
          unreadCount > 0 ? (
            // Lề dọc âm bằng đệm 12px của tiêu đề: nút cao 48px (ZaUI) lấn vào đệm. Không có thì tiêu đề cao thêm 18px mỗi khi nút hiện, cả danh sách nhảy theo.
            <div style={{ marginBlock: 'calc(-1 * var(--space-inline-md))', flex: 'none' }}>
              <DsButton
                variant="ghost"
                loading={readAllMut.isPending}
                onPress={readAll}
              >
                Đọc tất cả
              </DsButton>
            </div>
          ) : undefined
        }
      />

      {/* Hết tin chưa đọc (đọc lẻ từng tin, hoặc lệnh hết giờ mà máy chủ đã làm xong) thì không còn gì để thử lại: ẩn khối. */}
      {readAllError && unreadCount > 0 && (
        <div role="alert" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-inline-sm)', padding: 'var(--space-stack-xs) var(--space-gutter) 0' }}>
          <Text key={readAllError.count} variant="body-sm" tone="danger">
            {readAllError.message}
          </Text>
          {/* Tên riêng: ErrorState tải danh sách cũng có nút "Thử lại", hai nút làm hai việc khác nhau. */}
          <DsButton variant="ghost" loading={readAllMut.isPending} aria-label={vi.home.retryLabel('đánh dấu đã đọc')} onPress={readAll}>
            {vi.common.retry}
          </DsButton>
        </div>
      )}

      <AuthGate
        loading={
          <div aria-busy="true" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <LineItemSkeleton />
            <LineItemSkeleton />
          </div>
        }
      >
        {notifQ.isLoading ? (
          <div aria-busy="true" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <LineItemSkeleton />
            <LineItemSkeleton />
          </div>
        ) : notifQ.isError && !notifQ.data ? (
          <ErrorState message={getLoadErrorMessage(notifQ.error)} onRetry={() => notifQ.refetch()} />
        ) : list && list.length > 0 ? (
          <div className="tubu-nums" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {reminderQ.data && <ReviewReminderCardView card={reminderQ.data} navigate={navigate} />}
            <div role="group" aria-label="Lọc thông báo theo nhóm" data-notification-groups style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--space-inline-sm)' }}>
              {NOTIFICATION_GROUP_TABS.map((t) => (
                <Chip key={t.key} selected={group === t.key} onPress={() => setGroup(t.key)}>
                  {t.label}
                </Chip>
              ))}
              {list.some((n) => n.status === 'READ') && (
                <DsButton variant="ghost" loading={clearReadMut.isPending} onPress={() => clearReadMut.mutate()} style={{ marginLeft: 'auto' }}>
                  Xoá tin đã đọc
                </DsButton>
              )}
            </div>
            {clearReadError && (
              <div role="alert">
                <Text variant="body-sm" tone="danger">
                  {clearReadError}
                </Text>
              </div>
            )}
            {shown.length === 0 && (
              <div role="status" data-notification-group-empty>
                <Text variant="body-sm" tone="secondary" as="div" style={{ textAlign: 'center', padding: 'var(--space-stack-lg) var(--space-gutter)' }}>
                  Chưa có thông báo nào trong nhóm này{notifQ.hasNextPage ? ' trong các tin đã tải. Bấm “Xem thêm” để tìm tin cũ hơn' : ''}.
                </Text>
              </div>
            )}
            {cartWaitingCard}
            {shown.map((n) => {
              const m = notificationMeta(n.templateCode);
              const unread = n.status !== 'READ';
              const card = notificationCardView(n.payload.card);
              return (
                <div
                  key={n.id}
                  role="button"
                  {...rowKeyboardProps()}
                  className="tubu-press"
                  onClick={() => onTap(n)}
                  style={{
                    display: 'flex',
                    gap: 12,
                    padding: 12,
                    background: unread ? 'var(--color-action-secondary-bg)' : 'var(--color-bg-surface)',
                    borderRadius: 'var(--radius-card)',
                    border: `1px solid ${unread ? 'var(--color-action-secondary-border)' : 'var(--color-border-subtle)'}`,
                    boxShadow: 'var(--elevation-1)',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ width: 40, height: 40, borderRadius: '50%', background: 'var(--color-bg-subtle)', display: 'grid', placeItems: 'center', flex: '0 0 auto' }}>
                    <Icon icon={m.Icon} tone="brand" />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Text variant="body-sm" style={{ fontWeight: 600 }}>
                        {card ? card.title : m.title}
                      </Text>
                      {unread && (
                        <span
                          role="img"
                          aria-label="chưa đọc"
                          style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--color-action-primary-bg)' }}
                        />
                      )}
                    </div>
                    {card && <NotificationCardView card={card} />}
                    {(!card || notificationKeepsBody(n.templateCode)) && n.payload.body && (
                      <Text variant="body-sm" tone="secondary" as="div" style={{ marginTop: 2 }}>
                        {n.payload.body}
                      </Text>
                    )}
                    <Text variant="caption" tone="tertiary" as="div" style={{ marginTop: 4 }}>
                      {relativeTime(n.sentAt)}
                    </Text>
                  </div>
                </div>
              );
            })}
            {notifQ.isFetchNextPageError && (
              <div role="alert" style={{ textAlign: 'center' }}>
                <Text variant="body-sm" tone="danger">
                  {loadMoreFailed('thông báo')}
                </Text>
              </div>
            )}
            {notifQ.hasNextPage && (
              <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 4 }}>
                <DsButton
                  variant="secondary"
                  loading={notifQ.isFetchingNextPage}
                  onPress={() => notifQ.fetchNextPage()}
                  style={{ minWidth: 160 }}
                >
                  Xem thêm
                </DsButton>
              </div>
            )}
          </div>
        ) : (
          <>
            {reminderQ.data && (
              <Box p={4}>
                <ReviewReminderCardView card={reminderQ.data} navigate={navigate} />
              </Box>
            )}
            {cartWaitingCard && <Box p={4}>{cartWaitingCard}</Box>}
            <EmptyState
              art="leaf"
              heading="Chưa có thông báo nào"
              body="Cập nhật đơn hàng và ưu đãi sẽ hiện ở đây."
              ctaLabel={EMPTY_SHOP_CTA}
              onCta={() => navigate('/browse', { replace: true })}
            />
          </>
        )}
      </AuthGate>

      {/* ── Detail View Overlay ── */}
      {selectedNotif && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Chi tiết thông báo"
          className="tubu-nums"
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: 500,
            background: 'var(--color-bg-canvas)',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          {/* Top Bar with Left Back Button */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              padding: 'calc(var(--safe-top) + 4px) 16px 4px 4px',
              background: 'var(--color-bg-surface)',
              borderBottom: '1px solid var(--color-border-subtle)',
              gap: 4,
            }}
          >
            <IconButton icon={ChevronLeft} label="Quay lại" onPress={handleCloseDetail} />
            <Heading variant="title-md" as="h2">
              Chi tiết thông báo
            </Heading>
          </div>

          {/* Detail Content */}
          <div style={{ padding: 16, flex: 1 }}>
            {(() => {
              const m = notificationMeta(selectedNotif.templateCode);
              const bodyText = selectedNotif.payload.body || '';
              const action = notificationAction(selectedNotif.templateCode, selectedNotif.payload.data, { hasSubscription });
              const reorderCode = notificationReorderOrder(selectedNotif.templateCode, selectedNotif.payload.data);
              const note = notificationNote(selectedNotif.templateCode);

              return (
                <Card padding={16}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <div style={{ width: 48, height: 48, borderRadius: '50%', background: 'var(--color-bg-subtle)', display: 'grid', placeItems: 'center', flex: '0 0 auto' }}>
                        <Icon icon={m.Icon} size="lg" tone="brand" />
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <Text variant="body-md" as="div" style={{ fontWeight: 600 }}>
                          {m.title}
                        </Text>
                        <Text variant="caption" tone="tertiary" as="div" style={{ marginTop: 2 }}>
                          {formatDateTime(selectedNotif.sentAt)}{relativeTime(selectedNotif.sentAt) === formatDate(selectedNotif.sentAt) ? '' : ` (${relativeTime(selectedNotif.sentAt)})`}
                        </Text>
                      </div>
                    </div>

                    <div style={{ height: 1, background: 'var(--color-border-subtle)' }} />

                    <Text variant="body-sm" as="div" style={{ lineHeight: 1.6, whiteSpace: 'pre-line' }}>
                      {bodyText}
                    </Text>
                    {note && (
                      <Text variant="body-sm" tone="secondary" as="div" style={{ lineHeight: 1.6 }}>
                        {note}
                      </Text>
                    )}

                    {orderingPaused && (action?.kind === 'reorder' || reorderCode) && <ConsultButton fullWidth size="lg" style={{ marginTop: 'var(--space-inline-sm)' }} />}
                    {!orderingPaused && action?.kind === 'reorder' && (
                      <DsButton
                        fullWidth
                        size="lg"
                        loading={reminderBusy}
                        onPress={() => void openReorderReminder(selectedNotif)}
                        style={{ marginTop: 8 }}
                      >
                        {action.label}
                      </DsButton>
                    )}
                    {action?.kind === 'link' && !(orderingPaused && /^\/(cart|checkout)\b/.test(action.to)) && (
                      <DsButton
                        fullWidth
                        size="lg"
                        onPress={() => {
                          haptic('light');
                          goFromDetail(action.to, action.state);
                        }}
                        style={{ marginTop: 8 }}
                      >
                        {action.label}
                      </DsButton>
                    )}
                    {!orderingPaused && reorderCode && (
                      <DsButton
                        variant="secondary"
                        fullWidth
                        size="lg"
                        loading={orderReorderBusy}
                        onPress={() => void reorderWholeOrder(reorderCode, selectedNotif.id)}
                      >
                        {NOTIFICATION_REORDER_LABEL}
                      </DsButton>
                    )}
                    {deleteError?.id === selectedNotif.id && (
                      <div role="alert" style={{ textAlign: 'center' }}>
                        <Text variant="body-sm" tone="danger">
                          {deleteError.message}
                        </Text>
                      </div>
                    )}
                    <DsButton
                      variant="ghost"
                      fullWidth
                      loading={deleteMut.isPending}
                      onPress={() => {
                        haptic('light');
                        deleteMut.mutate(selectedNotif.id);
                      }}
                    >
                      Xoá thông báo này
                    </DsButton>
                  </div>
                </Card>
              );
            })()}
          </div>
        </div>
      )}

      {/* Nhắc mua lại → sheet mua lại 1 SP (addSource=reorder_notification). */}
      <ReorderSheet target={reorderTarget} source="notification" onClose={() => setReorderTarget(null)} />
    </Page>
  );
}

