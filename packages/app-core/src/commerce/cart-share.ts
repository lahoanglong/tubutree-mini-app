import { CART_SHARE_MAX_LINES, CART_SHARE_MAX_QTY, type CartShareLineInput } from '@tubutree/shared-types';

/** Chỉ mã phân loại và số lượng rời khỏi máy người gửi: không giá, tên, mã giảm giá hay địa chỉ. Giỏ quá trần thì gửi các dòng đầu. */
export const cartShareLines = (lines: readonly CartShareLineInput[]): CartShareLineInput[] =>
  lines
    .filter((l) => l.quantity > 0)
    .slice(0, CART_SHARE_MAX_LINES)
    .map((l) => ({ variationId: l.variationId, quantity: Math.min(l.quantity, CART_SHARE_MAX_QTY) }));

/** Khoá nội dung giỏ, không phụ thuộc thứ tự dòng: giỏ chưa đổi thì bấm lại dùng link cũ, khỏi tốn lượt tạo. */
export const cartShareContentKey = (lines: readonly CartShareLineInput[]): string =>
  lines
    .map((l) => `${l.variationId}:${l.quantity}`)
    .sort()
    .join('|');

export const cartSharePath = (code: string) => `/gio/${encodeURIComponent(code)}`;
export const cartShareUrl = (webBase: string, code: string) => `${webBase}${cartSharePath(code)}`;

/** Cùng khuôn với mã link ngắn; sai khuôn thì khỏi hỏi máy chủ. */
export const isCartShareCode = (code: string): boolean => /^[A-Za-z0-9]{10,16}$/.test(code);
