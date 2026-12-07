
/**
 * Khu Hoa & Quà tặng ("Giao bởi La Vie Est Belle - Flower & Gift"). Module thuần dùng chung web, Mini App và API:
 * hằng số, khung giờ giao, kiểm các ô riêng của đơn hoa và khuôn dữ liệu gửi MSS để nhân viên chuyển đơn sang POS của tiệm hoa.
 * Cờ `zones.flower_enabled` (mặc định TẮT) quyết định khu có hiện hay không; module này không đọc cờ.
 */
export const FLOWER_ZONE_FLAG = 'zones.flower_enabled';
export const FLOWER_FULFILLMENT_PARTNER = 'LAVIEESTBELLE';
export const FLOWER_BADGE_TEXT = 'Giao bởi La Vie Est Belle - Flower & Gift';
export const FLOWER_STOREFRONT_SLUG = 'la-vie-est-belle';
export const FLOWER_ZONE_PATH = '/hoa-tuoi';
/** Tiền tố slug sản phẩm nhập từ La Vie Est Belle (`lveb-<slug>`): client dùng để biết giỏ có hoa; máy chủ không tin nó mà đối chiếu gian hàng thật. */
export const FLOWER_PRODUCT_SLUG_PREFIX = 'lveb-';
export const isFlowerProductSlug = (slug: string): boolean => slug.startsWith(FLOWER_PRODUCT_SLUG_PREFIX);

/**
 * Dịp tặng của khu hoa. `tag` là thẻ sản phẩm (chữ thường, có tiền tố `dip-` để không trùng tên sản phẩm): bộ lọc gọi `/products?q=<tag>` và tìm
 * theo thẻ khớp nguyên văn (catalog `textMatchSql`). Importer gắn đúng các thẻ này; đổi tại đây là đổi cả hai phía.
 */
export const FLOWER_OCCASIONS = [
  { key: 'sinh-nhat', label: 'Sinh nhật', tag: 'dip-sinh-nhat' },
  { key: 'khai-truong', label: 'Khai trương', tag: 'dip-khai-truong' },
  { key: 'tet', label: 'Tết', tag: 'dip-tet' },
  { key: 'chia-buon', label: 'Chia buồn', tag: 'dip-chia-buon' },
] as const;
export type FlowerOccasionKey = (typeof FLOWER_OCCASIONS)[number]['key'];

/** Dịp theo tên hiển thị của importer (`OCCASION_BY_COLLECTION`) và theo tên sản phẩm (nguồn không có bộ sưu tập Tết). */
export function flowerOccasionTags(displayOccasions: readonly string[], productName: string): string[] {
  const keys = new Set<string>();
  for (const o of FLOWER_OCCASIONS) if (displayOccasions.includes(o.label)) keys.add(o.tag);
  if (/(^|[^\p{L}])t[eế]t([^\p{L}]|$)/iu.test(productName)) keys.add('dip-tet');
  return [...keys];
}

export const CARD_MESSAGE_MAX = 200;
export const RECIPIENT_NAME_MIN = 2;
export const RECIPIENT_NAME_MAX = 60;

/** Tiệm mở 07:30–20:00 mỗi ngày (JSON-LD của lavieestbelle.vn); khung giờ nằm gọn trong giờ mở cửa. */
export const FLOWER_DELIVERY_SLOTS = ['08:00-10:00', '10:00-12:00', '12:00-15:00', '15:00-18:00', '18:00-20:00'] as const;
/** Giờ giao sớm nhất và muộn nhất trong ngày (đầu và cuối của các khung trên). */
export const FLOWER_DELIVERY_WINDOW = { from: '08:00', to: '20:00' } as const;
export type FlowerDeliverySlot = (typeof FLOWER_DELIVERY_SLOTS)[number];

export interface FlowerOrderInput {
  cardMessage?: string | null;
  recipientName?: string | null;
  recipientPhone?: string | null;
  deliverySlot?: string | null;
  /** Ngày giao dạng YYYY-MM-DD (giờ Việt Nam). */
  deliveryDate?: string | null;
  photoBeforeDelivery?: boolean | null;
}

