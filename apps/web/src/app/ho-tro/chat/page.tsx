'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { SupportChatContext, SupportChatMessageDTO } from '@tubutree/shared-types';
import { errorCode, errorStatus } from '@tubutree/app-core/api/error-status';
import { getSupportChatPage, markSupportChatRead, sendSupportChat } from '@tubutree/app-core/api/support-chat';
import { productQuery } from '@tubutree/app-core/queries/catalog';
import { ordersHomeStripQuery } from '@tubutree/app-core/queries/orders';
import { notificationsQuery } from '@tubutree/app-core/queries/account';
import { supportContactQuery } from '@tubutree/app-core/queries/config';
import { supportChatQuery, supportChatSummaryQuery } from '@tubutree/app-core/queries/support-chat';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { quickReplies, supportCopy, type QuickReply } from '@tubutree/app-core/support-copy';
import { byTime, mergeWindow, sendFailureKind } from '@tubutree/app-core/support-chat-view';
import { Button, LineItemSkeleton, Text } from '@/components/mini';
import { AuthLoading, LoginRequired, SessionUnavailable } from '@/components/login-required';
import { Composer } from '@/components/support-chat/composer';
import { ContextChip } from '@/components/support-chat/context-chip';
import { ChatClosedPanel } from '@/components/support-chat/closed-panel';
import { QuickReplies } from '@/components/support-chat/quick-replies';
import { MessageList, type ChatItem } from '@/components/support-chat/message-list';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader } from '@/components/ui/page-header';
import { SupportHotline } from '@/components/support-hotline';
import { useAuthPhase } from '@/lib/auth-phase';
import { coreHttp } from '@/lib/core-http';
import { newIdempotencyKey } from '@/lib/idempotency-key';
import { friendlyError } from '@/lib/friendly-error';
import { formatPhoneDisplay } from '@/lib/phone-display';
import { PAGE_NARROW_UNTIL_LG } from '@/lib/page-frame';
import { ui } from '@/lib/guest-ui';

const POLL_MS = 5000;
/** Dạng slug sản phẩm (chữ thường, số, gạch nối): tham số lạ như `../auth/me` không được đổi thành một lệnh gọi API. */
const SLUG_PATTERN = /^-?[a-z0-9]+(?:-[a-z0-9]+)*$/;
const BLOCKED_TEXT = 'Bạn tạm thời không gửi được tin. Cần hỗ trợ, gọi hotline.';
const RATE_LIMITED_TEXT = 'Bạn thao tác hơi nhanh, đợi vài giây rồi thử lại nhé.';
/** Khớp mặc định của API: lỗi đọc cấu hình thì vẫn còn số để gọi. */
const DEFAULT_SUPPORT = { hotline: '0984 606 774', email: 'tubutree@gmail.com', zaloOaName: null, hours: null };

type PendingStatus = 'sending' | 'sent' | 'failed' | 'rejected';
interface Pending {
  clientMsgId: string;
  body: string;
  imageUrl: string | null;
  context?: SupportChatContext;
  status: PendingStatus;
  error?: string;
  createdAt: string;
}

const errorText = friendlyError;

function toItem(m: SupportChatMessageDTO): ChatItem {
  return { key: m.id, sender: m.sender, body: m.body, imageUrl: m.imageUrl, createdAt: m.createdAt, status: 'sent' };
}

