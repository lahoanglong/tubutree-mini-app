import type { GiftCandidate } from './gift-ai-combo';
import { TetGiftSetsService } from './tet-gift-sets.service';

const row = (id: string, name: string, price: number): GiftCandidate => ({
  productId: id,
  variationId: `v-${id}`,
  name,
  brand: null,
  price,
  stock: 50,
  categoryIds: ['cat-food'],
  categoryNames: [],
  shortDesc: null,
});
const ROWS = [row('a', 'Trà gạo lứt', 150_000), row('b', 'Cà phê muối', 110_000), row('c', 'Granola lon', 120_000), row('d', 'Bánh mầm hạt', 90_000), row('e', 'Xoài sấy dẻo', 100_000)];

function make(flag: unknown, dropCard?: string, patch: Record<string, object> = {}) {
  const config = { get: jest.fn(async (_k: string, fb: unknown) => (flag === undefined ? fb : flag)) };
  const cards = new Map(ROWS.filter((r) => r.productId !== dropCard).map((r) => [r.productId, { id: r.productId, name: r.name, thumbnail: '/a.jpg', ...patch[r.productId] }]));
  const gifts = { giftPool: jest.fn(async () => ({ rows: ROWS, cards })) };
  return { config, gifts, service: new TetGiftSetsService(gifts as never, config as never) };
}

describe('TetGiftSetsService', () => {
  it.each([undefined, false, 'true', 1])('cờ là %p: tắt, không đọc kho', async (flag) => {
    const { service, gifts } = make(flag);
    expect(await service.list()).toEqual({ enabled: false, sets: [] });
    expect(gifts.giftPool).not.toHaveBeenCalled();
  });

  it('cờ bật: mỗi bộ mang thẻ thật và tổng bằng giá kho nhân số lượng', async () => {
    const out = await make(true).service.list();
    expect(out.enabled).toBe(true);
    expect(out.sets.length).toBeGreaterThan(0);
    for (const s of out.sets) {
      expect(s.items.every((i) => i.product.id === i.productId)).toBe(true);
      expect(s.total).toBe(s.items.reduce((t, i) => t + ROWS.find((r) => r.productId === i.productId)!.price * i.quantity, 0));
    }
  });

  it.each([{ thumbnail: null }, { illustrative: true }])('món không có ảnh thật (%p): lắp bộ bằng món khác', async (patch) => {
    const out = await make(true, undefined, { b: patch }).service.list();
    expect(out.sets.length).toBeGreaterThan(0);
    expect(out.sets.flatMap((s) => s.items).some((i) => i.productId === 'b')).toBe(false);
  });

  it('dưới 4 món đủ điều kiện, tính sau khi bỏ món không ảnh thật: ẩn kệ', async () => {
    const noPhoto = { thumbnail: null };
    expect((await make(true, undefined, { a: noPhoto }).service.list()).enabled).toBe(true);
    expect(await make(true, undefined, { a: noPhoto, b: noPhoto }).service.list()).toEqual({ enabled: false, sets: [] });
  });

  it('đủ 4 món nhưng chỉ hai loại hàng nên không lắp được bộ nào: cũng ẩn kệ, không mở kệ trống', async () => {
    const rows = [row('a', 'Trà sen', 150_000), row('b', 'Trà nhài', 110_000), row('c', 'Cà phê muối', 120_000), row('d', 'Cà phê đen', 90_000)];
    const { service, gifts } = make(true);
    gifts.giftPool.mockResolvedValue({ rows, cards: new Map(rows.map((r) => [r.productId, { id: r.productId, name: r.name, thumbnail: '/a.jpg' }])) });
    expect(await service.list()).toEqual({ enabled: false, sets: [] });
  });

  it('món thiếu thẻ công khai: bỏ bộ có món đó', async () => {
    const out = await make(true, 'b').service.list();
    expect(out.sets.flatMap((s) => s.items).some((i) => i.productId === 'b')).toBe(false);
  });
});
