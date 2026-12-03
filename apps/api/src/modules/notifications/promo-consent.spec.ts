import 'reflect-metadata';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { NOTIFY_CONSENT_SOURCES, NotificationsService } from './notifications.service';
import { NotificationsController } from './notifications.controller';
import type { PrismaService } from '../../prisma/prisma.service';
import type { ZnsClient } from '../integrations/zns/zns.client';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';

function svc(row: Record<string, unknown>) {
  const update = jest.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...row, ...data }));
  const findUniqueOrThrow = jest.fn().mockResolvedValue(row);
  const prisma = { user: { findUniqueOrThrow, update } } as unknown as PrismaService;
  return { s: new NotificationsService(prisma, {} as ZnsClient, {} as AnalyticsEventsService), findUniqueOrThrow, update };
}

describe('NotificationsService.promoConsent (tubu-w142)', () => {
  it('chưa từng bấm: confirmedAt null (mặc định true từ trước không phải đồng ý rõ ràng)', async () => {
    const { s } = svc({ notifyPromo: true, notifyPromoAt: null, notifyPromoSource: null, notifyPromoTextVersion: null });
    await expect(s.promoConsent('u1')).resolves.toEqual({ promo: true, confirmedAt: null, source: null, textVersion: null });
  });

  it('đã bấm đồng ý: trả mốc ISO, nguồn và phiên bản câu chữ; chỉ đọc đúng người gọi', async () => {
    const at = new Date('2026-12-04T03:00:00.000Z');
    const { s, findUniqueOrThrow } = svc({ notifyPromo: true, notifyPromoAt: at, notifyPromoSource: 'footer_signup', notifyPromoTextVersion: 'newsletter-v1' });
    await expect(s.promoConsent('u1')).resolves.toEqual({ promo: true, confirmedAt: at.toISOString(), source: 'footer_signup', textVersion: 'newsletter-v1' });
    expect(findUniqueOrThrow).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'u1' } }));
  });

  it('không lộ công tắc khác (Vườn Xanh, tương tác) hay trường nhạy cảm', async () => {
    const { s } = svc({ notifyPromo: false, notifyPromoAt: new Date(), notifyPromoSource: 'footer_signup', notifyPromoTextVersion: 'v', notifyGarden: true, phone: '0912345678' });
    expect(Object.keys(await s.promoConsent('u1')).sort()).toEqual(['confirmedAt', 'promo', 'source', 'textVersion']);
  });
});

describe('đăng ký / huỷ nhận tin ghi bằng chứng đồng ý (tubu-w142)', () => {
  it.each(['footer_signup', 'post_order'])('nguồn %s được nhận; đăng ký ghi mốc, nguồn, phiên bản chữ; huỷ cũng ghi (một chạm)', async (source) => {
    expect(NOTIFY_CONSENT_SOURCES).toContain(source);
    const { s, update } = svc({ notifyPromo: true, notifyGarden: true, notifySocial: true });
    await s.updatePrefs('u1', { notifyPromo: true, source: source as never, textVersion: 'newsletter-v1' });
    expect(update.mock.calls[0]![0].data).toMatchObject({ notifyPromo: true, notifyPromoSource: source, notifyPromoTextVersion: 'newsletter-v1', notifyPromoAt: expect.any(Date) });
    expect(update.mock.calls[0]![0].data).not.toHaveProperty('notifyGarden');
    await s.updatePrefs('u1', { notifyPromo: false, source: source as never, textVersion: 'newsletter-v1' });
    expect(update.mock.calls[1]![0].data).toMatchObject({ notifyPromo: false, notifyPromoSource: source });
  });

  it('nguồn lạ bị chặn ở DTO', async () => {
    const proto = Reflect.getMetadata('design:paramtypes', NotificationsController.prototype, 'updatePrefs')[1] as new () => object;
    const bad = plainToInstance(proto, { notifyPromo: true, source: 'hack' });
    expect((await validate(bad)).some((e) => e.property === 'source')).toBe(true);
    const ok = plainToInstance(proto, { notifyPromo: true, source: 'footer_signup', textVersion: 'newsletter-v1' });
    expect(await validate(ok)).toEqual([]);
  });
});
