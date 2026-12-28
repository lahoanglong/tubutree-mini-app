import 'reflect-metadata';
import { EventWheelGiftService } from './event-wheel-gift';
import { EventWheelController } from './event-wheel.controller';
import { EventWheelGiftAlertService } from './event-wheel-gift-alert.service';
import { giftStockRows } from './event-wheel-gift-stock';

const NOW = new Date('2026-12-25T03:00:00.000Z');
type V = { id: string; sku: string; stock: number; sellable?: boolean };
type P = { variationId: string; label: string; totalQuota: number | null; claimedCount: number; isActive?: boolean; weight?: number };

function db(o: { variations: V[]; prizes?: P[]; held?: Record<string, number>; labels?: Record<string, string> }) {
  const held = Object.entries(o.held ?? {});
  return {
    seasonalEventPrize: {
      findMany: jest.fn(async () => (o.prizes ?? []).map((p) => ({ isActive: true, weight: 1, tierWeights: null, ...p }))),
    },
    seasonalEventGiftClaim: {
      groupBy: jest.fn(async (q: any) =>
        held
          .filter(([id]) => !q.where.variationId || q.where.variationId.in.includes(id))
          .map(([variationId, n]) => ({ variationId, _count: { _all: n }, _max: { label: o.labels?.[variationId] ?? variationId } })),
      ),
    },
    variation: {
      findMany: jest.fn(async (q: any) =>
        o.variations
          .filter((v) => q.where.id.in.includes(v.id) && (!('product' in q.where) || v.sellable !== false))
          .map((v) => ({ id: v.id, sku: v.sku, stock: v.stock })),
      ),
    },
    user: { findMany: jest.fn(async () => [{ id: 'admin1' }, { id: 'admin2' }]) },
  };
}

describe('tồn kho so với quà đã trúng', () => {
  it('mỗi quà: tồn, đã trúng chưa giao, suất còn phát; thiếu khi tồn dưới số đã trúng', async () => {
    const prisma = db({
      variations: [{ id: 'v1', sku: 'LY', stock: 2 }, { id: 'v2', sku: 'TUI', stock: 9 }],
      prizes: [
        { variationId: 'v1', label: 'Ly', totalQuota: 10, claimedCount: 6 },
        { variationId: 'v2', label: 'Túi', totalQuota: 5, claimedCount: 5 },
      ],
      held: { v1: 5, v2: 1 },
    });
    expect(await giftStockRows(prisma as never, { eventId: 'e1', now: NOW })).toEqual([
      { variationId: 'v1', label: 'Ly', sku: 'LY', stock: 2, sellable: true, held: 5, open: 4, missing: 3 },
      { variationId: 'v2', label: 'Túi', sku: 'TUI', stock: 9, sellable: true, held: 1, open: 0, missing: 0 },
    ]);
  });

  it('tồn đúng bằng số đã trúng thì chưa thiếu', async () => {
    const prisma = db({ variations: [{ id: 'v1', sku: 'LY', stock: 3 }], held: { v1: 3 } });
    expect((await giftStockRows(prisma as never, { eventId: 'e1', now: NOW }))[0]!.missing).toBe(0);
  });

  it('admin đã đổi giải sang món khác: quà cũ khách còn giữ vẫn có dòng riêng và vẫn báo thiếu', async () => {
    const prisma = db({
      variations: [{ id: 'cu', sku: 'CU', stock: 0 }, { id: 'moi', sku: 'MOI', stock: 50 }],
      prizes: [{ variationId: 'moi', label: 'Quà mới', totalQuota: 20, claimedCount: 4 }],
      held: { cu: 4 },
      labels: { cu: 'Quà cũ' },
    });
    const rows = await giftStockRows(prisma as never, { eventId: 'e1', now: NOW });
    expect(rows.map((r) => [r.label, r.held, r.open, r.missing])).toEqual([['Quà cũ', 4, 0, 4], ['Quà mới', 0, 16, 0]]);
  });

  it('còn tồn nhưng món đã ngừng bán: khách không nhận được nên tính là thiếu', async () => {
    const prisma = db({ variations: [{ id: 'v1', sku: 'LY', stock: 30, sellable: false }], held: { v1: 2 } });
    expect((await giftStockRows(prisma as never, { eventId: 'e1', now: NOW }))[0]).toMatchObject({ stock: 30, sellable: false, missing: 2 });
  });

  it('phân loại đã bị xoá khỏi danh mục: tồn 0, vẫn báo thiếu', async () => {
    const prisma = db({ variations: [], held: { mat: 1 }, labels: { mat: 'Quà mất' } });
    expect(await giftStockRows(prisma as never, { eventId: 'e1', now: NOW })).toEqual([
      { variationId: 'mat', label: 'Quà mất', sku: null, stock: 0, sellable: false, held: 1, open: 0, missing: 1 },
    ]);
  });

  it('giải tắt hoặc trọng số 0 không còn suất phát; giải không giới hạn suất trả null', async () => {
    const prisma = db({
      variations: ['a', 'b', 'c'].map((id) => ({ id, sku: id, stock: 10 })),
      prizes: [
        { variationId: 'a', label: 'a', totalQuota: 10, claimedCount: 0, isActive: false },
        { variationId: 'b', label: 'b', totalQuota: 10, claimedCount: 0, weight: 0 },
        { variationId: 'c', label: 'c', totalQuota: null, claimedCount: 0 },
      ],
    });
    expect((await giftStockRows(prisma as never, { eventId: 'e1', now: NOW })).map((r) => [r.label, r.open])).toEqual([['a', 0], ['b', 0], ['c', null]]);
  });

  it('chỉ đếm quà còn hạn; quà cùng món của sự kiện khác cũng chiếm kho', async () => {
    const prisma = db({ variations: [{ id: 'v1', sku: 'LY', stock: 1 }], held: { v1: 2 } });
    await giftStockRows(prisma as never, { eventId: 'e1', now: NOW });
    const wheres = prisma.seasonalEventGiftClaim.groupBy.mock.calls.map((c) => c[0].where);
    for (const w of wheres) expect(w).toMatchObject({ status: { in: ['AVAILABLE', 'IN_CART'] }, expiresAt: { gt: NOW } });
    expect(wheres.some((w) => !('eventId' in w) && w.variationId)).toBe(true);
  });
});

