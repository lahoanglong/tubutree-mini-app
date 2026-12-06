import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { moveAccountRows } from '../../src/modules/auth/account-merge-core';
import { RestockAlertsDispatcher } from '../../src/modules/restock-alerts/restock-alerts.dispatcher';
import type { RestockAlertsService } from '../../src/modules/restock-alerts/restock-alerts.service';
import type { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { createUser, deleteItData, randCode, warmPool } from './helpers';

/**
 * P-T1-465 (Postgres thật): gộp tài khoản chuyển cả đăng ký "Báo có hàng" (restock_alerts). Trước đây bảng này ở lại tài khoản nguồn đã gộp,
 * cron báo hàng gửi tin vào id đã gộp và khách không nhận. Khoá duy nhất MỘT PHẦN (userId, variationId) WHERE notifiedAt IS NULL:
 * dòng chờ trùng biến thể với dòng chờ của đích không được làm vỡ giao dịch gộp, và không được để lại bản trùng ở nguồn.
 */
describe('Gộp tài khoản: restock_alerts (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  const userIds: string[] = [];
  const productIds: string[] = [];

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
  });

  afterAll(async () => {
    await deleteItData(prisma, { userIds, productIds });
    await moduleRef?.close();
  });

  const user = async () => {
    const u = await createUser(prisma);
    userIds.push(u.id);
    return u;
  };

  async function variations(n: number) {
    const tag = randCode(6);
    const p = await prisma.product.create({
      data: {
        brand: 'IT',
        slug: `itmr-${tag.toLowerCase()}`,
        name: `Gộp báo hàng ${tag}`,
        description: 'IT',
        basePrice: 100_000,
        variations: { create: Array.from({ length: n }, (_, i) => ({ sku: `ITMR-${tag}-${i}`, name: `Loại ${i}`, attributes: {}, retailPrice: 100_000, stock: 0 })) },
      },
      include: { variations: { orderBy: { sku: 'asc' } } },
    });
    productIds.push(p.id);
    return p.variations.map((v) => v.id);
  }

  const alert = (userId: string, variationId: string, notifiedAt: Date | null = null) => prisma.restockAlert.create({ data: { userId, variationId, notifiedAt } });

  /** Gộp nguồn g vào đích t đúng như lõi gộp: trong một giao dịch, khoá cả hai dòng users trước khi chuyển. */
  const merge = (gid: string, tid: string) =>
    prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" IN (${gid}, ${tid}) ORDER BY "id" FOR UPDATE`;
      await moveAccountRows(tx, gid, tid);
    });

  const rows = (userId: string) => prisma.restockAlert.findMany({ where: { userId }, orderBy: [{ variationId: 'asc' }, { createdAt: 'asc' }] });

  it('nguồn và đích cùng chờ một biến thể: đích còn đúng 1 dòng chờ, nguồn không còn dòng nào (không vỡ khoá duy nhất một phần)', async () => {
    const [v] = await variations(1);
    const g = await user();
    const t = await user();
    const keep = await alert(t.id, v!);
    await alert(g.id, v!);
    await merge(g.id, t.id);
    const mine = await rows(t.id);
    expect(mine.map((r) => [r.variationId, r.notifiedAt])).toEqual([[v, null]]);
    expect(mine[0]!.id).toBe(keep.id);
    expect(await rows(g.id)).toEqual([]);
  });

  it('đăng ký của nguồn cho biến thể đích chưa chờ: chuyển sang đích, giữ nguyên id', async () => {
    const [v1, v2] = await variations(2);
    const g = await user();
    const t = await user();
    await alert(t.id, v1!);
    const moved = await alert(g.id, v2!);
    await merge(g.id, t.id);
    const mine = await rows(t.id);
    expect(mine.map((r) => r.variationId).sort()).toEqual([v1, v2].sort());
    expect(mine.find((r) => r.variationId === v2)!.id).toBe(moved.id);
    expect(await rows(g.id)).toEqual([]);
  });

  it('dòng đã báo (notifiedAt có giá trị) của nguồn chuyển hết dù đích đang chờ cùng biến thể; dòng chờ của đích giữ nguyên', async () => {
    const [v] = await variations(1);
    const g = await user();
    const t = await user();
    const pending = await alert(t.id, v!);
    const sent = await alert(g.id, v!, new Date('2026-12-01T00:00:00Z'));
    await merge(g.id, t.id);
    const mine = await rows(t.id);
    expect(mine.map((r) => r.id).sort()).toEqual([pending.id, sent.id].sort());
    expect(mine.filter((r) => r.notifiedAt === null)).toHaveLength(1);
    expect(await rows(g.id)).toEqual([]);
  });

  it('nguồn đang chờ, đích đã báo xong biến thể đó: dòng chờ chuyển sang đích (đích không có dòng chờ để vướng)', async () => {
    const [v] = await variations(1);
    const g = await user();
    const t = await user();
    await alert(t.id, v!, new Date('2026-12-01T00:00:00Z'));
    const waiting = await alert(g.id, v!);
    await merge(g.id, t.id);
    const mine = await rows(t.id);
    expect(mine).toHaveLength(2);
    expect(mine.find((r) => r.id === waiting.id)!.notifiedAt).toBeNull();
    expect(await rows(g.id)).toEqual([]);
  });

  it('gộp lặp lại cùng cặp: không lỗi, không nhân đôi dòng', async () => {
    const [v] = await variations(1);
    const g = await user();
    const t = await user();
    await alert(g.id, v!);
    await merge(g.id, t.id);
    await merge(g.id, t.id);
    expect(await rows(t.id)).toHaveLength(1);
    expect(await rows(g.id)).toEqual([]);
  });

  it('dòng ĐÃ BÁO mang roundId của nguồn: sau gộp roundId về NULL, cron cứu dòng (recoverStale) KHÔNG báo lại khách (tin nằm ở nhật ký của nguồn)', async () => {
    const [v] = await variations(1);
    await prisma.variation.update({ where: { id: v! }, data: { stock: 5 } });
    const g = await user();
    const t = await user();
    const claimedAt = new Date(Date.now() - 60 * 60_000); // nhận cách đây 1 giờ: quá RESTOCK_STALE_CLAIM_MS (10 phút), còn trong cửa sổ cứu
    const sent = await prisma.restockAlert.create({ data: { userId: g.id, variationId: v!, notifiedAt: claimedAt, roundId: `it-round-${randCode(6)}` } });
    // Khách đã nhận tin này ở tài khoản NGUỒN (khoá chống trùng restock:<id> nằm ở nhật ký của nguồn).
    await prisma.notificationLog.create({
      data: { userId: g.id, templateCode: 'RESTOCK_AVAILABLE', channel: 'INAPP', payload: { body: 'Hàng đã về', data: {}, dedupeKey: `restock:${sent.id}` }, status: 'SENT' },
    });
    await merge(g.id, t.id);
    const moved = await prisma.restockAlert.findUniqueOrThrow({ where: { id: sent.id } });
    expect(moved.userId).toBe(t.id);
    expect(moved.notifiedAt).not.toBeNull(); // vẫn là dòng đã báo
    expect(moved.roundId).toBeNull();

    const notifySafe = jest.fn().mockResolvedValue(true);
    const dispatcher = new RestockAlertsDispatcher(prisma, {} as RestockAlertsService, { notifySafe, notify: notifySafe } as unknown as NotificationsService);
    await dispatcher.dispatchRun(new Date(), 50);
    const toTarget = notifySafe.mock.calls.filter((c) => c[0] === t.id);
    expect(toTarget).toEqual([]); // không gửi lại tin cho đích
  });

  it('dòng đã nhận mà cron chết TRƯỚC khi gửi (nguồn KHÔNG có log restock:<id>): gộp giữ roundId, recoverStale gửi nốt đúng 1 tin cho đích', async () => {
    const [v] = await variations(1);
    await prisma.variation.update({ where: { id: v! }, data: { stock: 5 } });
    const g = await user();
    const t = await user();
    const claimedAt = new Date(Date.now() - 60 * 60_000);
    const roundId = `it-round-${randCode(6)}`;
    const claimed = await prisma.restockAlert.create({ data: { userId: g.id, variationId: v!, notifiedAt: claimedAt, roundId } });
    await merge(g.id, t.id);
    const moved = await prisma.restockAlert.findUniqueOrThrow({ where: { id: claimed.id } });
    expect(moved.userId).toBe(t.id);
    expect(moved.roundId).toBe(roundId); // chưa có tin nào: giữ roundId để cứu

    const notifySafe = jest.fn().mockResolvedValue(true);
    const dispatcher = new RestockAlertsDispatcher(prisma, {} as RestockAlertsService, { notifySafe, notify: notifySafe } as unknown as NotificationsService);
    await dispatcher.dispatchRun(new Date(), 50);
    const toTarget = notifySafe.mock.calls.filter((c) => c[0] === t.id);
    expect(toTarget).toHaveLength(1);
    expect(toTarget[0]![1]).toBe('RESTOCK_AVAILABLE');
    expect(toTarget[0]![3]).toEqual({ dedupeKey: `restock:${claimed.id}` });
  });
});

