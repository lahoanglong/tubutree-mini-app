import { NotificationsService } from './notifications.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { ZnsClient } from '../integrations/zns/zns.client';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';
import type { SystemConfigService } from '../system-config/system-config.service';

/** TB-53: payload.card chỉ khi cờ notify.cards_enabled bật; tắt thì payload giống hệt trước khi có thẻ. */
describe('NotificationsService.notify card', () => {
  function setup(cards: boolean | 'throws') {
    const create = jest.fn().mockImplementation(async () => ({ id: 'log-1' }));
    const prisma = {
      notificationTemplate: {
        findUnique: jest.fn().mockImplementation(async ({ where }: { where: { code: string } }) =>
          where.code === 'POINTS_EXPIRING'
            ? { code: 'POINTS_EXPIRING', channel: 'INAPP', bodyTemplate: 'Bạn có {{points}} Điểm Xanh hết hạn trong {{days}} ngày tới, sớm nhất vào {{date}}.', zaloTemplateId: null }
            : { code: 'EXTERNAL_POINTS_PENDING', channel: 'INAPP', bodyTemplate: 'Đã ghi nhận {{points}} Điểm Xanh chờ cộng cho đơn {{code}}.', zaloTemplateId: null },
        ),
      },
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1', phone: '0900000000', notifyPromo: true, notifyGarden: true, notifySocial: true }), findMany: jest.fn().mockResolvedValue([]) },
      accountDeletionRequest: { findFirst: jest.fn().mockResolvedValue(null) },
      notificationLog: { create, count: jest.fn().mockResolvedValue(0), findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn(), updateMany: jest.fn().mockResolvedValue({}) },
      $transaction: jest.fn().mockImplementation(async (fn: (tx: unknown) => unknown) => fn({ $executeRaw: jest.fn(), notificationLog: { findFirst: jest.fn().mockResolvedValue(null), create } })),
    } as unknown as PrismaService;
    const analytics = { recordBestEffort: jest.fn().mockResolvedValue(undefined) } as unknown as AnalyticsEventsService;
    const config = {
      get: jest.fn().mockImplementation(async (key: string, fallback?: unknown) => {
        if (key !== 'notify.cards_enabled') return fallback;
        if (cards === 'throws') throw new Error('db');
        return cards;
      }),
    } as unknown as SystemConfigService;
    const svc = new NotificationsService(prisma, { sendTemplate: jest.fn() } as unknown as ZnsClient, analytics, undefined, config);
    return { svc, create };
  }

  const data = { points: '1.200', days: '7', date: '12/12/2026' };

  it('flag off: payload is exactly { body, data } (and dedupeKey when given), no card key', async () => {
    const { svc, create } = setup(false);
    await svc.notify('u1', 'POINTS_EXPIRING', data);
    expect(create.mock.calls[0][0].data.payload).toEqual({ body: 'Bạn có 1.200 Điểm Xanh hết hạn trong 7 ngày tới, sớm nhất vào 12/12/2026.', data });
    expect(Object.keys(create.mock.calls[0][0].data.payload)).toEqual(['body', 'data']);
    await svc.notify('u1', 'POINTS_EXPIRING', data, { dedupeKey: 'k1' });
    expect(Object.keys(create.mock.calls[1][0].data.payload)).toEqual(['body', 'data', 'dedupeKey']);
  });

  it('a config read error counts as off', async () => {
    const { svc, create } = setup('throws');
    await svc.notify('u1', 'POINTS_EXPIRING', data);
    expect(create.mock.calls[0][0].data.payload).not.toHaveProperty('card');
  });

  it('flag on: card points equal the {{points}} in the body; data and body unchanged; no personal keys', async () => {
    const { svc, create } = setup(true);
    await svc.notify('u1', 'POINTS_EXPIRING', data, { dedupeKey: 'k2' });
    const payload = create.mock.calls[0][0].data.payload;
    expect(payload.card).toEqual({ kind: 'points', state: 'expiring', title: 'Điểm Xanh sắp hết hạn', points: '1.200', days: '7', date: '12/12/2026' });
    expect(payload.body).toContain(`${payload.card.points} Điểm Xanh`);
    expect(payload.data).toEqual(data);
    expect(JSON.stringify(payload.card)).not.toMatch(/phone|address|0900000000/i);
  });

  it('pending points get expectedDate from the hint only', async () => {
    const { svc, create } = setup(true);
    await svc.notify('u1', 'EXTERNAL_POINTS_PENDING', { points: '500', code: 'AB****CD' }, { dedupeKey: 'k3', card: { expectedDate: new Date('2026-12-12T03:00:00Z') } });
    const payload = create.mock.calls[0][0].data.payload;
    expect(payload.card).toMatchObject({ state: 'pending', points: '500', expectedDate: '2026-12-12' });
    expect(payload.data).toEqual({ points: '500', code: 'AB****CD' });
  });
});
