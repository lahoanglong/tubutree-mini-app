import { CHODELI_SKU_PREFIX, isChodeliSku } from '@tubutree/shared-types';

/** Hợp đồng /Users/longla/coding/waves/queue/hop-dong-tich-hop-17-12.md mục A: phía ERP gọi là "Đối tác B2C", không giá trị nào mang tên thương hiệu bên này. */
export const PARTNER_B2C_ORDER_SCHEMA = 'partner_b2c.order.v1';

export interface PartnerOrderSource {
  code: string;
  /** Trạng thái đơn (để đầu gửi không gửi lệnh tạo cho đơn đã huỷ); body không dùng. */
  status?: string;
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
  /** `isBuyForMe`: cờ Mua hộ đã đồng bộ từ catalog ERP; chưa đồng bộ (thiếu/null) thì gửi `fresh`, không đoán từ mã. */
  items: { sku: string; productName: string; variationName: string; unitPrice: number; quantity: number; total: number; isBuyForMe?: boolean | null }[];
}

export interface PartnerB2cOrderBody {
  schema: typeof PARTNER_B2C_ORDER_SCHEMA;
  order: {
    external_ref: string;
    created_at: string;
    /** Đơn có cả hàng khác Chợ Deli: `lines` và `amounts` chỉ tính phần của gian này (không có phí ship, không giảm giá); ERP không thu phần còn lại. */
    partial: boolean;
    payment: { method: string; status: string };
    amounts: { subtotal: number; discount: number; shipping_fee: number; total: number };
    delivery: { date: string | null; cutoff: string | null; after_cutoff: boolean | null; note: string | null };
    recipient: { name: string | null; phone: string | null; address: string | null };
    lines: { item_id: string; name: string; variation: string; quantity: number; unit_price: number; line_total: number; kind: 'mua_ho' | 'fresh' }[];
  };
}

function str(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t ? t.slice(0, max) : null;
}

function addressText(addr: Record<string, unknown>): string | null {
  const parts = [addr.street ?? addr.address, addr.ward, addr.district, addr.province ?? addr.city].map((p) => str(p, 120)).filter((p): p is string => p !== null);
  return parts.length > 0 ? parts.join(', ') : null;
}

/** Trạng thái thanh toán của Tubu (UNPAID|PAID|REFUNDED|FAILED) → giá trị hợp đồng (PENDING|PAID|REFUNDED|FAILED). */
export const partnerPaymentStatus = (s: string): string => (s === 'UNPAID' ? 'PENDING' : s);

/** Mã đơn cũ có chữ thương hiệu (TUBU…) không được gửi: giá trị gửi sang ERP không được mang tên bên này. */
export const isPushableOrderCode = (code: string): boolean => !/tubu/i.test(code);

/** null khi không có gì để gửi (không có dòng Chợ Deli, hoặc mã đơn không gửi được). Thuần, không đọc đồng hồ hay DB. */
export function buildPartnerB2cOrderBody(order: PartnerOrderSource): PartnerB2cOrderBody | null {
  if (!isPushableOrderCode(order.code)) return null;
  const lines = order.items.filter((i) => isChodeliSku(i.sku));
  if (lines.length === 0) return null;
  const partial = lines.length !== order.items.length;
  const linesTotal = lines.reduce((n, i) => n + i.total, 0);
  const addr = order.shippingAddress && typeof order.shippingAddress === 'object' && !Array.isArray(order.shippingAddress) ? (order.shippingAddress as Record<string, unknown>) : {};
  const food = addr.food && typeof addr.food === 'object' && !Array.isArray(addr.food) ? (addr.food as Record<string, unknown>) : {};
  return {
    schema: PARTNER_B2C_ORDER_SCHEMA,
    order: {
      external_ref: order.code,
      created_at: order.createdAt.toISOString(),
      partial,
      payment: { method: order.paymentMethod, status: partnerPaymentStatus(order.paymentStatus) },
      amounts: partial ? { subtotal: linesTotal, discount: 0, shipping_fee: 0, total: linesTotal } : { subtotal: order.subtotal, discount: order.discount, shipping_fee: order.shippingFee, total: order.total },
      delivery: {
        date: str(food.date, 10),
        cutoff: str(food.cutoff, 5),
        after_cutoff: typeof food.afterCutoff === 'boolean' ? food.afterCutoff : null,
        note: str(order.note, 500) ?? str(addr.note, 500),
      },
      recipient: {
        name: str(addr.recipient, 100) ?? order.user?.fullName ?? null,
        phone: str(addr.phone, 32) ?? order.guestPhone ?? order.user?.phone ?? null,
        address: addressText(addr),
      },
      lines: lines.map((i) => ({
        item_id: i.sku.slice(CHODELI_SKU_PREFIX.length),
        name: i.productName,
        variation: i.variationName,
        quantity: i.quantity,
        unit_price: i.unitPrice,
        line_total: i.total,
        kind: i.isBuyForMe === true ? 'mua_ho' : 'fresh',
      })),
    },
  };
}
