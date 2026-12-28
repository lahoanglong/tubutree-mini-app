import { BadRequestException } from '@nestjs/common';
import { EventWheelService } from './event-wheel.service';

const CODE = 'FOLLOW_GOOGLEMAPS_TUBUTREE';
const SHOPEE = 'FOLLOW_SHOPEE_TUBUTREE';
const slug = 'tet-xanh-2027';
const REVIEW = 'https://search.google.com/local/writereview?placeid=x';

type Row = Record<string, unknown>;

/** Vòng quay với đơn hàng và lượt nhận điểm đơn sàn theo từng khách: lọc đúng điều kiện `where` như cơ sở dữ liệu. */
function world(o: { orders?: Row[]; claims?: Row[]; zaloId?: string } = {}) {
  const orders = o.orders ?? [];
  const extClaims = o.claims ?? [];
  const now = Date.now();
  const mission = (code: string, url: string) => ({ code, title: code, url, targetCount: 1, ticketsReward: 1, maxCompletions: 1, sortOrder: 1, isActive: true });
  const event = {
    id: 'e1', slug, title: 'Tết', themeKey: 'tet', bannerImage: null, isActive: true, startsAt: new Date(now - 864e5), endsAt: new Date(now + 864e5),
    freeshipThresholdVnd: 199_000, giftClaimExpireDays: 7, maxPhysicalGiftsPerUser: 1, configJson: {}, prizes: [],
    missions: [mission(SHOPEE, 'https://s.shopee.vn/x'), mission(CODE, REVIEW)],
  };
  const ledger: Row[] = [];
  const hit = (row: Row, where: Row) =>
    Object.entries(where).every(([k, v]) => {
      const list = (v as { in?: unknown[] } | null)?.in;
      return list ? list.includes(row[k]) : row[k] === v;
    });
  let chain = Promise.resolve();
  const db = {
    $executeRaw: async () => 1,
    user: { findUnique: async () => ({ phone: null, phoneVerifiedAt: null, zaloId: o.zaloId ?? 'z-1', isBlocked: false }) },
    order: { findFirst: async ({ where }: { where: Row }) => orders.find((r) => hit(r, where)) ?? null },
    externalPointsClaim: { findFirst: async ({ where }: { where: Row }) => extClaims.find((r) => hit(r, where)) ?? null },
    seasonalEvent: { findUnique: async () => event },
    seasonalEventSpin: { findMany: async () => [], aggregate: async () => ({ _sum: { pointsAmount: 0 } }) },
    seasonalEventGiftClaim: { findMany: async () => [] },
    seasonalEventTicketLedger: {
      findFirst: async ({ where }: { where: Row }) => ledger.find((r) => hit(r, where)) ?? null,
      findMany: async ({ where }: { where: Row }) => ledger.filter((r) => hit(r, where)),
      createMany: async ({ data }: { data: Row[] }) => {
        const fresh = data.filter((d) => !ledger.some((l) => l.idempotencyKey === d.idempotencyKey));
        ledger.push(...fresh.map((d) => ({ createdAt: new Date(), ...d })));
        return { count: fresh.length };
      },
    },
  };
  // Khoá người dùng làm các lần nhận lượt chạy nối tiếp.
  const $transaction = <T>(fn: (tx: typeof db) => Promise<T>) => {
    const run = chain.then(() => fn(db));
    chain = run.then(() => undefined, () => undefined);
    return run;
  };
  const config = { get: async (k: string, d: unknown) => (k === 'event_wheel.enabled' ? true : d) };
  const svc = new EventWheelService({ ...db, $transaction } as never, config as never, {} as never, { get: () => 'secret' } as never, {} as never);
  const items = async (userId: string | null = 'u1') => (await svc.view(slug, userId)).me?.groups.flatMap((g) => g.items) ?? [];
  const codes = async (userId: string | null = 'u1') => (await items(userId)).map((i) => i.code);
  const ripe = () => ledger.forEach((l) => (l.createdAt = new Date(now - 60_000)));
  const tickets = () => ledger.reduce((s, l) => s + (l.delta as number), 0);
  return { svc, ledger, items, codes, ripe, tickets };
}
const order = (status: string, userId = 'u1'): Row => ({ id: 'o1', userId, status });
const claim = (state: string, userId = 'u1'): Row => ({ id: 'x1', userId, state });

