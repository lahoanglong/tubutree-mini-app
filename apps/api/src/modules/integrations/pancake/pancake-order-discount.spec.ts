import { buildPancakeOrderBody, type PancakePushOrder, type PancakeRecipient } from './pancake-order-body';
import type { PancakeCreateOrderBody } from './pancake.types';

/**
 * Pancake nhận `discount_each_product` nhưng trả `total_discount` về 0 rồi tự tính lại COD. Vì vậy số phải thu ở đây tính như Pancake: chỉ từ
 * dòng hàng và phí giao, không trừ `total_discount`.
 */
const pancakeCollects = (b: PancakeCreateOrderBody) =>
  b.items.reduce((s, i) => s + (i.variation_info!.retail_price! - i.discount_each_product!) * i.quantity, 0) + b.shipping_fee - (b.transfer_money ?? 0);

const recipient: PancakeRecipient = {
  name: 'Khách Thử',
  phone: '0900000002',
  street: '12 Nguyễn Huệ',
  ward: 'Phường Sài Gòn',
  district: '',
  province: 'TP. Hồ Chí Minh',
  provinceCode: '84_VN79',
  districtCode: '',
  wardCode: '84_VN7926734',
};

type Line = { price: number; qty: number; retail?: number };

function build(lines: Line[], discount: number, shippingFee = 0, over: Partial<PancakePushOrder> = {}, kept?: number[]) {
  const goods = lines.reduce((s, l) => s + l.price * l.qty, 0);
  const order: PancakePushOrder = {
    code: 'TUBU42',
    type: 'RETAIL',
    platform: 'web',
    paymentMethod: 'COD',
    paymentStatus: 'UNPAID',
    discount,
    shippingFee,
    total: goods - discount + shippingFee,
    items: lines.map((l, i) => ({ id: `i${i}`, variationId: `v${i}`, quantity: l.qty, unitPrice: l.price })),
    ...over,
  };
  const variations = new Map(lines.map((l, i) => [`v${i}`, { pancakeId: `pv${i}`, retailPrice: l.retail ?? l.price }]));
  const r = buildPancakeOrderBody(order, {
    recipient,
    variations,
    onDealerCredit: false,
    ...(kept ? { isPancakeLine: (l) => kept.includes(Number(l.id!.slice(1))) } : {}),
  });
  return { ...r, order };
}

function expectSound(b: PancakeCreateOrderBody) {
  expect(b.total_discount).toBe(0);
  expect(Number.isInteger(b.shipping_fee) && b.shipping_fee >= 0).toBe(true);
  for (const i of b.items) {
    expect(Number.isInteger(i.discount_each_product)).toBe(true);
    expect(i.discount_each_product).toBeGreaterThanOrEqual(0);
    expect(i.discount_each_product).toBeLessThanOrEqual(i.variation_info!.retail_price!);
  }
}

