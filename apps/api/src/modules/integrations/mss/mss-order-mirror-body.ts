import { createHash } from 'node:crypto';
import { joinVariationLine, variationLabel } from '@tubutree/shared-types';
import { buyerPhoneOf } from './mss-order-event-types';

/**
 * Thân `PUT /orders/{mã}/mirror` (hợp đồng orders-console v1 mục 2, bản MSS `mirrorSchema`). Danh sách khoá cho phép nằm ở đây và là
 * nguồn duy nhất: thân dựng từ đơn rồi kiểm lại với danh sách trước khi gửi, nên cột mới của Order không tự chảy sang MSS.
 */
export const MIRROR_TOP_KEYS = ['order_code', 'sequence', 'updated_at', 'placed_at', 'platform', 'source', 'order_type', 'status', 'payment', 'amounts', 'pancake_order_id', 'customer', 'shipping', 'items'] as const;
const NESTED_KEYS: Record<string, readonly string[]> = {
  payment: ['method', 'status'],
  amounts: ['subtotal', 'discount', 'shipping_fee', 'total', 'prepaid', 'cod'],
  customer: ['phone', 'name'],
  shipping: ['full_name', 'phone', 'address'],
};
const ITEM_KEYS = ['name', 'quantity', 'unit_price'] as const;
export const MIRROR_MAX_ITEMS = 200;
/** MSS từ chối thân quá 64 KiB (413); chừa chỗ cho phần còn lại. */
export const MIRROR_MAX_BYTES = 60_000;

const SOURCES = ['checkout', 'buy_now', 'storefront', 'ctv_assisted', 'subscription', 'dealer'] as const;
const PLATFORMS = ['miniapp', 'web'] as const;
const PAYMENT_STATUSES = ['UNPAID', 'PAID', 'REFUNDED', 'FAILED'] as const;
const PANCAKE_ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;

export interface MirrorOrderInput {
  code: string;
  createdAt: Date;
  updatedAt: Date;
  platform: string | null;
  source: string | null;
  type: 'RETAIL' | 'DEALER';
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  subtotal: number;
  discount: number;
  shippingFee: number;
  total: number;
  pancakeOrderId: string | null;
  guestPhone: string | null;
  /** Đơn CTV lên hộ khách: `user` là CTV, người mua thật là `endCustomerKey` (SĐT) + tên người nhận. */
  placedForCustomer: boolean;
  endCustomerKey: string | null;
  shippingAddress: unknown;
  /** `metadata.anonymizedAt` đặt khi tài khoản bị xoá/ẩn danh (AccountDeletionService.anonymize): đơn của tài khoản đó không gửi liên hệ nào sang MSS. */
  user: { phone: string | null; phoneVerifiedAt: Date | null; fullName: string | null; metadata?: unknown };
  items: readonly { productName: string; variationName: string; unitPrice: number; quantity: number }[];
}

/** `hash`: băm các trường được phản chiếu (bỏ `sequence`, `updated_at`), chỉ lưu trong DB của Tubu, không bao giờ gửi đi. */
export type MirrorBuildResult = { ok: true; json: string; hash: string } | { ok: false; reason: 'no_phone' | 'too_large' | 'too_many_items' | 'no_items' | 'bad_amount' };

export class MssMirrorBodyError extends Error {}

function isAnonymised(metadata: unknown): boolean {
  return !!metadata && typeof metadata === 'object' && !Array.isArray(metadata) && !!(metadata as Record<string, unknown>).anonymizedAt;
}

const clip = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const isVnd = (n: number): boolean => Number.isInteger(n) && n >= 0 && n <= 100_000_000_000;

function addressText(raw: unknown): string | null {
  const a = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const parts = [a.street, a.ward, a.district, a.province].map((p) => (typeof p === 'string' ? p.trim() : '')).filter(Boolean);
  return parts.length ? parts.join(', ').slice(0, 500) : null;
}

/**
 * Dựng thân từ đơn đọc lúc gửi, `sequence` là số của dòng outbox. Không gửi: ghi chú của khách (`note`), thẻ, SĐT/tên nằm ngoài danh sách,
 * mã giảm giá, điểm, người giới thiệu, mã vận đơn. Đơn không có SĐT hợp lệ hoặc quá 200 dòng: MSS sẽ trả 422, nên không gửi và báo lý do.
 */
