import { REVIEW_REMINDER_AFTER_DAYS, REVIEW_REMINDER_MAX_AGE_DAYS } from '@tubutree/shared-types';
import { ReviewReminderService } from './review-reminder.service';

const NOW = new Date('2026-12-04T05:00:00.000Z');
const DAY = 864e5;
const daysAgo = (d: number) => new Date(NOW.getTime() - d * DAY);

interface Line {
  id: string;
  variation: string;
  product: string;
  isGift?: boolean;
}
const product = (id: string, patch: Record<string, unknown> = {}) => ({ id, slug: `sp-${id}`, thumbnail: `/img/${id}.jpg`, isActive: true, approvalStatus: 'APPROVED', ...patch });
const order = (id: string, lines: Line[], patch: Record<string, unknown> = {}) => ({
  id,
  code: `TB${id}`,
  userId: 'u1',
  status: 'DELIVERED',
  type: 'RETAIL',
  placedForCustomer: false,
  deliveredAt: daysAgo(4),
  updatedAt: daysAgo(4),
  items: lines.map((l) => ({ id: l.id, variationId: l.variation, productName: `Tên ${l.product}`, productSlug: `sp-${l.product}`, variationName: `Loại ${l.variation}`, isGift: l.isGift ?? false })),
  ...patch,
});

