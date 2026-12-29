import { CHODELI_SKU_PREFIX, isChodeliMuaHoSku, isChodeliSku } from '@tubutree/shared-types';
import { subscriptionCustomerPart } from '../../subscriptions/subscription-note';

/**
 * Thân lệnh tạo đơn gửi route có sẵn của ERP `POST /api/partner/orders/inbound` (hợp đồng /Users/longla/coding/waves/queue/hop-dong-tich-hop-17-12.md mục A, v2.0).
 * Khuôn là `PartnerInboundOrderSchema` của ERP: ERP KHÔNG nhận giá, tên hay đơn vị từ bên gửi mà đọc lại từ bảng giá trong ngày, nên chỉ gửi mã món và số lượng.
 * Không giá trị nào mang tên thương hiệu bên này.
 */
export const PARTNER_INBOUND_PATH = '/api/partner/orders/inbound';
/** Chi nhánh ERP nhận đơn Thực phẩm giao TP.HCM. */
export const PARTNER_INBOUND_BRANCH = 'HCM';
/** Khách bên gửi chỉ chọn ngày giao, không chọn khung giờ; ERP bắt buộc có khung nên gửi một khung cố định trong danh sách ERP nhận, KAM chỉnh khi duyệt nháp. */
export const PARTNER_INBOUND_DEFAULT_SLOT = '09:00-11:00';
const NOTE_MAX = 500;

export interface PartnerOrderSource {
  code: string;
  /** Trạng thái đơn (để đầu gửi không gửi lệnh tạo cho đơn đã huỷ); body không dùng. */
  status?: string;
  /** Nơi giao cả đơn (`MERCHANT` + gian hàng Chợ Deli mới được đẩy, hợp đồng C.6); body không dùng. */
  fulfiller?: string;
  fulfillerStorefrontId?: string | null;
  /** `subscription`: `note` mở đầu bằng dấu hệ thống của đơn định kỳ, chỉ phần sau dấu là chữ khách. */
  source?: string | null;
  paymentMethod: string;
  paymentStatus: string;
  subtotal: number;
  discount: number;
  shippingFee: number;
  total: number;
  createdAt: Date;
  note: string | null;
  shippingAddress: unknown;
  guestPhone: string | null;
  user: { fullName: string | null; phone: string | null } | null;
  items: {
    sku: string;
    productName: string;
    variationName: string;
    unitPrice: number;
    quantity: number;
    total: number;
  }[];
}

export interface PartnerInboundOrderBody {
  externalOrderId: string;
  branch: string;
  /** YYYY-MM-DD do máy chủ bên gửi tính lúc đặt; thiếu thì gửi chuỗi rỗng để ERP trả 400 VALIDATION (Admin thấy ngay), không đoán ngày. */
  deliveryDate: string;
  deliverySlot: string;
  recipient: { name: string; phone: string; address: string };
  /** Cách thu tiền và ghi chú giao hàng của khách: ERP không nhận số tiền nên tài xế và KAM đọc ở đây. */
  note: string;
  items: { productId: string; qty: number }[];
}

function str(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t ? t.slice(0, max).trim() : null;
}

