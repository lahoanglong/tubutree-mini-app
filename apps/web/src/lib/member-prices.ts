'use client';

import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { useOptionalAuth } from '@/lib/auth-context';

/**
 * "Giá thành viên" phía khách: hook mỏng. Kho thật (gộp lượt hỏi, nhớ giá, làm mới) nằm ở ./member-prices-store và chỉ được tải (`import()`)
 * khi có người đăng nhập thật dùng hook: khách chưa đăng nhập, và cờ `pricing.member_price_enabled` tắt cho khách chưa từng đăng nhập,
 * không phải tải gói này (ngân sách JS tải lần đầu của danh mục, chi tiết sản phẩm, giỏ).
 *
 * - Chỉ hỏi khi đã đăng nhập thật (không có `user` thì không có lời gọi nào, và kho không được tải). Cờ tắt (404), chưa đủ điều kiện (`eligible: false`), 401/403: nhớ "không có" 5 phút
 *   rồi hỏi lại, để khách mới có đơn đầu thấy giá sau đó; lỗi mạng/5xx/429: thử lại sau 1 phút, không vòng lặp.
 * - Không bao giờ có trong HTML dựng sẵn (ISR/cache): snapshot phía máy chủ luôn là `null`, dữ liệu chỉ đổ vào sau hydrate theo từng người dùng. Đổi người dùng
 *   hay đăng xuất thì xoá sạch.
 * - Con số là của máy chủ; ở đây không cộng trừ gì. Giá lẻ gạch lấy từ `retailPrice` của máy chủ trả.
 * - Mới: voucher quá `endAt` thì không hiện; mục cũ hơn 5 phút được hỏi lại ngay cả khi thành phần còn mở; giỏ áp/gỡ mã hoặc đặt đơn thì xoá kho và hỏi lại
 *   (sự kiện `MEMBER_PRICES_STALE_EVENT`).
 */
export type MemberPriceLabel = 'AFTER_VOUCHER' | 'MEMBER';

export interface MemberPriceView {
  productId: string;
  /** Phân loại mà `price` và `retailPrice` thuộc về: giao diện chỉ phủ giá khi phân loại đang hiện trùng id này. */
  variationId: string;
  price: number;
  retailPrice: number;
  voucher: { code: string; title: string | null; endAt: string; discount: number; perOrder: boolean };
  label: MemberPriceLabel;
  /** Giỏ hiện tại sẽ tự áp mã này khi khách thêm hàng (ô mã trống hoặc đang là mã tự áp, chưa gỡ). Sai thì giá chỉ có khi khách dùng mã ở giỏ. */
  autoApply: boolean;
}

/** Chữ nhãn theo cấu hình của máy chủ: mặc định "Giá sau voucher" (không nói "chỉ thành viên"), chủ chốt chữ khác thì máy chủ trả `MEMBER`. */
export const MEMBER_PRICE_LABEL_TEXT: Record<MemberPriceLabel, string> = { AFTER_VOUCHER: 'Giá sau voucher', MEMBER: 'Giá thành viên' };

/** Điều kiện hiện cạnh giá, theo loại mã: mã giảm tiền/có trần giảm một lần cho cả đơn nên chỉ lợi một sản phẩm; mã phần trăm không trần thì không nói "1 sản phẩm". */
export const memberConditionText = (voucher: { perOrder: boolean }): string => (voucher.perOrder ? '1 sản phẩm, 1 mã mỗi đơn' : 'mỗi đơn dùng 1 mã');

export const MEMBER_PRICES_MAX = 40;
/** Sự kiện cửa sổ: giỏ vừa áp/gỡ mã hoặc vừa đặt đơn, nên mã trong ví và giá thành viên có thể đã đổi. `shop-client` bắn, kho này nghe. */
export const MEMBER_PRICES_STALE_EVENT = 'tubu:member-prices-stale';