export function buildMirrorBody(order: MirrorOrderInput, sequence: number): MirrorBuildResult {
  // Chặn ở một chỗ cho mọi đường (touch thường, job bù): guestPhone, endCustomerKey, SĐT còn sót trong địa chỉ của tài khoản đã ẩn danh không được rời Tubu.
  if (isAnonymised(order.user.metadata)) return { ok: false, reason: 'no_phone' };
  const endCustomer = order.placedForCustomer ? buyerPhoneOf({ user: { phone: order.endCustomerKey, phoneVerifiedAt: null }, shippingAddress: order.shippingAddress }) : null;
  const buyer = endCustomer ?? (order.placedForCustomer ? null : buyerPhoneOf({ user: order.user, guestPhone: order.guestPhone, shippingAddress: order.shippingAddress }));
  if (!buyer) return { ok: false, reason: 'no_phone' };
  if (order.items.length === 0) return { ok: false, reason: 'no_items' };
  if (order.items.length > MIRROR_MAX_ITEMS) return { ok: false, reason: 'too_many_items' };
  const money = [order.subtotal, order.discount, order.shippingFee, order.total];
  if (!money.every(isVnd) || order.items.some((i) => !isVnd(i.unitPrice) || !Number.isInteger(i.quantity) || i.quantity < 1 || i.quantity > 10_000)) {
    return { ok: false, reason: 'bad_amount' };
  }

  const addr = order.shippingAddress && typeof order.shippingAddress === 'object' && !Array.isArray(order.shippingAddress) ? (order.shippingAddress as Record<string, unknown>) : {};
  const paid = order.paymentStatus === 'PAID';
  const cod = order.paymentMethod === 'COD';
  const shipping = { full_name: clip(addr.recipient, 100), phone: clip(addr.phone, 32), address: addressText(order.shippingAddress) };
  const body = {
    order_code: order.code,
    sequence,
    updated_at: order.updatedAt.toISOString(),
    placed_at: order.createdAt.toISOString(),
    platform: (PLATFORMS as readonly string[]).includes(order.platform ?? '') ? order.platform : 'system',
    source: (SOURCES as readonly string[]).includes(order.source ?? '') ? order.source : null,
    order_type: order.type,
    status: order.status,
    payment: {
      method: /^[A-Z_]{1,32}$/.test(order.paymentMethod) ? order.paymentMethod : 'UNKNOWN',
      status: (PAYMENT_STATUSES as readonly string[]).includes(order.paymentStatus) ? order.paymentStatus : 'UNPAID',
    },
    // prepaid = đã thu trước khi giao (không phải COD mà đã PAID); cod = số shipper còn phải thu (COD chưa PAID).
    amounts: { subtotal: order.subtotal, discount: order.discount, shipping_fee: order.shippingFee, total: order.total, prepaid: paid && !cod ? order.total : 0, cod: cod && !paid ? order.total : 0 },
    pancake_order_id: order.pancakeOrderId && PANCAKE_ID_RE.test(order.pancakeOrderId) ? order.pancakeOrderId : null,
    // Đơn CTV lên hộ: tên là người nhận (khách cuối), không phải tên CTV.
    // Tên đi cùng đúng người của SĐT: SĐT lấy từ địa chỉ giao (tài khoản không có số) là của người nhận, không ghép với tên chủ tài khoản.
    customer: { phone: buyer.phone, name: clip(order.placedForCustomer || buyer.via === 'shipping' ? addr.recipient : order.user.fullName, 100) },
    shipping: shipping.full_name || shipping.phone || shipping.address ? shipping : null,
    items: order.items.map((i) => ({ name: joinVariationLine(i.productName, variationLabel(i.variationName, 1, i.productName), ' ').trim().slice(0, 200), quantity: i.quantity, unit_price: i.unitPrice })),
  };
  assertMirrorKeysAllowed(body);
  const json = JSON.stringify(body);
  if (Buffer.byteLength(json, 'utf8') > MIRROR_MAX_BYTES) return { ok: false, reason: 'too_large' };
  const { sequence: _sequence, updated_at: _updatedAt, ...stable } = body;
  return { ok: true, json, hash: createHash('sha256').update(JSON.stringify(stable)).digest('hex') };
}

/** Khoá lạ ở bất kỳ tầng nào là lỗi lập trình: ném, sender ghi DEAD `body_invalid`, không gửi. */
export function assertMirrorKeysAllowed(body: Record<string, unknown>): void {
  const bad = (where: string, keys: string[], allowed: readonly string[]) => {
    const extra = keys.filter((k) => !allowed.includes(k));
    if (extra.length) throw new MssMirrorBodyError(`khoá ngoài danh sách ở ${where}: ${extra.join(',')}`);
  };
  bad('thân', Object.keys(body), MIRROR_TOP_KEYS);
  for (const [k, allowed] of Object.entries(NESTED_KEYS)) {
    const v = body[k];
    if (v && typeof v === 'object') bad(k, Object.keys(v), allowed);
  }
  for (const item of (body.items as Record<string, unknown>[] | undefined) ?? []) bad('items', Object.keys(item), ITEM_KEYS);
}
