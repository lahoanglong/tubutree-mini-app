import { Logger } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { ZaloOaMessageClient, ZaloOaFollowStatus } from '../integrations/zalo-oa/zalo-oa-message.client';
import { GOODWILL_OA_CHANNEL, GoodwillNoticeService, goodwillNotice, type GoodwillNoticeInput } from './goodwill-notice.service';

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
    user: { findUnique: jest.fn().mockResolvedValue(o.zaloId === null ? { zaloId: null } : { zaloId: o.zaloId ?? 'app-1' }) },
    oaInboundMessage: { findFirst: jest.fn().mockResolvedValue(o.inbound ?? null) },
    notificationLog: { create: jest.fn().mockResolvedValue({ id: 'skip' }), update: jest.fn().mockResolvedValue({}) },
    $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const notifications = {
    notifyWithRetry: jest.fn().mockResolvedValue('SENT'),
    renderBody: jest.fn().mockResolvedValue(o.body === undefined ? BODY : o.body),
  };
  const oa = {
    isConfigured: jest.fn().mockResolvedValue(o.configured ?? true),
    followerStatus: jest.fn().mockResolvedValue(o.follow ?? 'FOLLOWER'),
    sendText: jest.fn().mockResolvedValue(o.sent ?? true),
  };
  const svc = new GoodwillNoticeService(prisma as unknown as PrismaService, notifications as unknown as NotificationsService, oa as unknown as ZaloOaMessageClient);
  return { svc, prisma, tx, notifications, oa };
}

const POINTS: GoodwillNoticeInput = { grantId: 'g1', userId: 'u1', kind: 'POINTS', amount: 30_000, orderCode: 'TB123' };
const WALLET: GoodwillNoticeInput = { grantId: 'g2', userId: 'u1', kind: 'WALLET', amount: 50_000, orderCode: null };

describe('goodwillNotice — mẫu tin và dữ liệu', () => {
  it('Điểm Xanh: mã GOODWILL_POINTS_CREDITED, số điểm có dấu chấm, câu đơn khi có mã đơn', () => {
    expect(goodwillNotice(POINTS)).toEqual({ templateCode: 'GOODWILL_POINTS_CREDITED', data: { points: '30.000', order_note: ' cho đơn TB123' } });
  });

  it('Ví: mã GOODWILL_WALLET_CREDITED, số tiền kèm "đ", không có mã đơn thì câu đơn rỗng', () => {
    expect(goodwillNotice(WALLET)).toEqual({ templateCode: 'GOODWILL_WALLET_CREDITED', data: { amount: '50.000đ', order_note: '' } });
  });
});