type Store = typeof import('./member-prices-store');
let store: Store | null = null;
let loading: Promise<Store> | null = null;
const loadedListeners = new Set<() => void>();

/** Tải kho một lần; mọi hook đang đăng ký được báo để vẽ lại khi kho sẵn sàng. */
export function loadMemberPricesStore(): Promise<Store> {
  loading ??= import('./member-prices-store').then((m) => {
    store = m;
    loadedListeners.forEach((l) => l());
    return m;
  });
  return loading;
}

/** Đăng ký vào kho khi nó đã tải, và tự nối vào ngay khi tải xong (hook đăng ký trước lúc kho sẵn sàng vẫn nhận thay đổi). */
function subscribe(onChange: () => void): () => void {
  let unsub = store ? store.storeSubscribe(onChange) : null;
  const onLoaded = () => {
    unsub ??= store!.storeSubscribe(onChange);
    onChange();
  };
  loadedListeners.add(onLoaded);
  return () => {
    loadedListeners.delete(onLoaded);
    unsub?.();
  };
}

/** Bỏ mọi giá đã nhớ rồi hỏi lại các sản phẩm đang dùng: ví hoặc giá có thể đã đổi (áp/gỡ mã, đặt đơn). Kho chưa tải thì không có gì để bỏ. */
export function invalidateMemberPrices(): void {
  store?.invalidateMemberPrices();
}

function useViewer(): string | undefined {
  const auth = useOptionalAuth();
  return auth?.status === 'authenticated' ? auth.user?.id : undefined;
}

const useStoreReady = (userId: string | undefined): Store | null => {
  const ready = useSyncExternalStore(
    (onChange) => {
      loadedListeners.add(onChange);
      return () => loadedListeners.delete(onChange);
    },
    () => store,
    () => null,
  );
  useEffect(() => {
    if (userId && !store) void loadMemberPricesStore();
  }, [userId]);
  return ready;
};

/**
 * Giá thành viên của một sản phẩm cho người đang đăng nhập, hoặc `null` (chưa đăng nhập, cờ tắt, chưa đủ điều kiện, sản phẩm không có giá, đang tải, lỗi, voucher hết hạn).
 * `productId` undefined (khung chờ, thẻ ẩn giá) thì không hỏi gì. Phía máy chủ và lần hydrate đầu luôn `null`.
 */
export function useMemberPrice(productId: string | undefined): MemberPriceView | null {
  const userId = useViewer();
  const s = useStoreReady(userId);
  useEffect(() => {
    if (!s) return;
    if (userId && productId) s.storeRequest(userId, productId);
    else if (!userId && s.storeOwner() !== null) s.storeReset(null);
  }, [s, userId, productId]);
  return useSyncExternalStore(
    subscribe,
    () => (s && userId && productId ? s.peekPrice(userId, productId) : null),
    () => null,
  );
}

/** Nhiều sản phẩm một lượt (giỏ): cùng kho, một lượt hỏi gộp. Trả bản đồ productId → giá còn hạn. */
export function useMemberPrices(productIds: readonly (string | undefined)[]): ReadonlyMap<string, MemberPriceView> {
  const userId = useViewer();
  const s = useStoreReady(userId);
  const key = productIds.filter((x): x is string => !!x).join('|');
  useEffect(() => {
    if (!s) return;
    if (userId) key.split('|').filter(Boolean).forEach((id) => s.storeRequest(userId, id));
    else if (s.storeOwner() !== null) s.storeReset(null);
  }, [s, userId, key]);
  const v = useSyncExternalStore(subscribe, () => (s ? s.storeVersion() : 0), () => 0);
  return useMemo(
    () => (s && userId ? s.peekPrices(userId, key.split('|').filter(Boolean)) : new Map<string, MemberPriceView>()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [s, userId, key, v],
  );
}

/** Chỉ cho test: xoá kho giữa các ca. */
export function resetMemberPrices(): void {
  store?.storeReset(null);
}
