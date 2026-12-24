import { randomBytes } from 'node:crypto';
import type { ReminderExcludeReason, ReminderPreviewCounts } from '@tubutree/shared-types';
import { PrismaService } from '../../src/prisma/prisma.service';
import { startOfVnDay } from '../../src/common/vn-time';
import type { AnalyticsEventsService } from '../../src/modules/analytics/analytics-events.service';
import type { ZnsClient } from '../../src/modules/integrations/zns/zns.client';
import type { MssClient } from '../../src/modules/integrations/mss/mss.client';
import { MssRefillEventSender } from '../../src/modules/integrations/mss/mss-refill-event.sender';
import { CartRecoveryService } from '../../src/modules/lifecycle/cart-recovery.service';
import { ReminderPreviewService, REMINDER_PREVIEW_KEYS } from '../../src/modules/lifecycle/reminder-preview.service';
import { ReorderCycleReminderService } from '../../src/modules/lifecycle/reorder-cycle-reminder.service';
import { ViewedPriceNoticeService } from '../../src/modules/lifecycle/viewed-price-notice.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { RefillReminderService } from '../../src/modules/notifications/refill-reminder.service';
import type { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { createOrder, createRealUser, deleteItData, randCode, warmPool } from './helpers';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Chỉ chữ, không "x": tên sản phẩm mang tag có số và "x" bị luật gói nhiều món đọc nhầm, cặp Refill không ghép được. */
function letterTag(len: number): string {
  const letters = 'abcdefghjkmnpqrstuvwyz';
  return [...randomBytes(len)].map((b) => letters[b % letters.length]).join('');
}

const phone = () => `09${String(randomBytes(4).readUInt32BE() % 100_000_000).padStart(8, '0')}`;

/**
 * Xem trước tin nhắc trên Postgres THẬT, với NotificationsService thật: số khách xem trước báo phải bằng số khách thật sự có tin sau khi chính
 * dịch vụ đó chạy trên cùng dữ liệu, và xem trước không đổi một dòng nào ở bất kỳ bảng nào. DB dùng chung với spec khác nên lý do loại so bằng
 * phần tăng thêm sau khi gieo dữ liệu của ca.
 */
describe('Xem trước tin nhắc khách quay lại (real Postgres)', () => {
  let prisma: PrismaService;
  const values: Record<string, unknown> = {};
  const config = { get: async <T>(k: string, fb?: T): Promise<T> => (k in values ? (values[k] as T) : (fb as T)) } as unknown as SystemConfigService;
  const sendTemplate = jest.fn();
  const add = jest.fn().mockResolvedValue({});
  const record = jest.fn();
  const mssRequest = jest.fn().mockResolvedValue({});
  const mss = { isConfigured: () => true, request: mssRequest } as unknown as MssClient;
  const tag = letterTag(8);
  const userIds: string[] = [];
  const productIds: string[] = [];
  let notifications: NotificationsService;
  let cart: CartRecoveryService;
  let reorder: ReorderCycleReminderService;
  let viewed: ViewedPriceNoticeService;
  let refill: RefillReminderService;
  let preview: ReminderPreviewService;
  let bottle: string;
  let refillVariation: string;
  let floor: string;
  let saleSlug: string;

  const user = async (data: Parameters<typeof createRealUser>[1] = {}) => {
    const u = await createRealUser(prisma, { notifyPromo: true, notifyPromoAt: new Date(Date.now() - DAY), ...data });
    userIds.push(u.id);
    return u;
  };
  const product = async (slug: string, name: string, variationName: string, salePrice: number | null = null) => {
    const p = await prisma.product.create({
      data: { brand: `ITPV${tag}`, slug: `${slug}-${tag}`, name, description: 'IT', basePrice: 100_000, isActive: true, approvalStatus: 'APPROVED', thumbnail: 'https://img.test/x.jpg' },
    });
    productIds.push(p.id);
    const v = await prisma.variation.create({
      data: { productId: p.id, sku: `ITPV-${slug}-${tag}`, name: variationName, attributes: {}, retailPrice: 100_000, salePrice, stock: 10, isActive: true },
    });
    return { slug: p.slug, id: v.id };
  };
  const delivered = (userId: string, variationId: string, productName: string, variationName: string, daysAgo: number) =>
    createOrder(prisma, {
      userId,
      status: 'DELIVERED',
      createdAt: new Date(Date.now() - (daysAgo + 1) * DAY),
      deliveredAt: new Date(Date.now() - daysAgo * DAY - HOUR),
      items: { create: { variationId, productName, variationName, unitPrice: 100_000, quantity: 1, total: 100_000 } },
    });
  const idleCart = (userId: string, updatedAt: Date) => prisma.cart.create({ data: { userId, updatedAt, items: { create: { variationId: floor, quantity: 1 } } } });

  const reasonDelta = (after: ReminderPreviewCounts, before: ReminderPreviewCounts, part: 'today' | 'zns' = 'today') => {
    const of = (c: ReminderPreviewCounts) => new Map((c[part]?.excluded ?? []).map((e) => [e.reason, e.count]));
    const b = of(before);
    const out: Partial<Record<ReminderExcludeReason, number>> = {};
    for (const [reason, count] of of(after)) if (count !== (b.get(reason) ?? 0)) out[reason] = count - (b.get(reason) ?? 0);
    return out;
  };
  const logIds = async () => new Set((await prisma.notificationLog.findMany({ select: { id: true } })).map((l) => l.id));
  /** Khách thật sự có tin mới của một mẫu, ngoài các dòng đã có ở `known`. */
  const recipients = async (templateCode: string, channel: 'INAPP' | 'ZNS', known: ReadonlySet<string>) => {
    const logs = await prisma.notificationLog.findMany({ where: { templateCode, channel }, select: { id: true, userId: true } });
    return new Set(logs.filter((l) => !known.has(l.id)).map((l) => l.userId));
  };
  /** Số dòng và tổng băm nội dung của MỌI bảng: thêm, sửa hay xoá một dòng đều đổi kết quả. */
  const fingerprint = async () => {
    const tables = await prisma.$queryRaw<{ t: string }[]>`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`;
    const out: Record<string, string> = {};
    for (const { t } of tables) {
      const [r] = await prisma.$queryRawUnsafe<{ f: string }[]>(`SELECT count(*)::text || ':' || coalesce(sum(hashtextextended(x::text, 0)), 0)::text AS f FROM "${t}" x`);
      out[t] = r!.f;
    }
    return out;
  };

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    notifications = new NotificationsService(
      prisma,
      { sendTemplate } as unknown as ZnsClient,
      { recordBestEffort: record } as unknown as AnalyticsEventsService,
      { add, remove: jest.fn() } as never,
      config,
    );
    cart = new CartRecoveryService(prisma, config, notifications);
    reorder = new ReorderCycleReminderService(prisma, config, notifications);
    viewed = new ViewedPriceNoticeService(prisma, config, notifications);
    refill = new RefillReminderService(prisma, notifications, config, new MssRefillEventSender(config, mss));
    preview = new ReminderPreviewService(prisma, config, notifications, cart, reorder, viewed, refill, mss);
    const brand = `ITPV${tag}`;
    bottle = (await product('itpv-chai', `Nước rửa chén ${brand} 3,8L`, '3,8L')).id;
    refillVariation = (await product('refill-itpv', `Refill Nước rửa chén ${brand} 10L`, '10L')).id;
    floor = (await product('itpv-lau', `Nước lau sàn ${brand} 500ml`, '500ml')).id;
    saleSlug = (await product('itpv-giam', `Xà bông ${brand}`, 'Mặc định', 70_000)).slug;
  });

  beforeEach(() => {
    // Mọi cờ gửi mặc định tắt: xem trước phải trả lời "nếu bật thì sao" khi cờ còn tắt.
    for (const k of Object.keys(values)) delete values[k];
    values['miniapp.hide_restricted_products'] = false;
    [sendTemplate, add, record, mssRequest].forEach((m) => m.mockClear());
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.analyticsEvent.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.refillReminder.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.reorderReminder.deleteMany({ where: { userId: { in: userIds } } });
    await deleteItData(prisma, { userIds, productIds });
    await prisma.$disconnect();
  });

  it('giỏ bỏ quên: số khách bằng số khách có tin sau khi dịch vụ chạy; lý do loại đúng', async () => {
    // 10 giờ sáng mai: trong khung gửi bất kể lúc chạy test.
    const now = new Date(startOfVnDay().getTime() + DAY + 10 * HOUR);
    const idleSince = new Date(now.getTime() - 6 * HOUR);
    const before = await preview.count('cart', now);
    for (let i = 0; i < 3; i++) await idleCart((await user()).id, idleSince);
    const bought = await user();
    await idleCart(bought.id, idleSince);
    await createOrder(prisma, { userId: bought.id, createdAt: new Date(now.getTime() - 5 * HOUR) });
    await idleCart((await user({ notifyPromo: false })).id, idleSince);
    const cooling = await idleCart((await user()).id, idleSince);
    const sentAt = new Date(now.getTime() - 3 * DAY);
    await prisma.cartRecoveryReminder.create({ data: { cartId: cooling.id, abandonedAt: sentAt, dueAt: sentAt, createdAt: sentAt, status: 'SENT' } });

    const after = await preview.count('cart', now);
    expect(after.today.eligible - before.today.eligible).toBe(3);
    expect(reasonDelta(after, before)).toEqual({ BOUGHT_AGAIN: 1, OPTED_OUT: 1, CAP: 1 });

    values['remarketing.cart_recovery_safe_enabled'] = true;
    const known = await logIds();
    let run = await cart.runOnce(now);
    for (let i = 0; i < 5 && run && run.sent + run.cancelled > 0; i++) run = await cart.runOnce(now);
    expect((await recipients('CART_ABANDONED', 'INAPP', known)).size).toBe(after.today.eligible);
  });

  it('giỏ bỏ quên ngoài khung giờ: không ai nhận ngay, giỏ đủ điều kiện nằm ở ngoài giờ gửi', async () => {
    const night = new Date(startOfVnDay().getTime() + 2 * DAY + 23 * HOUR);
    const before = await preview.count('cart', night);
    await idleCart((await user()).id, new Date(night.getTime() - 6 * HOUR));
    const after = await preview.count('cart', night);
    expect(after.today.eligible).toBe(0);
    expect(reasonDelta(after, before)).toEqual({ QUIET_HOURS: 1 });
  });

  it('7 ngày của giỏ: tính khách đường nhắc cũ đã nhắc (đường đó ghi đè mốc bỏ giỏ) và khách đủ điều kiện giữa ngày rồi mới mua', async () => {
    const now = new Date(startOfVnDay().getTime() + DAY + 10 * HOUR);
    const before = await preview.count('cart', now);
    const old = await user();
    const claimedAt = new Date(now.getTime() - 2 * DAY);
    const c = await idleCart(old.id, claimedAt);
    await prisma.$executeRaw`UPDATE carts SET "abandonRemindedAt" = "updatedAt" WHERE id = ${c.id}`;
    await prisma.notificationLog.create({ data: { userId: old.id, templateCode: 'CART_ABANDONED', channel: 'INAPP', payload: { data: {} }, status: 'SENT', sentAt: claimedAt } });
    // Bỏ giỏ 10h hôm qua, mua lúc 16h: tin an toàn đã đi khoảng 14h.
    const midday = await user();
    await idleCart(midday.id, new Date(now.getTime() - DAY));
    await createOrder(prisma, { userId: midday.id, createdAt: new Date(now.getTime() - DAY + 6 * HOUR) });

    const after = await preview.count('cart', now);
    expect(after.today.eligible - before.today.eligible).toBe(0);
    expect(after.last7Days.eligible - before.last7Days.eligible).toBe(2);
  });

  it('xem lại một ngày cũ: tin lưu sau thời điểm đó không tính là đã nhắc', async () => {
    const u = await user();
    const sentAt = new Date(Date.now() - DAY);
    const dedupeKey = `itpv:${u.id}`;
    await prisma.notificationLog.create({ data: { userId: u.id, templateCode: 'REORDER_REMINDER_REFILL', channel: 'INAPP', payload: { data: {}, dedupeKey }, status: 'SENT', sentAt } });
    const at = async (asOf: Date) => (await notifications.previewInApp(prisma, 'REORDER_REMINDER_REFILL', [{ userId: u.id, dedupeKey }], asOf)).get(u.id);
    expect(await at(new Date(sentAt.getTime() - 100))).toBeNull();
    expect(await at(new Date())).toBe('ALREADY_REMINDED');
  });

  it('nhắc theo chu kỳ kèm ZNS: hai con số bằng số tin trong app và số tin ZNS thật', async () => {
    values['retention.reorder_cycle_zns_enabled'] = true;
    values['notify.proactive_cap_enabled'] = true;
    values['notify.proactive_per_day'] = 1;
    values['notify.promo_require_confirmed_enabled'] = true;
    // Gắn mã ZNS cho mẫu trong DB test để đường ZNS chạy thật tới bước xếp hàng (hàng đợi giả).
    const old = await prisma.notificationTemplate.findUnique({ where: { code: 'REORDER_REMINDER' } });
    const zns = { channel: 'ZNS', zaloTemplateId: 'zt-it' };
    await prisma.notificationTemplate.upsert({ where: { code: 'REORDER_REMINDER' }, update: zns, create: { id: `it-${tag}`, code: 'REORDER_REMINDER', bodyTemplate: 'Mua lại {{product}}', ...zns } });
    try {
      const before = await preview.count('reorder_cycle', new Date());
      const due = async (data: Parameters<typeof user>[0]) => {
        const u = await user(data);
        await delivered(u.id, floor, `Nước lau sàn ITPV${tag} 500ml`, '500ml', 26);
        return u;
      };
      await due({ phone: phone() });
      await due({ phone: phone() });
      await due({});
      await due({ phone: phone(), notifyPromoAt: null });
      await due({ phone: phone(), notifyPromo: false });
      const full = await due({ phone: phone() });
      await notifications.notify(full.id, 'CART_ABANDONED', { product: 'IT' }, { znsTemplateId: 'zt-it' });
      expect(await prisma.notificationLog.count({ where: { userId: full.id, channel: 'ZNS' } })).toBe(1);

      const now = new Date();
      const after = await preview.count('reorder_cycle', now);
      expect(after.today.eligible - before.today.eligible).toBe(5);
      expect(reasonDelta(after, before)).toEqual({ OPTED_OUT: 1 });
      expect(after.zns!.eligible - before.zns!.eligible).toBe(2);
      expect(reasonDelta(after, before, 'zns')).toEqual({ NO_PHONE: 1, NO_CONSENT: 1, CAP: 1 });

      const known = await logIds();
      await (reorder as unknown as { runOnce(now: Date): Promise<unknown> }).runOnce(now);
      expect((await recipients('REORDER_REMINDER', 'INAPP', known)).size).toBe(after.today.eligible);
      expect((await recipients('REORDER_REMINDER', 'ZNS', known)).size).toBe(after.zns!.eligible);
    } finally {
      if (old) await prisma.notificationTemplate.update({ where: { code: 'REORDER_REMINDER' }, data: { channel: old.channel, zaloTemplateId: old.zaloTemplateId } });
      else await prisma.notificationTemplate.delete({ where: { code: 'REORDER_REMINDER' } });
    }
  });

  it.each([['refill_21d', false] as const, ['refill_smart', true] as const])('%s và Refill qua Zalo: khớp số tin trong app và số lời gọi MSS; tài khoản đã gộp tính một khách', async (key, smart) => {
    values['retention.smart_reorder_cycle_enabled'] = smart;
    const daysAgo = smart ? 46 : 23;
    const at = new Date();
    const before = await preview.count(key, at);
    const zaloBefore = await preview.count('refill_zalo', at);
    const ordered = async (data: Parameters<typeof user>[0]) => {
      const u = await user(data);
      await delivered(u.id, bottle, `Nước rửa chén ITPV${tag} 3,8L`, '3,8L', daysAgo);
      return u;
    };
    await ordered({ phone: phone() });
    await ordered({});
    await ordered({ phone: phone(), phoneVerifiedAt: null });
    await ordered({ notifyPromo: false });
    const again = await ordered({ phone: phone() });
    await createOrder(prisma, {
      userId: again.id,
      createdAt: new Date(Date.now() - 2 * DAY),
      items: { create: { variationId: refillVariation, productName: 'Refill IT', variationName: '10L', unitPrice: 100_000, quantity: 1, total: 100_000 } },
    });
    const target = await user({ phone: phone() });
    await ordered({ mergedIntoId: target.id });
    // Cả nguồn (không số, đơn giao trước) lẫn đích (có số) đều tới hạn: lượt gửi nhận đơn của nguồn rồi chặn đích, nên không có lời gọi MSS nào.
    const both = await user({ phone: phone() });
    const source = await user({ mergedIntoId: both.id });
    await delivered(source.id, bottle, `Nước rửa chén ITPV${tag} 3,8L`, '3,8L', daysAgo + 1);
    await delivered(both.id, bottle, `Nước rửa chén ITPV${tag} 3,8L`, '3,8L', daysAgo);

    const now = new Date();
    const after = await preview.count(key, now);
    const zalo = await preview.count('refill_zalo', now);
    expect(after.today.eligible - before.today.eligible).toBeGreaterThanOrEqual(3);
    expect(reasonDelta(after, before)).toMatchObject({ OPTED_OUT: 1, BOUGHT_AGAIN: 1 });
    // Tin sang MSS lấy số của tài khoản đứng tên đơn: đơn còn ở tài khoản nguồn không có số thì cũng thiếu số, dù tài khoản đích có.
    expect(reasonDelta(zalo, zaloBefore)).toMatchObject({ NO_PHONE: 3, UNVERIFIED_PHONE: 1 });

    values['mss.refill_zalo_enabled'] = true;
    const known = await logIds();
    await (refill as unknown as { runOnce(now: Date): Promise<unknown> }).runOnce(now);
    const got = await recipients('REORDER_REMINDER_REFILL', 'INAPP', known);
    expect(got.size).toBe(after.today.eligible);
    // Cờ đang bật và lượt hôm nay đã chạy: người vừa nhận vẫn nằm trong số 7 ngày.
    const sent = await preview.count(key, new Date());
    expect(sent.today.eligible).toBe(0);
    expect(sent.last7Days.eligible).toBeGreaterThanOrEqual(got.size);
    expect(mssRequest).toHaveBeenCalledTimes(zalo.today.eligible);
  });

  it('báo giá món đã xem: khớp số tin thật; 7 ngày gồm cả khách chỉ đủ điều kiện những ngày trước', async () => {
    const seen = (u: { id: string }, daysAgo: number) =>
      prisma.analyticsEvent.create({
        data: { eventId: `itpv-${randCode(14)}`, eventName: 'product_viewed', occurredAt: new Date(Date.now() - daysAgo * DAY), userId: u.id, platform: 'web', props: { productSlug: saleSlug } },
      });
    const before = await preview.count('viewed_price', new Date());
    await seen(await user(), 0);
    await seen(await user(), 1);
    await seen(await user({ notifyPromo: false }), 0);
    await seen(await user(), 5);

    const now = new Date();
    const after = await preview.count('viewed_price', now);
    expect(after.today.eligible - before.today.eligible).toBe(2);
    expect(after.last7Days.eligible - before.last7Days.eligible).toBe(3);
    const known = await logIds();
    await viewed.processAll(now);
    expect((await recipients('VIEWED_PRICE_NOTICE', 'INAPP', known)).size).toBe(after.today.eligible);
  });

  it('mở cả màn hình khi mọi cờ bật: không bảng nào đổi, không xếp hàng, không gọi ZNS, MSS hay ghi sự kiện; phản hồi không có danh tính', async () => {
    const u = await user({ phone: phone() });
    await idleCart(u.id, new Date(Date.now() - 6 * HOUR));
    await delivered(u.id, bottle, `Nước rửa chén ITPV${tag} 3,8L`, '3,8L', 23);
    for (const k of [
      'remarketing.cart_recovery_safe_enabled',
      'retention.reorder_cycle_enabled',
      'retention.refill_21d_reminder_enabled',
      'mss.refill_zalo_enabled',
      'catalog.viewed_price_notice_enabled',
    ])
      values[k] = true;

    const before = await fingerprint();
    expect(Object.keys(before)).toEqual(
      expect.arrayContaining(['notification_logs', 'cart_recovery_reminders', 'reorder_reminders', 'refill_reminders', 'analytics_events', 'notification_proactive_counters']),
    );
    const items = await preview.list();
    const counts = await Promise.all(REMINDER_PREVIEW_KEYS.map((k) => preview.counts(k)));
    expect(await fingerprint()).toEqual(before);
    expect(items.map((i) => i.key)).toEqual([...REMINDER_PREVIEW_KEYS]);
    expect(counts.find((c) => c.key === 'refill_21d')!.today.eligible).toBeGreaterThan(0);
    for (const m of [sendTemplate, add, record, mssRequest]) expect(m).not.toHaveBeenCalled();
    const body = JSON.stringify([items, counts]);
    for (const secret of [u.id, u.fullName!, u.phone!, u.referralCode]) expect(body).not.toContain(secret);
  });

  it('ghi chú bản cũ đang gửi cùng mẫu: có khi cờ bản mới tắt, hết khi bật', async () => {
    const notes = async () => new Map((await preview.list()).map((i) => [i.key, i.sampleNote]));
    const off = await notes();
    expect(off.get('cart')).toContain('Bản nhắc giỏ cũ');
    expect(off.get('reorder_cycle')).toContain('Bản nhắc mua lại cũ');
    expect(off.get('refill_21d')).toBeNull();
    for (const k of ['remarketing.cart_recovery_safe_enabled', 'retention.reorder_cycle_enabled', 'retention.refill_21d_reminder_enabled']) values[k] = true;
    const on = await notes();
    expect([on.get('cart'), on.get('reorder_cycle')]).toEqual([null, null]);
    expect(on.get('refill_smart')).toContain('dùng chung mẫu');
  });

  it('hàm chọn người lỡ ghi thì Postgres từ chối, không có dòng nào', async () => {
    const u = await user();
    const writes = {
      preview: async (db: Pick<PrismaService, 'notificationLog'>) => {
        await db.notificationLog.create({ data: { userId: u.id, templateCode: 'IT', channel: 'INAPP', payload: {}, status: 'SENT' } });
        return { picks: [], excluded: [], truncated: false };
      },
    } as unknown as ViewedPriceNoticeService;
    const bad = new ReminderPreviewService(prisma, config, notifications, cart, reorder, writes, refill, mss);
    await expect(bad.count('viewed_price', new Date())).rejects.toThrow(/read-only/i);
    expect(await prisma.notificationLog.count({ where: { userId: u.id } })).toBe(0);
  });
});
