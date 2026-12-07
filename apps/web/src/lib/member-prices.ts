'use client';

import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { ApiError, apiFetch } from '@/lib/client-api';
import { useOptionalAuth } from '@/lib/auth-context';

/**
 * "Giá thành viên" phía khách: kho dùng chung mọi thẻ/trang, MỘT lượt hỏi gộp (tối đa 40 sản phẩm) tới `POST /me/member-prices`.
 *
 * - Chỉ hỏi khi đã đăng nhập thật (không có `user` thì không có lời gọi nào). Cờ tắt (404), chưa đủ điều kiện (`eligible: false`), 401/403: nhớ "không có" `OFF_MS`
 *   rồi hỏi lại, để khách mới có đơn đầu thấy giá sau đó; lỗi mạng/5xx/429: thử lại sau `RETRY_MS`, không vòng lặp.
 * - Không bao giờ có trong HTML dựng sẵn (ISR/cache): snapshot phía máy chủ luôn là `null`, dữ liệu chỉ đổ vào sau hydrate theo từng người dùng. Đổi người dùng
 *   hay đăng xuất thì xoá sạch.
 * - Con số là của máy chủ; ở đây không cộng trừ gì. Giá lẻ gạch lấy từ `retailPrice` của máy chủ trả.
 * - Mới: voucher quá `endAt` thì không hiện; mục cũ hơn `FRESH_MS` được hỏi lại ngay cả khi thành phần còn mở; giỏ áp/gỡ mã hoặc đặt đơn thì xoá kho và hỏi lại
 *   (sự kiện `MEMBER_PRICES_STALE_EVENT`).
 */
export type MemberPriceLabel = 'AFTER_VOUCHER' | 'MEMBER';

interface ApiItem {
  productId: string;
  variationId: string;
  price: number;
  retailPrice: number;
  voucher: { code: string; title: string | null; endAt: string; discount: number; perOrder: boolean };
}

interface ApiResponse {
  eligible: boolean;
  label?: MemberPriceLabel;
  /** Máy chủ cho biết giỏ HIỆN TẠI có được tự áp mã khi thêm hàng không; chỉ khi true giao diện mới hứa "tự áp". */
  autoApply?: boolean;
  items: ApiItem[];
}

export interface MemberPriceView {
  productId: string;
  /** Phân loại mà `price` và `retailPrice` thuộc về: giao diện chỉ phủ giá khi phân loại đang hiện trùng id này. */
  variationId: string;
  price: number;
  retailPrice: number;
  voucher: ApiItem['voucher'];
  label: MemberPriceLabel;
  /** Giỏ hiện tại sẽ tự áp mã này khi khách thêm hàng (ô mã trống hoặc đang là mã tự áp, chưa gỡ). Sai thì giá chỉ có khi khách dùng mã ở giỏ. */
  autoApply: boolean;
}

/** Chữ nhãn theo cấu hình của máy chủ: mặc định "Giá sau voucher" (không nói "chỉ thành viên"), chủ chốt chữ khác thì máy chủ trả `MEMBER`. */
export const MEMBER_PRICE_LABEL_TEXT: Record<MemberPriceLabel, string> = { AFTER_VOUCHER: 'Giá sau voucher', MEMBER: 'Giá thành viên' };

/** Điều kiện hiện cạnh giá, theo loại mã: mã giảm tiền/có trần giảm một lần cho cả đơn nên chỉ lợi một sản phẩm; mã phần trăm không trần thì không nói "1 sản phẩm". */
export const memberConditionText = (voucher: { perOrder: boolean }): string => (voucher.perOrder ? '1 sản phẩm, 1 mã mỗi đơn' : 'mỗi đơn dùng 1 mã');

export const MEMBER_PRICES_MAX = 40;
const BATCH_DELAY_MS = 30;
const OFF_MS = 5 * 60_000;
const FRESH_MS = 5 * 60_000;
const RETRY_MS = 60_000;
const REFRESH_CHECK_MS = 60_000;
/** Sự kiện cửa sổ: giỏ vừa áp/gỡ mã hoặc vừa đặt đơn, nên mã trong ví và giá thành viên có thể đã đổi. `shop-client` bắn, kho này nghe. */
export const MEMBER_PRICES_STALE_EVENT = 'tubu:member-prices-stale';
/** Khớp DTO của API: id sản phẩm hợp lệ; id lạ (khung chờ dùng slug) không gửi. */
const VALID_ID = /^[A-Za-z0-9_-]{1,64}$/;