describe('Nhiệm vụ Google Maps chỉ dành cho khách đã mua hàng', () => {
  it.each<[string, Parameters<typeof world>[0]]>([
    ['chưa mua gì', {}],
    ['chỉ có đơn đã huỷ', { orders: [order('CANCELLED')] }],
    ['đơn còn đang giao', { orders: [order('SHIPPING')] }],
    ['đơn đã trả lại', { orders: [order('RETURNED')] }],
    ['đơn đã giao của người khác', { orders: [order('DELIVERED', 'u2')], claims: [claim('CREDITED', 'u2')] }],
    ['đơn sàn còn chờ duyệt', { claims: [claim('REVIEW')] }],
    ['đơn sàn đã bị thu hồi điểm', { claims: [claim('REVERSED')] }],
    ['phiên khách vãng lai dù đơn đã giao', { zaloId: 'guest_abc', orders: [order('DELIVERED')] }],
  ])('%s: không thấy nhiệm vụ, gọi thẳng máy chủ bị từ chối và không ghi gì', async (_n, o) => {
    const w = world(o);
    expect(await w.codes()).toEqual([SHOPEE]);
    // Khách vãng lai bị chặn sớm hơn, ở bước đòi đăng nhập Zalo.
    const why = o?.zaloId ? BadRequestException : 'khách đã nhận hàng';
    await expect(w.svc.startMission(slug, CODE, 'u1')).rejects.toThrow(why);
    await expect(w.svc.claimMission(slug, CODE, 'u1')).rejects.toThrow(why);
    expect(w.ledger).toEqual([]);
  });

  it('chưa đăng nhập: không có danh sách nhiệm vụ', async () => {
    expect(await world({ orders: [order('DELIVERED')] }).codes(null)).toEqual([]);
  });

  it.each<[string, Parameters<typeof world>[0]]>([
    ['một đơn đã giao trên Tubu Tree', { orders: [order('CANCELLED'), order('DELIVERED')] }],
    ['một đơn sàn đã được duyệt cộng điểm', { claims: [claim('VOIDED'), claim('CREDITED')] }],
  ])('%s: thấy nhiệm vụ; mở hai lần, nhận nhiều lần vẫn đúng một lượt', async (_n, o) => {
    const w = world(o);
    expect(await w.codes()).toContain(CODE);
    await Promise.all([w.svc.startMission(slug, CODE, 'u1'), w.svc.startMission(slug, CODE, 'u1')]);
    expect(w.ledger).toHaveLength(1);
    w.ripe();
    await Promise.all(Array.from({ length: 5 }, () => w.svc.claimMission(slug, CODE, 'u1')));
    expect(w.tickets()).toBe(1);
    expect((await w.items()).find((i) => i.code === CODE)).toMatchObject({ kind: 'done' });
  });

  it.each<[string, Row, Row]>([
    ['đơn Tubu Tree bị trả lại', order('DELIVERED'), { status: 'RETURNED' }],
    ['đơn sàn bị thu hồi điểm', claim('CREDITED'), { state: 'REVERSED' }],
  ])('%s sau khi mở trang: không nhận được lượt', async (_n, row, after) => {
    const w = world('status' in row ? { orders: [row] } : { claims: [row] });
    await w.svc.startMission(slug, CODE, 'u1');
    w.ripe();
    Object.assign(row, after);
    await expect(w.svc.claimMission(slug, CODE, 'u1')).rejects.toThrow('khách đã nhận hàng');
    expect(w.tickets()).toBe(0);
  });

  it('nhiệm vụ kênh khác không đổi: khách chưa mua vẫn mở được', async () => {
    const w = world();
    await w.svc.startMission(slug, SHOPEE, 'u1');
    expect(w.ledger).toHaveLength(1);
  });
});
