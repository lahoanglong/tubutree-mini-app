/**
 * Gói quà + thiệp lời chúc ở bước thanh toán (cờ `checkout.gift_wrap_enabled`, mặc định tắt). Không có cột riêng: lựa chọn nằm ở DÒNG ĐẦU của
 * ghi chú đơn (`orders.note`), dòng sau là ghi chú thường của khách. Kho đọc cùng dòng này trên phiếu soạn hàng (admin) và trên Pancake.
 * API ghép (`composeGiftNote`), phiếu soạn tách (`parseGiftNote`): cùng một khuôn nên hai bên không lệch.
 * Phí gói quà luôn 0đ: chưa có đường tính phí, nên không đụng tổng tiền, hoá đơn hay hoàn tiền.
 */
export const GIFT_WRAP_ENABLED_KEY = 'checkout.gift_wrap_enabled';
/** Độ dài tối đa lời chúc: vừa một thiệp nhỏ in trên phiếu soạn hàng. */
export const GIFT_WRAP_MESSAGE_MAX = 200;
/** Mở đầu dòng đầu ghi chú đơn. */
export const GIFT_NOTE_PREFIX = '[Gói quà]';
const WITH_CARD = `${GIFT_NOTE_PREFIX} Thiệp: `;
const NO_CARD = `${GIFT_NOTE_PREFIX} Không thiệp`;

export interface GiftWrapInput {
  /** Lời chúc in trên thiệp; trống hoặc vắng = gói quà không kèm thiệp. */
  message?: string | null;
}
export interface ParsedGiftNote {
  giftWrap: boolean;
  /** Lời chúc (đã gọn một dòng); null khi gói quà không thiệp hoặc đơn không gói quà. */
  message: string | null;
  /** Ghi chú thường của khách, không gồm dòng gói quà. */
  note: string | null;
}

/** Một dòng, bỏ ký tự điều khiển, gom khoảng trắng, cắt ở trần độ dài. */
export function sanitizeGiftMessage(raw: string | null | undefined): string {
  // eslint-disable-next-line no-control-regex
  const line = (raw ?? '').normalize('NFC').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(line).slice(0, GIFT_WRAP_MESSAGE_MAX).join('').trim();
}

/** Ghi chú của khách khi ghi xuống đơn KHÔNG qua ô gói quà (sửa đơn, CTV/đại lý đặt hộ): bỏ dấu `[Gói quà]` ở đầu để khách không mạo được đơn gói quà. */
export function plainOrderNote(note: string | null | undefined): string | null {
  return composeGiftNote(undefined, note) ?? null;
}

/** Ghi chú đơn sau khi gắn dòng gói quà. `giftWrap` vắng thì trả nguyên `note`. */
export function composeGiftNote(giftWrap: GiftWrapInput | null | undefined, note: string | null | undefined): string | undefined {
  // Khách tự gõ dấu gói quà ở đầu ghi chú không được thành đơn gói quà giả.
  let rest = (note ?? '').trim();
  while (rest.startsWith(GIFT_NOTE_PREFIX)) rest = rest.slice(GIFT_NOTE_PREFIX.length).trim();
  if (!giftWrap) return rest || undefined;
  const message = sanitizeGiftMessage(giftWrap.message);
  const head = message ? `${WITH_CARD}${message}` : NO_CARD;
  return rest ? `${head}\n${rest}` : head;
}

/** Tách dòng gói quà khỏi ghi chú đơn. Ghi chú không bắt đầu bằng dấu gói quà thì coi như đơn thường. */
export function parseGiftNote(raw: string | null | undefined): ParsedGiftNote {
  const text = (raw ?? '').trim();
  if (!text.startsWith(GIFT_NOTE_PREFIX)) return { giftWrap: false, message: null, note: text || null };
  const nl = text.indexOf('\n');
  const head = (nl === -1 ? text : text.slice(0, nl)).trim();
  const rest = nl === -1 ? '' : text.slice(nl + 1).trim();
  const message = head.startsWith(WITH_CARD) ? head.slice(WITH_CARD.length).trim() : '';
  return { giftWrap: true, message: message || null, note: rest || null };
}