interface Entry {
  view: MemberPriceView | null;
  at: number;
}

let owner: string | null = null;
let entries = new Map<string, Entry>();
let offUntil = 0;
let pending = new Set<string>();
let inflight = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;
let refreshTimer: ReturnType<typeof setInterval> | null = null;
let version = 0;
/** Tăng mỗi lần xoá kho (đổi người, hết hiệu lực): phản hồi của lượt hỏi đã bay từ trước bị bỏ, không ghi lại giá cũ như giá mới. */
let generation = 0;
const listeners = new Set<() => void>();

const emit = () => {
  version++;
  listeners.forEach((l) => l());
};

function reset(next: string | null): void {
  generation++;
  owner = next;
  entries = new Map();
  offUntil = 0;
  pending = new Set();
  inflight = new Set();
  if (timer) clearTimeout(timer);
  timer = null;
  emit();
}

const isOff = (e: unknown) => e instanceof ApiError && (e.status === 404 || e.status === 401 || e.status === 403);

function store(chunk: string[], res: ApiResponse, now: number): void {
  if (!res?.eligible) {
    offUntil = now + OFF_MS;
    chunk.forEach((id) => entries.set(id, { view: null, at: now }));
    return;
  }
  const label: MemberPriceLabel = res.label === 'MEMBER' ? 'MEMBER' : 'AFTER_VOUCHER';
  const byId = new Map((res.items ?? []).map((it) => [it.productId, it]));
  for (const id of chunk) {
    const it = byId.get(id);
    const valid = it && it.price > 0 && it.price < it.retailPrice;
    entries.set(id, { view: valid ? { productId: id, variationId: it.variationId, price: it.price, retailPrice: it.retailPrice, voucher: it.voucher, label, autoApply: res.autoApply === true } : null, at: now });
  }
}

/** Lỗi tạm: nhớ "không có" nhưng cho thử lại sau RETRY_MS (`at` lùi để hết hạn sớm). */
const markFailed = (ids: string[], now: number, off: boolean) => ids.forEach((id) => entries.set(id, { view: null, at: off ? now : now - (FRESH_MS - RETRY_MS) }));

async function flush(forUser: string): Promise<void> {
  timer = null;
  // Mỗi lượt giữ tập inflight của CHÍNH mình: người dùng đổi giữa chừng thì không xoá nhầm id của người mới.
  const mine = inflight;
  const gen = generation;
  const ids = [...pending];
  pending = new Set();
  const ask = async (chunk: string[]): Promise<void> => {
    chunk.forEach((id) => mine.add(id));
    const now = Date.now();
    try {
      const res = await apiFetch<ApiResponse>('/me/member-prices', { method: 'POST', body: { productIds: chunk } });
      if (owner !== forUser || gen !== generation) return;
      store(chunk, res, now);
    } catch (e) {
      if (owner !== forUser || gen !== generation) return;
      if (e instanceof ApiError && e.status === 400 && chunk.length > 1) {
        // Một id xấu làm hỏng cả lượt: hỏi từng id để chỉ id xấu bị đánh dấu.
        for (const id of chunk) {
          if (owner !== forUser || gen !== generation || Date.now() < offUntil) break;
          await ask([id]);
        }
        return;
      }
      if (isOff(e)) offUntil = now + OFF_MS;
      markFailed(chunk, now, isOff(e));
    } finally {
      chunk.forEach((id) => mine.delete(id));
    }
    if (owner === forUser && gen === generation) emit();
  };
  for (let i = 0; i < ids.length; i += MEMBER_PRICES_MAX) {
    // Cờ tắt / chưa đủ điều kiện / không có quyền đã biết ở lượt trước: các lượt còn lại không gửi nữa.
    if (Date.now() < offUntil || owner !== forUser || gen !== generation) break;
    await ask(ids.slice(i, i + MEMBER_PRICES_MAX));
  }
}

