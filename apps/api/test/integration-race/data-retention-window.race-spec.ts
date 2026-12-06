import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { DataRetentionService } from '../../src/modules/data-retention/data-retention.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { createRealUser, randCode, warmPool } from './helpers';

/**
 * P-T-266: dọn dữ liệu cũ trên Postgres thật. Dòng TRONG cửa sổ giữ lại (kể cả sát biên) không bị xoá; dòng NGOÀI cửa sổ bị xoá;
 * click cashback còn giao dịch trỏ tới được giữ dù quá hạn. Service không có chế độ chạy khô (dryRun) nên không có ca nào cho nó.
 */
describe('DataRetentionService: cửa sổ giữ lại (real Postgres)', () => {
  const DAY = 86_400_000;
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let svc: DataRetentionService;
  const ago = (now: Date, days: number, extraMs = 0) => new Date(now.getTime() - days * DAY - extraMs);

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [DataRetentionService, { provide: SystemConfigService, useValue: { get: async (_k: string, fb: unknown) => fb } }],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    svc = moduleRef.get(DataRetentionService);
  });
  afterAll(async () => moduleRef?.close());

  const run = (now: Date) => svc.runAll({ now, pauseMs: 0 });

  it('notification_logs (mặc định 180 ngày): cũ hơn 180 ngày bị xoá, trong 180 ngày giữ', async () => {
    const now = new Date();
    const u = await createRealUser(prisma);
    const mk = (sentAt: Date, tag: string) => prisma.notificationLog.create({ data: { userId: u.id, templateCode: `T-${tag}`, channel: 'INAPP', payload: {}, status: 'SENT', sentAt } });
    const keepNew = await mk(ago(now, 1), 'new');
    const keepEdge = await mk(ago(now, 180, -60_000), 'edge');
    const dropEdge = await mk(ago(now, 180, 60_000), 'dropedge');
    const dropOld = await mk(ago(now, 400), 'old');
    await run(now);
    const left = new Set((await prisma.notificationLog.findMany({ where: { userId: u.id }, select: { id: true } })).map((r) => r.id));
    expect([keepNew.id, keepEdge.id].every((id) => left.has(id))).toBe(true);
    expect([dropEdge.id, dropOld.id].some((id) => left.has(id))).toBe(false);
  });

  it('refresh_tokens (30 ngày): chưa hết hạn và chưa thu hồi giữ; thu hồi/hết hạn quá 30 ngày xoá; thu hồi gần đây giữ', async () => {
    const now = new Date();
    const u = await createRealUser(prisma);
    const mk = (tag: string, expiresAt: Date, revokedAt: Date | null) => prisma.refreshToken.create({ data: { userId: u.id, tokenHash: `h-${tag}-${randCode(8)}`, expiresAt, revokedAt } });
    const live = await mk('live', new Date(now.getTime() + 10 * DAY), null);
    const recentRevoked = await mk('rec', new Date(now.getTime() + 10 * DAY), ago(now, 5));
    const recentExpired = await mk('exp5', ago(now, 5), null);
    const oldRevoked = await mk('oldrev', new Date(now.getTime() + 10 * DAY), ago(now, 40));
    const oldExpired = await mk('oldexp', ago(now, 40), null);
    await run(now);
    const left = new Set((await prisma.refreshToken.findMany({ where: { userId: u.id }, select: { id: true } })).map((r) => r.id));
    expect([live.id, recentRevoked.id, recentExpired.id].every((id) => left.has(id))).toBe(true);
    expect([oldRevoked.id, oldExpired.id].some((id) => left.has(id))).toBe(false);
  });

  it('cashback_clicks (180 ngày): click cũ KHÔNG có giao dịch bị xoá; click cũ còn giao dịch trỏ tới và click mới được giữ', async () => {
    const now = new Date();
    const u = await createRealUser(prisma);
    const merchant = await prisma.cashbackMerchant.create({ data: { slug: `it-${randCode(8)}`, name: 'IT', logoUrl: 'x', category: 'x', baseRate: 1, fullRate: 1, deeplinkTemplate: 'x' } });
    const mk = (tag: string, clickedAt: Date) => prisma.cashbackClick.create({ data: { userId: u.id, merchantId: merchant.id, utmTraceId: `t-${tag}-${randCode(8)}`, destinationUrl: 'https://tubutree.com/x', clickedAt } });
    const fresh = await mk('fresh', ago(now, 10));
    const oldFree = await mk('oldfree', ago(now, 400));
    const oldLinked = await mk('oldlinked', ago(now, 400));
    await prisma.cashbackTransaction.create({ data: { userId: u.id, clickId: oldLinked.id, merchantOrderId: `m-${randCode(8)}`, orderAmount: 1, commission: 1, userReward: 1, postbackPayload: {} } });
    await run(now);
    const left = new Set((await prisma.cashbackClick.findMany({ where: { userId: u.id }, select: { id: true } })).map((r) => r.id));
    expect(left.has(fresh.id)).toBe(true);
    expect(left.has(oldLinked.id)).toBe(true);
    expect(left.has(oldFree.id)).toBe(false);
  });
});
