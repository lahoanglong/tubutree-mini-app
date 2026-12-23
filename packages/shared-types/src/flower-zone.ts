
import { FLOWER_LEAD_MINUTES, flowerCountdownText, flowerExpressPolicy, formatMinutesLeft, ZONE_PROMISE_COPY, type ZonePromiseForm } from './zone-promise-copy';

import { addCalendarDays, dayMonth, isDayOff, type DaysOff } from './zone-days-off';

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
  { key: 'noel', label: 'Noel', tag: 'dip-noel' },
] as const;
export type FlowerOccasionKey = (typeof FLOWER_OCCASIONS)[number]['key'];

/**
 * Thẻ thật trên hàng đã nhập: bộ đồng bộ đầy đủ chỉ gắn thẻ theo bộ sưu tập nguồn (`bo-hoa`, `ke-hoa-chia-buon`…), không gắn `dip-*`.
 * Một dịp khớp thẻ `dip-*` (importer) HOẶC các bộ sưu tập nguồn tương ứng (cùng bảng `OCCASION_BY_COLLECTION` của importer). Dùng chung cho
 * bộ lọc dịp của /hoa-tuoi và ô tìm ("quà sinh nhật").
 */
export const FLOWER_OCCASION_SOURCE_TAGS: Record<FlowerOccasionKey, readonly string[]> = {
  'sinh-nhat': ['bo-hoa', 'hoa-hong-ecuador', 'set-hoa-qua'],
  'khai-truong': ['ke-hoa-chuc-mung', 'hoa-su-kien'],
  tet: [],
  'chia-buon': ['ke-hoa-chia-buon'],
  noel: [],
};

/** Dịp theo tên hiển thị của importer (`OCCASION_BY_COLLECTION`) và theo tên sản phẩm (nguồn không có bộ sưu tập Tết). */
export function flowerOccasionTags(displayOccasions: readonly string[], productName: string): string[] {
  const keys = new Set<string>();
  for (const o of FLOWER_OCCASIONS) if (displayOccasions.includes(o.label)) keys.add(o.tag);
  if (/(^|[^\p{L}])t[eế]t([^\p{L}]|$)/iu.test(productName)) keys.add('dip-tet');
  if (/(^|[^\p{L}])(noel|giáng sinh|giang sinh)([^\p{L}]|$)/iu.test(productName)) keys.add('dip-noel');
  return [...keys];
}

export const CARD_MESSAGE_MAX = 200;
export const RECIPIENT_NAME_MIN = 2;
export const RECIPIENT_NAME_MAX = 60;

/** Tiệm mở 07:30–20:00 mỗi ngày (JSON-LD của lavieestbelle.vn); sáu khung 2 giờ nằm gọn trong giờ mở cửa (PO chốt 09/12: giao hoả tốc trong ngày chia khung 2 giờ). */
export const FLOWER_DELIVERY_SLOTS = ['08:00-10:00', '10:00-12:00', '12:00-14:00', '14:00-16:00', '16:00-18:00', '18:00-20:00'] as const;
/** Khung giờ của bản trước (3 giờ) mà đơn đã đặt có thể còn mang: chỉ để ĐỌC đơn cũ và so lần gửi lại, không còn mời chọn cho đơn mới. */
export const FLOWER_LEGACY_SLOTS = ['12:00-15:00', '15:00-18:00'] as const;
export type FlowerDeliverySlot = (typeof FLOWER_DELIVERY_SLOTS)[number] | (typeof FLOWER_LEGACY_SLOTS)[number];
const KNOWN_SLOTS: readonly string[] = [...FLOWER_DELIVERY_SLOTS, ...FLOWER_LEGACY_SLOTS];

/** Bốn câu chúc nhanh một chạm cho thiệp (mỗi câu ngắn hơn giới hạn lời chúc). */
export const FLOWER_CARD_TEMPLATES: readonly { key: string; label: string; text: string }[] = [
  { key: 'birthday', label: 'Sinh nhật', text: 'Chúc mừng sinh nhật! Chúc bạn luôn vui khoẻ, bình an và hạnh phúc.' },
  { key: 'opening', label: 'Khai trương', text: 'Chúc mừng khai trương! Chúc việc kinh doanh thuận lợi, đông khách và phát đạt.' },
  { key: 'thanks', label: 'Cảm ơn', text: 'Cảm ơn bạn rất nhiều vì tất cả. Mong những điều tốt đẹp luôn đến với bạn.' },
  { key: 'health', label: 'Chúc sức khoẻ', text: 'Chúc bạn thật nhiều sức khoẻ, sớm bình phục và luôn tươi vui mỗi ngày.' },
];
/** Đặt trước tối đa bao nhiêu ngày tính từ hôm nay (giờ Việt Nam). */
export const FLOWER_MAX_DAYS_AHEAD = 30;