function request(userId: string, productId: string): void {
  if (!VALID_ID.test(productId)) return;
  if (owner !== userId) reset(userId);
  const now = Date.now();
  if (now < offUntil) return;
  if (inflight.has(productId) || pending.has(productId)) return;
  const known = entries.get(productId);
  if (known && now - known.at < FRESH_MS) return;
  pending.add(productId);
  timer ??= setTimeout(() => void flush(userId), BATCH_DELAY_MS);
}

/** Bỏ mọi giá đã nhớ rồi hỏi lại các sản phẩm đang dùng: ví hoặc giá có thể đã đổi (áp/gỡ mã, đặt đơn). */
export function invalidateMemberPrices(): void {
  if (owner === null) return;
  const user = owner;
  const ids = [...entries.keys(), ...inflight, ...pending];
  generation++;
  entries = new Map();
  inflight = new Set();
  pending = new Set();
  if (timer) clearTimeout(timer);
  timer = null;
  offUntil = 0;
  emit();
  new Set(ids).forEach((id) => request(user, id));
}

/** Mục cũ hơn FRESH_MS được hỏi lại ngay cả khi thành phần vẫn đang mở (trước đây chỉ hỏi lại khi mount mới). */
function refreshStale(): void {
  if (owner === null) return;
  const user = owner;
  for (const [id, e] of entries) if (Date.now() - e.at >= FRESH_MS) request(user, id);
}

const onStale = () => invalidateMemberPrices();

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  if (listeners.size === 1 && typeof window !== 'undefined') {
    window.addEventListener(MEMBER_PRICES_STALE_EVENT, onStale);
    refreshTimer = setInterval(refreshStale, REFRESH_CHECK_MS);
  }
  return () => {
    listeners.delete(onChange);
    if (listeners.size === 0 && typeof window !== 'undefined') {
      window.removeEventListener(MEMBER_PRICES_STALE_EVENT, onStale);
      if (refreshTimer) clearInterval(refreshTimer);
      refreshTimer = null;
    }
  };
}

/** Giá còn hạn: voucher quá `endAt` thì không hiện nữa dù mục còn mới (không hứa giá của mã đã hết hạn). */
function live(view: MemberPriceView | null | undefined): MemberPriceView | null {
  if (!view) return null;
  const end = Date.parse(view.voucher.endAt);
  return Number.isFinite(end) && end <= Date.now() ? null : view;
}

function useViewer(): string | undefined {
  const auth = useOptionalAuth();
  return auth?.status === 'authenticated' ? auth.user?.id : undefined;
}

/**
 * Giá thành viên của một sản phẩm cho người đang đăng nhập, hoặc `null` (chưa đăng nhập, cờ tắt, chưa đủ điều kiện, sản phẩm không có giá, đang tải, lỗi, voucher hết hạn).
 * `productId` undefined (khung chờ, thẻ ẩn giá) thì không hỏi gì. Phía máy chủ và lần hydrate đầu luôn `null`.
 */
export function useMemberPrice(productId: string | undefined): MemberPriceView | null {
  const userId = useViewer();
  useEffect(() => {
    if (userId && productId) request(userId, productId);
    else if (!userId && owner !== null) reset(null);
  }, [userId, productId]);
  return useSyncExternalStore(
    subscribe,
    () => (userId && owner === userId && productId ? live(entries.get(productId)?.view) : null),
    () => null,
  );
}

/** Nhiều sản phẩm một lượt (giỏ): cùng kho, một lượt hỏi gộp. Trả bản đồ productId → giá còn hạn. */
export function useMemberPrices(productIds: readonly (string | undefined)[]): ReadonlyMap<string, MemberPriceView> {
  const userId = useViewer();
  const key = productIds.filter((x): x is string => !!x).join('|');
  useEffect(() => {
    if (userId) key.split('|').filter(Boolean).forEach((id) => request(userId, id));
    else if (owner !== null) reset(null);
  }, [userId, key]);
  const v = useSyncExternalStore(subscribe, () => version, () => 0);
  return useMemo(() => {
    const out = new Map<string, MemberPriceView>();
    if (!userId || owner !== userId) return out;
    for (const id of key.split('|').filter(Boolean)) {
      const view = live(entries.get(id)?.view);
      if (view) out.set(id, view);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, key, v]);
}

/** Chỉ cho test: xoá kho giữa các ca. */
export function resetMemberPrices(): void {
  reset(null);
}