describe('GoodwillNoticeService.send (w76-03)', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  it('tin trong app: chỉ in-app (inAppOnly, không ZNS), khoá chống trùng theo lần tặng, đi đường thử lại', async () => {
    const { svc, notifications } = setup({ zaloId: null });
    const r = await svc.send(POINTS);
    expect(notifications.notifyWithRetry).toHaveBeenCalledWith(
      'u1',
      'GOODWILL_POINTS_CREDITED',
      { points: '30.000', order_note: ' cho đơn TB123' },
      { dedupeKey: 'goodwill:g1', inAppOnly: true },
      'goodwill=g1',
    );
    expect(r.inApp).toBe('SENT');
  });

  it('khách quan tâm OA: kiểm quan tâm rồi gửi đúng lời tin trong app tới id theo OA của lần nhắn gần nhất; log PENDING → SENT', async () => {
    const { svc, prisma, tx, oa, notifications } = setup({ inbound: { zaloUserId: 'oa-77' } });
    const r = await svc.send(POINTS);
    expect(r).toEqual({ inApp: 'SENT', oa: 'SENT' });
    expect(prisma.oaInboundMessage.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { rawPayload: { path: ['user_id_by_app'], equals: 'app-1' } } }));
    expect(notifications.renderBody).toHaveBeenCalledWith('GOODWILL_POINTS_CREDITED', { points: '30.000', order_note: ' cho đơn TB123' });
    expect(oa.followerStatus).toHaveBeenCalledWith('oa-77');
    expect(oa.sendText).toHaveBeenCalledWith('oa-77', BODY);
    expect(tx.notificationLog.create).toHaveBeenCalledWith({
      data: { userId: 'u1', templateCode: 'GOODWILL_POINTS_CREDITED', channel: GOODWILL_OA_CHANNEL, status: 'PENDING', payload: { body: BODY, data: { points: '30.000', order_note: ' cho đơn TB123' }, dedupeKey: 'goodwill:g1' } },
      select: { id: true },
    });
    expect(prisma.notificationLog.update).toHaveBeenCalledWith({ where: { id: 'log-oa' }, data: { status: 'SENT' } });
  });

  it('chưa từng nhắn OA: thử id theo ứng dụng (users.zaloId)', async () => {
    const { svc, oa } = setup({ inbound: null });
    await svc.send(WALLET);
    expect(oa.followerStatus).toHaveBeenCalledWith('app-1');
    expect(oa.sendText).toHaveBeenCalledWith('app-1', BODY);
  });

  it.each<[string, Opts, string, string]>([
    ['khách chưa đăng nhập bằng Zalo', { zaloId: null }, 'SKIPPED_NO_ZALO', 'no_zalo'],
    ['OA chưa có token', { configured: false }, 'SKIPPED_NOT_CONFIGURED', 'oa_not_configured'],
    ['mẫu tin bị xoá', { body: null }, 'SKIPPED_NO_TEMPLATE', 'no_template'],
    ['khách không quan tâm OA', { follow: 'NOT_FOLLOWER' }, 'SKIPPED_NOT_FOLLOWER', 'not_follower'],
    ['Zalo không trả lời rõ trạng thái quan tâm', { follow: 'UNKNOWN' }, 'SKIPPED_NOT_FOLLOWER', 'follow_unknown'],
  ])('%s: không gửi OA, ghi log SKIPPED kèm lý do; tin trong app vẫn đi', async (_name, opts, outcome, reason) => {
    const { svc, prisma, oa, notifications } = setup(opts);
    const r = await svc.send(POINTS);
    expect(r).toEqual({ inApp: 'SENT', oa: outcome });
    expect(oa.sendText).not.toHaveBeenCalled();
    expect(notifications.notifyWithRetry).toHaveBeenCalledTimes(1);
    expect(prisma.notificationLog.create).toHaveBeenCalledWith({
      data: { userId: 'u1', templateCode: 'GOODWILL_POINTS_CREDITED', channel: GOODWILL_OA_CHANNEL, status: 'SKIPPED', error: reason, payload: { data: { points: '30.000', order_note: ' cho đơn TB123' }, dedupeKey: 'goodwill:g1' } },
    });
  });

  it('Zalo từ chối gửi: FAILED, log FAILED kèm lý do', async () => {
    const { svc, prisma } = setup({ sent: false });
    expect((await svc.send(POINTS)).oa).toBe('FAILED');
    expect(prisma.notificationLog.update).toHaveBeenCalledWith({ where: { id: 'log-oa' }, data: { status: 'FAILED', error: 'oa_send_failed' } });
  });

  it('lần tặng đã có tin OA (PENDING/SENT): không gửi lần hai', async () => {
    const { svc, oa, tx } = setup({ alreadyClaimed: true });
    expect((await svc.send(POINTS)).oa).toBe('DUPLICATE');
    expect(oa.sendText).not.toHaveBeenCalled();
    expect(tx.notificationLog.create).not.toHaveBeenCalled();
  });

  it('lỗi DB ở kênh OA: không ném, OA = FAILED, kết quả tin trong app giữ nguyên', async () => {
    const { svc, prisma, notifications } = setup();
    notifications.notifyWithRetry.mockResolvedValue('QUEUED');
    prisma.user.findUnique.mockRejectedValue(new Error('db down'));
    await expect(svc.send(POINTS)).resolves.toEqual({ inApp: 'QUEUED', oa: 'FAILED' });
  });
});
