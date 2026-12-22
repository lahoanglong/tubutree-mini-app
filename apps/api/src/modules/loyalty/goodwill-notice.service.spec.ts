import { Logger } from '@nestjs/common';
import { resetWarnThrottleForTest } from '../../common/warn-throttled';
import type { PrismaService } from '../../prisma/prisma.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { ZaloOaMessageClient, ZaloOaFollowStatus } from '../integrations/zalo-oa/zalo-oa-message.client';
import { GOODWILL_OA_CHANNEL, GOODWILL_OA_ENABLED_KEY, GoodwillNoticeService, OA_CS_WINDOW_MS, goodwillNotice, type GoodwillNoticeInput } from './goodwill-notice.service';

jest.mock('../../config/sentry', () => ({ captureServerError: jest.fn() }));

const BODY = 'Tubu Tree tặng bạn 30.000 Điểm Xanh cho đơn TB123. Điểm đã vào tài khoản, dùng được khi mua hàng. Cảm ơn bạn đã thông cảm 🌿';

interface Opts {
  zaloId?: string | null;
  configured?: boolean;
  body?: string | null;
  follow?: ZaloOaFollowStatus;
  sent?: boolean;
  inbound?: { zaloUserId: string } | null;
  alreadyClaimed?: boolean;
  /** Giá trị khoá loyalty.goodwill_oa_enabled; `'none'` = không có dịch vụ cấu hình, `'throws'` = đọc lỗi. Không đặt = chưa có dòng DB. */
  oaEnabled?: unknown;
  /** Số ms còn lại của giờ nghỉ Zalo (NotificationsService.quietDelayMs); mặc định 0 = trong giờ gửi. */
  quietMs?: number;
}

function setup(o: Opts = {}) {
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    notificationLog: {
      findFirst: jest.fn().mockResolvedValue(o.alreadyClaimed ? { id: 'old' } : null),
      create: jest.fn().mockResolvedValue({ id: 'log-oa' }),
    },
  };
  const prisma = {
    user: { findUnique: jest.fn().mockResolvedValue({ zaloId: o.zaloId === undefined ? 'app-1' : o.zaloId }) },
    oaInboundMessage: { findFirst: jest.fn().mockResolvedValue(o.inbound === undefined ? { zaloUserId: 'oa-77' } : o.inbound) },
    notificationLog: { create: jest.fn().mockResolvedValue({ id: 'skip' }), update: jest.fn().mockResolvedValue({}) },
    $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const notifications = {
    notifyWithRetry: jest.fn().mockResolvedValue('SENT'),
    renderBody: jest.fn().mockResolvedValue(o.body === undefined ? BODY : o.body),
    quietDelayMs: jest.fn().mockResolvedValue(o.quietMs ?? 0),
  };
  const oa = {
    isConfigured: jest.fn().mockResolvedValue(o.configured ?? true),
    followerStatus: jest.fn().mockResolvedValue(o.follow ?? 'FOLLOWER'),
    sendText: jest.fn().mockResolvedValue(o.sent ?? true),
  };
  const config = {
    get: jest.fn(async (key: string, fallback?: unknown) => {
      if (o.oaEnabled === 'throws') throw new Error('config down');
      return key === GOODWILL_OA_ENABLED_KEY && 'oaEnabled' in o ? o.oaEnabled : fallback;
    }),
  };
  const svc = new GoodwillNoticeService(
    prisma as unknown as PrismaService,
    notifications as unknown as NotificationsService,
    oa as unknown as ZaloOaMessageClient,
    (o.oaEnabled === 'none' ? undefined : config) as never,
  );
  return { svc, prisma, tx, notifications, oa, config };
}

const POINTS: GoodwillNoticeInput = { grantId: 'g1', userId: 'u1', kind: 'POINTS', amount: 30_000, orderCode: 'TB123' };
const WALLET: GoodwillNoticeInput = { grantId: 'g2', userId: 'u1', kind: 'WALLET', amount: 50_000, orderCode: null };
const POINTS_DATA = { points: '30.000', order_note: ' cho đơn TB123' };

