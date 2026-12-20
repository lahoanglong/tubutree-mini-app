import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { AnalyticsEventsService } from '../../src/modules/analytics/analytics-events.service';
import { NotificationsService, ZNS_REVIEW_PREFIX, type ZnsSendJobData } from '../../src/modules/notifications/notifications.service';
import { ZnsStuckLogCron } from '../../src/modules/notifications/zns-stuck-log.cron';
import type { ZnsClient } from '../../src/modules/integrations/zns/zns.client';
import { createUser, warmPool, uniquePhone } from './helpers';

/** Log ZNS kẹt vì job đã chết: các đường đóng chạy song song chỉ ghi một lần và không đè log đã có kết cục. */
describe('đóng log ZNS kẹt (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let svc: NotificationsService;
  const sendTemplate = jest.fn().mockResolvedValue({ ok: true });

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    svc = new NotificationsService(prisma, { sendTemplate } as unknown as ZnsClient, { recordBestEffort: jest.fn() } as unknown as AnalyticsEventsService);
  });

  // Log của spec (kể cả 250 log năm 1999 của ca con trỏ) phải được dọn: nếu còn PENDING/RETRYING cũ, chúng thành ứng viên của cron ở lần chạy
  // sau trên cùng DB và chiếm chỗ trong mỗi lượt quét 200 log (ca "log mơ hồ" đỏ ở lần chạy thứ hai).
  const userIds: string[] = [];
  afterAll(async () => {
    if (prisma && userIds.length > 0) await prisma.notificationLog.deleteMany({ where: { userId: { in: userIds } } });
    await moduleRef?.close();
  });

  beforeEach(() => sendTemplate.mockClear());

  const newUser = async () => {
    const user = await createUser(prisma, { phone: uniquePhone() });
    userIds.push(user.id);
    return user;
  };
  const mkLog = (userId: string, dedupeKey: string | null, status: string) =>
    prisma.notificationLog.create({
      data: { userId, templateCode: 'IT_STUCK', channel: 'ZNS', payload: dedupeKey ? { data: {}, dedupeKey } : { data: {} }, status },
    });
  const jobOf = (logId: string): ZnsSendJobData => ({ notificationLogId: logId, templateId: 'zt', templateData: {} });
  const row = (id: string) => prisma.notificationLog.findUniqueOrThrow({ where: { id } });

  it('hai lượt đóng song song cùng một log RETRYING: đúng một lượt ghi, lý do của lượt thắng được giữ', async () => {
    const log = await mkLog((await newUser()).id, null, 'RETRYING');
    const results = await Promise.all([svc.closeStuckZnsLog(log.id, 'lý do A'), svc.closeStuckZnsLog(log.id, 'lý do B')]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const after = await row(log.id);
    expect(after.status).toBe('FAILED');
    expect(after.error).toBe(results[0] ? 'lý do A' : 'lý do B');
  });

  it('log đã SENT không bị đổi; log đã FAILED giữ nguyên lý do cũ', async () => {
    const u = await newUser();
    const sent = await mkLog(u.id, null, 'SENT');
    const failed = await prisma.notificationLog.create({
      data: { userId: u.id, templateCode: 'IT_STUCK', channel: 'ZNS', payload: { data: {} }, status: 'FAILED', error: 'lý do cũ' },
    });
    expect(await svc.closeStuckZnsLog(sent.id, 'x')).toBe(false);
    expect(await svc.closeStuckZnsLog(failed.id, 'x')).toBe(false);
    expect((await row(sent.id)).status).toBe('SENT');
    const f = await row(failed.id);
    expect([f.status, f.error]).toEqual(['FAILED', 'lý do cũ']);
  });

  it('đóng với from=[PENDING]: log đã sang RETRYING giữa lúc quét và lúc ghi thì không bị đóng', async () => {
    const log = await mkLog((await newUser()).id, null, 'PENDING');
    await prisma.notificationLog.update({ where: { id: log.id }, data: { status: 'RETRYING' } });
    expect(await svc.closeStuckZnsLog(log.id, 'mất job', ['PENDING'])).toBe(false);
    expect((await row(log.id)).status).toBe('RETRYING');
  });

  it('job sống lại (khôi phục Redis, retry tay) sau khi log kẹt bị đóng: deliverZns ra SKIPPED, Zalo không được gọi, khoá đã nhả cho log mới', async () => {
    const u = await newUser();
    const key = `it-stuck-revive:${Date.now()}`;
    const stuck = await mkLog(u.id, key, 'RETRYING');
    await svc.closeStuckZnsLog(stuck.id, 'job hỏng');
    const after = await row(stuck.id);
    expect(after.payload).toMatchObject({ dedupeKey: `${key}:failed:${stuck.id}` });
    expect(await svc.deliverZns(jobOf(stuck.id), false)).toBe('SKIPPED');
    expect(sendTemplate).not.toHaveBeenCalled();
    expect((await row(stuck.id)).status).toBe('FAILED');
  });

  it('worker còn sống ghi SENT sau khi log bị đóng và nhả khoá: khoá gốc được khôi phục trong cùng câu ghi, notify(retryZns) cùng khoá bị chặn', async () => {
    const u = await newUser();
    const key = `it-stuck-revive-sent:${Date.now()}`;
    await prisma.notificationTemplate.upsert({
      where: { code: 'IT_STUCK_TPL' },
      update: {},
      create: { id: 'it-stuck-tpl', code: 'IT_STUCK_TPL', channel: 'ZNS', zaloTemplateId: 'zt-it', bodyTemplate: 'x' },
    });
    await prisma.notificationLog.create({ data: { userId: u.id, templateCode: 'IT_STUCK_TPL', channel: 'INAPP', payload: { body: 'x', data: {}, dedupeKey: key }, status: 'SENT' } });
    const stuck = await prisma.notificationLog.create({
      data: { userId: u.id, templateCode: 'IT_STUCK_TPL', channel: 'ZNS', payload: { data: { a: '1' }, dedupeKey: key, dedupeWithinMs: 3_600_000 }, status: 'RETRYING' },
    });
    await svc.closeStuckZnsLog(stuck.id, 'job hỏng');
    expect((await row(stuck.id)).payload).toMatchObject({ dedupeKey: `${key}:failed:${stuck.id}` });
    // Worker A vẫn sống: Zalo đã nhận, ghi SENT (đường ghi của deliverZns).
    await (svc as unknown as { markZnsSent(id: string): Promise<void> }).markZnsSent(stuck.id);
    const after = await row(stuck.id);
    expect(after.status).toBe('SENT');
    expect(after.payload).toEqual({ data: { a: '1' }, dedupeKey: key, dedupeWithinMs: 3_600_000 });
    const znsCount = () => prisma.notificationLog.count({ where: { userId: u.id, channel: 'ZNS' } });
    const before = await znsCount();
    await svc.notify(u.id, 'IT_STUCK_TPL', {}, { dedupeKey: key, retryZns: true });
    expect(await znsCount()).toBe(before);
    expect(sendTemplate).not.toHaveBeenCalled();
  });

  it('markStuckZnsSent cũng khôi phục khoá đã nhả của chính log đó; khoá của log khác hoặc khoá thường giữ nguyên', async () => {
    const u = await newUser();
    const key = `it-stuck-restore:${Date.now()}`;
    const released = await prisma.notificationLog.create({
      data: { userId: u.id, templateCode: 'IT_STUCK', channel: 'ZNS', payload: { data: {}, dedupeKey: `${key}:failed:placeholder` }, status: 'RETRYING' },
    });
    await prisma.notificationLog.update({ where: { id: released.id }, data: { payload: { data: {}, dedupeKey: `${key}:failed:${released.id}` } } });
    expect(await svc.markStuckZnsSent(released.id)).toBe(true);
    expect((await row(released.id)).payload).toEqual({ data: {}, dedupeKey: key });
    const other = await prisma.notificationLog.create({
      data: { userId: u.id, templateCode: 'IT_STUCK', channel: 'ZNS', payload: { data: {}, dedupeKey: `${key}:failed:log-khac` }, status: 'RETRYING' },
    });
    await svc.markStuckZnsSent(other.id);
    expect((await row(other.id)).payload).toEqual({ data: {}, dedupeKey: `${key}:failed:log-khac` });
    const plain = await mkLog(u.id, null, 'RETRYING');
    await svc.markStuckZnsSent(plain.id);
    expect((await row(plain.id)).payload).toEqual({ data: {} });
  });

  it('log từng bị đánh dấu chờ đối soát mà được worker nhận lại rồi kẹt tiếp: tiền tố đã được xoá nên cron quét lại được', async () => {
    const u = await newUser();
    const log = await mkLog(u.id, null, 'RETRYING');
    expect(await svc.markZnsLogForReview(log.id, 'RETRYING', 'không rõ')).toBe(true);
    expect((await row(log.id)).error).toContain(ZNS_REVIEW_PREFIX);
    // Worker nhận lại log rồi chết giữa chừng (Zalo ném lỗi bất ngờ): log ở lại RETRYING.
    sendTemplate.mockRejectedValueOnce(new Error('socket hang up'));
    await expect(svc.deliverZns(jobOf(log.id), false)).rejects.toThrow('socket hang up');
    const after = await row(log.id);
    expect(after.status).toBe('RETRYING');
    expect(after.error ?? '').not.toContain(ZNS_REVIEW_PREFIX);
  });

  it('log A FAILED vì hết lượt (Zalo chưa nhận), log B cùng khoá đã SENT, rồi job của A bị retry tay: nhả khoá nên ra SKIPPED, Zalo không được gọi', async () => {
    const u = await newUser();
    const key = `it-stuck-final-fail:${Date.now()}`;
    const a = await mkLog(u.id, key, 'PENDING');
    sendTemplate.mockResolvedValueOnce({ ok: false, retryable: true, code: -1, reason: 'timeout' });
    expect(await svc.deliverZns(jobOf(a.id), true)).toBe('FAILED');
    const failed = await row(a.id);
    expect(failed.status).toBe('FAILED');
    expect(failed.payload).toEqual({ data: {}, dedupeKey: `${key}:failed:${a.id}` });
    // Nơi gọi gửi lại bằng log B cùng khoá: B đi bình thường.
    const b = await mkLog(u.id, key, 'PENDING');
    expect(await svc.deliverZns(jobOf(b.id), false)).toBe('SENT');
    sendTemplate.mockClear();
    expect(await svc.deliverZns(jobOf(a.id), false)).toBe('SKIPPED');
    expect(sendTemplate).not.toHaveBeenCalled();
  });

  describe('worker chậm ghi kết cục lỗi sau khi worker khác đã ghi SENT cho cùng log', () => {
    /**
     * Zalo treo tới khi gọi `settle`. `entered` xong khi worker đã thật sự gọi sendTemplate: chờ bằng giờ ngủ cố định thì máy bận (gate chạy song
     * song) có lúc worker chưa tới Zalo, `settle` chưa có và lời gọi treo còn nằm lại làm hỏng ca sau.
     */
    const hangZalo = () => {
      let settle: ((v: unknown) => void) | undefined;
      const entered = new Promise<void>((done) => {
        sendTemplate.mockImplementationOnce(() => {
          done();
          return new Promise((resolve) => (settle = resolve));
        });
      });
      return { entered, settle: (v: unknown) => settle!(v) };
    };

    /** W1 đang chờ Zalo (sendTemplate treo), W2 ghi SENT xong, rồi Zalo trả lỗi cho W1. */
    const w1FailsAfterW2Sent = async (finalAttempt: boolean) => {
      const u = await newUser();
      const key = `it-late-fail:${finalAttempt}:${Date.now()}`;
      const a = await mkLog(u.id, key, 'RETRYING');
      const zalo = hangZalo();
      const w1 = svc.deliverZns(jobOf(a.id), finalAttempt);
      await zalo.entered;
      await (svc as unknown as { markZnsSent(id: string): Promise<void> }).markZnsSent(a.id);
      zalo.settle({ ok: false, retryable: true, code: -1, reason: 'timeout' });
      return { u, key, a, outcome: await w1 };
    };

    it('lượt cuối lỗi: log vẫn SENT, khoá nguyên, trả SENT (không ném, không FAILED), log B cùng khoá ra SKIPPED', async () => {
      const { u, key, a, outcome } = await w1FailsAfterW2Sent(true);
      expect(outcome).toBe('SENT');
      const after = await row(a.id);
      expect(after.status).toBe('SENT');
      expect(after.error).toBeNull();
      expect(after.payload).toEqual({ data: {}, dedupeKey: key });
      const b = await mkLog(u.id, key, 'PENDING');
      sendTemplate.mockClear();
      expect(await svc.deliverZns(jobOf(b.id), false)).toBe('SKIPPED');
      expect(sendTemplate).not.toHaveBeenCalled();
    });

    it('log đã bị đóng FAILED (sự kiện failed/cron) và nhả khoá, worker cũ ghi RETRYING muộn: log vẫn FAILED, khoá vẫn nhả', async () => {
      const u = await newUser();
      const key = `it-late-retry-closed:${Date.now()}`;
      const a = await mkLog(u.id, key, 'RETRYING');
      const zalo = hangZalo();
      const w1 = svc.deliverZns(jobOf(a.id), false);
      await zalo.entered;
      expect(await svc.closeStuckZnsLog(a.id, 'job hỏng')).toBe(true);
      zalo.settle({ ok: false, retryable: true, code: -1, reason: 'timeout' });
      expect(await w1).toBe('SKIPPED');
      const after = await row(a.id);
      expect(after.status).toBe('FAILED');
      expect(after.error).toBe('job hỏng');
      expect(after.payload).toEqual({ data: {}, dedupeKey: `${key}:failed:${a.id}` });
    });

    it('lỗi tạm thời còn lượt: log vẫn SENT, trả SENT để BullMQ không thử lại và gửi đôi', async () => {
      const { key, a, outcome } = await w1FailsAfterW2Sent(false);
      expect(outcome).toBe('SENT');
      const after = await row(a.id);
      expect(after.status).toBe('SENT');
      expect(after.error).toBeNull();
      expect(after.payload).toEqual({ data: {}, dedupeKey: key });
    });
  });

  it('markStuckZnsSent chỉ từ RETRYING; đua với closeStuckZnsLog thì đúng một bên thắng', async () => {
    const u = await newUser();
    const pending = await mkLog(u.id, null, 'PENDING');
    expect(await svc.markStuckZnsSent(pending.id)).toBe(false);
    expect((await row(pending.id)).status).toBe('PENDING');
    const log = await mkLog(u.id, null, 'RETRYING');
    const [sent, closed] = await Promise.all([svc.markStuckZnsSent(log.id), svc.closeStuckZnsLog(log.id, 'đóng')]);
    expect(Number(sent) + Number(closed)).toBe(1);
    expect((await row(log.id)).status).toBe(sent ? 'SENT' : 'FAILED');
  });

  it('hồi quy: log kẹt cùng dedupeKey bị đóng thì tin sau tạo được log mới và deliverZns của log mới gửi được', async () => {
    const u = await newUser();
    const key = `it-stuck:${Date.now()}`;
    const stuck = await mkLog(u.id, key, 'RETRYING');
    // Trước khi đóng: log mới cùng khoá bị hoãn vì log kia "đang gửi".
    const early = await mkLog(u.id, key, 'PENDING');
    expect(await svc.deliverZns(jobOf(early.id), false)).toBe('RETRY');
    expect(sendTemplate).not.toHaveBeenCalled();
    await svc.closeStuckZnsLog(stuck.id, 'job hỏng');
    // dedupeWhere ZNS không còn thấy log kẹt (chỉ PENDING/RETRYING/SENT tính); log `early` vẫn PENDING nên còn chặn notify() cho tới khi gửi xong.
    expect(await svc.deliverZns(jobOf(early.id), false)).toBe('SENT');
    expect(sendTemplate).toHaveBeenCalledTimes(1);
    expect((await row(stuck.id)).status).toBe('FAILED');
    expect((await row(early.id)).status).toBe('SENT');
  });

  it('hồi quy: notify() cùng dedupeKey (retryZns) bị log kẹt chặn; đóng log kẹt rồi thì tạo được log ZNS mới', async () => {
    const u = await newUser();
    const key = `it-stuck-notify:${Date.now()}`;
    await prisma.notificationTemplate.upsert({
      where: { code: 'IT_STUCK_TPL' },
      update: {},
      create: { id: 'it-stuck-tpl', code: 'IT_STUCK_TPL', channel: 'ZNS', zaloTemplateId: 'zt-it', bodyTemplate: 'x' },
    });
    // Lần gọi trước đã lưu tin trong app rồi bước ZNS kẹt: chỉ còn nhánh "gửi nốt ZNS" của retryZns.
    await prisma.notificationLog.create({ data: { userId: u.id, templateCode: 'IT_STUCK_TPL', channel: 'INAPP', payload: { body: 'x', data: {}, dedupeKey: key }, status: 'SENT' } });
    const stuck = await mkLog(u.id, key, 'RETRYING');
    const znsCount = () => prisma.notificationLog.count({ where: { userId: u.id, channel: 'ZNS' } });
    await svc.notify(u.id, 'IT_STUCK_TPL', {}, { dedupeKey: key, retryZns: true });
    expect(await znsCount()).toBe(1);
    expect(sendTemplate).not.toHaveBeenCalled();
    await svc.closeStuckZnsLog(stuck.id, 'job hỏng');
    await svc.notify(u.id, 'IT_STUCK_TPL', {}, { dedupeKey: key, retryZns: true });
    expect(await znsCount()).toBe(2);
    expect(sendTemplate).toHaveBeenCalledTimes(1);
  });

  it('log mơ hồ được đánh dấu rồi loại khỏi lượt quét sau: 200 log mơ hồ cũ không chặn log kẹt mới hơn', async () => {
    const u = await newUser();
    const ancient = (n: number) => new Date(Date.UTC(2000, 0, 1, 0, 0, n % 60, Math.floor(n / 60)));
    const old = await Promise.all(
      Array.from({ length: 200 }, (_, i) =>
        prisma.notificationLog.create({ data: { userId: u.id, templateCode: 'IT_STUCK', channel: 'ZNS', payload: { data: {} }, status: 'RETRYING', sentAt: ancient(i) } }),
      ),
    );
    const fresh = await prisma.notificationLog.create({
      data: { userId: u.id, templateCode: 'IT_STUCK', channel: 'ZNS', payload: { data: {} }, status: 'PENDING', sentAt: new Date(Date.UTC(2000, 0, 2)) },
    });
    const mine = new Set([...old.map((l) => l.id), fresh.id]);
    // Chỉ log của spec này "mất job"; log còn sót của spec khác coi như còn sống để cron không đụng.
    const queue = { getJob: async (jobId: string) => (mine.has(jobId.replace(/^zns-/, '')) ? undefined : { getState: async () => 'active' }) };
    const cron = new ZnsStuckLogCron(prisma, svc, queue as never);
    const first = await cron.sweepStuckZnsLogs();
    expect(first).toMatchObject({ scanned: 200, ambiguous: 200, closed: 0 });
    expect((await row(fresh.id)).status).toBe('PENDING');
    const marked = await row(old[0]!.id);
    expect([marked.status, marked.error]).toEqual(['RETRYING', expect.stringContaining(ZNS_REVIEW_PREFIX)]);
    const second = await cron.sweepStuckZnsLogs();
    expect(second).toMatchObject({ closed: 1, ambiguous: 0 });
    expect((await row(fresh.id)).status).toBe('FAILED');
    expect((await row(old[0]!.id)).status).toBe('RETRYING');
  });

  it('250 log cũ còn sống (job delayed) không che log chết mới hơn: con trỏ keyset (sentAt, id) trên Postgres thật đóng nó trong ceil(N / 200) lượt', async () => {
    const u = await newUser();
    const t0 = Date.UTC(1999, 0, 1);
    // Nhiều log cùng sentAt để keyset phải phân định bằng id.
    const aliveIds = (
      await Promise.all(
        Array.from({ length: 250 }, (_, i) =>
          prisma.notificationLog.create({
            data: { userId: u.id, templateCode: 'IT_STUCK', channel: 'ZNS', payload: { data: {} }, status: i % 2 ? 'RETRYING' : 'PENDING', sentAt: new Date(t0 + Math.floor(i / 5) * 1000) },
          }),
        ),
      )
    ).map((l) => l.id);
    const dead = await prisma.notificationLog.create({
      data: { userId: u.id, templateCode: 'IT_STUCK', channel: 'ZNS', payload: { data: {} }, status: 'PENDING', sentAt: new Date(t0 + 3_600_000) },
    });
    const mine = new Set(aliveIds);
    const queue = {
      getJob: async (jobId: string) => {
        const id = jobId.replace(/^zns-/, '');
        if (id === dead.id) return { getState: async () => 'failed', failedReason: 'it' };
        return mine.has(id) ? { getState: async () => 'delayed' } : { getState: async () => 'active' };
      },
    };
    const candidates = await prisma.notificationLog.count({
      where: { channel: 'ZNS', status: { in: ['PENDING', 'RETRYING'] }, sentAt: { lt: new Date(Date.now() - 3_600_000) }, OR: [{ error: null }, { error: { not: { startsWith: ZNS_REVIEW_PREFIX } } }] },
    });
    expect(candidates).toBeGreaterThanOrEqual(251);
    const cron = new ZnsStuckLogCron(prisma, svc, queue as never);
    let sweeps = 0;
    while ((await row(dead.id)).status !== 'FAILED' && sweeps < 10) {
      await cron.sweepStuckZnsLogs();
      sweeps++;
    }
    expect((await row(dead.id)).status).toBe('FAILED');
    expect(sweeps).toBeLessThanOrEqual(Math.ceil(candidates / 200));
    expect(sweeps).toBeGreaterThanOrEqual(2);
  });

  describe('hết hạn log RETRYING quá 24 giờ (expireStaleRetryingZnsLogs)', () => {
    // sentAt năm 1980: cũ hơn mọi log còn sót của spec khác nên luôn nằm đầu lượt quét 200 log (thứ tự sentAt tăng dần).
    const longAgo = (n: number) => new Date(Date.UTC(1980, 0, 1, 0, 0, n));
    const mkOld = (userId: string, status: string, sentAt: Date, over: { error?: string | null; dedupeKey?: string } = {}) =>
      prisma.notificationLog.create({
        data: {
          userId,
          templateCode: 'IT_STUCK',
          channel: 'ZNS',
          payload: over.dedupeKey ? { data: {}, dedupeKey: over.dedupeKey } : { data: {} },
          status,
          sentAt,
          ...(over.error !== undefined ? { error: over.error } : {}),
        },
      });
    const mkCron = () => new ZnsStuckLogCron(prisma, svc, undefined as never);

    it('log RETRYING có tiền tố đối soát quá 24 giờ: đóng FAILED, giữ lỗi cũ sau lý do mới, nhả khoá, không gọi Zalo', async () => {
      const u = await newUser();
      const key = `it-expire:${Date.now()}`;
      const reviewError = `${ZNS_REVIEW_PREFIX}Zalo trả kết quả không rõ (timeout sau khi gửi)`;
      const log = await mkOld(u.id, 'RETRYING', longAgo(1), { error: reviewError, dedupeKey: key });
      const res = await mkCron().expireStaleRetryingZnsLogs();
      expect(res).toMatchObject({ expired: expect.any(Number) });
      const after = await row(log.id);
      expect(after.status).toBe('FAILED');
      expect(after.error).toContain('Hết thời gian chờ kết quả gửi ZNS (24 giờ)');
      expect(after.error).toContain(reviewError);
      expect(after.payload).toEqual({ data: {}, dedupeKey: `${key}:failed:${log.id}` });
      expect(sendTemplate).not.toHaveBeenCalled();
      // Job cũ sống lại sau đó: SKIPPED, Zalo không được gọi.
      expect(await svc.deliverZns(jobOf(log.id), false)).toBe('SKIPPED');
      expect(sendTemplate).not.toHaveBeenCalled();
    });

    it('log RETRYING không tiền tố cũng bị đóng; log trẻ hơn 24 giờ, PENDING, SENT và FAILED không bị đụng', async () => {
      const u = await newUser();
      const old = await mkOld(u.id, 'RETRYING', longAgo(2), { error: 'lần thử trước lỗi' });
      const youngIsh = await mkOld(u.id, 'RETRYING', new Date(Date.now() - 23 * 3_600_000));
      const pending = await mkOld(u.id, 'PENDING', longAgo(3));
      const sent = await mkOld(u.id, 'SENT', longAgo(4));
      const failed = await mkOld(u.id, 'FAILED', longAgo(5), { error: 'lý do cũ' });
      await mkCron().expireStaleRetryingZnsLogs();
      const closed = await row(old.id);
      expect(closed.status).toBe('FAILED');
      expect(closed.error).toContain('lần thử trước lỗi');
      expect((await row(youngIsh.id)).status).toBe('RETRYING');
      expect((await row(pending.id)).status).toBe('PENDING');
      expect((await row(sent.id)).status).toBe('SENT');
      const f = await row(failed.id);
      expect([f.status, f.error]).toEqual(['FAILED', 'lý do cũ']);
    });

    it('CAS: log đã sang SENT hoặc đổi lỗi giữa lúc quét và lúc ghi thì không bị đóng; chạy hai lượt song song chỉ đóng một lần', async () => {
      const u = await newUser();
      const raced = await mkOld(u.id, 'RETRYING', longAgo(6), { error: 'lỗi A' });
      const cutoff = new Date(Date.now() - 24 * 3_600_000);
      // Worker ghi lỗi mới (lần thử mới) sau khi cron đã đọc "lỗi A": CAS theo chuỗi đã đọc không đè.
      const realFind = prisma.notificationLog.findUnique.bind(prisma.notificationLog);
      const spy = jest.spyOn(prisma.notificationLog, 'findUnique').mockImplementationOnce(((args: never) => {
        const read = realFind(args);
        return read.then(async (v) => {
          await prisma.notificationLog.update({ where: { id: raced.id }, data: { error: 'lỗi B từ lần thử mới' } });
          return v;
        });
      }) as never);
      expect(await svc.closeStuckZnsLog(raced.id, 'hết hạn', ['RETRYING'], { olderThan: cutoff, keepError: true })).toBe(false);
      spy.mockRestore();
      expect(await row(raced.id)).toMatchObject({ status: 'RETRYING', error: 'lỗi B từ lần thử mới' });

      const sentMid = await mkOld(u.id, 'RETRYING', longAgo(7));
      await prisma.notificationLog.update({ where: { id: sentMid.id }, data: { status: 'SENT' } });
      expect(await svc.closeStuckZnsLog(sentMid.id, 'hết hạn', ['RETRYING'], { olderThan: cutoff, keepError: true })).toBe(false);
      expect((await row(sentMid.id)).status).toBe('SENT');

      const twice = await mkOld(u.id, 'RETRYING', longAgo(8));
      const results = await Promise.all([
        svc.closeStuckZnsLog(twice.id, 'hết hạn 1', ['RETRYING'], { olderThan: cutoff, keepError: true }),
        svc.closeStuckZnsLog(twice.id, 'hết hạn 2', ['RETRYING'], { olderThan: cutoff, keepError: true }),
      ]);
      expect(results.filter(Boolean)).toHaveLength(1);
      expect((await row(twice.id)).status).toBe('FAILED');
    });

    it('log cũ vừa sang lượt thử mới (sentAt mới) giữa lúc quét và lúc ghi thì không bị đóng', async () => {
      const u = await newUser();
      const log = await mkOld(u.id, 'RETRYING', longAgo(9));
      await prisma.notificationLog.update({ where: { id: log.id }, data: { sentAt: new Date() } });
      expect(await svc.closeStuckZnsLog(log.id, 'hết hạn', ['RETRYING'], { olderThan: new Date(Date.now() - 24 * 3_600_000), keepError: true })).toBe(false);
      expect((await row(log.id)).status).toBe('RETRYING');
    });
  });
});