function build(opts: { flag?: boolean; orders?: unknown[]; products?: Record<string, ReturnType<typeof product>>; reviews?: { productId: string; orderId: string }[]; returned?: { orderItemId: string }[] }) {
  const productByVariation = opts.products ?? {};
  const prisma = {
    order: { findMany: jest.fn().mockResolvedValue(opts.orders ?? []) },
    variation: {
      findMany: jest.fn(async (args: { where: { id: { in: string[] } } }) =>
        args.where.id.in.filter((id) => productByVariation[id]).map((id) => ({ id, productId: productByVariation[id]!.id, product: productByVariation[id] })),
      ),
    },
    review: {
      findMany: jest.fn(async (args: { where: { orderId: string } }) =>
        (opts.reviews ?? []).filter((r) => r.orderId === args.where.orderId).map((r, i) => ({ id: `r${i}`, userId: 'u1', ...r })),
      ),
    },
    returnRequestItem: { findMany: jest.fn().mockResolvedValue((opts.returned ?? []).map((r) => ({ quantity: 1, returnRequestId: 'rr1', ...r }))) },
    orderCustomerRefund: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const config = { get: jest.fn(async (_k: string, fb?: unknown) => (opts.flag === undefined ? fb : opts.flag)) };
  const svc = new ReviewReminderService(prisma as never, config as never);
  return { svc, prisma, config };
}

describe('ReviewReminderService.forUser (thẻ nhắc đánh giá trong app)', () => {
  it('cờ tắt hoặc chưa đặt: card null và không đụng DB đơn hàng', async () => {
    for (const flag of [undefined, false]) {
      const { svc, prisma, config } = build({ flag, orders: [order('1', [{ id: 'i1', variation: 'v1', product: 'p1' }])], products: { v1: product('p1') } });
      await expect(svc.forUser('u1', NOW)).resolves.toEqual({ card: null });
      expect(config.get).toHaveBeenCalledWith('reviews.reminder_card_enabled', false);
      expect(prisma.order.findMany).not.toHaveBeenCalled();
    }
  });

  it('truy vấn đơn: đúng khách, đơn đã giao mua lẻ cho mình, cửa sổ giao đủ 3 ngày và không quá 14 ngày', async () => {
    const { svc, prisma } = build({ flag: true });
    await svc.forUser('u1', NOW);
    const args = prisma.order.findMany.mock.calls[0][0];
    expect(args.where).toMatchObject({ userId: 'u1', status: 'DELIVERED', type: 'RETAIL', placedForCustomer: false });
    const window = { gte: daysAgo(REVIEW_REMINDER_MAX_AGE_DAYS), lte: daysAgo(REVIEW_REMINDER_AFTER_DAYS) };
    expect(args.where.OR).toEqual([{ deliveredAt: window }, { deliveredAt: null, updatedAt: window }]);
  });

  it('không có đơn trong cửa sổ: card null', async () => {
    const { svc } = build({ flag: true, orders: [] });
    await expect(svc.forUser('u1', NOW)).resolves.toEqual({ card: null });
  });

  it('có món chưa đánh giá: thẻ nêu đúng món, đúng slug để mở form, mã đơn và ngày giao', async () => {
    const { svc } = build({
      flag: true,
      orders: [order('1', [{ id: 'i1', variation: 'v1', product: 'p1' }])],
      products: { v1: product('p1') },
    });
    const { card } = await svc.forUser('u1', NOW);
    expect(card).toEqual({
      orderId: '1',
      orderCode: 'TB1',
      deliveredAt: daysAgo(4).toISOString(),
      items: [{ productId: 'p1', slug: 'sp-p1', name: 'Tên p1', variationName: 'Loại v1', thumbnail: '/img/p1.jpg' }],
      more: 0,
    });
  });

  it('bỏ món đã đánh giá, món đã trả, quà tặng, món hết công khai; hai biến thể cùng sản phẩm chỉ một dòng', async () => {
    const { svc } = build({
      flag: true,
      orders: [
        order('1', [
          { id: 'i1', variation: 'v1', product: 'p1' }, // đã đánh giá
          { id: 'i2', variation: 'v2', product: 'p2' }, // đã trả
          { id: 'i3', variation: 'v3', product: 'p3', isGift: true },
          { id: 'i4', variation: 'v4', product: 'p4' }, // ngừng bán
          { id: 'i5', variation: 'v5', product: 'p5' },
          { id: 'i6', variation: 'v6', product: 'p5' }, // cùng sản phẩm p5
        ]),
      ],
      products: { v1: product('p1'), v2: product('p2'), v3: product('p3'), v4: product('p4', { isActive: false }), v5: product('p5'), v6: product('p5') },
      reviews: [{ productId: 'p1', orderId: '1' }],
      returned: [{ orderItemId: 'i2' }],
    });
    const { card } = await svc.forUser('u1', NOW);
    expect(card?.items.map((i) => i.productId)).toEqual(['p5']);
    expect(card?.more).toBe(0);
  });

  it('nêu tối đa 3 món, phần còn lại gộp vào more', async () => {
    const lines = ['1', '2', '3', '4', '5'].map((n) => ({ id: `i${n}`, variation: `v${n}`, product: `p${n}` }));
    const { svc } = build({
      flag: true,
      orders: [order('1', lines)],
      products: Object.fromEntries(lines.map((l) => [l.variation, product(l.product)])),
    });
    const { card } = await svc.forUser('u1', NOW);
    expect(card?.items).toHaveLength(3);
    expect(card?.more).toBe(2);
  });

  it('đơn mới nhất đã đánh giá hết: chuyển sang đơn kế còn món; không đơn nào còn thì null', async () => {
    const orders = [
      order('new', [{ id: 'a1', variation: 'v1', product: 'p1' }]),
      order('old', [{ id: 'b1', variation: 'v2', product: 'p2' }], { deliveredAt: daysAgo(9), updatedAt: daysAgo(9) }),
    ];
    const products = { v1: product('p1'), v2: product('p2') };
    const next = build({ flag: true, orders, products, reviews: [{ productId: 'p1', orderId: 'new' }] });
    expect((await next.svc.forUser('u1', NOW)).card?.orderCode).toBe('TBold');
    const none = build({ flag: true, orders, products, reviews: [{ productId: 'p1', orderId: 'new' }, { productId: 'p2', orderId: 'old' }] });
    await expect(none.svc.forUser('u1', NOW)).resolves.toEqual({ card: null });
  });

  it('đơn cũ thiếu deliveredAt dùng updatedAt làm ngày giao', async () => {
    const { svc } = build({
      flag: true,
      orders: [order('1', [{ id: 'i1', variation: 'v1', product: 'p1' }], { deliveredAt: null, updatedAt: daysAgo(5) })],
      products: { v1: product('p1') },
    });
    expect((await svc.forUser('u1', NOW)).card?.deliveredAt).toBe(daysAgo(5).toISOString());
  });
});
