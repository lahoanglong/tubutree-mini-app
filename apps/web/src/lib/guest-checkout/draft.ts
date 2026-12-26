import type { GuestReorderAddressDTO } from '@tubutree/shared-types';

/**
 * Nháp biểu mẫu nhận hàng của khách chưa đăng nhập (`/thanh-toan`): họ tên, SĐT, tỉnh/phường, số nhà, ghi chú. Khách quay về giỏ thêm món cho
 * đủ mốc miễn phí giao rồi trở lại thì không phải gõ lại. Giữ trong sessionStorage (chỉ tab này, mất khi đóng tab), không giữ cách trả tiền,
 * khoá theo dõi hay gì khác. Đặt đơn xong thì xoá.
 */

const DRAFT_KEY = 'tubu.guestCheckout.draft';
/** Bản nháp đúng như lần "Đặt lại đơn này" gần nhất đã điền: nháp còn trùng bản này nghĩa là khách chưa sửa gì. */
const PREFILL_KEY = 'tubu.guestCheckout.prefill';

export interface GuestDraftGeo {
  province: string;
  provinceCode: string;
  ward: string;
  wardCode: string;
}

export interface GuestRecipient {
  name: string;
  phone: string;
  geo: GuestDraftGeo;
  street: string;
}

export interface GuestCheckoutDraft extends GuestRecipient {
  note: string;
  /** Khách đã chọn ô "Nhớ thông tin trên máy này" nhưng chưa đặt; chỉ ghi khi đang chọn. */
  remember?: boolean;
}

/** Trần độ dài khi đọc lại: bằng `maxLength` của từng ô (bản lưu bị sửa tay không làm ô vượt trần). */
const MAX = { name: 120, phone: 20, street: 255, note: 500, geoName: 120, geoCode: 20 } as const;
const EMPTY_GEO: GuestDraftGeo = { province: '', provinceCode: '', ward: '', wardCode: '' };
export const EMPTY_GUEST_DRAFT: GuestCheckoutDraft = { name: '', phone: '', geo: EMPTY_GEO, street: '', note: '' };

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');

function geoOf(v: unknown): GuestDraftGeo {
  const g = (v ?? {}) as Record<string, unknown>;
  const geo = {
    province: text(g.province, MAX.geoName),
    provinceCode: text(g.provinceCode, MAX.geoCode),
    ward: text(g.ward, MAX.geoName),
    wardCode: text(g.wardCode, MAX.geoCode),
  };
  // Tên và mã luôn đi cặp (GeoPicker đặt cả hai): thiếu một nửa thì bỏ cấp đó, phường không đứng một mình khi chưa có tỉnh.
  if (!geo.province || !geo.provinceCode) return EMPTY_GEO;
  if (!geo.ward || !geo.wardCode) return { ...geo, ward: '', wardCode: '' };
  return geo;
}

/** Đọc người nhận từ dữ liệu lưu trên máy, cắt theo trần của từng ô: dùng chung cho nháp và bản khách chọn nhớ. */
export function recipientOf(d: Record<string, unknown>): GuestRecipient {
  return { name: text(d.name, MAX.name), phone: text(d.phone, MAX.phone), geo: geoOf(d.geo), street: text(d.street, MAX.street) };
}

export const readGuestDraft = (): GuestCheckoutDraft => readDraft(DRAFT_KEY);

function readDraft(key: string): GuestCheckoutDraft {
  try {
    const raw = storage()?.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return EMPTY_GUEST_DRAFT;
    const d = parsed as Record<string, unknown>;
    return { ...recipientOf(d), note: text(d.note, MAX.note), ...(d.remember === true ? { remember: true } : {}) };
  } catch {
    return EMPTY_GUEST_DRAFT;
  }
}

export const isRecipientEmpty = (r: GuestRecipient) => !r.name && !r.phone && !r.geo.provinceCode && !r.street;
export const sameRecipient = (a: GuestRecipient, b: GuestRecipient) =>
  a.name === b.name && a.phone === b.phone && a.street === b.street && a.geo.provinceCode === b.geo.provinceCode && a.geo.wardCode === b.geo.wardCode;
const isEmpty = (d: GuestCheckoutDraft) => isRecipientEmpty(d) && !d.note;

/** Lưu nháp; biểu mẫu trống thì xoá bản lưu. Không ghi được (chế độ riêng tư, hết chỗ) thì thôi: biểu mẫu vẫn chạy. */
export function saveGuestDraft(d: GuestCheckoutDraft): void {
  const s = storage();
  if (!s) return;
  try {
    if (isEmpty(d)) s.removeItem(DRAFT_KEY);
    else s.setItem(DRAFT_KEY, JSON.stringify({ name: d.name, phone: d.phone, geo: d.geo, street: d.street, note: d.note, ...(d.remember ? { remember: true } : {}) }));
  } catch {
    /* bỏ qua */
  }
}

/**
 * "Đặt lại đơn này" trên máy đã đặt: điền biểu mẫu bằng địa chỉ của đơn đó. Nháp khách đã gõ hay đã sửa thì giữ nguyên; nháp do lần đặt lại trước
 * điền mà chưa sửa thì thay (đơn này không kèm địa chỉ thì xoá), để hàng của đơn này không đi nhầm địa chỉ của đơn trước.
 * `remembered` là người nhận máy đang nhớ: thanh toán tự điền rồi tự lưu thành nháp, nên nháp trùng người đó cũng là chưa sửa.
 */
export function prefillGuestDraft(a: GuestReorderAddressDTO | undefined, remembered?: GuestRecipient | null): void {
  const s = storage();
  if (!s) return;
  try {
    const current = readGuestDraft();
    const untouched = !current.note && [EMPTY_GUEST_DRAFT, readDraft(PREFILL_KEY), remembered].some((r) => r && sameRecipient(current, r));
    if (!untouched) return;
    clearGuestDraft();
    if (!a) return;
    const { province, provinceCode, ward, wardCode } = a;
    saveGuestDraft({ name: a.recipient, phone: a.phone, geo: { province, provinceCode, ward, wardCode }, street: a.street, note: '' });
    // Đọc rồi lưu lại qua đúng đường của biểu mẫu, để bản so sánh trùng với bản biểu mẫu tự lưu lúc mở.
    saveGuestDraft(readGuestDraft());
    const filled = s.getItem(DRAFT_KEY);
    if (filled !== null) s.setItem(PREFILL_KEY, filled);
  } catch {
    /* bỏ qua */
  }
}

/** Người nhận mà "Đặt lại đơn này" đã điền cho biểu mẫu đang mở; null khi biểu mẫu không đến từ đó. */
export function reorderRecipient(): GuestRecipient | null {
  const r = readDraft(PREFILL_KEY);
  return isRecipientEmpty(r) ? null : r;
}

export function clearGuestDraft(): void {
  try {
    storage()?.removeItem(DRAFT_KEY);
    storage()?.removeItem(PREFILL_KEY);
  } catch {
    /* bỏ qua */
  }
}