// eslint-disable-next-line no-control-regex -- cố ý: lọc ký tự điều khiển khỏi ghi chú gửi đối tác
const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g;
const BIDI_AND_INVISIBLE = /[\u061C\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;
const SEPARATOR_LOOKALIKES = /[\u00B7\u0387\u1427\u2022\u2027\u2219\u22C5\u2E31\u30FB\uA78F\uFF65]/g;

/**
 * Chữ khách tự gõ đi vào cùng ô `note` với câu thu tiền mà tài xế đọc: bỏ ký tự điều khiển (xuống dòng giả dòng mới) và ký tự đổi chiều chữ,
 * gộp khoảng trắng, đổi mọi dấu giống " · " thành "-" để chữ khách không giả được một câu dặn riêng của bên gửi.
 */
function customerText(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const t = v
    .replace(CONTROL_CHARS, ' ')
    .replace(BIDI_AND_INVISIBLE, '')
    .replace(SEPARATOR_LOOKALIKES, '-')
    .replace(/\s+/g, ' ')
    .trim();
  return t ? t.slice(0, max).trim() : null;
}

const ADDRESS_MAX = 300;
const ADDRESS_PART_MAX = 120;

/** Trần 300 là của ERP. Số nhà, đường được phần chỗ còn lại sau phường/tỉnh: tài xế cần cả hẻm, toà nhà lẫn tên phường. */
function addressText(addr: Record<string, unknown>): string | null {
  const area = [addr.ward, addr.district, addr.province ?? addr.city]
    .map((p) => str(p, ADDRESS_PART_MAX))
    .filter((p): p is string => p !== null);
  const areaLength = area.reduce((n, p) => n + p.length + 2, 0);
  const street = str(addr.street ?? addr.address, Math.max(ADDRESS_PART_MAX, ADDRESS_MAX - areaLength));
  const text = [street, ...area].filter((p): p is string => p !== null).join(', ');
  return text ? text.slice(0, ADDRESS_MAX) : null;
}

/** 205000 → "205.000đ"; không phụ thuộc ICU của máy chạy để thân lệnh (và dấu vân tay ERP lưu) giữ nguyên qua các lần thử. */
export const formatVnd = (n: number): string =>
  `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;

/** Câu thu tiền cho tài xế/KAM: đơn đã trả trước thì không thu; COD thì thu đúng số khách phải trả cho phần hàng gửi đi. */
export function paymentNote(
  order: Pick<PartnerOrderSource, 'paymentMethod' | 'paymentStatus'>,
  amount: number,
): string {
  if (order.paymentStatus === 'PAID')
    return `Đã thanh toán trước ${formatVnd(amount)}, không thu tiền`;
  if (order.paymentMethod === 'COD') return `Thu COD ${formatVnd(amount)}`;
  return `Chưa thanh toán (${order.paymentMethod}) ${formatVnd(amount)}`;
}

/** Mã đơn cũ có chữ thương hiệu (TUBU…) không được gửi: giá trị gửi sang ERP không được mang tên bên này. */
export const isPushableOrderCode = (code: string): boolean => !/tubu/i.test(code);

/** null khi không có gì để gửi (không có dòng Chợ Deli, hoặc mã đơn không gửi được). Thuần, không đọc đồng hồ hay DB, nên gửi lại luôn ra đúng từng byte. */
export function buildPartnerInboundOrderBody(
  order: PartnerOrderSource,
): PartnerInboundOrderBody | null {
  if (!isPushableOrderCode(order.code)) return null;
  // Mua hộ (`CDL-MH…`) không nằm trong bảng giá DAILY: route ERP v2.0 trả 409 ITEM_UNAVAILABLE cho CẢ đơn nếu gửi kèm (hợp đồng mục C1).
  // Chỉ gửi hàng tươi; KAM đặt phần Mua hộ tay, ghi chú báo số món.
  const muaHo = order.items.filter((i) => isChodeliMuaHoSku(i.sku)).length;
  const lines = order.items.filter((i) => isChodeliSku(i.sku) && !isChodeliMuaHoSku(i.sku));
  if (lines.length === 0) return null;
  // Đơn cũ lẫn hàng khác: chỉ gửi dòng Chợ Deli và chỉ thu phần tiền của các dòng đó (không phí ship), nhưng không bao giờ quá tổng khách phải trả:
  // giảm giá cấp đơn (mã, điểm) có thể làm tổng đơn nhỏ hơn tổng các dòng này.
  const partial = lines.length !== order.items.length;
  const amount = partial
    ? Math.min(
        lines.reduce((n, i) => n + i.total, 0),
        order.total,
      )
    : order.total;
  const addr =
    order.shippingAddress &&
    typeof order.shippingAddress === 'object' &&
    !Array.isArray(order.shippingAddress)
      ? (order.shippingAddress as Record<string, unknown>)
      : {};
  const food =
    addr.food && typeof addr.food === 'object' && !Array.isArray(addr.food)
      ? (addr.food as Record<string, unknown>)
      : {};
  const date = str(food.date, 10);
  // Đơn chỉ gồm hàng tươi + Mua hộ và thu COD: phần khách còn trả (Mua hộ, phí giao, trừ giảm giá) thuộc lượt KAM giao Mua hộ, ghi rõ số để không ai thu thiếu hay thu hai lần.
  const onlyChodeli = order.items.every((i) => isChodeliSku(i.sku));
  const muaHoDue =
    muaHo > 0 && onlyChodeli && order.paymentStatus !== 'PAID' && order.paymentMethod === 'COD'
      ? Math.max(0, order.total - amount)
      : 0;
  const subscription = order.source === 'subscription';
  const said =
    customerText(subscription ? subscriptionCustomerPart(order.note) : order.note, NOTE_MAX) ??
    customerText(addr.note, NOTE_MAX);
  const note = [
    paymentNote(order, amount),
    subscription ? 'Đơn định kỳ' : null,
    partial ? 'Đơn tách: chỉ gồm hàng Chợ Deli' : null,
    muaHo > 0
      ? `Mua hộ đặt riêng ${muaHo} món${muaHoDue > 0 ? `, thu COD phần này ${formatVnd(muaHoDue)}` : ''}`
      : null,
    said ? `Khách ghi: ${said}` : null,
  ]
    .filter(Boolean)
    .join(' · ')
    .slice(0, NOTE_MAX);
  return {
    externalOrderId: order.code,
    branch: PARTNER_INBOUND_BRANCH,
    deliveryDate: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '',
    deliverySlot: PARTNER_INBOUND_DEFAULT_SLOT,
    recipient: {
      name: str(addr.recipient, 80) ?? str(order.user?.fullName, 80) ?? '',
      phone: str(addr.phone, 20) ?? str(order.guestPhone, 20) ?? str(order.user?.phone, 20) ?? '',
      address: addressText(addr) ?? '',
    },
    note,
    items: lines.map((i) => ({
      productId: i.sku.slice(CHODELI_SKU_PREFIX.length),
      qty: i.quantity,
    })),
  };
}
