import { Component, useEffect, useState, useSyncExternalStore, type ComponentProps, type ErrorInfo, type ReactNode } from 'react';
import { buyAgainDay, quickReorderShelfItems } from '@tubutree/app-core/commerce/quick-reorder';
import { HOME_SETTLING_HEIGHTS, purchasedSkeletonHeight, readPurchasedHint } from '@tubutree/app-core/home-layout';
import { serverNow } from '../../utils/server-clock';
import { PURCHASED_RAIL_LIMIT, usePurchasedItems } from '../../hooks/use-purchased-items';
import { isChunkError } from '../../utils/chunk-error';
import { browserStorage } from '../../utils/browser-storage';
import { trackEvent } from '../../services/analytics';
import { reloadApp } from '../../services/net-activity';
import { hashMessage } from '../error-boundary';
import { PurchasedRailSkeleton } from '../reorder/purchased-rail-skeleton';
import { BestSellerRail } from './best-seller-rail';
import { useReelUnavailable } from './home-best-seller-query';
import type * as BelowModule from './home-below';

type Below = typeof BelowModule;

let belowPromise: Promise<Below> | null = null;
let below: Below | null = null;
let state: BelowState = { ready: false, failed: false, error: undefined };
const listeners = new Set<() => void>();
function setState(next: BelowState) {
  state = next;
  listeners.forEach((l) => l());
}

export interface BelowState {
  /** Chunk đã về (khối dựng được) HOẶC đã hỏng. */
  ready: boolean;
  failed: boolean;
  error: unknown;
}

/** Bắt đầu tải chunk các khối dưới màn đầu (gọi nhiều lần vẫn một request). Lỗi mạng: lần sau gọi lại sẽ thử lại. */
export function loadHomeBelow(): Promise<Below> {
  belowPromise ??= import('./home-below').then(
    (m) => {
      below = m;
      setState({ ready: true, failed: false, error: undefined });
      return m;
    },
    (e) => {
      belowPromise = null;
      setState({ ready: true, failed: true, error: e });
      throw e;
    },
  );
  return belowPromise;
}

