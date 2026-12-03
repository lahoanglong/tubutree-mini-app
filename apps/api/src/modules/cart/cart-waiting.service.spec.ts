import { CART_WAITING_MAX_AGE_DAYS } from '@tubutree/shared-types';
import { CartWaitingService } from './cart-waiting.service';

const NOW = new Date('2026-12-04T05:00:00.000Z');
const HOUR = 36e5;
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * HOUR);

const item = (name: string, patch: { isActive?: boolean; approvalStatus?: string } = {}) => ({
  variation: { name: `Loại ${name}`, product: { name, isActive: true, approvalStatus: 'APPROVED', ...patch } },
});

function build(opts: { flag?: boolean; cart?: { updatedAt: Date; items: ReturnType<typeof item>[] } | null }) {
  const prisma = { cart: { findUnique: jest.fn().mockResolvedValue(opts.cart ?? null) } };
  const config = { get: jest.fn(async (_k: string, fb?: unknown) => (opts.flag === undefined ? fb : opts.flag)) };
  return { svc: new CartWaitingService(prisma as never, config as never), prisma, config };
}

describe('CartWaitingService.forUser (thẻ giỏ đang chờ trong app)', () => {
  it('cờ tắt hoặc chưa đặt: card null và không đọc giỏ', async () => {
    for (const flag of [undefined, false]) {
      const { svc, prisma, config } = build({ flag, cart: { updatedAt: hoursAgo(5), items: [item('Dầu gội')] } });
      await expect(svc.forUser('u1', NOW)).resolves.toEqual({ card: null });
      expect(config.get).toHaveBeenCalledWith('cart.waiting_card_enabled', false);
      expect(prisma.cart.findUnique).not.toHaveBeenCalled();
    }
  });

  it('chỉ đọc giỏ của chính khách đang hỏi', async () => {
    const { svc, prisma } = build({ flag: true });
    await svc.forUser('u-42', NOW);
    expect(prisma.cart.findUnique.mock.calls[0][0].where).toEqual({ userId: 'u-42' });
  });

  it('không có giỏ hoặc giỏ trống: card null', async () => {
    await expect(build({ flag: true, cart: null }).svc.forUser('u1', NOW)).resolves.toEqual({ card: null });
    await expect(build({ flag: true, cart: { updatedAt: hoursAgo(5), items: [] } }).svc.forUser('u1', NOW)).resolves.toEqual({ card: null });
  });

  it('giỏ mới đổi dưới 2 giờ: chưa nhắc; đủ 2 giờ thì nhắc; quá 14 ngày thì thôi', async () => {
    const items = [item('Dầu gội')];
    expect((await build({ flag: true, cart: { updatedAt: hoursAgo(1.9), items } }).svc.forUser('u1', NOW)).card).toBeNull();
    expect((await build({ flag: true, cart: { updatedAt: hoursAgo(2), items } }).svc.forUser('u1', NOW)).card).not.toBeNull();
    expect((await build({ flag: true, cart: { updatedAt: hoursAgo(CART_WAITING_MAX_AGE_DAYS * 24), items } }).svc.forUser('u1', NOW)).card).not.toBeNull();
    expect((await build({ flag: true, cart: { updatedAt: hoursAgo(CART_WAITING_MAX_AGE_DAYS * 24 + 1), items } }).svc.forUser('u1', NOW)).card).toBeNull();
  });

  it('thẻ nêu số dòng, tối đa 2 tên món theo thứ tự và lần đổi cuối', async () => {
    const updatedAt = hoursAgo(30);
    const { card } = await build({ flag: true, cart: { updatedAt, items: [item('A'), item('B'), item('C')] } }).svc.forUser('u1', NOW);
    expect(card).toEqual({ itemCount: 3, names: ['A', 'B'], since: updatedAt.toISOString() });
  });

  it('dòng của sản phẩm đã gỡ hoặc chưa duyệt không được đếm; cả giỏ toàn món đã gỡ thì không có thẻ', async () => {
    const updatedAt = hoursAgo(5);
    const mixed = await build({ flag: true, cart: { updatedAt, items: [item('Gỡ', { isActive: false }), item('Còn'), item('Chờ duyệt', { approvalStatus: 'PENDING_REVIEW' })] } }).svc.forUser('u1', NOW);
    expect(mixed.card).toEqual({ itemCount: 1, names: ['Còn'], since: updatedAt.toISOString() });
    const allGone = await build({ flag: true, cart: { updatedAt, items: [item('Gỡ', { isActive: false })] } }).svc.forUser('u1', NOW);
    expect(allGone.card).toBeNull();
  });
});
