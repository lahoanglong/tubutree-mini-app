import { PrismaService } from '../../src/prisma/prisma.service';
import { MssOrderMirrorRecorder, mirrorSequenceBase } from '../../src/modules/integrations/mss/mss-order-mirror.recorder';
import { MssOrderMirrorReconciler } from '../../src/modules/integrations/mss/mss-order-mirror.reconcile';
import { MssOrderMirrorSender } from '../../src/modules/integrations/mss/mss-order-mirror.sender';
import type { MssClient } from '../../src/modules/integrations/mss/mss.client';
import type { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { createOrder, createUser, randCode, sleep, uniquePhone, warmPool } from './helpers';

/**
 * Bản sao đơn sang MSS (TB-48) trên Postgres THẬT: câu INSERT ... ON CONFLICT DO UPDATE của bộ ghi và câu UPDATE ... FOR UPDATE SKIP LOCKED
 * ... RETURNING của bộ gửi chỉ chứng minh được ở đây (spec đơn vị mock Prisma). Ba điều cần giữ:
 * 1) hai touch song song cùng đơn ra đúng một dòng và `sequence` tăng đủ;
 * 2) touch khi dòng đang SENDING không làm mất lần đổi (dòng quay lại PENDING sau khi gửi xong);
 * 3) hai bộ gửi chạy song song không gửi trùng một đơn.
 */
describe('Phản chiếu đơn sang MSS: touch và bộ gửi song song (real Postgres)', () => {
  let prisma: PrismaService;
  let recorder: MssOrderMirrorRecorder;
  const userIds: string[] = [];
  const config = { get: jest.fn().mockResolvedValue(true) } as unknown as SystemConfigService;
  const envBackup = { ...process.env };

  const row = (orderId: string) => prisma.mssOrderMirrorOutbox.findMany({ where: { orderId } });

  async function mirroredOrder() {
    const user = await createUser(prisma, { phone: uniquePhone() });
    userIds.push(user.id);
    const order = await createOrder(prisma, { userId: user.id, source: 'miniapp', platform: 'miniapp' });
    await prisma.orderItem.create({
      data: { orderId: order.id, variationId: `it-var-${randCode(6)}`, productName: 'Rau IT', variationName: '1kg', unitPrice: 100_000, quantity: 1, total: 100_000 },
    });
    return order;
  }

  function senderWith(request: jest.Mock) {
    const client = { isConfigured: () => true, request } as unknown as MssClient;
    const sender = new MssOrderMirrorSender(prisma, client, config);
    const logger = (sender as unknown as { logger: { warn: () => void; error: () => void } }).logger;
    jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
    jest.spyOn(logger, 'error').mockImplementation(() => undefined);
    return sender;
  }

  // Bộ gửi và bộ đối soát quét CẢ bảng, trần 100 dòng/đơn mỗi lượt: trong lô race chạy nối tiếp trên một DB, dòng hàng chờ và đơn do spec khác để lại
  // (CI 07/12, lô 2/3) chiếm lượt quét nên đơn của spec này không được chạm. Trước mọi ca, gắn cho đơn của spec khác một dòng SKIPPED "đã đồng bộ tới năm 2999":
  // bộ gửi không nhận SKIPPED, bộ đối soát không thấy là thiếu hay đã đổi. KHÔNG sửa bảng orders (spec khác trong lô còn đọc, ví dụ cron Pancake chọn theo createdAt).
  beforeEach(async () => {
    await prisma.$executeRaw`
      INSERT INTO "mss_order_mirror_outbox" ("id", "orderId", "orderCode", "sequence", "status", "attempts", "nextAttemptAt", "sentSequence", "syncedOrderUpdatedAt", "createdAt", "updatedAt")
      SELECT 'it-iso-' || o."id", o."id", o."code", 1, 'SKIPPED', 0, now(), 0, '2999-01-01'::timestamp, now(), now() FROM "orders" o WHERE o."userId" <> ALL(${userIds}::text[])
      ON CONFLICT ("orderId") DO UPDATE SET "status" = 'SKIPPED', "lastError" = NULL, "syncedOrderUpdatedAt" = '2999-01-01'::timestamp`;
  });
  afterAll(async () => {
    await prisma.$executeRaw`DELETE FROM "mss_order_mirror_outbox" WHERE "id" LIKE 'it-iso-%'`;
  });
  // `nextAttemptAt` là timestamp(3) lấy từ giờ DB: làm tròn có thể muộn hơn `new Date()` một mili giây nên dòng vừa touch chưa tới hạn (CI: 0 lần gọi).
  const soon = () => new Date(Date.now() + 1_000);

  beforeAll(async () => {
    process.env.MSS_BASE_URL = 'https://mss.example.test';
    process.env.MSS_KEY_ID = 'tubu-it';
    process.env.MSS_OUTBOUND_SECRET = 'outbound-secret-not-for-prod-0123456789';
    process.env.MSS_INBOUND_SECRET = 'inbound-secret-not-for-prod-0123456789';
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    recorder = new MssOrderMirrorRecorder(prisma, config);
  });

  afterAll(async () => {
    await prisma.mssOrderMirrorOutbox.deleteMany({ where: { order: { userId: { in: userIds } } } });
    await prisma.orderItem.deleteMany({ where: { order: { userId: { in: userIds } } } });
    await prisma.order.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    process.env = envBackup;
    await prisma?.$disconnect();
  });

  it('20 touch song song cùng một đơn: đúng một dòng, sequence tăng đủ 19 lần sau lần tạo', async () => {
    const order = await mirroredOrder();
    const base = mirrorSequenceBase();
    const outcomes = await Promise.all(Array.from({ length: 20 }, () => recorder.touch(order.id)));
    expect(outcomes.every((o) => o === 'recorded')).toBe(true);
    const rows = await row(order.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe('PENDING');
    expect(rows[0]!.sequence).toBeGreaterThanOrEqual(base + 19);
    expect(rows[0]!.sequence).toBeLessThanOrEqual(mirrorSequenceBase() + 19);
  });

  it('touch khi dòng đang SENDING: vẫn SENDING, sequence tăng 1', async () => {
    const order = await mirroredOrder();
    await recorder.touch(order.id);
    const [before] = await row(order.id);
    await prisma.mssOrderMirrorOutbox.update({ where: { id: before!.id }, data: { status: 'SENDING', claimedAt: new Date() } });
    await recorder.touch(order.id);
    const [after] = await row(order.id);
    expect(after!.status).toBe('SENDING');
    expect(after!.sequence).toBe(before!.sequence + 1);
  });

  it('hai bộ gửi chạy song song trên nhiều dòng: mỗi đơn gửi đúng một lần', async () => {
    const orders = await Promise.all(Array.from({ length: 6 }, () => mirroredOrder()));
    for (const o of orders) await recorder.touch(o.id);
    const mine = new Set(orders.map((o) => o.code));
    const request = jest.fn(async () => {
      await sleep(150);
      return { data: { applied: true } };
    });
    const a = senderWith(request);
    const b = senderWith(request);
    const now = new Date(Date.now() + 1000);
    await Promise.all([a.runOnce(now), b.runOnce(now)]);
    const sent = (request.mock.calls as unknown as [string, string][]).map((c) => c[1]).filter((p) => mine.has(p.split('/')[2]!));
    expect(sent).toHaveLength(6);
    expect(new Set(sent).size).toBe(6);
    for (const o of orders) {
      const [r] = await row(o.id);
      expect(r).toMatchObject({ status: 'SENT', attempts: 0 });
      expect(r!.sentSequence).toBe(r!.sequence);
    }
  });

  it('đơn đổi giữa lúc gửi: dòng quay lại PENDING với sequence mới, không bị đánh dấu SENT', async () => {
    const order = await mirroredOrder();
    await recorder.touch(order.id);
    const request = jest.fn(async () => {
      await recorder.touch(order.id);
      return { data: { applied: true } };
    });
    await senderWith(request).runOnce(new Date(Date.now() + 1000));
    const [r] = await row(order.id);
    expect(r!.status).toBe('PENDING');
    expect(r!.sequence).toBeGreaterThan(r!.sentSequence);
    await senderWith(jest.fn().mockResolvedValue({ data: { applied: true } })).runOnce(new Date(Date.now() + 2000));
    const [done] = await row(order.id);
    expect(done).toMatchObject({ status: 'SENT' });
    expect(done!.sentSequence).toBe(done!.sequence);
  });

  it('dòng SENDING bị bỏ dở quá 2 phút được nhận lại và tính một lần thử', async () => {
    const order = await mirroredOrder();
    await recorder.touch(order.id);
    const [r0] = await row(order.id);
    await prisma.mssOrderMirrorOutbox.update({ where: { id: r0!.id }, data: { status: 'SENDING', claimedAt: new Date(Date.now() - 10 * 60_000) } });
    const request = jest.fn().mockResolvedValue({ data: { applied: true } });
    await senderWith(request).runOnce(soon());
    const [r1] = await row(order.id);
    expect(request).toHaveBeenCalled();
    expect(r1!.status).toBe('SENT');
  });

  it('câu SELECT ... FOR UPDATE SKIP LOCKED: hai phiên tranh một dòng PENDING, đúng một phiên nhận', async () => {
    const order = await mirroredOrder();
    await recorder.touch(order.id);
    const now = new Date(Date.now() + 1000);
    const claim = () =>
      prisma.$transaction(async (tx) => {
        const got = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "mss_order_mirror_outbox" WHERE "orderId" = ${order.id} AND "status" = 'PENDING' AND "nextAttemptAt" <= ${now}
          FOR UPDATE SKIP LOCKED`;
        await sleep(200);
        return got.length;
      });
    const counts = await Promise.all([claim(), claim()]);
    expect(counts.sort()).toEqual([0, 1]);
  });

  describe('dữ liệu cá nhân và băm (W343e)', () => {
    const ok = () => jest.fn().mockResolvedValue({ status: 200, data: { ok: true, applied: true }, durationMs: 1 });

    it('đơn của tài khoản đã ẩn danh còn guestPhone: sender KHÔNG gọi MSS, dòng SKIPPED no_phone', async () => {
      const user = await createUser(prisma, { phone: uniquePhone() });
      userIds.push(user.id);
      await prisma.user.update({ where: { id: user.id }, data: { phone: null, metadata: { anonymizedAt: new Date().toISOString() } } });
      const order = await createOrder(prisma, { userId: user.id, source: 'miniapp', platform: 'miniapp', guestPhone: '0912345678' });
      await prisma.orderItem.create({ data: { orderId: order.id, variationId: `it-var-${randCode(6)}`, productName: 'Rau IT', variationName: '1kg', unitPrice: 100_000, quantity: 1, total: 100_000 } });
      await recorder.touch(order.id);
      const request = ok();
      await senderWith(request).runOnce(soon());
      const sentForOrder = request.mock.calls.filter((c) => String(c[1]).includes(order.code));
      expect(sentForOrder).toHaveLength(0);
      expect((await row(order.id))[0]).toMatchObject({ status: 'SKIPPED', lastError: 'no_phone' });
    });

    it('đơn chỉ đổi cột không phản chiếu: không PUT lại, dòng về SENT, giữ sentSequence; đổi cột phản chiếu thì PUT', async () => {
      const order = await mirroredOrder();
      await recorder.touch(order.id);
      const request = ok();
      const sender = senderWith(request);
      const callsFor = () => request.mock.calls.filter((c) => String(c[1]).includes(order.code)).length;
      await sender.runOnce(soon());
      expect(callsFor()).toBe(1);
      const [first] = await row(order.id);
      expect(first).toMatchObject({ status: 'SENT' });
      expect(first!.syncedBodyHash).toMatch(/^[0-9a-f]{64}$/);

      await prisma.order.update({ where: { id: order.id }, data: { pancakeAttention: 'cần xử lý' } });
      await recorder.touch(order.id);
      await sender.runOnce(soon());
      expect(callsFor()).toBe(1);
      const [second] = await row(order.id);
      expect(second).toMatchObject({ status: 'SENT', sentSequence: first!.sentSequence, syncedBodyHash: first!.syncedBodyHash });
      expect(second!.sequence).toBe(first!.sequence + 1);

      await prisma.order.update({ where: { id: order.id }, data: { status: 'SHIPPING' } });
      await recorder.touch(order.id);
      await sender.runOnce(soon());
      expect(callsFor()).toBe(2);
      const [third] = await row(order.id);
      expect(third!.syncedBodyHash).not.toBe(first!.syncedBodyHash);
      expect(third!.sentSequence).toBe(second!.sequence + 1);
    });
  });

  describe('job đối soát (W343d)', () => {
    const reconciler = () => {
      const r = new MssOrderMirrorReconciler(prisma, config, recorder);
      const logger = (r as unknown as { logger: { warn: () => void } }).logger;
      jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
      return r;
    };

    it('đơn mới chưa có dòng (mất touch lúc đặt): được touch bù thành một dòng PENDING', async () => {
      const order = await mirroredOrder();
      expect(await row(order.id)).toHaveLength(0);
      await reconciler().runOnce(new Date());
      const rows = await row(order.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.status).toBe('PENDING');
    });

    it('dòng SENT: đơn không đổi sau lần gửi thì yên; đơn đổi mà touch mất thì dòng về PENDING, sequence +1', async () => {
      const order = await mirroredOrder();
      await recorder.touch(order.id);
      const [created] = await row(order.id);
      const fresh = await prisma.order.findUniqueOrThrow({ where: { id: order.id }, select: { updatedAt: true } });
      await prisma.mssOrderMirrorOutbox.update({ where: { id: created!.id }, data: { status: 'SENT', sentSequence: created!.sequence, sentAt: new Date(), syncedOrderUpdatedAt: fresh.updatedAt } });
      await reconciler().runOnce(new Date());
      expect((await row(order.id))[0]).toMatchObject({ status: 'SENT', sequence: created!.sequence });

      await prisma.$executeRaw`UPDATE "orders" SET "updatedAt" = "updatedAt" + interval '5 seconds' WHERE "id" = ${order.id}`;
      await reconciler().runOnce(new Date());
      expect((await row(order.id))[0]).toMatchObject({ status: 'PENDING', sequence: created!.sequence + 1 });
    });

    it('DEAD: đơn đổi sau bản đã xử lý thì được bù; không đổi thì yên; retries_exhausted quá 6 giờ thì được thử lại', async () => {
      const order = await mirroredOrder();
      await recorder.touch(order.id);
      const [created] = await row(order.id);
      const fresh = await prisma.order.findUniqueOrThrow({ where: { id: order.id }, select: { updatedAt: true } });
      await prisma.mssOrderMirrorOutbox.update({ where: { id: created!.id }, data: { status: 'DEAD', lastError: 'mode_conflict', syncedOrderUpdatedAt: fresh.updatedAt } });
      await reconciler().runOnce(new Date());
      expect((await row(order.id))[0]).toMatchObject({ status: 'DEAD', sequence: created!.sequence });

      await prisma.mssOrderMirrorOutbox.update({ where: { id: created!.id }, data: { lastError: 'retries_exhausted' } });
      await reconciler().runOnce(new Date());
      expect((await row(order.id))[0]).toMatchObject({ status: 'DEAD', sequence: created!.sequence });
      await prisma.$executeRaw`UPDATE "mss_order_mirror_outbox" SET "updatedAt" = "updatedAt" - interval '7 hours' WHERE "id" = ${created!.id}`;
      await reconciler().runOnce(new Date());
      expect((await row(order.id))[0]).toMatchObject({ status: 'PENDING', sequence: created!.sequence + 1 });
    });

    it('tài khoản đã ẩn danh: đơn không được bù', async () => {
      const user = await createUser(prisma, { phone: uniquePhone() });
      userIds.push(user.id);
      await prisma.user.update({ where: { id: user.id }, data: { metadata: { anonymizedAt: new Date().toISOString() } } });
      const order = await createOrder(prisma, { userId: user.id, source: 'miniapp', platform: 'miniapp' });
      await reconciler().runOnce(new Date());
      expect(await row(order.id)).toHaveLength(0);
    });

    it('đơn đi qua MSS (backendRoute MSS) không được bù', async () => {
      const user = await createUser(prisma, { phone: uniquePhone() });
      userIds.push(user.id);
      const order = await createOrder(prisma, { userId: user.id, source: 'miniapp', platform: 'miniapp', backendRoute: 'MSS' });
      await reconciler().runOnce(new Date());
      expect(await row(order.id)).toHaveLength(0);
    });
  });
});
