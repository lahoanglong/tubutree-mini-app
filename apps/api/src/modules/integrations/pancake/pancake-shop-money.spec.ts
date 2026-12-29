import { PancakeOrderService } from './pancake-order.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { PancakeClient } from './pancake.client';
import { choBanSua } from '../../../../test/fakes/cho-ban-sua';
import { baseOrder, fakeOrderDb, fakeQueue } from '../../../../test/fakes/pancake-order.fake';
import { FakePancakeShop } from '../../../../test/fakes/pancake-shop.fake';

/** Cổng tiền: đẩy đơn rồi ĐỌC LẠI đơn Pancake giữ; tổng và tiền thu hộ phải bằng web từng đồng. Không so thân lệnh gửi đi. */
const DISCOUNT_FIX = 'fix/tubu-giam-gia-sang-pancake-29-12';

interface Line {
  price: number;
  qty: number;
  retail?: number;
}
interface Case {
  name: string;
  lines: Line[];
  discount: number;
  ship: number;
  /** Nhánh đang giữ bản sửa của ca này. */
  waiting?: string;
}

const CASES: Case[] = [
  { name: 'không giảm, có phí giao', lines: [{ price: 100_000, qty: 2 }], discount: 0, ship: 30_000 },
  { name: 'giá Giờ vàng dưới giá danh mục', lines: [{ price: 233_000, qty: 1, retail: 317_000 }, { price: 50_000, qty: 2 }], discount: 0, ship: 0 },
  { name: 'mã giảm giá', lines: [{ price: 100_000, qty: 2 }], discount: 30_000, ship: 19_000, waiting: DISCOUNT_FIX },
  { name: 'combo, số lượng 3', lines: [{ price: 75_000, qty: 3 }], discount: 11_250, ship: 0, waiting: DISCOUNT_FIX },
  {
    name: 'mã, hạng và điểm trên ba dòng',
    lines: [{ price: 89_000, qty: 2, retail: 99_000 }, { price: 33_000, qty: 5 }, { price: 215_000, qty: 1 }],
    discount: 57_431,
    ship: 0,
    waiting: DISCOUNT_FIX,
  },
];

function setup(c: Case, over: Record<string, unknown>) {
  const goods = c.lines.reduce((s, l) => s + l.price * l.qty, 0);
  const total = goods - c.discount + c.ship;
  const variations = c.lines.map((l, i) => ({ id: `v${i}`, pancakeId: `pv${i}`, retailPrice: l.retail ?? l.price, weight: 0, product: { fulfilment: 'TUBU' } }));
  const db = fakeOrderDb(
    [
      baseOrder({
        subtotal: goods,
        discount: c.discount,
        shippingFee: c.ship,
        total,
        items: c.lines.map((l, i) => ({ id: `i${i}`, variationId: `v${i}`, quantity: l.qty, unitPrice: l.price })),
        ...over,
      }),
    ],
    { variation: { findMany: jest.fn().mockResolvedValue(variations) } },
  );
  const shop = new FakePancakeShop();
  const alerts = { alert: jest.fn().mockResolvedValue(undefined), resolveKinds: jest.fn().mockResolvedValue(0) };
  const svc = new PancakeOrderService(db.prisma as unknown as PrismaService, shop.client as unknown as PancakeClient, fakeQueue() as never, undefined, alerts as never);
  const kept = async () => {
    const o = await shop.client.getOrder(db.row().pancakeOrderId as string);
    if (!o) throw new Error('Pancake giả không giữ đơn nào');
    return { total: o.total_price_after_sub_discount + o.shipping_fee, cod: o.cod };
  };
  return { ...db, svc, total, kept };
}

/** Lỗi đã biết của ca chờ: Pancake giữ tổng chưa trừ giảm giá, đúng bằng tổng web cộng phần giảm. */
const gate = (c: Case, total: number, check: () => void) => (c.waiting ? choBanSua(c.waiting, new RegExp(`\\+ +"total": ${total + c.discount},`), check) : check());

describe('Pancake giữ đúng số tiền web báo khách', () => {
  it.each(CASES)('COD, $name', async (c) => {
    const t = setup(c, {});
    await t.svc.pushOrder('o1');
    const kept = await t.kept();
    await gate(c, t.total, () => expect(kept).toEqual({ total: t.total, cod: t.total }));
  });

  it.each(CASES)('trả trước bằng ZaloPay, $name', async (c) => {
    const t = setup(c, { paymentMethod: 'ZALOPAY', paymentStatus: 'PAID' });
    await t.svc.pushOrder('o1');
    const kept = await t.kept();
    await gate(c, t.total, () => expect(kept).toEqual({ total: t.total, cod: 0 }));
  });

  it.each(CASES)('chuyển khoản về sau khi đơn đã sang Pancake, $name', async (c) => {
    const t = setup(c, { paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID' });
    await t.svc.pushOrder('o1');
    Object.assign(t.row(), { paymentStatus: 'PAID' });
    await t.svc.syncPayment('o1');
    const kept = await t.kept();
    await gate(c, t.total, () => expect(kept).toEqual({ total: t.total, cod: 0 }));
  });
});
