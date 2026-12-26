import { isShopSilent, marketplaceStalls, shopLabel, shopSilenceLimitMs, stalledOrderBy, stalledOrderWhere, type ShopRhythm } from './marketplace-stalls';

const DAY = 86_400_000;
const NOW = new Date('2030-06-30T00:00:00.000Z');
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const gap = (days: number, recentBefore = 100) => ({ ms: days * DAY, recentBefore });
const shop = (over: Partial<ShopRhythm> = {}): ShopRhythm => ({ lastOrderAt: ago(10), recentOrders: 100, gaps: [gap(2)], ...over });

describe('gian im bất thường', () => {
  it('gian bán đều mà đứt 10 ngày thì báo; gian bán thưa từng trống 8 ngày lúc còn ít đơn thì không', () => {
    expect(isShopSilent(shop(), NOW)).toBe(true);
    expect(isShopSilent(shop({ recentOrders: 25, gaps: [gap(8, 10)] }), NOW)).toBe(false);
  });

  it('gian từng trống lâu nhất 2 ngày được báo trong vòng 7 ngày kể từ đơn cuối', () => {
    expect(isShopSilent(shop({ lastOrderAt: ago(6) }), NOW)).toBe(false);
    expect(isShopSilent(shop({ lastOrderAt: ago(6.1) }), NOW)).toBe(true);
  });

  it('gian bán đều vẫn phải im quá 3 ngày; gian dưới 20 đơn thì không xét', () => {
    expect(isShopSilent(shop({ lastOrderAt: ago(3), gaps: [] }), NOW)).toBe(false);
    expect(isShopSilent(shop({ lastOrderAt: ago(3.01), gaps: [] }), NOW)).toBe(true);
    expect(isShopSilent(shop({ recentOrders: 20 }), NOW)).toBe(true);
    expect(isShopSilent(shop({ recentOrders: 19 }), NOW)).toBe(false);
  });

  it('đứt, nối lại rồi đứt lần hai: lần đứt trước không làm chậm lần báo sau', () => {
    expect(shopSilenceLimitMs([gap(2), gap(12)])).toBe(6 * DAY);
    expect(isShopSilent(shop({ lastOrderAt: ago(6.1), gaps: [gap(2), gap(12), gap(1)] }), NOW)).toBe(true);
  });

  it('quãng trống bất thường lặp lại lần hai thì là nhịp của gian, thôi báo', () => {
    expect(shopSilenceLimitMs([gap(4)])).toBe(3 * DAY);
    expect(shopSilenceLimitMs([gap(4), gap(3.5)])).toBe(10.5 * DAY);
  });

  it('ngưỡng không quá 14 ngày', () => {
    expect(shopSilenceLimitMs([gap(12, 5)])).toBe(14 * DAY);
  });
});

describe('đơn sàn đứng yên', () => {
  it('đơn mở tính từ lúc đặt quá 3 ngày, đơn hoàn tính từ lần Pancake cập nhật cuối quá 10 ngày; cũ nhất trước', () => {
    expect(stalledOrderWhere('OPEN', NOW)).toEqual({ source: 'MARKETPLACE', status: 'OPEN', pancakeInsertedAt: { lt: ago(3) } });
    expect(stalledOrderWhere('RETURNING', NOW)).toEqual({ source: 'MARKETPLACE', status: 'RETURNING', pancakeUpdatedAt: { lt: ago(10) } });
    expect(stalledOrderBy('OPEN')).toEqual([{ pancakeInsertedAt: 'asc' }, { id: 'asc' }]);
    expect(stalledOrderBy('RETURNING')).toEqual([{ pancakeUpdatedAt: 'asc' }, { id: 'asc' }]);
  });
});

it('tên gian: tên sàn viết đúng kiểu kèm mã gian', () => {
  expect(shopLabel('lazada', '-5|1001|-5')).toBe('Lazada 1001');
  expect(shopLabel('tiktok', '-9|1002|-9')).toBe('TikTok 1002');
  expect(shopLabel('tiki', '1|77|2')).toBe('tiki 77');
  expect(shopLabel(null, '1||2')).toBe('Sàn khác');
});

it('marketplaceStalls: gộp ba nguồn theo gian, bỏ gian bình thường, gian im đứng đầu', async () => {
  const rhythm = (sourceKey: string, channel: string, last: number, recent: number, gaps: [number, number][] | null) => ({
    source_key: sourceKey,
    channel,
    last_at: ago(last),
    recent,
    gaps,
  });
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([
      rhythm('a|1|x', 'shopee', 0.5, 500, null),
      rhythm('b|2|x', 'lazada', 10.5, 100, [[2 * 86_400, 90]]),
      rhythm('c|3|x', 'tiktok', 5, 25, [[8 * 86_400, 10]]),
      rhythm('d|4|x', 'shopee', 0.2, 100, null),
    ]),
    externalOrder: {
      groupBy: jest.fn(({ where }: { where: { status: string } }) =>
        Promise.resolve(
          where.status === 'OPEN'
            ? [
                { sourceKey: 'b|2|x', channel: 'lazada', _count: { _all: 5 } },
                { sourceKey: 'a|1|x', channel: 'shopee', _count: { _all: 3 } },
              ]
            : [
                { sourceKey: 'a|1|x', channel: 'shopee', _count: { _all: 4 } },
                { sourceKey: 'cu|9|x', channel: 'shopee', _count: { _all: 1 } },
              ],
        ),
      ),
    },
  };
  await expect(marketplaceStalls(prisma as never, NOW)).resolves.toEqual({
    openDays: 3,
    returningDays: 10,
    open: 8,
    returning: 5,
    shops: [
      { sourceKey: 'b|2|x', label: 'Lazada 2', lastOrderAt: ago(10.5).toISOString(), silentDays: 10, open: 5, returning: 0 },
      { sourceKey: 'a|1|x', label: 'Shopee 1', lastOrderAt: ago(0.5).toISOString(), silentDays: null, open: 3, returning: 4 },
      { sourceKey: 'cu|9|x', label: 'Shopee 9', lastOrderAt: null, silentDays: null, open: 0, returning: 1 },
    ],
  });
});