/** Thử tải lại chunk sau lỗi (trình duyệt có thể nhớ import hỏng: lỗi kiểu chunk thì tải lại cả app, như RouteBoundary). */
export function retryHomeBelow(): void {
  if (state.failed && isChunkError(state.error)) {
    reloadApp();
    return;
  }
  setState({ ready: false, failed: false, error: undefined });
  loadHomeBelow().catch(() => undefined);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const getState = () => state;

/** Trạng thái chunk các khối dưới màn đầu (chunk hỏng thì Trang chủ hiện dải lỗi có "Thử lại"). */
export function useHomeBelow(): BelowState {
  const s = useSyncExternalStore(subscribe, getState, getState);
  useEffect(() => {
    if (!s.ready) loadHomeBelow().catch(() => undefined);
  }, [s.ready]);
  return s;
}

// Không dùng React.lazy: chunk đã về thì khối dựng ngay trong cùng lượt vẽ (không bị treo thêm một nhịp), nên các khối dùng chung
// query với Trang chủ gắn vào cùng lúc như khi chúng nằm trong gói đầu. Chưa về thì chỉ giữ `fallback`: các khối CUỐI trang (lưới Gợi ý và hai thẻ chen trong
// lưới: Chẩn đoán tổ ấm, Cộng đồng) không giữ gì vì mọi thứ chúng có thể đẩy đều nằm phía trên chúng (CLS 0); dải Story nằm trên Mua lại và lưới Gợi ý nên giữ đúng chiều cao của nó.
function Block({ children, fallback = null }: { children: (m: Below) => ReactNode; fallback?: ReactNode }) {
  // Đăng ký để vẽ lại khi chunk về; chunk hỏng thì Trang chủ hiện một dải lỗi có "Thử lại" (home.tsx) và các khối vẫn không vẽ gì.
  useSyncExternalStore(subscribe, getState, getState);
  return below ? <>{children(below)}</> : <>{fallback}</>;
}

// Hai kệ sản phẩm và Giờ vàng (FlashSale ở home.tsx, nạp thẳng từ ../flash-sale) nằm trong gói đầu: thẻ sản phẩm đầu không đợi thêm một request chunk; Giờ vàng
// không hiện muộn hơn dữ liệu của nó (đo: nạp lười làm CLS khách mở lại tăng 0,0087 → 0,0211). Dải ngữ cảnh (Quà khách mới, thẻ thành viên) cũng ở gói đầu vì là hero trong màn đầu.
// Bán chạy nhất ở lại gói đầu: khách mới không có Giờ vàng thì đó là kệ sản phẩm duy nhất, chunk hỏng/chậm không được làm nó biến mất hay bật ra dưới Danh mục.
/**
 * Chỗ giữ của kệ Mua lại khi chunk chưa về: cùng khung chờ kệ tự vẽ lúc dữ liệu chưa về (chiều cao theo lần mở trước), nên kệ thật thế chỗ mà trang không nhảy.
 * Dữ liệu đã về thì giữ theo số món kệ sẽ vẽ (cùng phép lọc với kệ), không theo lần mở trước: máy mới chưa nhớ gì mà giữ 0px thì kệ bật ra, đẩy cả trang.
 * Chunk hỏng thì không giữ gì (Trang chủ đã hiện dải lỗi có "Thử lại"). Cùng khoá query với kệ, không thêm request.
 */
function PurchasedRailWait({ restoring = false, excludeVariations }: { restoring?: boolean; excludeVariations?: ReadonlySet<string> }) {
  const q = usePurchasedItems(PURCHASED_RAIL_LIMIT);
  const [hint] = useState(() => readPurchasedHint(browserStorage()));
  const { failed } = useSyncExternalStore(subscribe, getState, getState);
  if (failed) return null;
  if (restoring || q.isLoading) return <PurchasedRailSkeleton height={purchasedSkeletonHeight(hint === 'none' ? 'one' : hint)} />;
  if (!q.data) return hint === 'none' ? null : <PurchasedRailSkeleton height={purchasedSkeletonHeight(hint)} />;
  const items = q.data.items.filter((p) => !excludeVariations?.has(p.variationId));
  const count = quickReorderShelfItems(items, { now: buyAgainDay(serverNow()), restock: q.data.restockAlertsEnabled === true }).length;
  return count === 0 ? null : <PurchasedRailSkeleton height={purchasedSkeletonHeight(count === 1 ? 'one' : 'many')} />;
}

// Kệ Mua lại nằm trong chunk này (không trong gói đầu): chỉ khách cũ đã đăng nhập mới thấy kệ, chunk đã được tải song song từ lúc mã Trang chủ chạy, còn dữ liệu của kệ
// phải chờ phiên khôi phục rồi mới gọi API, nên kệ hầu như không bao giờ phải đợi chunk.
type PurchasedRailProps = ComponentProps<Below['PurchasedRail']>;
export const HomePurchasedRail = (p: PurchasedRailProps) => (
  <Block fallback={<PurchasedRailWait restoring={p.restoring} excludeVariations={p.excludeVariations} />}>{(m) => <m.PurchasedRail {...p} />}</Block>
);
/** Dải "Đã xem gần đây" dưới kệ Mua lại. Chunk chưa về thì không giữ chỗ: dải chỉ có khi máy có lịch sử xem và nằm trong khối chỉ khách cũ thấy. */
export const HomeRecentlyViewedRail = () => <Block>{(m) => <m.RecentlyViewedRail />}</Block>;
export const HomeRefillRail = () => <Block>{(m) => <m.RefillRail />}</Block>;
export const HomeZaloButton = () => <Block>{(m) => <m.SupportContact zaloOnly />}</Block>;
/** Lỗi vẽ của MỘT khối phụ thì khối biến mất, không để ErrorBoundary toàn app thay cả Trang chủ bằng màn lỗi. */
class QuietBoundary extends Component<{ children: ReactNode }, { bad: boolean }> {
  override state = { bad: false };
  static getDerivedStateFromError() {
    return { bad: true };
  }
  override componentDidCatch(error: unknown, info: ErrorInfo) {
    // Nuốt lỗi nhưng không mất dấu: cùng dấu vết với ErrorBoundary toàn app (messageHash, không lộ nội dung lỗi).
    console.error('[QuietBoundary] Lỗi render khối phụ:', error, info);
    void trackEvent('client_error', 'miniapp', {
      kind: 'render',
      route: window.location.pathname,
      messageHash: hashMessage(error instanceof Error ? error.message : String(error)),
    });
  }
  override render() {
    return this.state.bad ? null : this.props.children;
  }
}
/** Khối 12.12: chunk chưa về thì không giữ chỗ (khối nằm dưới màn đầu, ngay trên lưới Gợi ý, và chỉ có khi chủ bật cờ). */
export const HomeSale1212 = (p: ComponentProps<Below['Sale1212Block']>) => (
  <QuietBoundary>
    <Block>{(m) => <m.Sale1212Block {...p} />}</Block>
  </QuietBoundary>
);
export const HomeBestSellerRail = (p: ComponentProps<typeof BestSellerRail>) => <BestSellerRail {...p} />;
/**
 * Thẻ chen của lưới Gợi ý (W47): dải "Khách hàng sống xanh" là dải bằng chứng xã hội duy nhất của Trang chủ, đứng đó mỗi ngày khi Góc Sống Xanh bật và đủ
 * đánh giá ảnh đã duyệt; không đủ thì thẻ Cộng đồng (như web). Chẩn đoán tổ ấm nay ở hẳn khối Vườn Xanh dưới lưới (`GreenPlayHub`), không chen lưới nữa.
 */
export const HomeInterleave = () => <Block>{(m) => <m.GreenCornerStrip fallback={<m.CommunityPreview />} />}</Block>;
export const HomeScrollRestoration = (p: ComponentProps<Below['HomeScrollRestoration']>) => <Block>{(m) => <m.HomeScrollRestoration {...p} />}</Block>;
export const HomeSuggestFeed = (p: ComponentProps<Below['SuggestFeed']>) => <Block>{(m) => <m.SuggestFeed {...p} />}</Block>;
// Dải Story hoặc "Video mẹo" (dưới màn đầu) cao đúng `HOME_SETTLING_HEIGHTS.stories` cả lúc chờ lẫn lúc có dữ liệu: khung giữ chỗ cùng chiều cao nên Mua lại và lưới Gợi ý không nhảy khi chunk về.
export const HomeStories = () => {
  const reelUnavailable = useReelUnavailable();
  return (
    <Block fallback={reelUnavailable ? null : <div aria-hidden data-testid="home-stories-wait" style={{ height: HOME_SETTLING_HEIGHTS.stories }} />}>{(m) => <m.HomeStories />}</Block>
  );
};
// Khối mùa lễ dưới dải ngữ cảnh: mùa không có giao diện thì không vẽ gì; giữ chỗ khi chờ nằm trong chunk (home-season-slot).
export const HomeSeason = () => <Block>{(m) => <m.HomeSeasonSlot />}</Block>;
