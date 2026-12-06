import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { lockMergeRows, moveAccountRows } from '../../src/modules/auth/account-merge-core';
import { RestockAlertsService } from '../../src/modules/restock-alerts/restock-alerts.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { AccountMergeService } from '../../src/modules/admin/account-merge/account-merge.service';
import { GroupBuyService } from '../../src/modules/groupbuy/groupbuy.service';
import { RestockAlertsDispatcher } from '../../src/modules/restock-alerts/restock-alerts.dispatcher';
import type { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { createUser, deleteItData, pinConfig, randCode, sleep, warmPool } from './helpers';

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
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule], providers: [SystemConfigService] }).compile();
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

  /** Gộp nguồn g vào đích t đúng như auth.service: một giao dịch, lockMergeRows (khoá chung, khoá restock-sub, khoá dòng) rồi moveAccountRows. */
  const merge = (gid: string, tid: string) =>
    prisma.$transaction(
      async (tx) => {
        await lockMergeRows(tx, gid, tid);
        await moveAccountRows(tx, gid, tid);
      },
      { timeout: 30_000 },
    );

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
    await dispatcher.dispatchRun(new Date(), 10_000); // limit lớn: dòng rác của spec khác trong DB dùng chung không chiếm hết ngân sách (lọc theo id đích ở dưới)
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
    await dispatcher.dispatchRun(new Date(), 10_000); // limit lớn: dòng rác của spec khác trong DB dùng chung không chiếm hết ngân sách (lọc theo id đích ở dưới)
    const toTarget = notifySafe.mock.calls.filter((c) => c[0] === t.id);
    expect(toTarget).toHaveLength(1);
    expect(toTarget[0]![1]).toBe('RESTOCK_AVAILABLE');
    expect(toTarget[0]![3]).toEqual({ dedupeKey: `restock:${claimed.id}` });
  });

  describe('khoá restock-sub lấy TRƯỚC khoá dòng users (không 40P01 với đăng ký song song)', () => {
    it('đăng ký đang giữ khoá restock-sub:<đích> rồi mới INSERT (đúng thứ tự của subscribe) trong lúc gộp chạy: cả hai xong, không 40P01, đích đúng 1 dòng chờ', async () => {
      const [v1, v2] = await variations(2);
      const g = await user();
      const t = await user();
      await alert(g.id, v2!); // dòng chờ của nguồn sẽ chuyển sang đích
      let locked!: () => void;
      const gotLock = new Promise<void>((r) => (locked = r));
      // Mô phỏng RestockAlertsService.subscribe: khoá advisory theo khách TRƯỚC, INSERT sau (INSERT cần FOR KEY SHARE trên users đích).
      const subscribing = prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`restock-sub:${t.id}`}))`;
          locked();
          await sleep(600); // đủ lâu để gộp chạy tới chỗ chờ khoá (bản cũ: gộp đã giữ users FOR UPDATE và chờ khoá này)
          await tx.restockAlert.create({ data: { userId: t.id, variationId: v1! } });
        },
        { timeout: 30_000 },
      );
      await gotLock;
      const merging = merge(g.id, t.id);
      const [a, b] = await Promise.allSettled([subscribing, merging]);
      expect(a.status === 'rejected' ? String((a as PromiseRejectedResult).reason) : 'ok').toBe('ok');
      expect(b.status === 'rejected' ? String((b as PromiseRejectedResult).reason) : 'ok').toBe('ok');
      const mine = await rows(t.id);
      expect(mine.map((r) => r.variationId).sort()).toEqual([v1, v2].sort());
      expect(mine.every((r) => r.notifiedAt === null)).toBe(true);
      expect(await rows(g.id)).toEqual([]);
    });

    it('RestockAlertsService.subscribe THẬT song song với gộp thật (nhiều vòng, đích và nguồn): không lỗi, đích không có hai dòng chờ cùng biến thể', async () => {
      const restore = await pinConfig(prisma, 'catalog.restock_alert_enabled', true);
      try {
        const restock = new RestockAlertsService(prisma, moduleRef.get(SystemConfigService));
        for (let i = 0; i < 12; i++) {
          const [v] = await variations(1);
          const g = await user();
          const t = await user();
          await alert(g.id, v!);
          const subscribeOn = i % 2 === 0 ? t.id : g.id;
          const results = await Promise.allSettled([restock.subscribe(subscribeOn, v!), merge(g.id, t.id)]);
          const failed = results.filter((r) => r.status === 'rejected').map((r) => String((r as PromiseRejectedResult).reason));
          expect(failed).toEqual([]);
          const pendingT = await prisma.restockAlert.count({ where: { userId: t.id, variationId: v!, notifiedAt: null } });
          expect(pendingT).toBeLessThanOrEqual(1);
          const pendingG = await prisma.restockAlert.count({ where: { userId: g.id, variationId: v!, notifiedAt: null } });
          expect(pendingT + pendingG).toBeGreaterThanOrEqual(1); // đăng ký không biến mất
        }
      } finally {
        await restore();
      }
    });
  });

  describe('dispatcher bỏ qua đăng ký của tài khoản ĐÃ GỘP (P-T4-480)', () => {
    // Ca trước trong cùng tệp để lại dòng đã nhận mà chưa gửi (mock không ghi log): recoverStale của lượt này sẽ nhặt chúng và ăn hết ngân sách 1 suất.
    beforeEach(async () => {
      await prisma.restockAlert.deleteMany({ where: { userId: { in: userIds }, notifiedAt: { not: null } } });
    });

    const makeDispatcher = () => {
      const notifySafe = jest.fn().mockResolvedValue(true);
      const dispatcher = new RestockAlertsDispatcher(prisma, {} as RestockAlertsService, { notifySafe, notify: notifySafe } as unknown as NotificationsService);
      return { dispatcher, notifySafe };
    };

    it('dòng chờ của tài khoản đã gộp KHÔNG chiếm suất duy nhất của đợt: khách bình thường (đăng ký sau) vẫn được báo, id đã gộp không nhận tin', async () => {
      const [v] = await variations(1);
      const retired = await user();
      const target = await user();
      const normal = await user();
      await prisma.user.update({ where: { id: retired.id }, data: { mergedIntoId: target.id } });
      await alert(retired.id, v!); // đăng ký sớm hơn
      await sleep(15);
      await alert(normal.id, v!);
      await prisma.variation.update({ where: { id: v! }, data: { stock: 5 } });
      const { dispatcher, notifySafe } = makeDispatcher();
      await dispatcher.dispatchRun(new Date(), 1); // chỉ một suất
      expect(notifySafe.mock.calls.filter((c) => c[0] === retired.id)).toEqual([]);
      expect(notifySafe.mock.calls.filter((c) => c[0] === normal.id)).toHaveLength(1);
      // dòng của id đã gộp nguyên trạng (chưa nhận), để dọn dữ liệu cũ sau
      const left = await prisma.restockAlert.findFirstOrThrow({ where: { userId: retired.id, variationId: v! } });
      expect(left.notifiedAt).toBeNull();
    });

    it('dòng đã nhận mà chưa gửi của tài khoản đã gộp: recoverStale KHÔNG gửi lại cho id đã gộp', async () => {
      const [v] = await variations(1);
      const retired = await user();
      const target = await user();
      await prisma.user.update({ where: { id: retired.id }, data: { mergedIntoId: target.id } });
      await prisma.variation.update({ where: { id: v! }, data: { stock: 5 } });
      await prisma.restockAlert.create({ data: { userId: retired.id, variationId: v!, notifiedAt: new Date(Date.now() - 60 * 60_000), roundId: `it-round-${randCode(6)}` } });
      const { dispatcher, notifySafe } = makeDispatcher();
      await dispatcher.dispatchRun(new Date(), 10_000);
      expect(notifySafe.mock.calls.filter((c) => c[0] === retired.id)).toEqual([]);
    });

    it('biến thể chỉ có đăng ký của id đã gộp không chiếm chỗ trong lượt chọn biến thể (trần 200): khách thường ở biến thể sau vẫn được báo', async () => {
      const retired = await user();
      const target = await user();
      await prisma.user.update({ where: { id: retired.id }, data: { mergedIntoId: target.id } });
      const many = await variations(205); // nhiều hơn VARIATIONS_PER_TICK (200)
      await prisma.variation.updateMany({ where: { id: { in: many } }, data: { stock: 5 } });
      await prisma.restockAlert.createMany({ data: many.map((variationId) => ({ userId: retired.id, variationId })) }); // đăng ký sớm hơn
      await sleep(20);
      const [v] = await variations(1);
      await prisma.variation.update({ where: { id: v! }, data: { stock: 5 } });
      const normal = await user();
      await alert(normal.id, v!);
      const { dispatcher, notifySafe } = makeDispatcher();
      await dispatcher.dispatchRun(new Date(), 10_000);
      expect(notifySafe.mock.calls.filter((c) => c[0] === normal.id)).toHaveLength(1);
      expect(notifySafe.mock.calls.filter((c) => c[0] === retired.id)).toEqual([]);
    });

    it('tài khoản KHÔNG gộp vẫn được báo như thường (không lọc nhầm)', async () => {
      const [v] = await variations(1);
      const u = await user();
      await alert(u.id, v!);
      await prisma.variation.update({ where: { id: v! }, data: { stock: 5 } });
      const { dispatcher, notifySafe } = makeDispatcher();
      await dispatcher.dispatchRun(new Date(), 10_000);
      expect(notifySafe.mock.calls.filter((c) => c[0] === u.id)).toHaveLength(1);
    });
  });

  describe('mua chung: thành viên và người mở nhóm đi theo tài khoản gộp (P-T4-481)', () => {
    const group = async (initiatorId: string, over: { status?: 'OPEN' | 'SUCCESS'; currentSize?: number } = {}) => {
      await variations(1);
      const productId = productIds[productIds.length - 1]!;
      return prisma.groupBuy.create({
        data: { productId, initiatorId, targetSize: 5, currentSize: over.currentSize ?? 0, unitPrice: 80_000, basePrice: 100_000, status: over.status ?? 'OPEN', expiresAt: new Date(Date.now() + 3 * 3_600_000) },
      });
    };
    const member = (groupBuyId: string, userId: string) => prisma.groupBuyMember.create({ data: { groupBuyId, userId } });
    const membersOf = (groupBuyId: string) => prisma.groupBuyMember.findMany({ where: { groupBuyId }, select: { userId: true } });

    it('nhóm chỉ nguồn vào: thành viên chuyển sang đích; nhóm đích đã vào giữ nguyên; nguồn không còn dòng; currentSize không đổi', async () => {
      const g = await user();
      const t = await user();
      const other = await user();
      const g1 = await group(other.id, { currentSize: 2 });
      const g2 = await group(other.id, { currentSize: 1 });
      await member(g1.id, g.id);
      await member(g2.id, t.id);
      await merge(g.id, t.id);
      expect((await membersOf(g1.id)).map((m) => m.userId)).toEqual([t.id]);
      expect((await membersOf(g2.id)).map((m) => m.userId)).toEqual([t.id]);
      expect(await prisma.groupBuyMember.count({ where: { userId: g.id } })).toBe(0);
      expect((await prisma.groupBuy.findUniqueOrThrow({ where: { id: g1.id } })).currentSize).toBe(2);
    });

    it('cả nguồn và đích cùng vào một nhóm MỞ: giữ dòng đích, bỏ dòng nguồn (không vỡ khoá duy nhất), currentSize giảm 1 cho khớp số thành viên', async () => {
      const g = await user();
      const t = await user();
      const other = await user();
      const open = await group(other.id, { currentSize: 3 });
      await member(open.id, g.id);
      await member(open.id, t.id);
      await merge(g.id, t.id);
      expect((await membersOf(open.id)).map((m) => m.userId)).toEqual([t.id]);
      expect((await prisma.groupBuy.findUniqueOrThrow({ where: { id: open.id } })).currentSize).toBe(2);
    });

    it('nhóm đã SUCCESS đã cấp mã: dòng thành viên của nguồn ĐỂ YÊN; mã thật của nguồn không đổi; không có dòng cho đích nên reconcile không cấp mã thứ hai', async () => {
      const g = await user();
      const t = await user();
      const other = await user();
      const done = await group(other.id, { status: 'SUCCESS', currentSize: 5 });
      await member(done.id, g.id);
      const code = `GBUY-${done.id.slice(-8)}-${g.id.slice(-8)}`.toUpperCase();
      await prisma.coupon.create({
        data: { code, type: 'PERCENT', value: 20, minOrder: 0, startAt: new Date(), endAt: new Date(Date.now() + 864e5), perUserLimit: 1, scope: 'USER_GROUP', scopeMeta: { userId: g.id, groupBuyId: done.id } as object },
      });
      await merge(g.id, t.id);
      expect((await membersOf(done.id)).map((m) => m.userId)).toEqual([g.id]);
      expect((await prisma.groupBuy.findUniqueOrThrow({ where: { id: done.id } })).currentSize).toBe(5);
      // coupon USER_GROUP đi theo lõi gộp (moveVouchers): mã thật thuộc đích, tồn tại đúng 1 bản
      expect(await prisma.coupon.count({ where: { code } })).toBe(1);
      // không có dòng thành viên nào mang id đích => cron reconcile (cấp mã theo m.userId) không tạo mã GBUY-...-<đích>
      const targetCode = `GBUY-${done.id.slice(-8)}-${t.id.slice(-8)}`.toUpperCase();
      expect(await prisma.groupBuyMember.count({ where: { groupBuyId: done.id, userId: t.id } })).toBe(0);
      expect(await prisma.coupon.count({ where: { code: targetCode } })).toBe(0);
    });

    it('nhóm SUCCESS cả nguồn lẫn đích cùng vào: cả hai dòng để yên (mỗi dòng đã có mã riêng), currentSize giữ nguyên', async () => {
      const g = await user();
      const t = await user();
      const other = await user();
      const done = await group(other.id, { status: 'SUCCESS', currentSize: 5 });
      await member(done.id, g.id);
      await member(done.id, t.id);
      await merge(g.id, t.id);
      expect((await membersOf(done.id)).map((m) => m.userId).sort()).toEqual([g.id, t.id].sort());
      expect((await prisma.groupBuy.findUniqueOrThrow({ where: { id: done.id } })).currentSize).toBe(5);
    });

    it('nhóm SUCCESS đã cấp mã, đi qua lõi gộp + moveVouchers thật: scopeMeta.userId = đích, reconcile không tạo mã GBUY-...-đích', async () => {
      const g = await user();
      const t = await user();
      const other = await user();
      const done = await group(other.id, { status: 'SUCCESS', currentSize: 5 });
      await member(done.id, g.id);
      const code = `GBUY-${done.id.slice(-8)}-${g.id.slice(-8)}`.toUpperCase();
      await prisma.coupon.create({
        data: { code, type: 'PERCENT', value: 20, minOrder: 0, startAt: new Date(), endAt: new Date(Date.now() + 864e5), perUserLimit: 1, scope: 'USER_GROUP', scopeMeta: { userId: g.id, groupBuyId: done.id } as object },
      });
      await prisma.$transaction(
        async (tx) => {
          await lockMergeRows(tx, g.id, t.id);
          await moveAccountRows(tx, g.id, t.id);
          // moveVouchers thật (private, chỉ dùng tx + config.get cửa sổ trả hàng), không chép lại câu SQL.
          const svc = Object.create(AccountMergeService.prototype) as { config: unknown; moveVouchers(tx: unknown, s: string, d: string, keepWelcome: boolean): Promise<void> };
          svc.config = { get: async (_k: string, d?: unknown) => d ?? 7 };
          await svc.moveVouchers(tx, g.id, t.id, false);
        },
        { timeout: 30_000 },
      );
      const moved = await prisma.coupon.findUniqueOrThrow({ where: { code } });
      expect((moved.scopeMeta as { userId: string }).userId).toBe(t.id);
      const svc = new GroupBuyService(prisma, {} as SystemConfigService);
      await svc.reconcileSuccessfulGroups();
      const targetCode = `GBUY-${done.id.slice(-8)}-${t.id.slice(-8)}`.toUpperCase();
      expect(await prisma.coupon.count({ where: { code: targetCode } })).toBe(0);
      expect(await prisma.coupon.count({ where: { code: { startsWith: `GBUY-${done.id.slice(-8)}-`.toUpperCase() } } })).toBe(1);
    });

    it('người mở nhóm đã SUCCESS là nguồn: initiatorId giữ nguyên (chỉ nhóm MỞ mới chuyển)', async () => {
      const g = await user();
      const t = await user();
      const done = await group(g.id, { status: 'SUCCESS', currentSize: 5 });
      const open = await group(g.id, { currentSize: 1 });
      await merge(g.id, t.id);
      expect((await prisma.groupBuy.findUniqueOrThrow({ where: { id: done.id } })).initiatorId).toBe(g.id);
      expect((await prisma.groupBuy.findUniqueOrThrow({ where: { id: open.id } })).initiatorId).toBe(t.id);
    });

    it('khoá nhóm OPEN không chặn khách vào nhóm: INSERT group_buy_members (KEY SHARE) xong ngay khi gộp đang giữ khoá, không deadlock', async () => {
      const g = await user();
      const t = await user();
      const joiner = await user();
      const other = await user();
      const open = await group(other.id, { currentSize: 2 });
      await member(open.id, g.id);
      let joined = false;
      let joinDone: Promise<unknown> | undefined;
      await prisma.$transaction(
        async (tx) => {
          await lockMergeRows(tx, g.id, t.id);
          await moveAccountRows(tx, g.id, t.id);
          joinDone = member(open.id, joiner.id).then(() => {
            joined = true;
          });
          await sleep(400);
          expect(joined).toBe(true);
        },
        { timeout: 30_000 },
      );
      await joinDone;
      expect((await membersOf(open.id)).map((m) => m.userId).sort()).toEqual([joiner.id, t.id].sort());
    });

    it('khoá nhóm OPEN: nhóm lật SUCCESS giữa lúc gộp phải ĐỢI giao dịch gộp (không lật được khi gộp đang giữ khoá hàng nhóm)', async () => {
      const g = await user();
      const t = await user();
      const other = await user();
      const open = await group(other.id, { currentSize: 2 });
      await member(open.id, g.id);
      let flipped = false;
      let flipDone: Promise<unknown> | undefined;
      await prisma.$transaction(
        async (tx) => {
          await lockMergeRows(tx, g.id, t.id);
          await moveAccountRows(tx, g.id, t.id);
          flipDone = prisma.$executeRaw`UPDATE "group_buys" SET "status" = 'SUCCESS' WHERE "id" = ${open.id}`.then(() => {
            flipped = true;
          });
          await sleep(400);
          expect(flipped).toBe(false);
        },
        { timeout: 30_000 },
      );
      await flipDone;
      expect(flipped).toBe(true);
      expect((await membersOf(open.id)).map((m) => m.userId)).toEqual([t.id]);
    });

    it('người mở nhóm là nguồn: initiatorId chuyển sang đích (cờ isOwner và hạn mức nhóm mở theo tài khoản đích)', async () => {
      const g = await user();
      const t = await user();
      const mine = await group(g.id, { currentSize: 1 });
      await member(mine.id, g.id);
      await merge(g.id, t.id);
      expect((await prisma.groupBuy.findUniqueOrThrow({ where: { id: mine.id } })).initiatorId).toBe(t.id);
      expect((await membersOf(mine.id)).map((m) => m.userId)).toEqual([t.id]);
    });
  });

  describe('sổ nhắc mua lại đi theo tài khoản gộp (P-T4-484)', () => {
    const orderIdFor = () => `it-refill-${randCode(8)}`;

    it('dòng nhắc của nguồn chuyển sang đích (giữ nguyên id và kết quả), nguồn không còn dòng; dòng của đích không đổi', async () => {
      const g = await user();
      const t = await user();
      const mine = await prisma.refillReminder.create({ data: { orderId: orderIdFor(), userId: g.id, outcome: 'SENT' } });
      const kept = await prisma.refillReminder.create({ data: { orderId: orderIdFor(), userId: t.id, outcome: 'OPTED_OUT' } });
      await merge(g.id, t.id);
      const after = await prisma.refillReminder.findMany({ where: { id: { in: [mine.id, kept.id] } }, orderBy: { id: 'asc' } });
      expect(after.every((r) => r.userId === t.id)).toBe(true);
      expect(after.find((r) => r.id === mine.id)!.outcome).toBe('SENT');
      expect(await prisma.refillReminder.count({ where: { userId: g.id } })).toBe(0);
    });

    it('luật mỗi khách một nhắc trong cửa sổ: sau gộp dòng SENT gần đây của nguồn đếm cho đích', async () => {
      const g = await user();
      const t = await user();
      await prisma.refillReminder.create({ data: { orderId: orderIdFor(), userId: g.id, outcome: 'SENT' } });
      await merge(g.id, t.id);
      const since = new Date(Date.now() - 3_600_000);
      expect(await prisma.refillReminder.count({ where: { userId: t.id, outcome: 'SENT', createdAt: { gte: since } } })).toBe(1);
    });
  });
});

