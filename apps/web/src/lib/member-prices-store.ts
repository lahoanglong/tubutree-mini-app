'use client';

/** Kho giá thành viên (nạp lười qua `import()` từ ./member-prices khi có người đăng nhập thật): khách chưa đăng nhập không tải mã này. Xem ./member-prices cho giải thích hành vi. */
import { ApiError, apiFetch } from '@/lib/client-api';
import { MEMBER_PRICES_MAX, MEMBER_PRICES_STALE_EVENT, type MemberPriceLabel, type MemberPriceView } from './member-prices';

interface ApiItem {
  productId: string;
  variationId: string;
  price: number;
  retailPrice: number;
  voucher: MemberPriceView['voucher'];
}

interface ApiResponse {
  eligible: boolean;
  label?: MemberPriceLabel;
  /** Máy chủ cho biết giỏ HIỆN TẠI có được tự áp mã khi thêm hàng không; chỉ khi true giao diện mới hứa "tự áp". */
  autoApply?: boolean;
  items: ApiItem[];
}

const BATCH_DELAY_MS = 30;
const OFF_MS = 5 * 60_000;
const FRESH_MS = 5 * 60_000;
const RETRY_MS = 60_000;
const REFRESH_CHECK_MS = 60_000;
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

export const storeOwner = (): string | null => owner;
export const storeVersion = (): number => version;
export const storeRequest = request;
export const storeReset = reset;
export const storeSubscribe = subscribe;

/** Giá còn hạn của một sản phẩm cho đúng người đang giữ kho, hoặc null. */
export function peekPrice(userId: string, productId: string): MemberPriceView | null {
  return owner === userId ? live(entries.get(productId)?.view) : null;
}

export function peekPrices(userId: string, ids: readonly string[]): Map<string, MemberPriceView> {
  const out = new Map<string, MemberPriceView>();
  if (owner !== userId) return out;
  for (const id of ids) {
    const view = live(entries.get(id)?.view);
    if (view) out.set(id, view);
  }
  return out;
}