describe('giảm giá cấp đơn đi vào từng dòng: Pancake thu đúng số khách phải trả', () => {
  it.each<[string, Line[], number, number]>([
    ['combo chia hết: 3 × 75.000, giảm 11.250', [{ price: 75_000, qty: 3 }], 11_250, 0],
    ['mã 30.000 + điểm 3.000, một món', [{ price: 366_000, qty: 1 }], 33_000, 19_000],
    ['hạng thành viên, hai món khác giá', [{ price: 120_000, qty: 1, retail: 150_000 }, { price: 45_000, qty: 2 }], 6_300, 19_000],
    ['gộp mã, combo, hạng, điểm trên ba dòng', [{ price: 89_000, qty: 2, retail: 99_000 }, { price: 33_000, qty: 5 }, { price: 215_000, qty: 1 }], 57_431, 0],
    ['số lẻ, số lượng 3, có phí giao', [{ price: 50_000, qty: 3 }], 10_000, 19_000],
    ['số lẻ, số lượng 3, miễn phí giao', [{ price: 70_000, qty: 3 }], 10_000, 0],
    ['số lẻ, hai dòng đều nhiều cái, miễn phí giao', [{ price: 70_000, qty: 3 }, { price: 41_000, qty: 7 }], 9_999, 0],
    ['giảm 1 đồng', [{ price: 70_000, qty: 6 }], 1, 0],
    ['giảm hết tiền hàng', [{ price: 70_000, qty: 3 }], 210_000, 19_000],
    ['giảm ăn vào phí giao', [{ price: 10_000, qty: 3 }], 35_000, 19_000],
    ['không giảm', [{ price: 70_000, qty: 3, retail: 80_000 }], 0, 19_000],
  ])('%s', (_name, lines, discount, ship) => {
    const { body, order } = build(lines, discount, ship);
    expectSound(body);
    expect(pancakeCollects(body)).toBe(order.total);
    expect(body.cod).toBe(order.total);
    expect(body.items.map((i) => [i.variation_id, i.quantity])).toEqual(lines.map((l, i) => [`pv${i}`, l.qty]));
  });

  it('phần lẻ dồn vào dòng số lượng 1, phí giao giữ nguyên', () => {
    const { body, order } = build([{ price: 80_000, qty: 2, retail: 100_000 }, { price: 50_000, qty: 1 }], 25_000, 30_000);
    expect(body.items.map((i) => i.discount_each_product)).toEqual([20_000 + 9_523, 5_954]);
    expect(body.shipping_fee).toBe(30_000);
    expect(pancakeCollects(body)).toBe(order.total);
  });

  it('không có dòng số lượng 1: phí giao chỉ lệch vài đồng, ít hơn số lượng của một dòng', () => {
    const { body, order } = build([{ price: 70_000, qty: 3 }], 10_000, 0);
    expect(body.shipping_fee).toBeLessThan(3);
    expect(pancakeCollects(body)).toBe(order.total);
  });

  it('món quà 0đ giữ nguyên 0đ, không nhận phần giảm', () => {
    const { body, order } = build([{ price: 0, qty: 1, retail: 60_000 }, { price: 70_000, qty: 3 }], 10_000, 19_000);
    expect(body.items[0]).toMatchObject({ discount_each_product: 60_000, variation_info: { retail_price: 60_000 } });
    expectSound(body);
    expect(pancakeCollects(body)).toBe(order.total);
  });

  it('đơn tách (đối tác tự giao một dòng): phần kho Tubu thu đúng phần của mình', () => {
    const { body, amountDue } = build([{ price: 70_000, qty: 3 }, { price: 110_000, qty: 1 }], 10_001, 19_000, {}, [0]);
    expect(body.items).toHaveLength(1);
    expectSound(body);
    expect(pancakeCollects(body)).toBe(amountDue);
    expect(body.cod).toBe(amountDue);
  });

  it('trả trước: số đã trả bằng đúng tổng Pancake tự tính, còn thu 0đ', () => {
    const { body, order } = build([{ price: 70_000, qty: 3 }], 10_000, 19_000, { paymentMethod: 'ZALOPAY', paymentStatus: 'PAID' });
    expect(body).toMatchObject({ transfer_money: order.total, cod: 0 });
    expect(pancakeCollects(body)).toBe(0);
  });

  it('chuyển khoản chưa trả rồi đổi sang COD: dòng hàng, phí giao và số thu không đổi', () => {
    const lines = [{ price: 70_000, qty: 3 }];
    const transfer = build(lines, 10_000, 19_000, { paymentMethod: 'BANK_TRANSFER' }).body;
    const cod = build(lines, 10_000, 19_000).body;
    expect([transfer.items, transfer.shipping_fee, transfer.cod]).toEqual([cod.items, cod.shipping_fee, cod.cod]);
    expect(pancakeCollects(transfer)).toBe(219_000);
  });

  it('quét nhiều tổ hợp giá, số lượng, mức giảm: luôn khớp từng đồng', () => {
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n;
    for (let k = 0; k < 3_000; k++) {
      const lines = Array.from({ length: 1 + next(4) }, () => ({ price: next(5) === 0 ? 0 : 1 + next(400_000), qty: 1 + next(9), retail: next(450_000) }));
      const goods = lines.reduce((s, l) => s + l.price * l.qty, 0);
      const ship = next(2) * 19_000;
      const { body, order } = build(lines, next(goods + ship + 1), ship);
      expectSound(body);
      expect(pancakeCollects(body)).toBe(order.total);
    }
  });
});
