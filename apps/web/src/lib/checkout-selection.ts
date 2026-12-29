/**
 * Ghi nhớ "đang thanh toán những dòng nào trong giỏ" giữa trang Giỏ hàng và trang Thanh toán.
 *
 * Web không có navigation state như Mini App, và khách có thể tải lại trang thanh toán (F5, mở lại tab):
 * không nhớ thì trang âm thầm chuyển từ "1 món đã chọn" sang TOÀN GIỎ và tính tiền cả những món khách không
 * chọn. Lưu ở sessionStorage (sống theo tab, không rò sang lần mở sau).
 *
 * `null` = cố ý thanh toán toàn giỏ (khác với `undefined` = chưa từng chọn).
 */
const KEY = 'tubu_checkout_selection';
/** Giỏ khách chưa đăng nhập: id là phân loại, không phải dòng giỏ của tài khoản, nên khoá riêng để hai giỏ không đọc nhầm lựa chọn của nhau. */
const GUEST_KEY = 'tubu_guest_checkout_selection';

export type RememberedSelection = string[] | null;

/** Lựa chọn ở giỏ tài khoản là lựa chọn mới nhất: lựa chọn của giỏ khách còn sót hết hiệu lực. */
export const rememberCheckoutSelection = (itemIds: RememberedSelection): void => {
  remember(KEY, itemIds);
  clear(GUEST_KEY);
};
export const recallCheckoutSelection = (): RememberedSelection | undefined => recall(KEY);
/** Chỉ bỏ lựa chọn ở giỏ tài khoản, giữ lựa chọn của giỏ khách đang chờ chuyển sang. */
export const clearAccountSelection = (): void => clear(KEY);
export const clearCheckoutSelection = (): void => {
  clear(KEY);
  clear(GUEST_KEY);
};

export const PICK_ONE = 'Chọn ít nhất một sản phẩm để thanh toán.';

/** Các phân loại khách chưa đăng nhập chọn thanh toán (Mua ngay: đúng món vừa bấm); null = cả giỏ; mảng rỗng = đã bỏ chọn hết. */
export const rememberGuestSelection = (variationIds: RememberedSelection, seen?: readonly string[]): void => remember(GUEST_KEY, variationIds, seen);
export const recallGuestSelection = (): RememberedSelection | undefined => recall(GUEST_KEY);
export const clearGuestSelection = (): void => clear(GUEST_KEY);
/** Các món trong giỏ khách lúc khách chọn cả giỏ rồi đi đăng nhập: "cả giỏ" của khách không gồm món cũ đang nằm trong giỏ tài khoản. */
export const recallSeenGuestCart = (): string[] | undefined => (recallGuestSelection() === null ? (recall(GUEST_KEY, 'seen') ?? undefined) : undefined);
/** Các phân loại được tính tiền sau khi đăng nhập: phần đã chọn, hoặc mọi món khách đã thấy khi chọn cả giỏ. */
export const recallGuestPick = (): string[] | undefined => recallGuestSelection() ?? recallSeenGuestCart();

function remember(key: string, itemIds: RememberedSelection, seen?: readonly string[]): void {
  try {
    sessionStorage.setItem(key, JSON.stringify({ itemIds, seen }));
  } catch {
    /* chế độ riêng tư/hết dung lượng: mất trí nhớ chấp nhận được, không được làm hỏng thanh toán */
  }
}

function recall(key: string, field: 'itemIds' | 'seen' = 'itemIds'): RememberedSelection | undefined {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return undefined;
    const ids = (JSON.parse(raw) as Record<string, unknown>)[field];
    if (ids === null) return null;
    return Array.isArray(ids) && ids.every((x) => typeof x === 'string') ? (ids as string[]) : undefined;
  } catch {
    return undefined;
  }
}

function clear(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* bỏ qua */
  }
}

/**
 * Lọc lựa chọn theo giỏ THẬT vừa tải về: dòng đã nhớ có thể không còn (xoá ở tab khác, API gộp dòng).
 * Còn một phần → chỉ thanh toán phần còn lại. Không còn dòng nào → mảng RỖNG, không phải `undefined`: khách đã chọn một phần thì
 * không được tính tiền phần khác; nơi gọi báo "món đã chọn không còn" kèm lối về giỏ. Hàm thuần, không dọn bộ nhớ: nơi gọi dọn
 * khi khách rời màn báo.
 */
export function reconcileSelection(
  selection: RememberedSelection | undefined,
  cartItemIds: string[],
): string[] | undefined {
  if (selection == null) return undefined;
  return selection.filter((id) => cartItemIds.includes(id));
}
