import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Page, useNavigate } from 'zmp-ui';
import { useSmartNavigate } from '../lib/smart-nav';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLockedMutation } from '../components/game/use-locked-mutation';
import { flashSlotItemsQuery, flashSlotsQuery } from '@tubutree/app-core/queries/flash-sale';
import { initialSlotId, sharedSlotLimit, slotAfterEnd, slotCategoryChips, slotListView, slotTabs } from '@tubutree/app-core/commerce/flash-slots';
import { remindIntentAction, type RemindIntent } from '@tubutree/app-core/commerce/flash-remind-intent';
import { slotClock } from '@tubutree/app-core/merch/flash-next-slot';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import type { FlashSlotItem as FlashSlotItemData } from '@tubutree/app-core/api/flash-sale';
import { coreHttp } from '../services/core-http';
import { cartKey } from '../services/cart-key';
import { getErrorMessage, getLoadErrorMessage, isStaleStateError } from '../services/api';
import { buyNowToCart } from '../services/buy-now';
import { cancelFlashReminder, fetchUpcomingFlashSales, setFlashReminder, type UpcomingFlashItem } from '../services/shop-api';
import { useAuthStore } from '../store/auth';
import { useLoginWithNotice } from '../components/ui/auth-gate';
import { useCategories } from '../hooks/use-categories';
import { usePublicConfig } from '../hooks/use-public-config';
import { useNotify } from '../hooks/use-notify';
import { rememberCheckoutSelection } from '../utils/checkout-selection';
import { setCheckoutEntry } from '../services/analytics';
import { haptic } from '../utils/haptic';
import { serverNow } from '../utils/server-clock';
import { settleWithin } from '../utils/settle-within';
import { Chip } from '../components/ui/chip';
import { Countdown } from '../components/ui/countdown';
import { EmptyState, ErrorState } from '../components/ui/empty-state';
import { PageHeader } from '../components/ui/page-header';
import { ProductTileSkeleton, Skeleton } from '../components/ui/skeleton';
import { SlotTabs, slotTabId } from '../components/ui/slot-tabs';
import { Text } from '../components/ui/text';
import { FlashSlotItem } from '../components/flash/flash-slot-item';

const UPCOMING_KEY = ['flash-sales', 'upcoming'] as const;
const SOLD_FOOTER_HEIGHT = 20;
/** Cao của dải tab khung giờ (`SlotTabs`) và dải đồng hồ (`STRIP`): khung chờ dựng đúng hai dải này để danh sách không nhảy khi dữ liệu về. */
const TABS_HEIGHT = 56;
const STRIP_HEIGHT = 44;
/** Nhịp tải lại món của khung đang diễn ra: suất đã bán nhích lên, món hết suất xuống cuối. Phản hồi máy chủ được cache 3 giây. */
const LIVE_ITEMS_REFETCH_MS = 30_000;
const SLOTS_REFETCH_MS = 60_000;

const STRIP: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
  minHeight: STRIP_HEIGHT,
  padding: '0 16px',
  boxSizing: 'border-box',
  background: 'var(--color-bg-surface)',
};

/**
 * Dải tab và đồng hồ dính khi cuộn (thiết kế §5): khung 14 món cao cỡ 1800px, khách cuộn xuống vẫn đổi được khung và thấy giờ còn lại mà không cuộn ngược.
 * Trang không dùng lớp `page` (PageHeader đã tự chừa chỗ cho nút lùi và vùng an toàn), nên `top` đo từ mép trên vùng cuộn: ghi `--safe-top` như trang
 * Vườn Xanh, còn lớp `sticky-below-back` đẩy xuống dưới thanh lùi đặc (56px + vùng an toàn) khi có nút lùi. z-index dưới nút lùi (200) và trên thẻ món.
 */
const STICKY: React.CSSProperties = {
  position: 'sticky',
  top: 'var(--safe-top)',
  zIndex: 5,
  background: 'var(--color-bg-surface)',
  boxShadow: '0 1px 0 var(--color-border-subtle)',
};

function ListSkeleton() {
  return (
    <div data-testid="flash-items-loading" aria-hidden="true" style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '8px 16px 0' }}>
      {[0, 1, 2, 3].map((i) => (
        <ProductTileSkeleton key={i} variant="line" note footerHeight={SOLD_FOOTER_HEIGHT} />
      ))}
    </div>
  );
}

