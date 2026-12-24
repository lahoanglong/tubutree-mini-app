import { PrismaService } from '../../src/prisma/prisma.service';
import { countFunnelBySellerLink } from '../../src/modules/analytics/seller-link-funnel';
import { createOrder, createUser, randCode } from './helpers';

type OrderData = Parameters<typeof createOrder>[1];

/**
 * Số theo từng link người bán gửi tay, trên Postgres THẬT: lượt vào, thêm giỏ, đặt, trả tiền. Tính cho link mở GẦN NHẤT của máy trong 7 ngày,
 * không phải chạm đầu. Tên link mang `tok` riêng nên dòng của spec khác không lẫn vào.
 */
describe('countFunnelBySellerLink (real Postgres)', () => {
  let prisma: PrismaService;
  // Chỉ chữ cái: tên link có dãy số dài bị coi là số điện thoại.
  const tok = randCode(6).toLowerCase().replace(/[0-9]/g, 'z');
  const A = `ban-zalo-${tok}-a`;
  const B = `ban-fb-${tok}-b`;
  const OLD = `ban-nhom-${tok}-old`;
  const REFILL = `ban-nhom-${tok}-refill`;
  const T0 = new Date('2026-12-03T02:00:00.000Z');
  const DAY = 24 * 60;
  const at = (min: number) => new Date(T0.getTime() + min * 60_000);
  const since = new Date('2026-12-02T00:00:00.000Z');
  const until = new Date('2026-12-09T00:00:00.000Z');
  let n = 0;

  const ev = (device: string, session: string, eventName: string, min: number, props: object = {}, extra: object = {}) =>
    prisma.analyticsEvent.create({
      data: {
        eventId: `${tok}-${++n}`,
        eventName,
        occurredAt: at(min),
        receivedAt: at(min),
        anonymousId: `${tok}-${device}`,
        sessionId: `${tok}-${session}`,
        platform: 'web',
        props,
        ...extra,
      },
    });
  const open = (device: string, session: string, min: number, link: string, extra: object = {}) => ev(device, session, 'seller_link_opened', min, { link }, extra);
  const add = (device: string, session: string, min: number) => ev(device, session, 'pdp_action', min, { action: 'add_to_cart', productSlug: 'x' });
  const place = async (link: string, data: Partial<OrderData>, min = 60) => {
    const userId = data.userId ?? (await createUser(prisma)).id;
    const o = await createOrder(prisma, { ...data, userId });
    await prisma.analyticsEvent.create({
      data: { eventId: `${tok}-${++n}`, eventName: 'order_placed', occurredAt: at(min), receivedAt: at(min), userId, platform: 'web', props: { orderId: o.id, sellerLink: link } },
    });
  };

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    // Mở A hai lần trong một phiên là một lượt; hôm sau tự quay lại thêm giỏ thì vẫn là của A.
    await open('m1', 's1', 0, A);
    await open('m1', 's1', 1, A);
    await add('m1', 's1b', DAY);
    // Mở A rồi mở B: phần thêm giỏ sau đó thuộc B.
    await open('m2', 's2', 0, A);
    await open('m2', 's2b', 30, B);
    await add('m2', 's2b', 31);
    // Thêm giỏ TRƯỚC khi mở link thì không thuộc link nào.
    await add('m3', 's3', 0);
    await open('m3', 's3', 5, B);
    // Thêm nhanh từ thẻ sản phẩm không phát `pdp_action`; vào thanh toán chứng tỏ giỏ có hàng.
    await open('m4', 's4', 0, B);
    await ev('m4', 's4', 'checkout_started', 3, { entry: 'cart', itemCount: 1 });
    // Mở trước cửa sổ, thêm giỏ sau hơn 7 ngày.
    await open('m5', 's5', -4 * DAY, OLD);
    await add('m5', 's5b', 4 * DAY + 60);
    // Quản trị viên bấm thử link.
    const staff = await createUser(prisma, { role: 'ADMIN' });
    await open('m6', 's6', 0, A, { userId: staff.id });
    await add('m6', 's6', 1);
    // Cùng máy đó, sự kiện gửi lúc đóng tab không kèm tài khoản.
    await open('m6', 's6b', 10, A);
    await add('m6', 's6b', 11);
    // Khách chưa đăng nhập thêm gói Refill: chỉ có sự kiện Refill, không có `pdp_action`.
    await open('m7', 's7', 0, REFILL);
    await ev('m7', 's7', 'refill_swap_applied', 2, { surface: 'landing' });

    await place(A, { paymentStatus: 'PAID' });
    await place(A, { status: 'CONFIRMED' });
    await place(A, { status: 'DELIVERED' });
    await place(A, { paymentStatus: 'PAID', status: 'CANCELLED' });
    const split = await createUser(prisma);
    for (let i = 0; i < 2; i++) await place(B, { userId: split.id, checkoutGroup: `${tok}-g`, paymentStatus: 'PAID' });
    await place(B, { total: 0, paymentStatus: 'PAID' });
    await place(B, { userId: staff.id, paymentStatus: 'PAID' });
    await place(B, { paymentStatus: 'PAID' }, 10 * DAY);
  });

  afterAll(async () => {
    await prisma?.analyticsEvent.deleteMany({ where: { eventId: { startsWith: `${tok}-` } } });
    await prisma?.$disconnect();
  });

  const rowOf = async (link: string) => {
    const r = (await countFunnelBySellerLink(prisma, since, until, 1000)).rows.find((x) => x.key === link);
    return r && { sessions: r.sessions, cart: r.steps.add_or_buy, placed: r.steps.order_placed, paid: r.paid };
  };

  it('link A: hai lượt vào, một phiên thêm giỏ, bốn lần đặt, hai lần đã trả tiền (đã thu, hoặc COD đã giao)', async () => {
    expect(await rowOf(A)).toEqual({ sessions: 2, cart: 1, placed: 4, paid: 2 });
  });

  it('link B: nhận phần thêm giỏ của lần mở gần nhất; đơn tách kiện tính một; không tính đơn chỉ có quà, đơn nhân viên, đơn ngoài cửa sổ', async () => {
    expect(await rowOf(B)).toEqual({ sessions: 3, cart: 2, placed: 1, paid: 1 });
  });

  it('thêm gói Refill từ trang gói Refill cũng là thêm giỏ', async () => {
    expect(await rowOf(REFILL)).toEqual({ sessions: 1, cart: 1, placed: 0, paid: 0 });
  });

  it('link mở trước cửa sổ và đã quá 7 ngày: không có dòng', async () => {
    expect(await rowOf(OLD)).toBeUndefined();
  });

  it('chỉ trả số đếm: không mã máy, mã phiên hay tài khoản', async () => {
    const out = await countFunnelBySellerLink(prisma, since, until, 1000);
    for (const r of out.rows) expect(Object.keys(r).sort()).toEqual(['key', 'paid', 'sessions', 'steps']);
  });
});
