import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { DATA_EXPORT_ENABLED_KEY, DataExportService } from '../../src/modules/data-export/data-export.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { createUser, deleteItData, pinConfig, summarize, warmPool } from './helpers';

/**
 * TB-91: GET /me/data-export, một lần mỗi 24 giờ mỗi khách. Hạn mức giữ bằng dòng user_admin_events (DATA_EXPORT) kiểm dưới
 * pg_advisory_xact_lock trong cùng giao dịch: hai lời gọi song song của cùng một khách phải ra đúng một 200 và một 429,
 * và chỉ có MỘT dòng DATA_EXPORT.
 */
describe('Xuất dữ liệu cá nhân, hạn mức 24 giờ (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let svc: DataExportService;
  let restoreFlag: () => Promise<void>;
  const userIds: string[] = [];

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [DataExportService, SystemConfigService],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    // Pin the flag BEFORE the service first reads it: SystemConfigService caches a key for 60 s.
    restoreFlag = await pinConfig(prisma, DATA_EXPORT_ENABLED_KEY, true);
    svc = moduleRef.get(DataExportService);
  });

  afterAll(async () => {
    await prisma.userAdminEvent.deleteMany({ where: { userId: { in: userIds } } });
    await deleteItData(prisma, { userIds });
    await restoreFlag?.();
    await moduleRef?.close();
  });

  const newUser = async () => {
    const u = await createUser(prisma, {});
    userIds.push(u.id);
    return u;
  };
  const markers = (userId: string) => prisma.userAdminEvent.count({ where: { userId, kind: 'DATA_EXPORT' } });

  it('hai lời gọi song song của cùng một khách: đúng một 200, một 429, đúng một dòng DATA_EXPORT', async () => {
    const a = await newUser();
    const results = await Promise.allSettled([svc.export(a.id), svc.export(a.id)]);
    const { fulfilled, rejected, errors } = summarize(results);
    expect({ ok: fulfilled.length, refused: rejected.length, errors }).toMatchObject({ ok: 1, refused: 1 });
    expect((rejected[0]?.reason as { status?: number }).status).toBe(429);
    expect(await markers(a.id)).toBe(1);
    expect(fulfilled[0]?.value.user.id).toBe(a.id);
  });

  it('nhiều lời gọi cùng lúc (8): vẫn chỉ một lần thành công và một dòng DATA_EXPORT', async () => {
    const a = await newUser();
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => svc.export(a.id)));
    const { fulfilled, rejected, errors } = summarize(results);
    expect({ ok: fulfilled.length, refused: rejected.length, errors }).toMatchObject({ ok: 1, refused: 7 });
    for (const r of rejected) expect((r.reason as { status?: number }).status).toBe(429);
    expect(await markers(a.id)).toBe(1);
  });

  it('hai khách khác nhau cùng lúc: mỗi người một lần 200, dữ liệu không lẫn', async () => {
    const [a, b] = [await newUser(), await newUser()];
    const results = await Promise.allSettled([svc.export(a.id), svc.export(b.id)]);
    const { fulfilled, rejected, errors } = summarize(results);
    expect({ ok: fulfilled.length, refused: rejected.length, errors }).toMatchObject({ ok: 2, refused: 0 });
    expect(fulfilled.map((f) => f.value.user.id).sort()).toEqual([a.id, b.id].sort());
    expect(await markers(a.id)).toBe(1);
    expect(await markers(b.id)).toBe(1);
  });

  it('mốc nằm ở DB nên bền: một service mới (như sau khi deploy) vẫn từ chối lượt thứ hai; sau 24 giờ thì cho xuất lại', async () => {
    const a = await newUser();
    await svc.export(a.id);
    const fresh = new DataExportService(prisma, new SystemConfigService(prisma));
    await expect(fresh.export(a.id)).rejects.toMatchObject({ status: 429 });
    const marker = await prisma.userAdminEvent.findFirstOrThrow({ where: { userId: a.id, kind: 'DATA_EXPORT' } });
    await prisma.userAdminEvent.update({ where: { id: marker.id }, data: { createdAt: new Date(Date.now() - 25 * 3_600_000) } });
    await expect(fresh.export(a.id)).resolves.toMatchObject({ user: { id: a.id } });
    expect(await markers(a.id)).toBe(2);
  });

  it('khách không tồn tại: 404 và không ghi mốc', async () => {
    await expect(svc.export('no-such-user')).rejects.toMatchObject({ status: 404 });
    expect(await markers('no-such-user')).toBe(0);
  });

  it('lịch sử điểm: dòng ORDER_REVERSED delta 0 bị bỏ như trong app, dòng ORDER_REVERSED có số điểm và dòng thường vẫn còn', async () => {
    const u = await newUser();
    await prisma.pointsTransaction.createMany({
      data: [
        { userId: u.id, delta: 0, reason: 'ORDER_REVERSED:TUBU-X' },
        { userId: u.id, delta: -30, reason: 'ORDER_REVERSED:TUBU-Y' },
        { userId: u.id, delta: 10, reason: 'ORDER_COMPLETED:TUBU-Z' },
        { userId: u.id, delta: 0, reason: 'ADMIN_NOTE' },
      ],
    });
    const out = await svc.export(u.id);
    const rows = out.pointsTransactions.map((r) => `${r.delta}|${r.reason}`).sort();
    expect(rows).toEqual(['-30|ORDER_REVERSED:TUBU-Y', '0|ADMIN_NOTE', '10|ORDER_COMPLETED:TUBU-Z'].sort());
  });
});
