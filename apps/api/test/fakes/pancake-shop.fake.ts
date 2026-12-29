import type { PancakeCreateOrderBody, PancakeUpdateOrderBody } from '../../src/modules/integrations/pancake/pancake.types';

/**
 * Tiền theo cách Pancake thật tính: giữ giảm theo dòng (`discount_each_product`), phí giao và số đã chuyển; trả `total_discount` về 0 và tự
 * tính `cod`, không dùng `total_discount` hay `cod` gửi lên.
 */
export function pancakeMoney(b: Pick<PancakeCreateOrderBody, 'items' | 'shipping_fee' | 'transfer_money'>) {
  const goods = b.items.reduce((s, i) => s + ((i.variation_info?.retail_price ?? 0) - (i.discount_each_product ?? 0)) * i.quantity, 0);
  const total = goods + (b.shipping_fee ?? 0);
  return { goods, total, cod: total - (b.transfer_money ?? 0) };
}

type Stored = PancakeCreateOrderBody & { id: string; status: number };

/** Cửa hàng Pancake giả có bộ nhớ: đơn đọc lại là đơn Pancake giữ, không phải thân lệnh Tubu gửi. */
export class FakePancakeShop {
  private readonly orders = new Map<string, Stored>();

  private read(id: string) {
    const o = this.orders.get(id);
    if (!o) return null;
    const m = pancakeMoney(o);
    return {
      ...o,
      total_discount: 0,
      total_price: m.goods,
      total_price_after_sub_discount: m.goods,
      transfer_money: o.transfer_money ?? 0,
      cod: m.cod,
    };
  }

  readonly client = {
    isConfigured: jest.fn(() => true),
    resolveOrderTags: jest.fn(async (names: readonly string[]) => names.map((name, i) => ({ id: i + 1, name }))),
    createOrder: jest.fn(async (body: PancakeCreateOrderBody) => {
      const id = `pk-${this.orders.size + 1}`;
      this.orders.set(id, { ...structuredClone(body), id, status: 0 });
      return this.read(id);
    }),
    updateOrder: jest.fn(async (id: string, patch: PancakeUpdateOrderBody) => {
      const o = this.orders.get(id);
      if (!o) return null;
      Object.assign(o, structuredClone(patch));
      return this.read(id);
    }),
    getOrder: jest.fn(async (id: string) => this.read(id)),
    searchOrders: jest.fn(async (code: string) => [...this.orders.values()].filter((o) => o.custom_id === code).map((o) => this.read(o.id))),
  };
}
