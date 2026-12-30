import { GIFT_WRAP_MESSAGE_MAX } from '@tubutree/shared-types';

/**
 * Địa chỉ giao và ghi chú khách đã chọn ở màn Thanh toán giữ qua một lần rời sang Giỏ hàng để sửa món hết hàng hay giá vừa đổi rồi quay lại
 * (WCAG 2.2 3.3.7: không bắt nhập lại). Nơi gọi chỉ ghi khi khách bấm lối "về giỏ hàng để sửa" của chính màn Thanh toán; màn mở lại đọc đúng một lần
 * rồi xoá. Hạn ngắn (10 phút) vì màn mở lại không biết khách vào từ giỏ hay từ "Mua ngay" món khác: bỏ dở quá hạn thì lần mua sau về địa chỉ mặc định.
 * Chỉ lưu id địa chỉ (không lưu địa chỉ hay SĐT), theo tài khoản; mỗi lần ghi hay đọc đều xoá nháp của tài khoản khác trên cùng tab (máy dùng chung).
 * Giữ thêm lựa chọn gõ tay dễ mất: gói quà + lời chúc và tick hoá đơn VAT + 4 ô hoá đơn (MST, tên công ty, địa chỉ công ty, email nhận hoá đơn; KHÔNG phải SĐT hay địa chỉ giao).
 * Không giữ cách trả tiền, như nháp của khách chưa đăng nhập (`guest-checkout/draft.ts`): tổng đã đổi ở giỏ, và Ví trừ tiền ngay nên chỉ dùng khi khách tự chọn lại.
 */
export const CHECKOUT_DRAFT_KEY = 'tubu_checkout_draft';
export const CHECKOUT_DRAFT_TTL_MS = 10 * 60_000;
/** Bằng trần ô ghi chú của đơn (máy chủ cắt ở 500 ký tự). */
const NOTE_MAX = 500;
/** Trần từng ô hoá đơn theo thứ tự INVOICE_KEYS, bằng INPUT_LIMITS.invoice* của Mini (= trần DTO). */
const INVOICE_MAX = [28, 255, 500, 254];
const INVOICE_KEYS = ['taxCode', 'companyName', 'address', 'email'] as const;

export type DraftInvoice = Record<(typeof INVOICE_KEYS)[number], string>;

export interface CheckoutDraft {
  addressId: string | null;
  note: string;
  /** Các trường dưới đây có thể thiếu (nháp cũ, hoặc khách chưa chạm vào). */
  giftWrap?: boolean;
  giftMessage?: string;
  wantInvoice?: boolean;
  invoice?: DraftInvoice;
}

/**
 * Các trường mở rộng đã làm sạch (sai kiểu thì bỏ, chuỗi cắt theo trần); chỉ có khoá khi có giá trị hợp lệ. Lời chúc chỉ được giữ khi đang bật gói quà. Ô hoá đơn chỉ được giữ khi khách đang
 * bật "lấy hoá đơn": tắt rồi thì MST/email/địa chỉ công ty không nằm lại trong sessionStorage.
 */
function extras(v: Record<string, unknown>): Partial<CheckoutDraft> {
  const out: Partial<CheckoutDraft> = {};
  if (v.giftWrap === true) {
    out.giftWrap = true;
    if (typeof v.giftMessage === 'string') out.giftMessage = v.giftMessage.slice(0, GIFT_WRAP_MESSAGE_MAX);
  }
  const inv = v.invoice as Record<string, unknown> | null;
  if (v.wantInvoice === true) {
    out.wantInvoice = true;
    if (inv && INVOICE_KEYS.every((k) => typeof inv[k] === 'string')) out.invoice = Object.fromEntries(INVOICE_KEYS.map((k, i) => [k, (inv[k] as string).slice(0, INVOICE_MAX[i])])) as DraftInvoice;
  }
  return out;
}

export interface DraftStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  /** Có ở `Storage` thật: dùng để dọn nháp của tài khoản khác. */
  readonly length?: number;
  key?(index: number): string | null;
}

const draftKey = (userId: string) => `${CHECKOUT_DRAFT_KEY}:${userId}`;

function dropOtherDrafts(storage: DraftStorageLike, keep: string, prefix: string = CHECKOUT_DRAFT_KEY): void {
  if (typeof storage.key !== 'function' || typeof storage.length !== 'number') return;
  const stale: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && k !== keep && k.startsWith(`${prefix}:`)) stale.push(k);
  }
  for (const k of stale) storage.removeItem(k);
}

/**
 * Ghi chú đơn giữ qua lần tải lại trang Thanh toán của khách đã đăng nhập, khoá theo tài khoản (máy dùng chung). Hạn 24 giờ: đơn đã tạo mà
 * mất phản hồi thì không có lúc nào xoá, ghi chú cũ không được tự đi vào đơn của nhiều ngày sau.
 */
const CHECKOUT_NOTE_KEY = 'tubu_checkout_note';
const CHECKOUT_NOTE_TTL_MS = 24 * 3_600_000;
const noteKey = (userId: string) => `${CHECKOUT_NOTE_KEY}:${userId}`;

