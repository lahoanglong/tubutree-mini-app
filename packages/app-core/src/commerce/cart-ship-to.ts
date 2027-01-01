import { currentProvinceName } from '../geo-provinces';
import { fillCopy } from '../shop-copy';

/** Phần địa chỉ đủ để khách nhận ra nơi giao và đủ giải thích phí: phường và tỉnh (không tên, SĐT, số nhà). */
export interface ShipToArea {
  ward?: string | null;
  province?: string | null;
}

/** "Phường Bến Nghé, Thành phố Hồ Chí Minh"; thiếu cả hai thì null. */
export function shipToAreaLabel(a: ShipToArea | null | undefined): string | null {
  if (!a) return null;
  const parts = [a.ward, currentProvinceName((a.province ?? '').trim())].map((s) => (s ?? '').trim()).filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : null;
}

export type CartShipToView = { state: 'loading' } | { state: 'known' | 'pick'; text: string; aria: string };

/**
 * Dòng "Giao tới …" ở đầu giỏ (`CartShipTo`, Mini App và web; tubu-w75-03): địa chỉ dùng để tính phí giao của giỏ, chạm để đổi. Đang hỏi mà chưa
 * có địa chỉ nào để hiện → khung chờ cùng chiều cao (dòng không chen vào đẩy danh sách); hỏi xong không có địa chỉ (hay lỗi) → lời mời chọn địa chỉ.
 */
export function cartShipToView(o: { pending: boolean; area: ShipToArea | null | undefined }): CartShipToView {
  const label = shipToAreaLabel(o.area);
  if (label) return { state: 'known', text: fillCopy('cart.shipTo', { area: label }), aria: fillCopy('cart.shipToAria', { area: label }) };
  if (o.pending) return { state: 'loading' };
  const pick = fillCopy('cart.shipToPick');
  return { state: 'pick', text: pick, aria: pick };
}

/**
 * Địa chỉ trang Thanh toán chọn sẵn cho khách đã đăng nhập, cùng thứ tự với màn Thanh toán: địa chỉ của bản nháp khách vừa chọn rồi quay về giỏ
 * (`draftId`, còn trong sổ), không thì địa chỉ mặc định, không có thì địa chỉ đầu sổ. Sổ trả về không phải danh sách (phản hồi hỏng) thì coi như
 * chưa có địa chỉ: dòng phụ này không được làm vỡ cả giỏ.
 */
export function defaultShipAddress<A extends { id: string; isDefault?: boolean }>(list: readonly A[] | null | undefined, draftId?: string | null): A | null {
  if (!Array.isArray(list)) return null;
  return (draftId ? list.find((a) => a.id === draftId) : undefined) ?? list.find((a) => a.isDefault) ?? list[0] ?? null;
}