describe('goodwillNotice — mẫu tin và dữ liệu', () => {
  it('Điểm Xanh: mã GOODWILL_POINTS_CREDITED, số điểm có dấu chấm, câu đơn khi có mã đơn', () => {
    expect(goodwillNotice(POINTS)).toEqual({ templateCode: 'GOODWILL_POINTS_CREDITED', data: POINTS_DATA });
  });

  it('Ví: mã GOODWILL_WALLET_CREDITED, số tiền kèm "đ", không có mã đơn thì câu đơn rỗng', () => {
    expect(goodwillNotice(WALLET)).toEqual({ templateCode: 'GOODWILL_WALLET_CREDITED', data: { amount: '50.000đ', order_note: '' } });
  });
});

describe('GoodwillNoticeService.sendInApp (w76-03)', () => {
  beforeEach(() => jest.spyOn(Logger.prototype, 'error').mockImplementation());
  afterEach(() => jest.restoreAllMocks());

  it('chỉ in-app (inAppOnly, không ZNS), khoá chống trùng theo lần tặng, đi đường thử lại; không đụng Zalo', async () => {
    const { svc, notifications, oa } = setup();
    expect(await svc.sendInApp(POINTS)).toBe('SENT');
    expect(notifications.notifyWithRetry).toHaveBeenCalledWith('u1', 'GOODWILL_POINTS_CREDITED', POINTS_DATA, { dedupeKey: 'goodwill:g1', inAppOnly: true }, 'goodwill=g1');
    expect(oa.followerStatus).not.toHaveBeenCalled();
    expect(oa.sendText).not.toHaveBeenCalled();
  });

  it('lỗi lạ: không ném, trả LOST và ghi log', async () => {
    const { svc, notifications } = setup();
    notifications.notifyWithRetry.mockRejectedValue(new Error('boom'));
    await expect(svc.sendInApp(POINTS)).resolves.toBe('LOST');
    expect(Logger.prototype.error).toHaveBeenCalledWith(expect.stringContaining('Tin trong app báo tặng thiện chí g1 lỗi: boom'));
  });
});

