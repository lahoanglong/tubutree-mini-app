import { assertGoodsValuePlan, planGoodsValueBackfill } from './goods-value-backfill';

const AT = new Date('2026-12-20T03:00:00.000Z');
const row = (id: string, goodsValue: number | null, after: number, payload?: unknown) => ({
  id,
  goodsValue,
  pancakeUpdatedAt: AT,
  lastPayload: payload ?? {
    items: [{ quantity: 2, discount_each_product: 20_000, variation_info: { retail_price: 100_000 } }],
    total_price: 200_000,
    total_discount: 0,
    total_price_after_sub_discount: after,
  },
});
const plan = (rows: unknown[]) => planGoodsValueBackfill({ externalOrder: { findMany: async () => rows } } as never, 5);

describe('planGoodsValueBackfill', () => {
  it('chỉ liệt kê đơn đổi số; tổng theo từng cách tính', async () => {
    const p = await plan([row('a', null, 100_000), row('b', 200_000, 170_000), row('c', 100_000, 100_000), row('d', 80_000, -5_000), row('e', 70_000, 0, {})]);
    const at = AT.toISOString();
    expect(p.changes).toEqual([
      { id: 'a', before: null, after: 100_000, at },
      { id: 'b', before: 200_000, after: 160_000, at },
      { id: 'd', before: 80_000, after: null, at },
    ]);
    expect(p.summary).toEqual({
      orders: 5,
      nullBefore: 1,
      nullAfter: 1,
      lowered: 1,
      byBasis: {
        list: { orders: 4, goods: 800_000, points: 40_000 },
        lines: { orders: 4, goods: 640_000, points: 32_000 },
        pancake: { orders: 3, goods: 370_000, points: 18_500 },
        lowest: { orders: 4, goods: 430_000, points: 21_500 },
      },
    });
    expect(assertGoodsValuePlan(JSON.parse(JSON.stringify(p)))).toEqual(p.changes);
  });

  it('payload thiếu số của Pancake: không nâng số đang có, vẫn hạ số cao và điền số trống', async () => {
    const noAfter = { ...(row('x', null, 0).lastPayload as Record<string, unknown>), total_price_after_sub_discount: undefined };
    const p = await plan([row('a', 110_000, 0, noAfter), row('b', 200_000, 0, noAfter), row('c', null, 0, noAfter)]);
    expect(p.changes.map((c) => [c.id, c.after])).toEqual([['b', 160_000], ['c', 160_000]]);
  });
});

describe('assertGoodsValuePlan', () => {
  const ok = { id: 'a', before: null, after: 1, at: null };
  it.each([
    [null],
    [{ version: 2, changes: [] }],
    [{ version: 1 }],
    [{ version: 1, changes: [ok, ok] }],
    [{ version: 1, changes: [{ ...ok, after: 0 }] }],
    [{ version: 1, changes: [{ ...ok, after: 1.5 }] }],
    [{ version: 1, changes: [{ ...ok, before: undefined }] }],
    [{ version: 1, changes: [{ ...ok, at: 'rác' }] }],
  ])('từ chối %j', (file) => {
    expect(() => assertGoodsValuePlan(file)).toThrow();
  });
});
