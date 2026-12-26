import { PrismaService } from '../../src/prisma/prisma.service';
import { AdminService } from '../../src/modules/admin/admin.service';
import { holdPastNight } from '../../src/modules/orders/night-transfer-hold';
import { createOrder, createUser, randCode } from './helpers';

/**
 * D1-17: bộ lọc danh sách đơn admin (loại đơn, thanh toán, nền tảng, CTV, gian hàng, thứ tự) trên Postgres THẬT.
 * Mọi đơn của ca đều thuộc một khách có tên mang `tok` duy nhất nên `search` cô lập khỏi đơn của spec khác.
 */
describe('Admin order list filters (real Postgres)', () => {
  let prisma: PrismaService;
  let admin: AdminService;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    // listOrders đọc TTL chờ chuyển khoản (pending-payment-ttl) qua config.get: trả fallback như DB chưa có dòng cấu hình.
    admin = new AdminService(prisma, { get: async (_key: string, fallback: unknown) => fallback } as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  async function seed() {
    const tok = randCode(8);
    const buyer = await createUser(prisma, { fullName: `Lọc ${tok}` });
    const ctv = await createUser(prisma, { role: 'AFFILIATE', fullName: `CTV ${tok}` });
    const slug = `it-lf-${tok.toLowerCase()}`;
    const store = await prisma.storefront.create({ data: { type: 'CTV', slug, ownerUserId: ctv.id, title: `Gian ${tok}`, isPublished: true } });
    const mk = (name: string, data: Parameters<typeof createOrder>[1]) =>
      createOrder(prisma, { ...data, code: `ITL${tok}${name}` }).then((o) => [name, o.code] as const);
    const entries = await Promise.all([
      mk('RET', { userId: buyer.id, platform: 'miniapp', paymentStatus: 'UNPAID' }),
      mk('RETW', { userId: buyer.id, platform: 'web', paymentStatus: 'PAID' }),
      mk('CTV', { userId: buyer.id, referrerUserId: ctv.id, platform: 'miniapp', paymentStatus: 'PAID' }),
      mk('STO', { userId: buyer.id, referrerUserId: ctv.id, storefrontId: store.id, storefrontSlug: slug, platform: 'web', paymentStatus: 'UNPAID' }),
      mk('STOM', { userId: buyer.id, storefrontId: store.id, storefrontSlug: slug, platform: 'miniapp', paymentStatus: 'REFUNDED' }),
      mk('ASS', { userId: ctv.id, referrerUserId: ctv.id, placedForCustomer: true, platform: 'miniapp', paymentStatus: 'PAID' }),
      mk('DLR', { userId: buyer.id, type: 'DEALER', platform: 'web', paymentStatus: 'FAILED' }),
    ]);
    const code = Object.fromEntries(entries) as Record<string, string>;
    return { tok, buyer, ctv, slug, code };
  }

  type Row = { code: string };
  const codesOf = async (search: string, extra: Parameters<AdminService['listOrders']>[10]) => {
    const page = (await admin.listOrders(1, 100, undefined, search, undefined, undefined, undefined, undefined, undefined, undefined, extra)) as unknown as {
      data: Row[];
      meta: { total: number };
    };
    return { codes: page.data.map((o) => o.code), total: page.meta.total };
  };

  it('loại đơn chia thành năm nhóm loại trừ nhau, đủ mọi đơn một lần', async () => {
    const s = await seed();
    const kinds = ['retail', 'ctv', 'dealer', 'ctv_assisted', 'storefront'] as const;
    const got = Object.fromEntries(await Promise.all(kinds.map(async (k) => [k, (await codesOf(s.tok, { kind: k })).codes] as const)));
    expect(new Set(got.retail)).toEqual(new Set([s.code.RET, s.code.RETW]));
    expect(new Set(got.ctv)).toEqual(new Set([s.code.CTV]));
    expect(new Set(got.dealer)).toEqual(new Set([s.code.DLR]));
    expect(new Set(got.ctv_assisted)).toEqual(new Set([s.code.ASS]));
    expect(new Set(got.storefront)).toEqual(new Set([s.code.STO, s.code.STOM]));
    const all = (await codesOf(s.tok, {})).codes;
    expect(all.sort()).toEqual(kinds.flatMap((k) => got[k]).sort());
  });

  it('tình trạng thanh toán và nền tảng lọc đúng, tổng meta.total khớp số dòng', async () => {
    const s = await seed();
    const paid = await codesOf(s.tok, { payment: 'PAID' });
    expect(new Set(paid.codes)).toEqual(new Set([s.code.RETW, s.code.CTV, s.code.ASS]));
    expect(paid.total).toBe(3);
    expect(new Set((await codesOf(s.tok, { payment: 'REFUNDED' })).codes)).toEqual(new Set([s.code.STOM]));
    expect(new Set((await codesOf(s.tok, { payment: 'FAILED' })).codes)).toEqual(new Set([s.code.DLR]));
    expect(new Set((await codesOf(s.tok, { payment: 'UNPAID' })).codes)).toEqual(new Set([s.code.RET, s.code.STO]));
    const web = await codesOf(s.tok, { platform: 'web' });
    expect(new Set(web.codes)).toEqual(new Set([s.code.RETW, s.code.STO, s.code.DLR]));
    expect(web.total).toBe(3);
    expect(new Set((await codesOf(s.tok, { platform: 'web', payment: 'PAID', kind: 'retail' })).codes)).toEqual(new Set([s.code.RETW]));
  });

  it('hàng đợi chuyển khoản chờ xác nhận: chỉ đơn lẻ chuyển khoản chưa trả, không lẫn ZaloPay, ví hay đơn đại lý', async () => {
    const tok = randCode(8);
    const buyer = await createUser(prisma, { fullName: `Hàng đợi ${tok}` });
    const mk = (name: string, data: Partial<Parameters<typeof createOrder>[1]>) =>
      createOrder(prisma, { userId: buyer.id, status: 'PENDING_PAYMENT', paymentStatus: 'UNPAID', paymentMethod: 'BANK_TRANSFER', ...data, code: `ITQ${tok}${name}` }).then((o) => o.code);
    const bank = await mk('BANK', {});
    await mk('ZALO', { paymentMethod: 'ZALOPAY' });
    await mk('WALLET', { paymentMethod: 'WALLET' });
    const dealer = await mk('DLR', { type: 'DEALER' });
    await mk('PAID', { paymentStatus: 'PAID', status: 'CONFIRMED' });
    const got = await codesOf(tok, { queue: 'bank_transfer_to_confirm' });
    expect(got.codes).toEqual([bank]);
    expect(got.total).toBe(1);
    expect((await codesOf(tok, {})).total).toBe(5);
    // Hàng đợi đại lý: chỉ đơn đại lý chuyển khoản chưa trả, hàng đợi lẻ ở trên không đổi.
    const gotDealer = await codesOf(tok, { queue: 'dealer_transfer_to_confirm' });
    expect(gotDealer.codes).toEqual([dealer]);
    expect(gotDealer.total).toBe(1);
  });

  it('queue=stuck: đơn đã xác nhận hoặc đóng gói đứng yên quá 3 ngày; số ngày ở dòng đơn, ô đếm và danh sách khớp nhau', async () => {
    const tok = randCode(8);
    const buyer = await createUser(prisma, { fullName: `Đơn treo ${tok}` });
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000 - 3_600_000);
    const mk = (name: string, data: Partial<Parameters<typeof createOrder>[1]>) =>
      createOrder(prisma, { userId: buyer.id, status: 'CONFIRMED', createdAt: ago(10), ...data, code: `ITS${tok}${name}` });
    const noHistory = await mk('NOHIS', { createdAt: ago(5) });
    const noted = await mk('NOTED', { status: 'PACKED' });
    const moved = await mk('MOVED', { status: 'PACKED' });
    const merchant = await mk('MERCH', { fulfiller: 'MERCHANT' });
    // Hoa và thực phẩm hẹn ngày giao: chưa tới hẹn thì chưa ai phải làm gì, qua hẹn mà còn nằm yên thì tính như đơn thường.
    const vnDay = (offset: number) => new Date(Date.now() + 7 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
    await mk('FLOWR', { fulfiller: 'MERCHANT', shippingAddress: { flower: { delivery: { date: vnDay(10), slot: '08:00-10:00' } } } });
    await mk('FOOD', { fulfiller: 'MERCHANT', shippingAddress: { food: { date: vnDay(2) } } });
    const late = await mk('LATE', { createdAt: ago(8), fulfiller: 'MERCHANT', shippingAddress: { flower: { delivery: { date: vnDay(-1) } } } });
    await mk('NEW', { createdAt: ago(2) });
    await mk('SHIP', { status: 'SHIPPING' });
    await mk('CANC', { status: 'CANCELLED' });
    await prisma.orderStatusHistory.createMany({
      data: [
        { orderId: noted.id, fromStatus: 'CONFIRMED', toStatus: 'PACKED', actorType: 'ADMIN', createdAt: ago(7) },
        { orderId: noted.id, fromStatus: 'PACKED', toStatus: 'PACKED', actorType: 'PANCAKE', note: 'ghi chú', createdAt: ago(1) },
        { orderId: moved.id, fromStatus: 'CONFIRMED', toStatus: 'PACKED', actorType: 'ADMIN', createdAt: ago(1) },
      ],
    });
    const daysOf = async (extra: Parameters<AdminService['listOrders']>[10]) => {
      const page = (await admin.listOrders(1, 100, undefined, tok, undefined, undefined, undefined, undefined, undefined, undefined, extra)) as unknown as {
        data: { code: string; stuckDays: number | null }[];
        meta: { total: number };
      };
      return { days: Object.fromEntries(page.data.map((o) => [o.code, o.stuckDays])), total: page.meta.total };
    };
    const stuck = { [noHistory.code]: 5, [noted.code]: 7, [merchant.code]: 10, [late.code]: 8 };
    expect(await daysOf({ queue: 'stuck' })).toEqual({ days: stuck, total: 4 });
    const all = await daysOf({});
    expect(all.total).toBe(10);
    expect(Object.fromEntries(Object.entries(all.days).filter(([, d]) => d !== null))).toEqual(stuck);
    const counts = await admin.orderOpsCounts({ search: tok, status: 'CANCELLED' });
    expect(counts).toMatchObject({ stuckOrders: 4, stuckDays: 3 });
  });

  it('hàng đợi đơn hoa chờ tiền: xếp theo hạn gần nhất trước (không theo ngày đặt), kèm mốc tự huỷ; hàng đơn lẻ và đơn hoa không trùng, không sót', async () => {
    const tok = randCode(8);
    const buyer = await createUser(prisma, { fullName: `Hoa ${tok}` });
    const at = (min: number) => new Date(Date.now() + min * 60_000);
    const mk = (name: string, data: Partial<Parameters<typeof createOrder>[1]>) =>
      createOrder(prisma, { userId: buyer.id, status: 'PENDING_PAYMENT', paymentStatus: 'UNPAID', paymentMethod: 'BANK_TRANSFER', ...data, code: `ITH${tok}${name}` });
    const late = await mk('LATE', { fulfiller: 'MERCHANT', paymentHoldUntil: at(300), createdAt: at(-200) });
    const soon = await mk('SOON', { fulfiller: 'MERCHANT', paymentHoldUntil: at(20), createdAt: at(-10) });
    const passed = await mk('PASS', { fulfiller: 'MERCHANT', paymentHoldUntil: at(-10), createdAt: at(-100) });
    await mk('DONE', { fulfiller: 'MERCHANT', paymentHoldUntil: at(20), paymentStatus: 'PAID', status: 'CONFIRMED' });
    const flash = await mk('FLASH', { paymentHoldUntil: at(5) });
    const subscription = await mk('SUB', { fulfiller: 'MERCHANT' });

    const got = await codesOf(tok, { queue: 'partner_transfer_to_confirm', order: 'asc' });
    expect(got).toEqual({ codes: [passed.code, soon.code, late.code], total: 3 });
    const rows = (await admin.listOrders(1, 10, undefined, soon.code, undefined, undefined, undefined, undefined, undefined, undefined, { queue: 'partner_transfer_to_confirm' })) as unknown as {
      data: { autoCancelAt: string | null }[];
    };
    expect(rows.data[0]!.autoCancelAt).toBe(new Date(holdPastNight(soon.paymentHoldUntil!.getTime()) + 30 * 60_000).toISOString());
    expect(new Set((await codesOf(tok, { queue: 'bank_transfer_to_confirm' })).codes)).toEqual(new Set([flash.code, subscription.code]));
  });

  it('paymentUnlinked: open chỉ đơn mở còn UNPAID có cờ, closed chỉ đơn huỷ/trả; đơn đã PAID có cờ mồ côi không lọt', async () => {
    const tok = randCode(8);
    const buyer = await createUser(prisma, { fullName: `Chờ đối chiếu ${tok}` });
    const flagged = new Date();
    const mk = (name: string, data: Partial<Parameters<typeof createOrder>[1]>) =>
      createOrder(prisma, { userId: buyer.id, paymentMethod: 'BANK_TRANSFER', ...data, code: `ITU${tok}${name}` }).then((o) => o.code);
    const open = await mk('OPEN', { status: 'CONFIRMED', paymentStatus: 'UNPAID', paymentUnlinkedAt: flagged });
    const cancelled = await mk('CANC', { status: 'CANCELLED', paymentStatus: 'UNPAID', paymentUnlinkedAt: flagged });
    const returned = await mk('RET', { status: 'RETURNED', paymentStatus: 'UNPAID', paymentUnlinkedAt: flagged });
    await mk('PAID', { status: 'CONFIRMED', paymentStatus: 'PAID', paymentUnlinkedAt: flagged });
    await mk('NOFLAG', { status: 'CONFIRMED', paymentStatus: 'UNPAID' });
    const gotOpen = await codesOf(tok, { paymentUnlinked: 'open' });
    expect(gotOpen.codes).toEqual([open]);
    expect(gotOpen.total).toBe(1);
    const gotClosed = await codesOf(tok, { paymentUnlinked: 'closed' });
    expect(new Set(gotClosed.codes)).toEqual(new Set([cancelled, returned]));
    expect(gotClosed.total).toBe(2);
    expect((await codesOf(tok, {})).total).toBe(5);
  });

  it('lọc theo CTV (id) và theo gian hàng (slug, subdomain hoa thường); slug lạ trả danh sách rỗng', async () => {
    const s = await seed();
    const byCtv = await codesOf(s.tok, { referrerUserId: s.ctv.id });
    expect(new Set(byCtv.codes)).toEqual(new Set([s.code.CTV, s.code.STO, s.code.ASS]));
    expect(new Set((await codesOf(s.tok, { storefront: s.slug.toUpperCase() })).codes)).toEqual(new Set([s.code.STO, s.code.STOM]));
    expect(new Set((await codesOf(s.tok, { storefront: s.slug, referrerUserId: s.ctv.id })).codes)).toEqual(new Set([s.code.STO]));
    const none = await codesOf(s.tok, { storefront: `khong-co-${s.tok}` });
    expect(none.codes).toEqual([]);
    expect(none.total).toBe(0);
  });

  it('lọc theo khách (userId): chỉ đơn của đúng khách đó, ghép được với trạng thái thanh toán; id lạ trả rỗng', async () => {
    const s = await seed();
    const mine = await codesOf(s.tok, { userId: s.buyer.id });
    expect(new Set(mine.codes)).toEqual(new Set([s.code.RET, s.code.RETW, s.code.CTV, s.code.STO, s.code.STOM, s.code.DLR]));
    expect(mine.total).toBe(6);
    expect(new Set((await codesOf(s.tok, { userId: s.ctv.id })).codes)).toEqual(new Set([s.code.ASS]));
    expect(new Set((await codesOf(s.tok, { userId: s.buyer.id, payment: 'PAID' })).codes)).toEqual(new Set([s.code.RETW, s.code.CTV]));
    // Không gõ chữ tìm: lọc khách vẫn cô lập được đơn (hồ sơ khách mở "Xem tất cả N đơn" không có ô tìm).
    const noSearch = await codesOf('', { userId: s.buyer.id });
    expect(noSearch.total).toBe(6);
    expect((await codesOf('', { userId: `khong-co-${s.tok}` })).total).toBe(0);
  });

  it('nguồn khách: lọc theo mã, `_none` lấy đơn không rõ nguồn (đơn cũ); danh sách, CSV và số đếm khớp nhau', async () => {
    const tok = randCode(8);
    const buyer = await createUser(prisma, { fullName: `Nguồn ${tok}` });
    const mk = (name: string, data: Partial<Parameters<typeof createOrder>[1]> = {}) =>
      createOrder(prisma, { userId: buyer.id, ...data, code: `ITS${tok}${name}` }).then((o) => o.code);
    const shopee = await mk('SHP', { firstTouchSource: 'shopee', firstTouchCampaign: 'noel', firstTouchAt: new Date() });
    const card = await mk('CARD', { firstTouchSource: 'card-2612' });
    const old = [await mk('OLD1'), await mk('OLD2')];
    expect((await codesOf(tok, { entrySource: 'shopee' })).codes).toEqual([shopee]);
    const none = await codesOf(tok, { entrySource: '_none' });
    expect(new Set(none.codes)).toEqual(new Set(old));
    expect(none.total).toBe(2);
    expect((await codesOf(tok, { entrySource: 'tiktok' })).total).toBe(0);
    expect((await codesOf(tok, {})).total).toBe(4);
    const { entrySources } = await admin.orderOpsCounts({ search: tok, entrySource: 'shopee' });
    expect(entrySources[0]).toEqual({ value: '_none', label: 'Không rõ nguồn', count: 2 });
    expect(new Set(entrySources.map((s) => `${s.value}:${s.count}`))).toEqual(new Set(['_none:2', 'shopee:1', 'card-2612:1']));
    let csv = '';
    for await (const c of await admin.orderCsv({ search: tok, entrySource: 'card-2612' })) csv += c;
    expect(csv).toContain(card);
    expect(csv).not.toContain(shopee);
  });

  it('đổi thứ tự: mặc định mới nhất trước, order=asc cũ nhất trước', async () => {
    const s = await seed();
    const t = (n: number) => new Date(Date.UTC(2026, 0, n, 3, 0, 0));
    await prisma.order.updateMany({ where: { code: s.code.RET }, data: { createdAt: t(3) } });
    await prisma.order.updateMany({ where: { code: s.code.RETW }, data: { createdAt: t(2) } });
    await prisma.order.updateMany({ where: { code: s.code.CTV }, data: { createdAt: t(1) } });
    const slice = (codes: string[]) => codes.filter((c) => [s.code.RET, s.code.RETW, s.code.CTV].includes(c));
    expect(slice((await codesOf(s.tok, {})).codes)).toEqual([s.code.RET, s.code.RETW, s.code.CTV]);
    expect(slice((await codesOf(s.tok, { order: 'asc' })).codes)).toEqual([s.code.CTV, s.code.RETW, s.code.RET]);
  });

  it('file CSV dùng đúng bộ lọc: cùng tập đơn với danh sách', async () => {
    const s = await seed();
    const f = { kind: 'storefront' as const, payment: 'UNPAID' as const, storefront: s.slug };
    let csv = '';
    for await (const c of await admin.orderCsv({ search: s.tok, ...f })) csv += c;
    const lines = csv.trimEnd().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(csv).toContain(s.code.STO);
    expect(csv).not.toContain(s.code.STOM);
    expect((await codesOf(s.tok, f)).codes).toEqual([s.code.STO]);
  });

  it('migration tạo đủ index cho bộ lọc mới', async () => {
    const rows = await prisma.$queryRaw<{ indexname: string; indexdef: string }[]>`
      SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'orders'`;
    const byName = new Map(rows.map((r) => [r.indexname, r.indexdef]));
    expect(byName.get('orders_paymentStatus_createdAt_idx')).toMatch(/\("paymentStatus", "createdAt"\)/);
    expect(byName.get('orders_type_createdAt_idx')).toMatch(/\(type, "createdAt"\)/);
    expect(byName.get('orders_platform_createdAt_idx')).toMatch(/\(platform, "createdAt"\)/);
    expect(byName.get('orders_placedForCustomer_createdAt_idx')).toMatch(/\("placedForCustomer", "createdAt"\)/);
    expect(byName.get('orders_firstTouchSource_createdAt_idx')).toMatch(/\("firstTouchSource", "createdAt"\)/);
  });
});