describe('GoodwillNoticeService.sendOa (w76-03)', () => {
  beforeEach(() => jest.spyOn(Logger.prototype, 'error').mockImplementation());
  afterEach(() => jest.restoreAllMocks());

  it('khách nhắn OA trong 48 giờ và đang quan tâm OA: gửi đúng lời tin trong app tới id theo OA; log PENDING → SENT', async () => {
    const { svc, prisma, tx, oa, notifications } = setup();
    const before = Date.now();
    expect(await svc.sendOa(POINTS)).toBe('SENT');
    const where = prisma.oaInboundMessage.findFirst.mock.calls[0][0].where;
    expect(where.rawPayload).toEqual({ path: ['user_id_by_app'], equals: 'app-1' });
    expect(before - (where.createdAt.gte as Date).getTime()).toBeLessThanOrEqual(OA_CS_WINDOW_MS);
    expect(before - (where.createdAt.gte as Date).getTime()).toBeGreaterThan(OA_CS_WINDOW_MS - 5_000);
    expect(notifications.renderBody).toHaveBeenCalledWith('GOODWILL_POINTS_CREDITED', POINTS_DATA);
    expect(oa.followerStatus).toHaveBeenCalledWith('oa-77');
    expect(oa.sendText).toHaveBeenCalledWith('oa-77', BODY);
    expect(tx.notificationLog.create).toHaveBeenCalledWith({
      data: { userId: 'u1', templateCode: 'GOODWILL_POINTS_CREDITED', channel: GOODWILL_OA_CHANNEL, status: 'PENDING', payload: { body: BODY, data: POINTS_DATA, dedupeKey: 'goodwill:g1' } },
      select: { id: true },
    });
    expect(prisma.notificationLog.update).toHaveBeenCalledWith({ where: { id: 'log-oa' }, data: { status: 'SENT' } });
    expect(notifications.notifyWithRetry).not.toHaveBeenCalled();
  });

  it.each<[string, Opts, string, string]>([
    ['khách không có zaloId', { zaloId: null }, 'SKIPPED_NO_ZALO', 'no_zalo'],
    ['khách vãng lai (id guest_<deviceId> là bí mật đăng nhập)', { zaloId: 'guest_dev-123' }, 'SKIPPED_NO_ZALO', 'no_zalo'],
    ['tài khoản Email', { zaloId: 'email_abc' }, 'SKIPPED_NO_ZALO', 'no_zalo'],
    ['OA chưa có token', { configured: false }, 'SKIPPED_NOT_CONFIGURED', 'oa_not_configured'],
    ['mẫu tin bị xoá', { body: null }, 'SKIPPED_NO_TEMPLATE', 'no_template'],
    ['khách không nhắn OA trong 48 giờ (Zalo không nhận tin tư vấn)', { inbound: null }, 'SKIPPED_OUTSIDE_WINDOW', 'outside_cs_window'],
    ['khách không quan tâm OA', { follow: 'NOT_FOLLOWER' }, 'SKIPPED_NOT_FOLLOWER', 'not_follower'],
    ['Zalo không trả lời rõ trạng thái quan tâm', { follow: 'UNKNOWN' }, 'SKIPPED_NOT_FOLLOWER', 'follow_unknown'],
  ])('%s: không gửi OA, ghi log SKIPPED kèm lý do', async (_name, opts, outcome, reason) => {
    const { svc, prisma, oa } = setup(opts);
    expect(await svc.sendOa(POINTS)).toBe(outcome);
    expect(oa.sendText).not.toHaveBeenCalled();
    expect(prisma.notificationLog.create).toHaveBeenCalledWith({
      data: { userId: 'u1', templateCode: 'GOODWILL_POINTS_CREDITED', channel: GOODWILL_OA_CHANNEL, status: 'SKIPPED', error: reason, payload: { data: POINTS_DATA, dedupeKey: 'goodwill:g1' } },
    });
  });

  it('id giả (khách vãng lai, Email): không gọi Zalo và không tìm tin OA', async () => {
    for (const zaloId of ['guest_dev-123', 'guest_h_abc', 'email_abc']) {
      const { svc, prisma, oa } = setup({ zaloId });
      await svc.sendOa(POINTS);
      expect(oa.isConfigured).not.toHaveBeenCalled();
      expect(oa.followerStatus).not.toHaveBeenCalled();
      expect(prisma.oaInboundMessage.findFirst).not.toHaveBeenCalled();
    }
  });

  it('ngoài 48 giờ: không hỏi Zalo trạng thái quan tâm', async () => {
    const { svc, oa } = setup({ inbound: null });
    await svc.sendOa(WALLET);
    expect(oa.followerStatus).not.toHaveBeenCalled();
  });

  it('Zalo từ chối gửi: FAILED, log FAILED kèm lý do', async () => {
    const { svc, prisma } = setup({ sent: false });
    expect(await svc.sendOa(POINTS)).toBe('FAILED');
    expect(prisma.notificationLog.update).toHaveBeenCalledWith({ where: { id: 'log-oa' }, data: { status: 'FAILED', error: 'oa_send_failed' } });
  });

  it('lần tặng đã có tin OA (PENDING/SENT): không gửi lần hai', async () => {
    const { svc, oa, tx } = setup({ alreadyClaimed: true });
    expect(await svc.sendOa(POINTS)).toBe('DUPLICATE');
    expect(oa.sendText).not.toHaveBeenCalled();
    expect(tx.notificationLog.create).not.toHaveBeenCalled();
  });

  it('lỗi DB: không ném, FAILED và ghi log', async () => {
    const { svc, prisma } = setup();
    prisma.user.findUnique.mockRejectedValue(new Error('db down'));
    await expect(svc.sendOa(POINTS)).resolves.toBe('FAILED');
    expect(Logger.prototype.error).toHaveBeenCalledWith(expect.stringContaining('Tin Zalo OA báo tặng thiện chí g1 lỗi: db down'));
  });
});