/**
 * Trang Giờ vàng: dải tab khung giờ (hôm nay và ngày mai), đồng hồ của khung đang xem, chip danh mục khi khung đủ nhiều món, danh sách thẻ
 * `line` với Mua ngay (khung đang diễn ra) hoặc Nhắc tôi (khung sắp diễn ra). Khách chưa đăng nhập xem được hết; chỉ Mua ngay và Nhắc tôi
 * mở đăng nhập. Mốc giờ tính theo đồng hồ máy chủ (`serverNow`); `status` máy chủ trả chỉ dùng để nhận ra khung đã hết khi đồng hồ máy lệch.
 */
export default function FlashSalePage() {
  const navigate = useNavigate();
  const goSmart = useSmartNavigate();
  const qc = useQueryClient();
  const { notify } = useNotify();
  const panelId = useId();
  const authStatus = useAuthStore((s) => s.status);
  const authed = authStatus === 'authenticated';
  // Trang mở thẳng từ link: tự đọc cấu hình để hàng khung giờ biết ngay khi đang tạm ngưng đặt hàng.
  usePublicConfig();
  const { categories } = useCategories();

  const slotsQ = useQuery({ ...flashSlotsQuery(coreHttp), staleTime: 15_000, refetchInterval: SLOTS_REFETCH_MS });
  const upcomingQ = useQuery({ queryKey: UPCOMING_KEY, queryFn: fetchUpcomingFlashSales, staleTime: 30_000, enabled: authed });

  // `tick` buộc tính lại các mốc giờ khi một đồng hồ về 0 (khung vừa mở hoặc vừa hết); các lần render khác dùng giá trị đã nhớ.
  const [tick, setTick] = useState(0);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [endedNotice, setEndedNotice] = useState('');

  const slots = slotsQ.data?.slots;
  const { now, tabs } = useMemo(() => {
    const t = serverNow();
    return { now: t, tabs: slotTabs(slots ?? [], t) };
  }, [slots, tick]);
  const activeId = pickedId !== null && tabs.some((t) => t.id === pickedId) ? pickedId : initialSlotId(slots ?? [], now);
  const activeTab = tabs.find((t) => t.id === activeId) ?? null;
  const activeSlot = slots?.find((s) => s.id === activeId) ?? null;

  const itemsQ = useQuery({
    ...flashSlotItemsQuery(coreHttp, activeId ?? ''),
    enabled: activeId !== null,
    staleTime: 10_000,
    refetchInterval: activeTab?.status === 'LIVE' ? LIVE_ITEMS_REFETCH_MS : false,
  });

  const loginWithNotice = useLoginWithNotice();
  const login = () => void loginWithNotice();

  // Một lần Mua ngay một lúc (mọi món): hai cú chạm sát nhau trước khi vẽ lại `isPending` không thêm giỏ hai lần.
  const buyMut = useLockedMutation({
    mutationFn: async (item: FlashSlotItemData) => ({ cart: await buyNowToCart(item.variationId, 1, 'buy_now'), variationId: item.variationId }),
    onSuccess: ({ cart, variationId }) => {
      qc.setQueryData(cartKey(), cart);
      haptic('medium');
      // Chỉ thanh toán đúng dòng vừa Mua ngay: các món khác trong giỏ không bị tính theo.
      const line = cart.items.find((l) => l.variationId === variationId);
      const itemIds = line ? [line.id] : null;
      rememberCheckoutSelection(itemIds);
      setCheckoutEntry('flash');
      navigate('/checkout', { state: { itemIds } });
    },
    // Máy chủ từ chối vì suất đã đổi (hết suất, hết giờ, vượt giới hạn mỗi khách): tải lại khung giờ và món, giữ khoá tới khi dữ liệu mới về
    // (tối đa LOCK_REFRESH_WAIT_MS) để nút không sáng lại trên số suất cũ. Lỗi tạm (mất mạng, 5xx) thì nhả khoá ngay.
    // Khoá `['flash-sales', 'slots']` là tiền tố của khoá món từng khung nên một lệnh tải lại cả khung giờ lẫn món đang xem.
    onError: (e: unknown) => {
      notify({ text: getErrorMessage(e), type: 'error' });
      if (!isStaleStateError(e)) return undefined;
      return settleWithin(qc.invalidateQueries({ queryKey: ['flash-sales', 'slots'] }));
    },
  });

  const remindMut = useLockedMutation({
    mutationFn: ({ itemId, reminded }: { itemId: string; reminded: boolean; startAt: string }) => (reminded ? cancelFlashReminder(itemId) : setFlashReminder(itemId)),
    onMutate: async ({ itemId, reminded }) => {
      await qc.cancelQueries({ queryKey: UPCOMING_KEY });
      const prev = qc.getQueryData<UpcomingFlashItem[]>(UPCOMING_KEY);
      qc.setQueryData<UpcomingFlashItem[]>(UPCOMING_KEY, (old) => old?.map((it) => (it.itemId === itemId ? { ...it, reminded: !reminded } : it)));
      return { prev };
    },
    onSuccess: (_d, { reminded, startAt }) =>
      notify({ text: reminded ? fillCopy('flash.unremindToast') : fillCopy('flash.remindedToast', { time: slotClock(startAt) }), type: 'success' }),
    // Hoàn tác lạc quan trước, rồi mới tải lại. Máy chủ từ chối vì trạng thái đã đổi (vd "Ưu đãi đã bắt đầu."): tải lại danh sách nhắc và khung giờ
    // (kèm món của khung) rồi giữ khoá của món tới khi xong, tối đa LOCK_REFRESH_WAIT_MS. Lỗi tạm thì nhả khoá ngay.
    onError: (e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(UPCOMING_KEY, ctx.prev);
      notify({ text: getErrorMessage(e), type: 'error' });
      if (!isStaleStateError(e)) return undefined;
      return settleWithin(
        Promise.all([qc.invalidateQueries({ queryKey: UPCOMING_KEY }), qc.invalidateQueries({ queryKey: ['flash-sales', 'slots'] })]),
      );
    },
    // Đường từ chối "dữ liệu cũ" đã tải lại danh sách nhắc ở `onError` (và chờ nó): không tải lần hai.
    onSettled: (_d, e) => {
      if (!isStaleStateError(e)) void qc.invalidateQueries({ queryKey: UPCOMING_KEY });
    },
  }, ({ itemId }) => itemId);

  const reminded = useMemo(() => new Set((upcomingQ.data ?? []).filter((u) => u.reminded).map((u) => u.itemId)), [upcomingQ.data]);

  // Khách bấm "Nhắc tôi" lúc chưa đăng nhập: nhớ suất ở bộ nhớ trang (Mini đăng nhập tại chỗ, không tải lại trang) rồi đặt nhắc khi phiên lên và
  // đã biết suất đó có đang được nhắc không. `sawLogin` phân biệt "chưa kịp vào đăng nhập" với "đăng nhập xong mà không thành": lúc sau bỏ ý định.
  const pendingRemind = useRef<{ intent: RemindIntent; sawLogin: boolean } | null>(null);
  const upcomingList = upcomingQ.isSuccess ? upcomingQ.data : null;
  useEffect(() => {
    const pending = pendingRemind.current;
    if (!pending) return;
    if (authStatus === 'loading') {
      pending.sawLogin = true;
      return;
    }
    if (authStatus !== 'authenticated') {
      if (pending.sawLogin) pendingRemind.current = null;
      return;
    }
    if (!upcomingList) return;
    pendingRemind.current = null;
    if (remindIntentAction(pending.intent, upcomingList) === 'remind') {
      remindMut.mutate({ itemId: pending.intent.itemId, reminded: false, startAt: pending.intent.startAt });
    }
    // `remindMut` đổi tham chiếu mỗi lần render nên không đưa vào phụ thuộc: chạy lại theo phiên và danh sách nhắc là đủ.
  }, [authStatus, upcomingList]);

  const pick = (id: string) => {
    setPickedId(id);
    setCategoryId(null);
    setEndedNotice('');
  };

  /** Đồng hồ khung đang diễn ra về 0: báo bằng chữ (vùng status), chuyển sang khung kế, tải lại danh sách khung. */
  const onSlotEnd = () => {
    if (!activeSlot) return;
    setEndedNotice(fillCopy('flash.slotEndedNotice', { time: slotClock(activeSlot.startAt) }));
    setPickedId(slotAfterEnd(slots ?? [], activeSlot.id, serverNow()));
    setCategoryId(null);
    setTick((n) => n + 1);
    void qc.invalidateQueries({ queryKey: ['flash-sales', 'slots'] });
  };

  /** Đồng hồ khung sắp diễn ra về 0: khung thành đang diễn ra ngay, danh sách tải lại để nút Nhắc tôi đổi thành Mua ngay. */
  const onSlotStart = () => {
    setTick((n) => n + 1);
    void qc.invalidateQueries({ queryKey: ['flash-sales', 'slots'] });
  };

  // Không còn khung nào sau khung đang xem thì nút không hứa "khung giờ tiếp theo" mà nói thẳng là xem sản phẩm khác.
  const hasNextSlot = !!activeSlot && slotAfterEnd(slots ?? [], activeSlot.id, now) !== null;
  const goNextSlot = () => {
    if (!activeSlot) return;
    const next = slotAfterEnd(slots ?? [], activeSlot.id, now);
    if (next) pick(next);
    else goSmart('/browse');
  };

  const onToggleRemind = (item: FlashSlotItemData) => {
    if (!authed) {
      if (activeSlot) pendingRemind.current = { intent: { itemId: item.itemId, startAt: activeSlot.startAt }, sawLogin: false };
      login();
      return;
    }
    if (!activeSlot) return;
    remindMut.mutate({ itemId: item.itemId, reminded: reminded.has(item.itemId), startAt: activeSlot.startAt });
  };

  // Mua ngay chạm lúc app còn đang khôi phục phiên: chờ phiên rồi mua tiếp đúng món đó (một lần dù chạm nhiều), thay vì nuốt lần chạm.
  const pendingBuy = useRef<string | null>(null);
  const [waitingBuyId, setWaitingBuyId] = useState<string | null>(null);
  // Rời trang trước khi khôi phục xong thì bỏ ý định: không tự kéo khách từ màn khác sang Thanh toán.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const onBuy = (item: FlashSlotItemData) => {
    if (!authed) {
      if (authStatus === 'loading') {
        if (pendingBuy.current) return;
        pendingBuy.current = item.itemId;
        setWaitingBuyId(item.itemId);
        void loginWithNotice().finally(() => {
          pendingBuy.current = null;
          if (!mounted.current) return;
          setWaitingBuyId(null);
          if (useAuthStore.getState().status === 'authenticated') buyMut.mutate(item);
        });
        return;
      }
      login();
      return;
    }
    buyMut.mutate(item);
  };

  const empty = (
    <EmptyState art="sprout" heading={fillCopy('flash.emptyTitle')} body={fillCopy('flash.emptyBody')} ctaLabel={fillCopy('flash.emptyCta')} onCta={() => goSmart('/browse')} />
  );

  let body: React.ReactNode;
  if (slotsQ.isPending) {
    body = (
      <div data-testid="flash-slots-loading" aria-hidden="true">
        <Skeleton height={TABS_HEIGHT} radius="0" />
        <Skeleton height={STRIP_HEIGHT} radius="0" />
        <ListSkeleton />
      </div>
    );
  } else if (slotsQ.isError && !slotsQ.data) {
    body = <ErrorState message={getLoadErrorMessage(slotsQ.error)} onRetry={() => slotsQ.refetch()} retrying={slotsQ.isFetching} />;
  } else if (tabs.length === 0 || activeId === null || activeTab === null || activeSlot === null) {
    body = empty;
  } else {
    const items = itemsQ.data?.items ?? [];
    const chips = slotCategoryChips(items, categories);
    const chosen = chips.some((c) => c.id === categoryId) ? categoryId : null;
    const rows = slotListView(items, chosen, categories);
    const saidLimit = sharedSlotLimit(items);
    const serverEnded = itemsQ.data?.slot.status === 'ENDED';
    let list: React.ReactNode;
    if (itemsQ.isPending) list = <ListSkeleton />;
    else if (itemsQ.isError) list = <ErrorState variant="inline" message={getLoadErrorMessage(itemsQ.error)} onRetry={() => itemsQ.refetch()} retrying={itemsQ.isFetching} />;
    else if (serverEnded)
      list = <EmptyState variant="inline" art="sprout" heading={fillCopy('flash.endedTitle')} ctaLabel={fillCopy(hasNextSlot ? 'flash.endedCta' : 'flash.emptyCta')} onCta={goNextSlot} />;
    else if (rows.length === 0) list = <EmptyState variant="inline" art="box" heading={fillCopy('flash.slotEmpty')} ctaLabel={fillCopy(hasNextSlot ? 'flash.endedCta' : 'flash.emptyCta')} onCta={goNextSlot} />;
    else
      list = (
        <>
        {saidLimit !== null && (
          <Text variant="body-sm" tone="secondary" as="p" data-testid="flash-limit" style={{ margin: 0, padding: 'var(--space-stack-sm) var(--space-gutter) 0' }}>
            {fillCopy('flash.limitAll', { n: saidLimit })}
          </Text>
        )}
        <ul style={{ listStyle: 'none', margin: 0, padding: '8px 16px 0', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {rows.map((item) => (
            <li key={item.itemId}>
              <FlashSlotItem
                saidLimit={saidLimit}
                item={item}
                slotStatus={activeTab.status}
                reminded={reminded.has(item.itemId)}
                remindPending={remindMut.isPending && remindMut.variables?.itemId === item.itemId}
                buyPending={waitingBuyId === item.itemId || (buyMut.isPending && buyMut.variables?.itemId === item.itemId)}
                onBuy={() => onBuy(item)}
                onToggleRemind={() => onToggleRemind(item)}
              />
            </li>
          ))}
        </ul>
        </>
      );
    body = (
      <>
        <div data-testid="flash-sticky" className="sticky-below-back" style={STICKY}>
          <SlotTabs tabs={tabs} value={activeId} onChange={pick} panelId={panelId} />
          <div style={STRIP}>
            {activeTab.status === 'LIVE' ? (
              <>
                {/* Chữ nhìn thấy ẩn với trình đọc: tên đọc của đồng hồ (role="timer") đã là "Kết thúc sau ...". */}
                <span aria-hidden="true">
                  <Text variant="body-sm" tone="secondary">
                    {fillCopy('flash.endsLabel')}
                  </Text>
                </span>
                <Countdown key={activeId} endAt={activeSlot.endAt} mode="clock" onEnd={onSlotEnd} />
              </>
            ) : (
              <Countdown key={activeId} endAt={activeSlot.startAt} kind="starts" mode="text" onEnd={onSlotStart} />
            )}
          </div>
        </div>
        <div role="tabpanel" id={panelId} aria-labelledby={slotTabId(activeId)}>
          {chips.length > 0 && (
            <div role="group" aria-label={fillCopy('flash.chipsLabel')} className="scroll-x" style={{ gap: 8, padding: '6px 16px', background: 'var(--color-bg-surface)' }}>
              <Chip
                selected={chosen === null}
                onPress={() => {
                  if (chosen !== null) haptic('light');
                  setCategoryId(null);
                }}
              >
                {fillCopy('browse.all')}
              </Chip>
              {chips.map((c) => (
                <Chip
                  key={c.id}
                  selected={chosen === c.id}
                  count={c.count}
                  onPress={() => {
                    if (chosen !== c.id) haptic('light');
                    setCategoryId(c.id);
                  }}
                >
                  {c.name}
                </Chip>
              ))}
            </div>
          )}
          {list}
        </div>
      </>
    );
  }

  return (
    <Page style={{ background: 'var(--color-bg-canvas)', paddingBottom: 'calc(24px + var(--safe-bottom))' }}>
      <PageHeader title={fillCopy('flash.title')} />
      <div role="status" style={endedNotice ? { padding: '8px 16px', background: 'var(--color-status-info-bg)', color: 'var(--color-status-info-fg)', fontSize: 'var(--type-body-sm-size)' } : undefined}>
        {endedNotice}
      </div>
      {body}
    </Page>
  );
}
