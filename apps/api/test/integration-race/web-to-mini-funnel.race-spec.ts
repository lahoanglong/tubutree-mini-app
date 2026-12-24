import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { countWebToMini } from '../../src/modules/analytics/web-to-mini-funnel';

/** Phễu web sang Mini App trên Postgres THẬT: phiên bấm (web), phiên mở được và phiên đặt được đơn (Mini App), chia theo cách mở. Dòng mang tiền tố `w2m-`. */
const T0 = new Date('2026-12-05T02:00:00.000Z');
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const WINDOW = { since: new Date('2026-12-05T00:00:00.000Z'), until: new Date('2026-12-05T12:00:00.000Z') };

describe('countWebToMini (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let n = 0;
  const ev = (sessionId: string | null, platform: 'web' | 'miniapp', eventName: string, min: number, props: object = {}, userId?: string) =>
    prisma.analyticsEvent.create({ data: { eventId: `w2m-${++n}`, eventName, occurredAt: at(min), receivedAt: at(min), sessionId, platform, props, userId } as never });
  const clean = () => prisma.analyticsEvent.deleteMany({ where: { eventId: { startsWith: 'w2m-' } } });

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await clean();
    // Hai phiên bấm nút (một phiên bấm hai lần tính một), một phiên bấm dải, một phiên tự mở; đóng dải và "ở lại web" không tính.
    await ev('w2m-w1', 'web', 'miniapp_smartbar_click', 0, { action: 'open_button' });
    await ev('w2m-w1', 'web', 'miniapp_smartbar_click', 1, { action: 'open_button' });
    await ev('w2m-w2', 'web', 'miniapp_smartbar_click', 2, { action: 'open_button' });
    await ev('w2m-w3', 'web', 'miniapp_smartbar_click', 3, { action: 'open' });
    await ev('w2m-w4', 'web', 'miniapp_auto_open', 4, { result: 'navigated' });
    await ev('w2m-w5', 'web', 'miniapp_smartbar_click', 5, { action: 'dismiss' });
    await ev('w2m-w6', 'web', 'miniapp_auto_open', 6, { result: 'stayed' });
    // m1 mở bằng nút, đăng nhập sau lúc mở, đặt đơn 10 phút sau. m2 mở bằng nút, không đơn. m3 tự mở, đơn đặt trên web nên không tính.
    await ev('w2m-m1', 'miniapp', 'app_opened', 10, { via: 'button' });
    await ev('w2m-m1', 'miniapp', 'screen_viewed', 12, { route: '/' }, 'w2m-u1');
    await ev(null, 'miniapp', 'order_placed', 20, {}, 'w2m-u1');
    await ev('w2m-m2', 'miniapp', 'app_opened', 11, { via: 'button' }, 'w2m-u2');
    await ev('w2m-m3', 'miniapp', 'app_opened', 12, { via: 'auto' }, 'w2m-u3');
    await ev(null, 'web', 'order_placed', 13, {}, 'w2m-u3');
    // Đơn đặt trước khi mở từ web, và lần mở không từ web: không tính.
    await ev(null, 'miniapp', 'order_placed', 1, {}, 'w2m-u4');
    await ev('w2m-m4', 'miniapp', 'app_opened', 14, { via: 'bar' }, 'w2m-u4');
    await ev('w2m-m5', 'miniapp', 'app_opened', 15, {}, 'w2m-u5');
    await ev('w2m-old', 'miniapp', 'app_opened', -600, { via: 'button' });
  });

  afterAll(async () => {
    if (prisma) await clean();
    await moduleRef?.close();
  });

  it('đếm theo phiên, chia theo cách mở, đủ ba dòng theo thứ tự cố định', async () => {
    expect(await countWebToMini(prisma, WINDOW.since, WINDOW.until)).toEqual([
      { via: 'button', clicked: 2, opened: 2, ordered: 1 },
      { via: 'bar', clicked: 1, opened: 1, ordered: 0 },
      { via: 'auto', clicked: 1, opened: 1, ordered: 0 },
    ]);
  });

  it('cửa sổ trống: ba dòng toàn 0', async () => {
    const rows = await countWebToMini(prisma, new Date('2020-01-01'), new Date('2020-01-02'));
    expect(rows.map((r) => [r.clicked, r.opened, r.ordered])).toEqual([[0, 0, 0], [0, 0, 0], [0, 0, 0]]);
  });
});
