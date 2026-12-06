import type { PrismaService } from '../../prisma/prisma.service';
import { PurchasedItemsService } from './purchased-items.service';

// Kệ "Mua lại" ở trang chủ và tab Đơn hàng là route nóng: đo SỐ VÒNG truy vấn nối tiếp (vòng = nhóm truy vấn chạy chồng nhau), không chỉ số câu.
// Mỗi truy vấn giả mất một nhịp; vòng mới bắt đầu khi KHÔNG còn truy vấn nào đang chạy.
const AT = new Date('2026-09-10T03:00:00.000Z');
const rows = [
  { variationId: 'v1', timesBought: 2, lastPurchasedAt: AT },
  { variationId: 'v2', timesBought: 1, lastPurchasedAt: AT },
];
const variation = (id: string, over: Record<string, unknown> = {}, product: Record<string, unknown> = {}) => ({
  id, name: `Loại ${id}`, retailPrice: 65000, salePrice: null, stock: 4, pancakeId: `PK-${id}`, ...over,
  product: { id: `p-${id}`, slug: `sp-${id}`, name: `SP ${id}`, brand: 'Tubu', thumbnail: `https://img.test/${id}.jpg`, images: [], fulfilment: 'TUBU', storefrontId: null, ...product },
});

function harness() {
  let inflight = 0;
  let rounds = 0;
  let queries = 0;
  const timed = <T>(value: T) => async (): Promise<T> => {
    if (inflight === 0) rounds++;
    inflight++;
    queries++;
    await new Promise((r) => setTimeout(r, 3));
    inflight--;
    return value;
  };
  let rawCalls = 0;
  const queryRaw = jest.fn(async () => {
    const first = rawCalls++ === 0;
    return timed(first ? rows : [{ id: 'p-v2', cover: 'https://img.test/cover-v2.jpg' }])();
  });
  // v1 hết hàng (cần tra báo hàng về), v2 không có thumbnail (cần tra ảnh bìa).
  const variations = [variation('v1', { stock: 0 }), variation('v2', {}, { thumbnail: null, images: undefined })];
  const prisma = {
    $queryRaw: queryRaw,
    variation: { findMany: jest.fn(timed(variations)) },
    restockAlert: { findMany: jest.fn(timed([{ variationId: 'v1' }])) },
  } as unknown as PrismaService;
  const flashSale = { resolveEffective: jest.fn(timed(new Map([['v2', { flashPrice: 45000, allowance: 2 }]]))) };
  const config = { get: jest.fn(timed(true)) };
  const svc = new PurchasedItemsService(prisma, flashSale as never, config as never);
  return { svc, stats: () => ({ rounds, queries }) };
}

describe('PurchasedItemsService.list: số vòng truy vấn nối tiếp', () => {
  it('đủ mọi nhánh (cờ báo hàng về bật, món hết hàng, món thiếu ảnh, Giờ vàng): tối đa 3 vòng, vẫn đúng 6 truy vấn (không thêm câu nào)', async () => {
    const { svc, stats } = harness();
    await svc.list('u1');
    expect(stats()).toEqual({ rounds: 3, queries: 6 });
  });

  it('kết quả không đổi so với trước khi gộp vòng: thứ tự, giá Giờ vàng, ảnh bìa dự phòng, trạng thái chờ báo hàng', async () => {
    const { svc } = harness();
    const page = await svc.list('u1');
    expect(page.restockAlertsEnabled).toBe(true);
    expect(page.nextCursor).toBeNull();
    expect(page.items.map((i) => [i.variationId, i.inStock, i.restockWaiting, i.flashPrice, i.flashAllowance, i.thumbnail])).toEqual([
      ['v1', false, true, null, null, 'https://img.test/v1.jpg'],
      ['v2', true, false, 45000, 2, 'https://img.test/cover-v2.jpg'],
    ]);
  });
});
