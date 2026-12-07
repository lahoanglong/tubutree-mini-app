'use client';

import { useEffect, useSyncExternalStore } from 'react';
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
}

/** Chữ nhãn theo cấu hình của máy chủ: mặc định "Giá sau voucher" (không nói "chỉ thành viên"), chủ chốt chữ khác thì máy chủ trả `MEMBER`. */
export const MEMBER_PRICE_LABEL_TEXT: Record<MemberPriceLabel, string> = { AFTER_VOUCHER: 'Giá sau voucher', MEMBER: 'Giá thành viên' };

export const MEMBER_PRICES_MAX = 40;
const BATCH_DELAY_MS = 30;
const OFF_MS = 5 * 60_000;
const FRESH_MS = 5 * 60_000;
const RETRY_MS = 60_000;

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
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());

function reset(next: string | null): void {
  owner = next;
  entries = new Map();
  offUntil = 0;
  pending = new Set();
  inflight = new Set();
  if (timer) clearTimeout(timer);
  timer = null;
  emit();
}

async function flush(forUser: string): Promise<void> {
  timer = null;
  const ids = [...pending];
  pending = new Set();
  for (let i = 0; i < ids.length; i += MEMBER_PRICES_MAX) {
    const chunk = ids.slice(i, i + MEMBER_PRICES_MAX);
    chunk.forEach((id) => inflight.add(id));
    const now = Date.now();
    try {
      const res = await apiFetch<ApiResponse>('/me/member-prices', { method: 'POST', body: { productIds: chunk } });
      if (owner !== forUser) return;
      if (!res?.eligible) {
        offUntil = now + OFF_MS;
        chunk.forEach((id) => entries.set(id, { view: null, at: now }));
      } else {
        const label: MemberPriceLabel = res.label === 'MEMBER' ? 'MEMBER' : 'AFTER_VOUCHER';
        const byId = new Map((res.items ?? []).map((it) => [it.productId, it]));
        for (const id of chunk) {
          const it = byId.get(id);
          const valid = it && it.price > 0 && it.price < it.retailPrice;
          entries.set(id, { view: valid ? { productId: id, variationId: it.variationId, price: it.price, retailPrice: it.retailPrice, voucher: it.voucher, label } : null, at: now });
        }
      }
    } catch (e) {
      if (owner !== forUser) return;
      const off = e instanceof ApiError && (e.status === 404 || e.status === 401 || e.status === 403);
      if (off) offUntil = now + OFF_MS;
      // Lỗi tạm: nhớ "không có" nhưng cho thử lại sau RETRY_MS (at lùi để hết hạn sớm).
      chunk.forEach((id) => entries.set(id, { view: null, at: off ? now : now - (FRESH_MS - RETRY_MS) }));
    } finally {
      chunk.forEach((id) => inflight.delete(id));
    }
    emit();
  }
}

function request(userId: string, productId: string): void {
  if (owner !== userId) reset(userId);
  const now = Date.now();
  if (now < offUntil) return;
  if (inflight.has(productId) || pending.has(productId)) return;
  const known = entries.get(productId);
  if (known && now - known.at < FRESH_MS) return;
  pending.add(productId);
  timer ??= setTimeout(() => void flush(userId), BATCH_DELAY_MS);
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

/**
 * Giá thành viên của một sản phẩm cho người đang đăng nhập, hoặc `null` (chưa đăng nhập, cờ tắt, chưa đủ điều kiện, sản phẩm không có giá, đang tải, lỗi).
 * Phía máy chủ và lần hydrate đầu luôn `null`.
 */
export function useMemberPrice(productId: string | undefined): MemberPriceView | null {
  const auth = useOptionalAuth();
  const userId = auth?.status === 'authenticated' ? auth.user?.id : undefined;
  useEffect(() => {
    if (userId && productId) request(userId, productId);
    else if (!userId && owner !== null) reset(null);
  }, [userId, productId]);
  return useSyncExternalStore(
    subscribe,
    () => (userId && owner === userId && productId ? (entries.get(productId)?.view ?? null) : null),
    () => null,
  );
}

/** Chỉ cho test: xoá kho giữa các ca. */
export function resetMemberPrices(): void {
  reset(null);
}