describe('GoodwillNoticeService.sendOa — giờ nghỉ Zalo 21:30–07:30', () => {
  it('trong giờ nghỉ: không gọi Zalo, ghi log SKIPPED quiet_hours; tin trong app vẫn gửi', async () => {
    const t = setup({ quietMs: 60_000 });
    await expect(t.svc.sendOa(POINTS)).resolves.toBe('SKIPPED_QUIET_HOURS');
    expect(t.oa.isConfigured).not.toHaveBeenCalled();
    expect(t.oa.followerStatus).not.toHaveBeenCalled();
    expect(t.oa.sendText).not.toHaveBeenCalled();
    expect(t.prisma.notificationLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 'u1', channel: GOODWILL_OA_CHANNEL, status: 'SKIPPED', error: 'quiet_hours' }),
    });
    await expect(t.svc.sendInApp(POINTS)).resolves.toBe('SENT');
  });

  it('ngoài giờ nghỉ: gửi như cũ', async () => {
    const t = setup({ quietMs: 0 });
    await expect(t.svc.sendOa(POINTS)).resolves.toBe('SENT');
    expect(t.notifications.quietDelayMs).toHaveBeenCalledTimes(1);
  });
});

describe('GoodwillNoticeService.sendOa — công tắc loyalty.goodwill_oa_enabled (w81-06)', () => {
  it('khoá là loyalty.goodwill_oa_enabled, mặc định bật: chưa có dòng DB thì gửi như trước', async () => {
    const t = setup();
    await expect(t.svc.sendOa(POINTS)).resolves.toBe('SENT');
    expect(GOODWILL_OA_ENABLED_KEY).toBe('loyalty.goodwill_oa_enabled');
    expect(t.config.get).toHaveBeenCalledWith('loyalty.goodwill_oa_enabled', true);
    expect(t.oa.sendText).toHaveBeenCalledTimes(1);
  });

  it('đúng boolean false: không hỏi Zalo, không tìm tin OA, ghi log SKIPPED oa_disabled; tin trong app vẫn gửi', async () => {
    const t = setup({ oaEnabled: false });
    await expect(t.svc.sendOa(POINTS)).resolves.toBe('SKIPPED_DISABLED');
    expect(t.oa.isConfigured).not.toHaveBeenCalled();
    expect(t.oa.followerStatus).not.toHaveBeenCalled();
    expect(t.oa.sendText).not.toHaveBeenCalled();
    expect(t.prisma.oaInboundMessage.findFirst).not.toHaveBeenCalled();
    expect(t.prisma.notificationLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 'u1', channel: GOODWILL_OA_CHANNEL, status: 'SKIPPED', error: 'oa_disabled' }),
    });
    await expect(t.svc.sendInApp(POINTS)).resolves.toBe('SENT');
  });

  it('giá trị khác false (true, chuỗi, số, null), không có dịch vụ cấu hình hay đọc cấu hình lỗi: giữ hành vi hôm nay, vẫn gửi', async () => {
    for (const v of [true, 'false', 0, null, 'none', 'throws']) {
      const t = setup({ oaEnabled: v });
      await expect(t.svc.sendOa(POINTS)).resolves.toBe('SENT');
      expect(t.oa.sendText).toHaveBeenCalledTimes(1);
    }
  });

  it('đọc cờ OA lỗi: vẫn gửi (giữ hành vi) nhưng log warn có lỗi, lặp nhiều lần chỉ một dòng mỗi phút (P-T2-420)', async () => {
    resetWarnThrottleForTest();
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const t = setup({ oaEnabled: 'throws' });
      await expect(t.svc.sendOa(POINTS)).resolves.toBe('SENT');
      await expect(t.svc.sendOa(POINTS)).resolves.toBe('SENT');
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]![0])).toContain('config down');
    } finally {
      warn.mockRestore();
      resetWarnThrottleForTest();
    }
  });
});