describe('cảnh báo admin: quà đã trúng mà kho không đủ', () => {
  const build = (o: Parameters<typeof db>[0]) => {
    const notify = jest.fn(async (..._a: unknown[]) => undefined);
    return { notify, svc: new EventWheelGiftAlertService(db(o) as never, { notify } as never) };
  };

  it('một tin mỗi quà mỗi ngày: khoá chống trùng theo món và ngày VN, chỉ cho quà thiếu', async () => {
    const b = build({
      variations: [{ id: 'v1', sku: 'LY', stock: 1 }, { id: 'v2', sku: 'TUI', stock: 0 }, { id: 'v3', sku: 'DU', stock: 9 }],
      held: { v1: 3, v2: 1, v3: 2 },
      labels: { v1: 'Ly tre', v2: 'Túi vải' },
    });
    expect(await b.svc.run(new Date('2026-12-25T18:00:00.000Z'))).toBe(2);
    expect(b.notify).toHaveBeenCalledTimes(4);
    const [to, template, data, opts] = b.notify.mock.calls[0] as [string, string, Record<string, string>, unknown];
    expect([to, template]).toEqual(['admin1', 'OPS_HEALTH_ALERT']);
    expect(opts).toEqual({ dedupeKey: 'wheel-gift-short:v1:2026-12-26' });
    const text = `${data.title}: ${data.summary}`;
    expect(text).toMatch(/Ly tre.*3 quà đã trúng.*kho còn 1.*thiếu 2/);
    expect(text.length).toBeLessThanOrEqual(200);
    expect(new Set(b.notify.mock.calls.map((c) => (c[3] as { dedupeKey: string }).dedupeKey)).size).toBe(2);
  });

  it('không quà nào thiếu: không gửi', async () => {
    const b = build({ variations: [{ id: 'v1', sku: 'LY', stock: 3 }], held: { v1: 3 } });
    expect(await b.svc.run(NOW)).toBe(0);
    expect(b.notify).not.toHaveBeenCalled();
  });
});

