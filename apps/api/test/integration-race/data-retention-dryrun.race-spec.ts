import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { DataRetentionService, type RetentionResult } from '../../src/modules/data-retention/data-retention.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { createRealUser, randCode, warmPool } from './helpers';

/** P-T-286: runAll({ dryRun }) trên Postgres thật: đếm đúng số dòng sẽ xoá, xoá 0 dòng, lượt chạy thật sau đó xoá đúng số đã đếm. */
describe('DataRetentionService: dryRun (real Postgres)', () => {
  const DAY = 86_400_000;
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let svc: DataRetentionService;
  const ago = (now: Date, days: number) => new Date(now.getTime() - days * DAY);
  const deleted = (r: RetentionResult) => {
    if (!('deleted' in r)) throw new Error(`bị bỏ qua: ${r.skipped}`);
    return r.deleted;
  };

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

  it('dryRun đếm đúng, 0 dòng bị xoá; lượt thật sau đó xoá đúng số đã đếm', async () => {
    const now = new Date();
    const u = await createRealUser(prisma);
    const mkLog = (sentAt: Date, tag: string) => prisma.notificationLog.create({ data: { userId: u.id, templateCode: `T-${tag}`, channel: 'INAPP', payload: {}, status: 'SENT', sentAt } });
    await mkLog(ago(now, 1), 'new');
    await mkLog(ago(now, 400), 'old1');
    await mkLog(ago(now, 500), 'old2');
    const mkTok = (tag: string, expiresAt: Date, revokedAt: Date | null) => prisma.refreshToken.create({ data: { userId: u.id, tokenHash: `h-${tag}-${randCode(8)}`, expiresAt, revokedAt } });
    await mkTok('live', new Date(now.getTime() + 10 * DAY), null);
    await mkTok('oldexp', ago(now, 40), null);

    const logCutoff = ago(now, 180);
    const globalOld = () => prisma.notificationLog.count({ where: { sentAt: { lt: logCutoff } } });
    const before = { logs: await prisma.notificationLog.count(), tokens: await prisma.refreshToken.count(), old: await globalOld() };

    const dry = await svc.runAll({ now, dryRun: true });
    expect(dry).toMatchObject({ dryRun: true });
    expect(deleted(dry).notification_logs).toBe(before.old);
    expect(deleted(dry).refresh_tokens).toBeGreaterThanOrEqual(1);
    expect(await prisma.notificationLog.count()).toBe(before.logs);
    expect(await prisma.refreshToken.count()).toBe(before.tokens);

    const real = await svc.runAll({ now, pauseMs: 0 });
    expect(deleted(real).notification_logs).toBe(deleted(dry).notification_logs);
    expect(deleted(real).refresh_tokens).toBe(deleted(dry).refresh_tokens);
    expect(await prisma.notificationLog.count()).toBe(before.logs - before.old);
  });
});