export function saveCheckoutNote(storage: DraftStorageLike | null, userId: string | null | undefined, note: string, nowMs: number): void {
  if (!storage || !userId) return;
  try {
    dropOtherDrafts(storage, noteKey(userId), CHECKOUT_NOTE_KEY);
    if (!note) storage.removeItem(noteKey(userId));
    else storage.setItem(noteKey(userId), JSON.stringify({ note: note.slice(0, NOTE_MAX), at: nowMs }));
  } catch {
    /* bộ nhớ bị chặn hoặc đầy: tải lại thì gõ lại */
  }
}

export function readCheckoutNote(storage: DraftStorageLike | null, userId: string | null | undefined, nowMs: number): string | null {
  if (!storage || !userId) return null;
  try {
    dropOtherDrafts(storage, noteKey(userId), CHECKOUT_NOTE_KEY);
    const v = JSON.parse(storage.getItem(noteKey(userId)) ?? 'null') as { note?: unknown; at?: unknown } | null;
    const age = nowMs - (typeof v?.at === 'number' ? v.at : NaN);
    return typeof v?.note === 'string' && age >= 0 && age <= CHECKOUT_NOTE_TTL_MS ? v.note.slice(0, NOTE_MAX) : null;
  } catch {
    return null;
  }
}

/** Đăng xuất: xoá ghi chú đã giữ của mọi tài khoản trên tab. */
export function clearCheckoutNotes(storage: DraftStorageLike | null): void {
  if (!storage) return;
  try {
    dropOtherDrafts(storage, '', CHECKOUT_NOTE_KEY);
  } catch {
    /* bỏ qua */
  }
}

export function saveCheckoutDraft(storage: DraftStorageLike | null, userId: string | null | undefined, draft: CheckoutDraft, nowMs: number): void {
  if (!storage || !userId) return;
  try {
    dropOtherDrafts(storage, draftKey(userId));
    storage.setItem(
      draftKey(userId),
      JSON.stringify({ addressId: draft.addressId, note: draft.note.slice(0, NOTE_MAX), ...extras(draft as unknown as Record<string, unknown>), at: nowMs }),
    );
  } catch {
    /* chế độ riêng tư hoặc bộ nhớ đầy: quay lại thì chọn lại, không được làm hỏng việc sang giỏ */
  }
}

/** Đọc rồi xoá bản nháp của tài khoản này (và nháp sót của tài khoản khác). Hết hạn, hỏng hay không có thì null. */
export function takeCheckoutDraft(storage: DraftStorageLike | null, userId: string | null | undefined, nowMs: number): CheckoutDraft | null {
  if (!storage || !userId) return null;
  let raw: string | null = null;
  try {
    dropOtherDrafts(storage, draftKey(userId));
    raw = storage.getItem(draftKey(userId));
    if (raw !== null) storage.removeItem(draftKey(userId));
  } catch {
    return null;
  }
  return parseDraft(raw, nowMs);
}

/**
 * Đọc mà KHÔNG xoá: giỏ xem trước địa chỉ màn Thanh toán sẽ mở lại (dòng "Giao tới …", tubu-w75-03) để hai màn nói cùng một nơi. Màn Thanh toán
 * vẫn là nơi duy nhất đọc rồi xoá (`takeCheckoutDraft`).
 */
export function peekCheckoutDraft(storage: DraftStorageLike | null, userId: string | null | undefined, nowMs: number): CheckoutDraft | null {
  if (!storage || !userId) return null;
  try {
    return parseDraft(storage.getItem(draftKey(userId)), nowMs);
  } catch {
    return null;
  }
}

function parseDraft(raw: string | null, nowMs: number): CheckoutDraft | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    const at = typeof v.at === 'number' ? v.at : NaN;
    if (!(nowMs - at >= 0 && nowMs - at <= CHECKOUT_DRAFT_TTL_MS)) return null;
    const addressId = typeof v.addressId === 'string' && v.addressId.length > 0 && v.addressId.length <= 64 ? v.addressId : null;
    const note = typeof v.note === 'string' ? v.note.slice(0, NOTE_MAX) : '';
    return { addressId, note, ...extras(v) };
  } catch {
    return null;
  }
}

/** Id địa chỉ của bản nháp nếu địa chỉ đó còn trong sổ (có thể đã bị xoá ở nơi khác trong lúc khách ở giỏ); không thì null để nơi gọi dùng địa chỉ mặc định. */
export function draftAddressId(draft: CheckoutDraft | null | undefined, addresses: readonly { id: string }[]): string | null {
  const id = draft?.addressId;
  return id && addresses.some((a) => a.id === id) ? id : null;
}

/**
 * Địa chỉ cần chọn cho màn thanh toán, hoặc null khi giữ nguyên lựa chọn hiện tại. Chưa chọn gì, hoặc địa chỉ đang chọn đã bị xoá
 * ở nơi khác (tab khác, trang địa chỉ) thì chọn lại: địa chỉ của bản nháp còn trong sổ, không thì địa chỉ mặc định, không thì địa chỉ đầu.
 * Sổ rỗng thì null (màn tự hiện ô nhập địa chỉ).
 */
export function resolveCheckoutAddressId(
  addresses: readonly { id: string; isDefault?: boolean }[],
  currentId: string | null,
  draft: CheckoutDraft | null | undefined,
): string | null {
  if (currentId !== null && addresses.some((a) => a.id === currentId)) return null;
  const fallback = addresses.find((a) => a.isDefault) ?? addresses[0];
  return draftAddressId(draft, addresses) ?? fallback?.id ?? null;
}