describe('giỏ: quà tạm hết thay vì biến mất', () => {
  const claim = { id: 'c1', userId: 'u1', eventId: 'e1', variationId: 'v1', label: 'Ly tre', status: 'IN_CART', expiresAt: new Date('2026-12-30T16:59:59.999Z') };
  const service = (o: { claim?: object | null; stock?: number; event?: boolean }) =>
    new EventWheelGiftService(
      {
        seasonalEventGiftClaim: { findFirst: async () => (o.claim === undefined ? claim : o.claim) },
        variation: {
          findFirst: async () => ((o.stock ?? 0) > 0 ? { name: 'Mặc định', imageUrl: null, stock: o.stock, product: { name: 'Ly tre Pineboo', slug: 'ly', images: [] } } : null),
          findMany: async () => [],
        },
        seasonalEvent: { findUnique: async () => (o.event === false ? null : { freeshipThresholdVnd: 199_000, themeKey: 'christmas' }) },
      } as never,
      { get: async (_k: string, d: unknown) => d } as never,
    );
  const cartGift = (s: EventWheelGiftService) => new EventWheelController({} as never, s).cartGift('u1');

  it('hết hàng: gift null cho app cũ, kèm outOfStock nói rõ tên quà và hạn; báo giá vẫn không kèm quà', async () => {
    const s = service({ stock: 0 });
    const out: any = await cartGift(s);
    expect(out).toMatchObject({ gift: null, suggestions: [], outOfStock: { claimId: 'c1', label: 'Ly tre' } });
    expect(out.outOfStock.line).toMatch(/Quà tạm hết .*Quà giữ đến hết ngày \d\d\/\d\d, .*sau đó quà hết hạn/);
    expect(out.outOfStock.line).toContain('30/12');
    expect(await s.pending('u1')).toBeNull();
  });

  it('còn hàng: như cũ, không có outOfStock', async () => {
    const out = await cartGift(service({ stock: 2 }));
    expect(out.gift).toMatchObject({ claimId: 'c1', productName: 'Ly tre Pineboo' });
    expect(out).not.toHaveProperty('outOfStock');
  });

  it('ảnh phân loại đã gỡ khỏi thư viện của món: quà và gợi ý mua thêm đều lấy ảnh đầu của món', async () => {
    const product = { name: 'Ly tre', slug: 'ly', images: ['https://cdn/sp.jpg'] };
    const v = { id: 'v1', productId: 'p1', name: 'Mặc định', retailPrice: 20_000, salePrice: null, stock: 2, imageUrl: 'https://cdn/da-go.jpg', product };
    const s = new EventWheelGiftService(
      {
        seasonalEventGiftClaim: { findFirst: async () => claim },
        variation: { findFirst: async () => v, findMany: async () => [v] },
        seasonalEvent: { findUnique: async () => ({ freeshipThresholdVnd: 199_000, themeKey: 'christmas' }) },
      } as never,
      { get: async (_k: string, d: unknown) => d } as never,
    );
    expect((await s.pending('u1'))!.imageUrl).toBe('https://cdn/sp.jpg');
    expect((await s.suggestions())[0]!.imageUrl).toBe('https://cdn/sp.jpg');
  });

  it('món chỉ có ảnh tải thẳng (base64): quà trong giỏ vẫn có ảnh qua đường ảnh công khai, kèm giá đang bán để gạch', async () => {
    const product = { id: 'p1', name: 'Nước giặt', slug: 'ng', thumbnail: '/public-image/product/p1/0?v=0123456789abcdef', images: ['data:image/png;base64,iVBORw0KGgo='] };
    const v = { id: 'v1', name: 'Mặc định', retailPrice: 328_000, salePrice: 285_000, stock: 2, imageUrl: 'https://cdn/da-go.jpg', product };
    const s = new EventWheelGiftService(
      {
        seasonalEventGiftClaim: { findFirst: async () => claim },
        variation: { findFirst: async () => v, findMany: async () => [] },
        seasonalEvent: { findUnique: async () => ({ freeshipThresholdVnd: 199_000, themeKey: 'christmas' }) },
      } as never,
      { get: async (_k: string, d: unknown) => d } as never,
    );
    expect((await cartGift(s)).gift).toMatchObject({ imageUrl: '/public-image/product/p1/0?v=0123456789abcdef', listPrice: 285_000 });
  });

  it('không có quà trong giỏ, hoặc sự kiện không còn: không báo gì', async () => {
    expect(await cartGift(service({ claim: null }))).toEqual({ gift: null, suggestions: [] });
    expect(await cartGift(service({ event: false, stock: 0 }))).toEqual({ gift: null, suggestions: [] });
  });
});