export interface FlowerOrderValue {
  cardMessage: string | null;
  recipientName: string;
  recipientPhone: string;
  deliverySlot: FlowerDeliverySlot;
  deliveryDate: string;
  photoBeforeDelivery: boolean;
}

export type FlowerOrderField = 'cardMessage' | 'recipientName' | 'recipientPhone' | 'deliverySlot' | 'deliveryDate';
export type FlowerOrderResult = { ok: true; value: FlowerOrderValue } | { ok: false; errors: Partial<Record<FlowerOrderField, string>> };

const VN_MOBILE = /^0\d{9}$/;
/** SĐT khách gõ → `0xxxxxxxxx` (nhận 0, +84, 84, 0084; bỏ dấu cách, chấm, gạch, ngoặc, ký tự vô hình). Không đúng dạng thì trả chữ đã bỏ dấu ngăn để báo lỗi đúng thứ khách gõ. */
function normalizeVnPhoneInput(raw: string): string {
  const compact = raw.replace(/[\u200B-\u200F\u2060\uFEFF\u00AD\u202A-\u202E\u2066-\u2069]/g, '').normalize('NFKC').replace(/[\s.()\-\u2010-\u2015\u2212]/g, '');
  const m = /^(?:\+?84|0084)(\d{9})$/.exec(compact);
  return m ? `0${m[1]}` : compact;
}
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// Dấu điều khiển (trừ xuống dòng) không được vào lời chúc in thiệp.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0009\u000B-\u001F\u007F]/;

const vnToday = (now: Date) => new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);

export function validateFlowerOrder(input: FlowerOrderInput, now: Date = new Date()): FlowerOrderResult {
  const errors: Partial<Record<FlowerOrderField, string>> = {};
  const card = (input.cardMessage ?? '').replace(/\r\n/g, '\n').trim();
  if ([...card].length > CARD_MESSAGE_MAX) errors.cardMessage = `Lời chúc tối đa ${CARD_MESSAGE_MAX} ký tự.`;
  else if (CONTROL.test(card)) errors.cardMessage = 'Lời chúc có ký tự không hợp lệ.';

  const name = (input.recipientName ?? '').trim().replace(/\s+/g, ' ');
  if ([...name].length < RECIPIENT_NAME_MIN) errors.recipientName = 'Nhập tên người nhận hoa.';
  else if ([...name].length > RECIPIENT_NAME_MAX) errors.recipientName = `Tên người nhận tối đa ${RECIPIENT_NAME_MAX} ký tự.`;

  const phone = normalizeVnPhoneInput(input.recipientPhone ?? '');
  if (!phone) errors.recipientPhone = 'Nhập số điện thoại người nhận.';
  else if (!VN_MOBILE.test(phone)) errors.recipientPhone = 'Số điện thoại người nhận chưa đúng. Nhập 10 số bắt đầu bằng 0.';

  const slot = input.deliverySlot ?? '';
  if (!(FLOWER_DELIVERY_SLOTS as readonly string[]).includes(slot)) errors.deliverySlot = 'Chọn khung giờ giao hoa.';

  const date = input.deliveryDate ?? '';
  if (!DATE.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) errors.deliveryDate = 'Chọn ngày giao hoa.';
  else if (date < vnToday(now)) errors.deliveryDate = 'Ngày giao không được ở quá khứ.';

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      cardMessage: card === '' ? null : card,
      recipientName: name,
      recipientPhone: phone,
      deliverySlot: slot as FlowerDeliverySlot,
      deliveryDate: date,
      photoBeforeDelivery: input.photoBeforeDelivery === true,
    },
  };
}

/**
 * Khuôn gửi MSS cho đơn hoa: nhân viên MSS thấy đủ lời chúc, người nhận, khung giờ để chuyển một chạm sang POS Pancake của tiệm.
 * Chỉ dựng dữ liệu; việc nối vào bộ gửi MSS cần thống nhất hợp đồng với MSS (mss-r17) nên CHƯA nối.
 */