export interface FlowerOrderInput {
  cardMessage?: string | null;
  recipientName?: string | null;
  recipientPhone?: string | null;
  deliverySlot?: string | null;
  /** Ngày giao dạng YYYY-MM-DD (giờ Việt Nam). */
  deliveryDate?: string | null;
  photoBeforeDelivery?: boolean | null;
  /** Không ghi tên người tặng lên thiệp và không nói tên người tặng khi giao. */
  hideSender?: boolean | null;
}

export interface FlowerOrderValue {
  cardMessage: string | null;
  recipientName: string;
  recipientPhone: string;
  deliverySlot: FlowerDeliverySlot;
  deliveryDate: string;
  photoBeforeDelivery: boolean;
  hideSender: boolean;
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

// Ký tự đảo chiều chữ và độ rộng 0: không hiện ra nhưng đổi cách màn admin/MSS vẽ tên, nên bỏ khỏi giá trị lưu.
const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;
// Lời chúc giữ ZWJ (U+200D): bỏ nó thì emoji ghép (gia đình, cặp đôi) in thành nhiều emoji rời. Tên người nhận vẫn bỏ ZWJ.
const INVISIBLE_CARD = /[\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

const vnToday = (now: Date) => new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
const vnMinutesOfDay = (now: Date) => {
  const t = new Date(now.getTime() + 7 * 3_600_000);
  return t.getUTCHours() * 60 + t.getUTCMinutes();
};

/**
 * Khung giờ còn giao được vào `date` không. Ngày nghỉ (`off`): không khung nào. Ngày khác hôm nay: luôn còn. Hôm nay: giờ bắt đầu của khung phải cách bây giờ
 * ít nhất FLOWER_LEAD_MINUTES (giờ Việt Nam). Máy chủ và giao diện dùng chung hàm này để giao diện tắt đúng những khung máy chủ sẽ từ chối.
 */
export function flowerSlotAvailable(date: string, slot: string, now: Date = new Date(), off?: DaysOff | null): boolean {
  if (date && isDayOff(date, off)) return false;
  if (date !== vnToday(now)) return true;
  const m = /^(\d{2}):(\d{2})-/.exec(slot);
  if (!m) return false;
  return Number(m[1]) * 60 + Number(m[2]) >= vnMinutesOfDay(now) + FLOWER_LEAD_MINUTES;
}

/** Hôm nay còn ít nhất một khung giao kịp `FLOWER_LEAD_MINUTES` hay không, theo số phút trong ngày giờ Việt Nam. */
export function flowerExpressOpenAt(vnMinutes: number): boolean {
  return FLOWER_DELIVERY_SLOTS.some((slot) => {
    const m = /^(\d{2}):(\d{2})-/.exec(slot);
    return !!m && Number(m[1]) * 60 + Number(m[2]) >= vnMinutes + FLOWER_LEAD_MINUTES;
  });
}

export interface FlowerExpressCountdown {
  /** Hôm nay còn khung hoả tốc nhận đơn đặt ngay bây giờ (giờ Việt Nam). */
  open: boolean;
  /** Phút còn lại để đặt kịp khung `slot`, làm tròn lên (0 khi hết khung). */
  minutesLeft: number;
  slot: FlowerDeliverySlot | null;
  /** Giờ bắt đầu khung, HH:MM. */
  slotStart: string | null;
  text: string | null;
}

const FLOWER_CLOSED: FlowerExpressCountdown = { open: false, minutesLeft: 0, slot: null, slotStart: null, text: null };

/**
 * Đếm ngược giao Hoa hoả tốc trong ngày: khung sớm nhất còn kịp và số phút còn lại để đặt. Hạn đặt là đúng giờ bắt đầu − FLOWER_LEAD_MINUTES (tròn phút).
 * Máy chủ (`flowerSlotAvailable`) còn nhận thêm tới hết phút đó: phần dư ấy là biên cho khách bấm đặt và đường truyền, nên không bao giờ mời một khung
 * mà máy chủ sẽ từ chối. `now` nên là giờ máy chủ đã đồng bộ. Hôm nay là ngày nghỉ (`off`) thì hết khung.
 */
export function flowerExpressCountdown(now: Date, off?: DaysOff | null): FlowerExpressCountdown {
  if (isDayOff(vnToday(now), off)) return FLOWER_CLOSED;
  const vn = new Date(now.getTime() + 7 * 3_600_000);
  const secondsIntoDay = vn.getUTCHours() * 3600 + vn.getUTCMinutes() * 60 + vn.getUTCSeconds() + vn.getUTCMilliseconds() / 1000;
  for (const slot of FLOWER_DELIVERY_SLOTS) {
    const start = slot.slice(0, 5);
    const [h, m] = start.split(':').map(Number) as [number, number];
    const secondsLeft = (h * 60 + m - FLOWER_LEAD_MINUTES) * 60 - secondsIntoDay;
    if (secondsLeft <= 0) continue;
    const minutesLeft = Math.ceil(secondsLeft / 60);
    return { open: true, minutesLeft, slot, slotStart: start, text: flowerCountdownText(formatMinutesLeft(minutesLeft), start) };
  }
  return FLOWER_CLOSED;
}

/**
 * Khung nên chọn sẵn khi khách đổi sang ngày `date`: khung đang chọn còn giao được thì giữ; ngày là hôm nay thì lấy đúng khung dòng đếm ngược đang mời
 * (hết khung thì bỏ chọn); ngày khác mà chưa chọn thì để trống, vì quà hẹn ngày thường có giờ tặng riêng.
 */
export function pickFlowerSlotForDate(date: string, current: string, now: Date = new Date(), off?: DaysOff | null): string {
  if (current && flowerSlotAvailable(date, current, now, off)) return current;
  if (date !== vnToday(now)) return date && isDayOff(date, off) ? '' : current;
  return flowerExpressCountdown(now, off).slot ?? '';
}

/** Chỉ được hứa "Hoả tốc" khi hàm này đúng; `now` nên là giờ máy chủ (`serverNow()`), không phải đồng hồ máy khách. */
export function flowerExpressAvailable(now: Date, off?: DaysOff | null): boolean {
  return !isDayOff(vnToday(now), off) && flowerExpressOpenAt(vnMinutesOfDay(now));
}

/** Lời hứa Hoa theo giờ: còn khung hôm nay thì "Hoả tốc…", hết khung, hôm nay nghỉ hoặc chưa biết giờ (`now` null) thì "Chọn giờ giao". */
export function flowerPromise(form: ZonePromiseForm, now: Date | null | undefined, off?: DaysOff | null): string {
  return now && flowerExpressAvailable(now, off) ? flowerExpressPolicy(form) : ZONE_PROMISE_COPY.flowerPick;
}

const flowerDayOffText = (date: string) => `Ngày ${dayMonth(date)} nghỉ giao hoa. Bạn chọn ngày khác nhé.`;

/**
 * Dòng nhắc dưới khung giờ hoa theo ngày khách vừa chọn: ngày nghỉ thì mời đổi ngày (ô ngày của trình duyệt không khoá được từng ngày); hôm nay thì
 * đếm ngược khung hoả tốc hoặc báo hết khung. Ngày khác, hay chưa chọn ngày, thì null.
 */
export function flowerDateHint(date: string, now: Date, off?: DaysOff | null): string | null {
  if (!DATE.test(date)) return null;
  if (isDayOff(date, off)) return flowerDayOffText(date);
  const today = vnToday(now);
  if (date !== today) return null;
  const express = flowerExpressCountdown(now, off);
  if (express.open) return express.text;
  return `Hôm nay đã hết khung hoả tốc. Bạn chọn ngày ${isDayOff(addCalendarDays(today, 1), off) ? 'khác' : 'mai'} nhé.`;
}

/**
 * Chuẩn hoá các ô của đơn hoa (tên, số, lời chúc, ngày, khung giờ) KHÔNG xét cửa sổ giao (hôm nay/khung đã qua/tối đa 30 ngày). Dùng để so lần gửi lại với
 * đơn đã đặt: khung giờ có thể đã qua lúc khách gửi lại cùng khoá, đơn vẫn là của họ. Sai khuôn thì null.
 */
export function normalizeFlowerInput(input: FlowerOrderInput | null | undefined): FlowerOrderValue | null {
  if (!input) return null;
  const card = (input.cardMessage ?? '').replace(INVISIBLE_CARD, '').replace(/\r\n/g, '\n').trim();
  const name = (input.recipientName ?? '').replace(INVISIBLE, '').trim().replace(/\s+/g, ' ');
  const phone = normalizeVnPhoneInput(input.recipientPhone ?? '');
  const slot = input.deliverySlot ?? '';
  const date = input.deliveryDate ?? '';
  if (!VN_MOBILE.test(phone) || !DATE.test(date) || !KNOWN_SLOTS.includes(slot) || name === '') return null;
  return {
    cardMessage: card === '' ? null : card,
    recipientName: name,
    recipientPhone: phone,
    deliverySlot: slot as FlowerDeliverySlot,
    deliveryDate: date,
    photoBeforeDelivery: input.photoBeforeDelivery === true,
    hideSender: input.hideSender === true,
  };
}

export function validateFlowerOrder(input: FlowerOrderInput, now: Date = new Date(), off?: DaysOff | null): FlowerOrderResult {
  const errors: Partial<Record<FlowerOrderField, string>> = {};
  const card = (input.cardMessage ?? '').replace(INVISIBLE_CARD, '').replace(/\r\n/g, '\n').trim();
  if ([...card].length > CARD_MESSAGE_MAX) errors.cardMessage = `Lời chúc tối đa ${CARD_MESSAGE_MAX} ký tự.`;
  else if (CONTROL.test(card)) errors.cardMessage = 'Lời chúc có ký tự không hợp lệ.';

  const name = (input.recipientName ?? '').replace(INVISIBLE, '').trim().replace(/\s+/g, ' ');
  if ([...name].length < RECIPIENT_NAME_MIN) errors.recipientName = 'Nhập tên người nhận hoa.';
  else if (CONTROL.test(name)) errors.recipientName = 'Tên người nhận có ký tự không hợp lệ.';
  else if ([...name].length > RECIPIENT_NAME_MAX) errors.recipientName = `Tên người nhận tối đa ${RECIPIENT_NAME_MAX} ký tự.`;

  const phone = normalizeVnPhoneInput(input.recipientPhone ?? '');
  if (!phone) errors.recipientPhone = 'Nhập số điện thoại người nhận.';
  else if (!VN_MOBILE.test(phone)) errors.recipientPhone = 'Số điện thoại người nhận chưa đúng. Nhập 10 số bắt đầu bằng 0.';

  const slot = input.deliverySlot ?? '';
  if (!(FLOWER_DELIVERY_SLOTS as readonly string[]).includes(slot)) errors.deliverySlot = 'Chọn khung giờ giao hoa.';

  const date = input.deliveryDate ?? '';
  if (!DATE.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) errors.deliveryDate = 'Chọn ngày giao hoa.';
  else if (date < vnToday(now)) errors.deliveryDate = 'Ngày giao không được ở quá khứ.';
  else if (date > addCalendarDays(vnToday(now), FLOWER_MAX_DAYS_AHEAD)) errors.deliveryDate = `Chỉ nhận đặt hoa trước tối đa ${FLOWER_MAX_DAYS_AHEAD} ngày.`;
  else if (isDayOff(date, off)) errors.deliveryDate = flowerDayOffText(date);
  else if (!errors.deliverySlot && !flowerSlotAvailable(date, slot, now)) errors.deliverySlot = 'Khung giờ này đã qua hoặc không đủ thời gian chuẩn bị. Chọn khung muộn hơn hoặc ngày khác.';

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
      hideSender: input.hideSender === true,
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
  hideSender: boolean;
}

export function buildFlowerFulfillmentPayload(orderCode: string, value: FlowerOrderValue): FlowerFulfillmentPayload {
  return {
    fulfillmentPartner: FLOWER_FULFILLMENT_PARTNER,
    orderCode,
    cardMessage: value.cardMessage,
    recipient: { name: value.recipientName, phone: value.recipientPhone },
    delivery: { date: value.deliveryDate, slot: value.deliverySlot },
    photoBeforeDelivery: value.photoBeforeDelivery,
    hideSender: value.hideSender,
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
    v.cardMessage ? `thiệp: «${v.cardMessage.replace(/[«»]/g, '"').replace(/\n/g, ' / ')}»` : 'không thiệp',
    v.photoBeforeDelivery ? 'gửi ảnh hoa trước khi giao' : null,
    v.hideSender ? 'ẩn tên người tặng (không ghi trên thiệp, không nói khi giao)' : null,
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
  if (typeof del?.date !== 'string' || !DATE.test(del.date) || !KNOWN_SLOTS.includes(del.slot as string)) return null;
  if (f.cardMessage !== null && typeof f.cardMessage !== 'string') return null;
  return {
    fulfillmentPartner: FLOWER_FULFILLMENT_PARTNER,
    cardMessage: f.cardMessage as string | null,
    recipient: { name: rec.name, phone: rec.phone },
    delivery: { date: del.date, slot: del.slot as FlowerDeliverySlot },
    photoBeforeDelivery: f.photoBeforeDelivery === true,
    hideSender: f.hideSender === true,
  };
}
