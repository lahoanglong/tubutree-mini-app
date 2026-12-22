import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { countFunnelBySource } from '../../src/modules/analytics/purchase-funnel-source';

/**
 * Phễu chia theo kênh vào trên Postgres THẬT (tubu-w113): nguồn của phiên là giá trị không rỗng ĐẦU TIÊN theo thời gian, phiên không có nguồn vào
 * "(không rõ)", cột chiến dịch tách riêng, bước và khớp đơn đúng như phễu chính. Dòng tạo ra mang tiền tố `pfs-` và được dọn sau.
 */
const T0 = new Date('2026-12-03T02:00:00.000Z');
let n = 0;
const at = (min: number) => new Date(T0.getTime() + min * 60_000);

describe('countFunnelBySource (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  const ev = (sessionId: string, eventName: string, min: number, extra: Record<string, unknown> = {}) =>
    prisma.analyticsEvent.create({
      data: { eventId: `pfs-${++n}`, eventName, occurredAt: at(min), receivedAt: at(min), sessionId, platform: 'web', props: {}, ...extra } as never,
    });

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await prisma.analyticsEvent.deleteMany({ where: { eventId: { startsWith: 'pfs-' } } });
    // Phiên A: nguồn đầu "ctv" (sự kiện sau đổi nguồn không đổi khoá), xem + thêm giỏ + vào thanh toán + bấm đặt + đơn (userId khớp).
    await ev('pfs-A', 'product_viewed', 0, { entrySource: 'ctv', campaign: 'tet', userId: 'pfs-u1' });
    await ev('pfs-A', 'pdp_action', 1, { entrySource: 'zalo_oa', props: { action: 'add_to_cart' } });
    await ev('pfs-A', 'checkout_started', 2);
    await ev('pfs-A', 'checkout_step', 3, { props: { step: 'place_order_click' } });
    await prisma.analyticsEvent.create({ data: { eventId: 'pfs-order-A', eventName: 'order_placed', occurredAt: at(4), receivedAt: at(4), userId: 'pfs-u1', platform: 'web', props: {} } as never });
    // Phiên B: nguồn đầu rỗng rồi "zalo_oa" ở sự kiện sau => khoá "zalo_oa" (giá trị không rỗng đầu tiên); chỉ xem.
    await ev('pfs-B', 'product_viewed', 5, { entrySource: '' });
    await ev('pfs-B', 'pdp_action', 6, { entrySource: 'zalo_oa', props: { action: 'share' } });
    // Phiên C: không có nguồn nào => "(không rõ)".
    await ev('pfs-C', 'product_viewed', 7);
    // Phiên D: Mini App, nguồn "ctv", chỉ vào thanh toán.
    await ev('pfs-D', 'checkout_started', 8, { entrySource: 'ctv', platform: 'miniapp' });
    // Số đo tốc độ bị bỏ: phiên chỉ có web_vital không tạo hàng nào.
    await ev('pfs-V', 'web_vital', 9, { entrySource: 'ads' });
  });

  afterAll(async () => {
    if (prisma) await prisma.analyticsEvent.deleteMany({ where: { eventId: { startsWith: 'pfs-' } } });
    await moduleRef?.close();
  });

  const window = { since: new Date('2026-12-03T00:00:00.000Z'), until: new Date('2026-12-03T12:00:00.000Z') };

  it('theo nguồn: nguồn chạm đầu không rỗng, "(không rõ)" cho phiên không nguồn, bước và đơn đúng', async () => {
    const out = await countFunnelBySource(prisma, window.since, window.until, 'source');
    const by = Object.fromEntries(out.rows.map((r) => [r.key, r]));
    // Các phiên của spec khác có thể có mặt: chỉ xét khoá của spec này và đối chiếu bằng phần chênh.
    expect(by.ctv!.sessions).toBeGreaterThanOrEqual(2);
    expect(by.ctv!.steps.order_placed).toBeGreaterThanOrEqual(1);
    expect(by.zalo_oa!.sessions).toBeGreaterThanOrEqual(1);
    expect(by[Object.keys(by).find((k) => k === '(không rõ)')!]!.sessions).toBeGreaterThanOrEqual(1);
    expect(by.ads).toBeUndefined();
  });

  it('theo chiến dịch: phiên A là "tet", các phiên còn lại không chiến dịch', async () => {
    const out = await countFunnelBySource(prisma, window.since, window.until, 'campaign');
    const tet = out.rows.find((r) => r.key === 'tet')!;
    expect(tet.sessions).toBe(1);
    expect(tet.steps).toEqual({ product_viewed: 1, add_or_buy: 1, checkout_started: 1, place_order_click: 1, order_placed: 1 });
  });

  it('mọi nguồn web suy ra từ trang giới thiệu có dòng riêng, không bị dồn vào "(nguồn khác)" khi các nguồn có mã vẫn chạy', async () => {
    const inferred = ['google', 'coccoc', 'bing', 'facebook', 'instagram', 'zalo', 'tiktok', 'youtube', 'chatgpt', 'perplexity', 'blog', 'web-khac'];
    for (const [i, source] of inferred.entries()) await ev(`pfs-R${i}`, 'product_viewed', 20 + i, { entrySource: source });
    const out = await countFunnelBySource(prisma, window.since, window.until, 'source');
    const keys = out.rows.map((r) => r.key);
    expect(inferred.filter((source) => !keys.includes(source))).toEqual([]);
    for (const source of inferred) expect(out.rows.find((r) => r.key === source)!.steps.product_viewed).toBeGreaterThanOrEqual(1);
  });

  it('tổng phiên các kênh bằng tổng phiên của phễu chính trong cùng cửa sổ', async () => {
    const out = await countFunnelBySource(prisma, window.since, window.until, 'source');
    const total = out.rows.reduce((a, r) => a + r.sessions, 0) + (out.other?.sessions ?? 0);
    const main = await prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM (
        SELECT 1 FROM analytics_events e
         WHERE e."receivedAt" >= ${window.since.toISOString()}::timestamp - interval '12 hours'
           AND e."receivedAt" < ${window.until.toISOString()}::timestamp + interval '2 hours'
           AND e."sessionId" IS NOT NULL AND e.platform IN ('web','miniapp')
           AND e."eventName" NOT IN ('web_vital','mini_vital')
         GROUP BY e."sessionId", e.platform
        HAVING min(e."receivedAt") >= ${window.since.toISOString()}::timestamp AND min(e."receivedAt") < ${window.until.toISOString()}::timestamp) x`;
    expect(total).toBe(Number(main[0]!.n));
  });
});