export interface FlowerFulfillmentPayload {
  fulfillmentPartner: typeof FLOWER_FULFILLMENT_PARTNER;
  orderCode: string;
  cardMessage: string | null;
  recipient: { name: string; phone: string };
  delivery: { date: string; slot: FlowerDeliverySlot };
  photoBeforeDelivery: boolean;
}

export function buildFlowerFulfillmentPayload(orderCode: string, value: FlowerOrderValue): FlowerFulfillmentPayload {
  return {
    fulfillmentPartner: FLOWER_FULFILLMENT_PARTNER,
    orderCode,
    cardMessage: value.cardMessage,
    recipient: { name: value.recipientName, phone: value.recipientPhone },
    delivery: { date: value.deliveryDate, slot: value.deliverySlot },
    photoBeforeDelivery: value.photoBeforeDelivery,
  };
}

/** Mọi hàng trong đơn phải thuộc đối tác hoa thì đơn mới là "đơn hoa"; trộn với hàng khác thì không (tách đơn ở bước sau). */
export const isFlowerOrder = (lines: readonly { fulfillmentPartner?: string | null }[]): boolean =>
  lines.length > 0 && lines.every((l) => l.fulfillmentPartner === FLOWER_FULFILLMENT_PARTNER);

/** Dòng ghi chú đơn cho kho/tiệm hoa đọc nhanh (cùng dữ liệu với `flower` có cấu trúc, để đơn vẫn đủ thông tin ở mọi màn chỉ hiện ghi chú). */
export function composeFlowerNote(v: FlowerOrderValue): string {
  const parts = [
    `[HOA] Giao ${v.deliveryDate} khung ${v.deliverySlot.replace('-', '–')}`,
    `người nhận ${v.recipientName} ${v.recipientPhone}`,
    v.cardMessage ? `thiệp: «${v.cardMessage.replace(/\n/g, ' / ')}»` : 'không thiệp',
    v.photoBeforeDelivery ? 'gửi ảnh hoa trước khi giao' : null,
  ];
  return parts.filter(Boolean).join('; ');
}

/** Dạng lưu trong đơn (`shippingAddress.flower`): khuôn gửi MSS không kèm mã đơn (mã đơn là của dòng đơn). */
export type StoredFlower = Omit<FlowerFulfillmentPayload, 'orderCode'>;

export const storedFlowerOf = (value: FlowerOrderValue): StoredFlower => {
  const { orderCode: _omit, ...rest } = buildFlowerFulfillmentPayload('', value);
  return rest;
};

/** Đọc lại `shippingAddress.flower` từ JSON của đơn. Sai khuôn hoặc không phải đối tác hoa thì null (không đoán). */
export function parseStoredFlower(json: unknown): StoredFlower | null {
  const root = json && typeof json === 'object' ? (json as Record<string, unknown>).flower : null;
  if (!root || typeof root !== 'object') return null;
  const f = root as Record<string, unknown>;
  const rec = f.recipient as Record<string, unknown> | undefined;
  const del = f.delivery as Record<string, unknown> | undefined;
  if (f.fulfillmentPartner !== FLOWER_FULFILLMENT_PARTNER) return null;
  if (typeof rec?.name !== 'string' || typeof rec.phone !== 'string' || !VN_MOBILE.test(rec.phone)) return null;
  if (typeof del?.date !== 'string' || !DATE.test(del.date) || !(FLOWER_DELIVERY_SLOTS as readonly unknown[]).includes(del.slot)) return null;
  if (f.cardMessage !== null && typeof f.cardMessage !== 'string') return null;
  return {
    fulfillmentPartner: FLOWER_FULFILLMENT_PARTNER,
    cardMessage: f.cardMessage as string | null,
    recipient: { name: rec.name, phone: rec.phone },
    delivery: { date: del.date, slot: del.slot as FlowerDeliverySlot },
    photoBeforeDelivery: f.photoBeforeDelivery === true,
  };
}
