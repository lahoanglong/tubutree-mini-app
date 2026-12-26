import type { ExternalOrderStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { ExternalOrdersAdminService } from '../../src/modules/external-points/external-orders-admin.service';
import { marketplaceStalls } from '../../src/modules/external-points/marketplace-stalls';
import { randCode } from './helpers';
import './setup-env';

/** Gian im và đơn sàn đứng yên trên Postgres thật. Mốc năm 2035 để đơn của spec khác không lọt vào cửa sổ đọc nhịp đơn. */
const NOW = new Date('2035-06-30T01:00:00.000Z');
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

describe('marketplaceStalls — Postgres thật', () => {
  let prisma: PrismaService;
  const tag = `it-stall-${randCode(6)}`;
  const key = (shop: string) => `-5|${tag}-${shop}|-5`;
  let seq = 0;

  const order = (shop: string, placedDaysAgo: number, over: Partial<Prisma.ExternalOrderCreateManyInput> = {}): Prisma.ExternalOrderCreateManyInput => ({
    pancakeOrderId: `${tag}-${seq++}`,
    source: 'MARKETPLACE',
    channel: 'lazada',
    sourceKey: key(shop),
    trackingCodes: [],
    status: 'DELIVERED' as ExternalOrderStatus,
    pancakeInsertedAt: ago(placedDaysAgo),
    pancakeUpdatedAt: ago(placedDaysAgo),
    lastPayload: {},
    ...over,
  });
  /** `n` đơn cách đều `step` ngày, đơn cuối cách đây `last` ngày. */
  const run = (shop: string, n: number, step: number, last: number) => Array.from({ length: n }, (_, i) => order(shop, last + i * step));

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await prisma.externalOrder.createMany({
      data: [
        ...run('dut', 25, 1, 7),
        // Từng đứt 12 ngày, nối lại bán đều, nay im 4 ngày.
        ...run('dut-lai', 40, 0.5, 4),
        ...run('dut-lai', 40, 0.5, 4 + 39 * 0.5 + 12),
        // Im đã 70 ngày: số đơn trước lúc im vẫn phải đếm đủ 30 ngày.
        ...run('im-lau', 24, 1.25, 70),
        // Gian thưa: có quãng trống 7 ngày trong lịch sử, nay im 6 ngày.
        ...run('thua', 22, 0.5, 6),
        order('thua', 6 + 21 * 0.5 + 7),
        ...run('it-don', 19, 1, 12),
        // Ngừng bán đã lâu: ngoài cửa sổ đọc.
        ...run('dong-cua', 30, 0.5, 91),
        ...run('deu', 30, 0.5, 0.1),
        order('deu', 4, { status: 'OPEN', pancakeUpdatedAt: ago(0.5) }),
        order('deu', 5, { status: 'OPEN' }),
        order('deu', 2, { status: 'OPEN' }),
        order('deu', 40, { status: 'RETURNING', pancakeUpdatedAt: ago(11) }),
        order('deu', 40, { status: 'RETURNING', pancakeUpdatedAt: ago(9) }),
        order('chat', 30, { source: 'CHAT', channel: null, status: 'OPEN' }),
      ],
    });
  });

  afterAll(async () => {
    await prisma.externalOrder.deleteMany({ where: { pancakeOrderId: { startsWith: tag } } });
    await prisma.$disconnect();
  });

  it('chỉ báo gian đứt nhịp và gian có đơn đứng; số đếm bằng số đơn khi bấm ra danh sách', async () => {
    const r = await marketplaceStalls(prisma, NOW);
    const mine = r.shops.filter((s) => s.sourceKey.includes(tag));
    expect(mine).toEqual([
      { sourceKey: key('im-lau'), label: `Lazada ${tag}-im-lau`, lastOrderAt: ago(70).toISOString(), silentDays: 70, open: 0, returning: 0 },
      { sourceKey: key('dut'), label: `Lazada ${tag}-dut`, lastOrderAt: ago(7).toISOString(), silentDays: 7, open: 0, returning: 0 },
      { sourceKey: key('dut-lai'), label: `Lazada ${tag}-dut-lai`, lastOrderAt: ago(4).toISOString(), silentDays: 4, open: 0, returning: 0 },
      { sourceKey: key('deu'), label: `Lazada ${tag}-deu`, lastOrderAt: ago(0.1).toISOString(), silentDays: null, open: 2, returning: 1 },
    ]);

    const svc = new ExternalOrdersAdminService(prisma, {} as never);
    const open = await svc.list({ page: 1, limit: 20, stalled: 'OPEN', sourceKey: key('deu') }, NOW);
    expect(open.meta.total).toBe(2);
    expect(open.data.map((o) => o.pancakeInsertedAt?.toISOString())).toEqual([ago(5).toISOString(), ago(4).toISOString()]);
    const returning = await svc.list({ page: 1, limit: 20, stalled: 'RETURNING', sourceKey: key('deu') }, NOW);
    expect(returning.meta.total).toBe(1);
  });
});
