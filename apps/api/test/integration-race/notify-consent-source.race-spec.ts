import { PrismaService } from '../../src/prisma/prisma.service';
import { NOTIFY_CONSENT_SOURCES, NotificationsService } from '../../src/modules/notifications/notifications.service';
import type { ZnsClient } from '../../src/modules/integrations/zns/zns.client';
import type { AnalyticsEventsService } from '../../src/modules/analytics/analytics-events.service';
import { createUser, deleteItData, uniquePhone, warmPool } from './helpers';

/**
 * Mọi `source` mà API nhận (NOTIFY_CONSENT_SOURCES) phải lưu được vào users.notify*Source trên Postgres THẬT: ràng buộc
 * users_notify_consent_source_check từng chỉ có 3 giá trị nên ô "Đăng ký nhận tin" (footer_signup/post_order) lỗi lưu,
 * mà spec dịch vụ mock Prisma không bắt được.
 */
describe('nguồn đồng ý nhận tin lưu được vào DB (real Postgres)', () => {
  let prisma: PrismaService;
  let notifications: NotificationsService;
  const userIds: string[] = [];

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    notifications = new NotificationsService(prisma, {} as ZnsClient, {} as AnalyticsEventsService);
  });

  afterAll(async () => {
    await deleteItData(prisma, { userIds });
    await prisma.$disconnect();
  });

  it.each([...NOTIFY_CONSENT_SOURCES])('updatePrefs với source=%s ghi được và đọc lại đúng', async (source) => {
    const u = await createUser(prisma, { phone: uniquePhone() });
    userIds.push(u.id);
    await notifications.updatePrefs(u.id, { notifyPromo: true, notifyGarden: true, notifySocial: true, source, textVersion: 'newsletter-v1' });
    await expect(prisma.user.findUniqueOrThrow({ where: { id: u.id }, select: { notifyPromoSource: true, notifyGardenSource: true, notifySocialSource: true } })).resolves.toEqual({
      notifyPromoSource: source,
      notifyGardenSource: source,
      notifySocialSource: source,
    });
  });

  it('nguồn lạ vẫn bị DB từ chối', async () => {
    const u = await createUser(prisma, { phone: uniquePhone() });
    userIds.push(u.id);
    await expect(prisma.user.update({ where: { id: u.id }, data: { notifyPromoSource: 'hacker' } })).rejects.toThrow();
  });
});