function ChatBody() {
  const qc = useQueryClient();
  const params = useSearchParams();
  const orderCode = params.get('order');
  const productSlug = params.get('product');
  const context = useMemo<SupportChatContext | undefined>(
    () => (orderCode ? { orderCode } : productSlug ? { productSlug } : undefined),
    [orderCode, productSlug],
  );
  const [contextUsed, setContextUsed] = useState(false);
  const contextUsedRef = useRef(false);
  // Hàng câu hỏi nhanh chỉ dùng được một lần mỗi lần trống: hai chip (hoặc một chip chạm đúp) cùng nhịp đều thấy hàng còn hiện vì danh sách
  // chưa kịp vẽ lại, và mỗi lần enqueue lại sinh clientMsgId mới nên máy chủ không gộp được thành một tin.
  const quickPickedRef = useRef(false);
  // `loadingOlder` chỉ đổi sau lần vẽ kế nên hai cú chạm cùng nhịp đều thấy false và tải cùng một trang hai lần.
  const loadingOlderRef = useRef(false);
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible');
  const [seen, setSeen] = useState<Map<string, SupportChatMessageDTO>>(() => new Map());
  const [olderHasMore, setOlderHasMore] = useState<boolean | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [pending, setPending] = useState<Pending[]>([]);
  const [notice, setNotice] = useState<string | null>(null);

  // refetchInterval hằng số: TanStack tự bỏ nhịp khi cửa sổ không focus, và hàm hỏi lại không bị "tắt hẳn" nếu một lượt hỏi kết thúc lúc đang ẩn.
  // QueryClient của web tắt refetchOnWindowFocus mặc định nên bật lại riêng cho query này.
  const threadQ = useQuery({ ...supportChatQuery(coreHttp), refetchInterval: POLL_MS, refetchOnWindowFocus: true });
  const supportQ = useQuery({ ...supportContactQuery(coreHttp), staleTime: 10 * 60_000 });
  const productQ = useQuery({ ...productQuery(coreHttp, productSlug ?? ''), enabled: !!productSlug && !orderCode && SLUG_PATTERN.test(productSlug), staleTime: 10 * 60_000, retry: false });
  const support = supportQ.isError ? DEFAULT_SUPPORT : supportQ.data;
  const hotline = support?.hotline ?? null;
  const thread = threadQ.data;
  const chatOpen = !!thread && thread.enabled && !thread.blocked;
  const shippingQ = useQuery({ ...ordersHomeStripQuery(coreHttp), enabled: chatOpen, staleTime: 30_000, retry: false });

  useEffect(() => {
    const onVisibility = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  const patch = useCallback((id: string, next: Partial<Pending>) => {
    setPending((list) => list.map((p) => (p.clientMsgId === id ? { ...p, ...next } : p)));
  }, []);

  const deliver = useCallback(
    async (p: Pending) => {
      patch(p.clientMsgId, { status: 'sending', error: undefined });
      try {
        await sendSupportChat(coreHttp, {
          clientMsgId: p.clientMsgId,
          source: 'WEB',
          ...(p.body ? { body: p.body } : {}),
          ...(p.imageUrl ? { imageUrl: p.imageUrl } : {}),
          ...(p.context ? { context: p.context } : {}),
        });
        patch(p.clientMsgId, { status: 'sent' });
      } catch (e) {
        const kind = sendFailureKind(errorStatus(e), errorCode(e));
        if (kind === 'rate-limited') patch(p.clientMsgId, { status: 'failed', error: RATE_LIMITED_TEXT });
        else if (kind === 'rejected') patch(p.clientMsgId, { status: 'rejected', error: errorText(e) });
        else patch(p.clientMsgId, { status: 'failed' });
      } finally {
        void qc.invalidateQueries({ queryKey: supportChatQuery(coreHttp).queryKey });
      }
    },
    [patch, qc],
  );

  const enqueue = (body: string, imageUrl: string | null, ctx?: SupportChatContext) => {
    setNotice(null);
    const p: Pending = {
      clientMsgId: newIdempotencyKey(),
      body,
      imageUrl,
      ...(ctx ? { context: ctx } : context && !contextUsedRef.current ? { context } : {}),
      status: 'sending',
      createdAt: new Date().toISOString(),
    };
    contextUsedRef.current = true;
    setContextUsed(true);
    setPending((list) => [...list, p]);
    void deliver(p);
  };

  useEffect(() => {
    if (!thread) return;
    setSeen((prev) => mergeWindow(prev, thread.messages, thread.hasMore));
    // Đã thấy đầu cuộc trò chuyện thì nhớ: tin mới đẩy cửa sổ poll vượt 50 tin cũng không bật lại "Xem tin cũ hơn" và không làm mất lời chào.
    if (!thread.hasMore) setOlderHasMore(false);
  }, [thread]);

  // Một kho theo id cho mọi tin đã thấy (poll và trang cũ cùng ghi đè vào đây): cửa sổ poll trượt đi cũng không làm rơi tin.
  const server = useMemo(() => {
    const all = thread ? mergeWindow(seen, thread.messages, thread.hasMore) : seen;
    return [...all.values()].sort(byTime);
  }, [seen, thread]);

  // Báo id từng tin STAFF/SYSTEM đã hiển thị (kể cả tin commit muộn nằm trước tin cuối và tin cũ tải thêm), không báo theo thời điểm.
  const reportedRef = useRef(new Set<string>());
  useEffect(() => {
    if (!visible) return;
    const todo = server.filter((m) => m.sender !== 'CUSTOMER' && !reportedRef.current.has(m.id)).map((m) => m.id);
    for (let i = 0; i < todo.length; i += 100) {
      const ids = todo.slice(i, i + 100);
      for (const id of ids) reportedRef.current.add(id);
      void markSupportChatRead(coreHttp, ids)
        // Chuông "Tubu Tree đã trả lời" cũng được máy chủ đánh dấu đã đọc: làm mới để chuông ở thanh đầu hết số.
        .then(() => Promise.all([qc.invalidateQueries({ queryKey: supportChatSummaryQuery(coreHttp).queryKey }), qc.invalidateQueries({ queryKey: notificationsQuery(coreHttp).queryKey })]))
        .catch(() => {
          // Chưa báo được thì lần tải thread kế tiếp (dataUpdatedAt tăng sau mỗi lần tải thành công, kể cả dữ liệu y hệt) gửi lại.
          for (const id of ids) reportedRef.current.delete(id);
        });
    }
  }, [server, visible, qc, threadQ.dataUpdatedAt]);

  const items = useMemo<ChatItem[]>(() => {
    const known = new Set(server.map((m) => m.clientMsgId).filter(Boolean));
    const local = pending
      .filter((p) => !known.has(p.clientMsgId))
      .map<ChatItem>((p) => ({
        key: p.clientMsgId,
        sender: 'CUSTOMER',
        body: p.body,
        imageUrl: p.imageUrl,
        createdAt: p.createdAt,
        status: p.status,
        error: p.error,
        onRetry: p.status === 'failed' ? () => void deliver(p) : undefined,
      }));
    return [...server.map(toItem), ...local];
  }, [server, pending, deliver]);

  const listEmpty = items.length === 0;
  useEffect(() => {
    if (listEmpty) quickPickedRef.current = false;
  }, [listEmpty]);

  const loadOlder = async () => {
    const oldest = server[0]?.id;
    if (!oldest || loadingOlderRef.current) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    setNotice(null);
    try {
      const page = await getSupportChatPage(coreHttp, { before: oldest });
      setSeen((prev) => {
        const next = new Map(prev);
        for (const m of page.messages) next.set(m.id, m);
        return next;
      });
      setOlderHasMore(page.hasMore);
    } catch (e) {
      setNotice(errorText(e));
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  };

  if (threadQ.isLoading) {
    return (
      <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <LineItemSkeleton />
        <LineItemSkeleton />
      </div>
    );
  }
  // Từ lg cột "Cần hỗ trợ?" bên trái đã có nút gọi: không lặp dòng hotline trong khối lỗi.
  if (!thread) {
    return (
      <ErrorState message={errorText(threadQ.error)} onRetry={() => threadQ.refetch()} showSupport={false}>
        <div className="lg:hidden">
          <SupportHotline />
        </div>
      </ErrorState>
    );
  }

  // Chat tắt: còn lịch sử thì vẫn cho đọc (chỉ đọc, phần liên hệ thay ô nhập); chưa có tin nào thì cả màn là phần liên hệ.
  const closed = !thread.enabled && !thread.blocked;
  if (closed && server.length === 0) return <ChatClosedPanel support={support} />;
  const closedText = thread.blocked ? BLOCKED_TEXT : null;
  const shippingCode = shippingQ.data?.data[0]?.code ?? null;
  const empty = items.length === 0;
  // Hàng câu hỏi nhanh chờ truy vấn đơn đang giao xong để nút "Hỏi về đơn" không chèn muộn làm các nút khác xô xuống.
  const quickReady = shippingQ.isSuccess || shippingQ.isError;
  // Lời chào là bong bóng phía client (không lưu): luôn nằm đầu cuộc trò chuyện, tức khi không còn tin cũ hơn để tải.
  const showGreeting = !closed && !closedText && !(olderHasMore ?? thread.hasMore);
  const greeting: ChatItem = { key: 'greeting', sender: 'STAFF', body: supportCopy.greeting(support?.hours ?? null), imageUrl: null, createdAt: null, status: 'sent' };
  const pickQuick = (q: QuickReply) => {
    if (quickPickedRef.current) return;
    quickPickedRef.current = true;
    enqueue(q.body, null, shippingCode && q.body.includes(shippingCode) ? { orderCode: shippingCode } : undefined);
  };
  const productName = productSlug && !productQ.isLoading ? (productQ.data?.name ?? productSlug) : null;
  const chipLabel = orderCode ? `Về đơn ${orderCode}` : productName ? `Về sản phẩm ${productName}` : null;

  return (
    <div className="flex flex-col max-md:min-h-[calc(100dvh-72px)]">
      {thread.slow && !closed && (
        <div style={{ padding: '8px 16px', background: 'var(--color-bg-subtle)' }}>
          <Text variant="caption" tone="secondary">
            {`Nhân viên có thể trả lời chậm.${hotline ? ` Cần gấp, gọi hotline ${formatPhoneDisplay(hotline)}` : ''}`}
          </Text>
        </div>
      )}
      <div data-chat-pane="" className="max-md:flex-1 md:h-[60dvh] md:min-h-80 md:max-h-[40rem] md:overflow-y-auto">
        {(olderHasMore ?? thread.hasMore) && (
          <div style={{ textAlign: 'center', paddingTop: 8 }}>
            <Button variant="ghost" loading={loadingOlder} onPress={() => void loadOlder()}>Xem tin cũ hơn</Button>
          </div>
        )}
        <MessageList items={showGreeting ? [greeting, ...items] : items} />
        {/* Máy tính: khung chat cao 60dvh nên lúc chưa có tin còn trống nhiều; đặt câu hỏi mẫu ngay trong khung thay vì sát đáy. */}
        {empty && quickReady && !closed && !closedText && (
          <div data-chat-suggest="" className="max-md:hidden">
            <QuickReplies items={quickReplies(shippingCode)} onPick={pickQuick} inPane />
          </div>
        )}
      </div>
      <div
        className="max-md:sticky max-md:bottom-0"
        style={{ borderTop: '1px solid var(--color-border-subtle)', background: 'var(--color-bg-surface)', paddingBottom: 'var(--safe-bottom, env(safe-area-inset-bottom, 0px))' }}
      >
        {notice && (
          <div role="alert" style={{ padding: '8px 12px 0' }}>
            <Text variant="caption" tone="danger">{notice}</Text>
          </div>
        )}
        {closed ? (
          <ChatClosedPanel support={support} compact />
        ) : closedText ? (
          <div style={{ padding: 16, textAlign: 'center' }}>
            <Text variant="body-sm" tone="secondary">{closedText}</Text>
          </div>
        ) : (
          <>
            {chipLabel && !contextUsed && <ContextChip label={chipLabel} />}
            {empty && quickReady && (
              <div className="md:hidden">
                <QuickReplies items={quickReplies(shippingCode)} onPick={pickQuick} />
              </div>
            )}
            <Composer
              onSend={(body) => enqueue(body, null)}
              onSendImage={(url) => enqueue('', url)}
              onImageError={setNotice}
            />
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Cột thông tin liên hệ bên trái của máy tính (từ lg): giờ trực, hotline, Zalo OA, email, từ cùng truy vấn cấu hình với `ChatBody` (một lần gọi API).
 * Ẩn dưới lg nên điện thoại và Mini App không đổi; chưa có dữ liệu thì cột để trống chứ không dịch khung chat.
 */
function SupportAside() {
  const supportQ = useQuery({ ...supportContactQuery(coreHttp), staleTime: 10 * 60_000 });
  const support = supportQ.isError ? DEFAULT_SUPPORT : supportQ.data;
  const hotline = support?.hotline ?? null;
  const display = hotline ? formatPhoneDisplay(hotline) : '';
  const copy = supportCopy.closed;
  return (
    <aside data-testid="chat-aside" aria-label={fillCopy('support.title')} className="hidden lg:col-span-4 lg:mt-4 lg:block">
      {support && (
        <div className={`${ui.card} flex flex-col gap-3 p-4`}>
          <h2 className="font-display text-base font-semibold text-stone-900">{fillCopy('support.title')}</h2>
          {support.hours && <p className="text-sm text-stone-700">{copy.hours(support.hours)}</p>}
          {hotline && (
            <a href={`tel:${hotline.replace(/[^\d+]/g, '')}`} className={`${ui.btnPrimary} w-full`}>
              {fillCopy('support.hotline', { phone: display })}
            </a>
          )}
          {support.zaloOaName && <p className="text-sm text-stone-700">{copy.oaName(support.zaloOaName)}</p>}
          {support.email && (
            <a href={`mailto:${support.email}`} className="inline-flex min-h-11 items-center break-all text-sm font-semibold text-forest-700 hover:underline">
              {support.email}
            </a>
          )}
        </div>
      )}
    </aside>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <main className={`${PAGE_NARROW_UNTIL_LG} py-6 max-md:px-0 max-md:py-0`}>
      <PageHeader title="Chat với Tubu Tree" backHref="/tai-khoan" backLabel="Tài khoản" />
      {children}
    </main>
  );
}

function SupportChatPageBody() {
  const phase = useAuthPhase();
  const params = useSearchParams();
  const orderCode = params.get('order');
  const productSlug = params.get('product');
  const returnTo = orderCode
    ? `/ho-tro/chat?order=${encodeURIComponent(orderCode)}`
    : productSlug
      ? `/ho-tro/chat?product=${encodeURIComponent(productSlug)}`
      : '/ho-tro/chat';
  if (phase === 'loading') {
    return (
      <Shell>
        <AuthLoading />
      </Shell>
    );
  }
  if (phase === 'unavailable') {
    return (
      <Shell>
        <SessionUnavailable />
      </Shell>
    );
  }
  if (phase === 'guest') {
    return (
      <Shell>
        <LoginRequired message="Đăng nhập để chat với Tubu Tree." returnTo={returnTo} />
      </Shell>
    );
  }
  return (
    <Shell>
      <div className="lg:grid lg:grid-cols-12 lg:items-start lg:gap-6">
        <SupportAside />
        <div className="md:mt-4 md:overflow-hidden md:rounded-card md:border md:border-stone-200 lg:col-span-8 lg:min-w-0">
          <ChatBody />
        </div>
      </div>
    </Shell>
  );
}

// useSearchParams: build tĩnh bắt buộc có Suspense bao ngoài.
export default function SupportChatPage() {
  return (
    <Suspense fallback={<AuthLoading />}>
      <SupportChatPageBody />
    </Suspense>
  );
}
