import 'reflect-metadata';
import { NotificationsService } from './notifications.service';
import { RefillReminderService } from './refill-reminder.service';
import { PromoConsentGapController } from './promo-consent-gap.controller';
import { promoAllowed, PROMO_REQUIRE_CONFIRMED_KEY } from './notification-categories';
import { refillReminderConsentMissing, refillReminderOptedOut } from './refill-reminder.rules';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import type { PrismaService } from '../../prisma/prisma.service';
import type { ZnsClient } from '../integrations/zns/zns.client';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';
import type { SystemConfigService } from '../system-config/system-config.service';

const AT = new Date('2026-12-01T03:00:00.000Z');

// Bảng chân trị TB-07: (cờ, notifyPromo, notifyPromoAt) -> được gửi tin khuyến mãi ngoài app?
const TRUTH: [boolean, boolean, Date | null, boolean][] = [
  [false, true, null, true], // cờ tắt: y hệt hiện tại
  [false, true, AT, true],
  [false, false, null, false],
  [false, false, AT, false],
  [true, true, null, false], // cờ bật, chưa có mốc: chặn
  [true, true, AT, true],
  [true, false, null, false],
  [true, false, AT, false],
];

describe('promoAllowed (TB-07): bảng chân trị', () => {
  it.each(TRUTH)('cờ=%s notifyPromo=%s notifyPromoAt=%s -> %s', (flag, promo, at, expected) => {
    expect(promoAllowed({ notifyPromo: promo, notifyPromoAt: at }, flag)).toBe(expected);
  });
  it('không có user hoặc thiếu cột notifyPromoAt: cờ tắt như cũ, cờ bật thì chặn (không cho qua nhầm)', () => {
    expect(promoAllowed(null, false)).toBe(false);
    expect(promoAllowed(undefined, true)).toBe(false);
    expect(promoAllowed({ notifyPromo: true }, false)).toBe(true);
    expect(promoAllowed({ notifyPromo: true }, true)).toBe(false);
  });
  it('mốc dạng chuỗi ISO cũng tính là có mốc', () => {
    expect(promoAllowed({ notifyPromo: true, notifyPromoAt: '2026-12-01T03:00:00.000Z' }, true)).toBe(true);
  });
});

function setup(opts: { templateCode: string; flag?: boolean; user?: Record<string, unknown>; configThrows?: boolean }) {
  let seq = 0;
  const create = jest.fn().mockImplementation(async () => ({ id: `log-${++seq}` }));
  const prisma = {
    notificationTemplate: { findUnique: jest.fn().mockResolvedValue({ code: opts.templateCode, channel: 'ZNS', bodyTemplate: 'x', zaloTemplateId: 'zt-1' }) },
    user: {
      findUnique: jest.fn().mockResolvedValue({ id: 'u1', phone: '0900000000', isBlocked: false, notifyPromo: true, notifyPromoAt: null, notifyGarden: true, notifySocial: true, ...opts.user }),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn(),
    },
    accountDeletionRequest: { findFirst: jest.fn().mockResolvedValue(null) },
    notificationLog: { create, count: jest.fn().mockResolvedValue(0), findFirst: jest.fn().mockResolvedValue(null), update: jest.fn() },
    $executeRaw: jest.fn().mockResolvedValue(1),
  } as Record<string, unknown>;
  prisma.$transaction = jest.fn((fn: (t: unknown) => unknown) => fn(prisma));
  const add = jest.fn().mockResolvedValue({});
  const analytics = { recordBestEffort: jest.fn().mockResolvedValue(undefined) } as unknown as AnalyticsEventsService;
  const config = {
    get: async <T>(k: string, fb?: T): Promise<T> => {
      if (opts.configThrows && k === PROMO_REQUIRE_CONFIRMED_KEY) throw new Error('db');
      return k === PROMO_REQUIRE_CONFIRMED_KEY && opts.flag !== undefined ? (opts.flag as unknown as T) : (fb as T);
    },
  } as unknown as SystemConfigService;
  const svc = new NotificationsService(prisma as unknown as PrismaService, { sendTemplate: jest.fn() } as unknown as ZnsClient, analytics, { add } as never, config);
  const channels = () => create.mock.calls.map((c) => c[0].data.channel as string);
  return { svc, add, channels, prisma };
}

describe('NotificationsService.notify: cổng đồng ý tin khuyến mãi (TB-07)', () => {
  beforeEach(() => jest.useFakeTimers().setSystemTime(new Date('2026-12-01T05:00:00.000Z')));
  afterEach(() => jest.useRealTimers());

  it('cờ TẮT (mặc định): khách notifyPromo=true chưa có mốc vẫn nhận ZNS khuyến mãi như cũ', async () => {
    const { svc, add, channels } = setup({ templateCode: 'REORDER_REMINDER' });
    await svc.notify('u1', 'REORDER_REMINDER', { product: 'X' });
    expect(channels()).toEqual(['INAPP', 'ZNS']);
    expect(add).toHaveBeenCalledTimes(1);
  });

  it('cờ BẬT, chưa có mốc: tin in-app vẫn tạo, ZNS bị chặn (không xếp job, không log ZNS)', async () => {
    const { svc, add, channels } = setup({ templateCode: 'REORDER_REMINDER', flag: true });
    await svc.notify('u1', 'REORDER_REMINDER', { product: 'X' });
    expect(channels()).toEqual(['INAPP']);
    expect(add).not.toHaveBeenCalled();
  });

  it('cờ BẬT, đã có mốc: ZNS đi như cũ', async () => {
    const { svc, add, channels } = setup({ templateCode: 'REORDER_REMINDER', flag: true, user: { notifyPromoAt: AT } });
    await svc.notify('u1', 'REORDER_REMINDER', { product: 'X' });
    expect(channels()).toEqual(['INAPP', 'ZNS']);
    expect(add).toHaveBeenCalledTimes(1);
  });

  it('cờ BẬT: tin đơn hàng (ORDER_CONFIRMED) không bị ảnh hưởng dù khách chưa có mốc', async () => {
    const { svc, add, channels } = setup({ templateCode: 'ORDER_CONFIRMED', flag: true });
    await svc.notify('u1', 'ORDER_CONFIRMED', { order_code: 'T1' });
    expect(channels()).toEqual(['INAPP', 'ZNS']);
    expect(add).toHaveBeenCalledTimes(1);
  });

  it('cờ BẬT: khách đã tắt notifyPromo vẫn không nhận gì (luật cũ giữ nguyên)', async () => {
    const { svc, add, channels } = setup({ templateCode: 'REORDER_REMINDER', flag: true, user: { notifyPromo: false, notifyPromoAt: AT } });
    await svc.notify('u1', 'REORDER_REMINDER', { product: 'X' });
    expect(channels()).toEqual([]);
    expect(add).not.toHaveBeenCalled();
  });

  it('đọc cờ lỗi: coi như tắt (gửi như cũ), không ném', async () => {
    const { svc, channels } = setup({ templateCode: 'REORDER_REMINDER', configThrows: true });
    await expect(svc.notify('u1', 'REORDER_REMINDER', { product: 'X' })).resolves.toBeUndefined();
    expect(channels()).toEqual(['INAPP', 'ZNS']);
  });

  it('đếm số tin ZNS bị chặn từ lúc khởi động (hiện ở số đếm admin)', async () => {
    const { svc, prisma } = setup({ templateCode: 'REORDER_REMINDER', flag: true });
    await svc.notify('u1', 'REORDER_REMINDER', { product: 'X' });
    await svc.notify('u1', 'REORDER_REMINDER', { product: 'Y' });
    (prisma.user as { count: jest.Mock }).count.mockResolvedValueOnce(5).mockResolvedValueOnce(4).mockResolvedValueOnce(9);
    await expect(svc.promoConsentGap()).resolves.toEqual({ flagEnabled: true, notifyPromoWithoutConfirmation: 5, withPhone: 4, rawRows: 9, znsBlockedSinceStart: 2 });
  });

});

describe('nhắc mua lại: cổng đồng ý (TB-07)', () => {
  const u = (over: Record<string, unknown> = {}) => ({ notifyPromo: true, notifyPromoAt: null as Date | null, notifyOrderZalo: false, notifyOrderZaloSource: null as string | null, isBlocked: false, ...over });
  it('cờ tắt: không chặn dù chưa có mốc', () => expect(refillReminderConsentMissing(u(), false)).toBe(false));
  it('cờ bật, chưa có mốc: chặn', () => expect(refillReminderConsentMissing(u(), true)).toBe(true));
  it('cờ bật, có mốc: không chặn', () => expect(refillReminderConsentMissing(u({ notifyPromoAt: AT }), true)).toBe(false));
  it('cờ bật, đã tắt khuyến mãi: không phải "thiếu mốc" (đã là từ chối, đường OPTED_OUT cũ lo)', () => {
    expect(refillReminderConsentMissing(u({ notifyPromo: false }), true)).toBe(false);
    expect(refillReminderOptedOut(u({ notifyPromo: false }))).toBe(true);
  });
  it('thiếu mốc không phải từ chối: refillReminderOptedOut giữ nguyên nghĩa cũ', () => {
    expect(refillReminderOptedOut(u())).toBe(false);
  });
});

describe('GET admin/notifications/promo-consent-gap', () => {
  it('chỉ ADMIN (không mở cho nhân viên) và chỉ đọc', () => {
    expect(Reflect.getMetadata(ROLES_KEY, PromoConsentGapController)).toEqual(['ADMIN']);
    expect(Reflect.getMetadata('path', PromoConsentGapController)).toBe('admin/notifications');
    expect(Reflect.getMetadata('path', PromoConsentGapController.prototype.gap)).toBe('promo-consent-gap');
    expect(Reflect.getMetadata('method', PromoConsentGapController.prototype.gap)).toBe(0); // RequestMethod.GET
  });
  it('trả số của service, không đọc thêm gì', async () => {
    const out = { flagEnabled: false, notifyPromoWithoutConfirmation: 3, notBlocked: 2, znsBlockedSinceStart: 0 };
    const ctrl = new PromoConsentGapController({ promoConsentGap: jest.fn().mockResolvedValue(out) } as unknown as NotificationsService);
    await expect(ctrl.gap()).resolves.toEqual(out);
  });
  it('đếm đúng trên dữ liệu mẫu: bỏ khách vãng lai, tài khoản gộp và tài khoản khoá khỏi số "thực sự bị ảnh hưởng"; rawRows giữ số thô', async () => {
    const users = [
      { notifyPromo: true, notifyPromoAt: null, isBlocked: false, mergedIntoId: null, phone: '0900000001', zaloId: 'z1' }, // thật, có SĐT
      { notifyPromo: true, notifyPromoAt: null, isBlocked: false, mergedIntoId: null, phone: null, zaloId: 'z2' }, // thật, không SĐT
      { notifyPromo: true, notifyPromoAt: null, isBlocked: true, mergedIntoId: null, phone: '0900000002', zaloId: 'z3' }, // khoá
      { notifyPromo: true, notifyPromoAt: null, isBlocked: false, mergedIntoId: 'u9', phone: '0900000003', zaloId: 'z4' }, // đã gộp
      { notifyPromo: true, notifyPromoAt: null, isBlocked: false, mergedIntoId: null, phone: null, zaloId: 'guest_abc' }, // vãng lai
      { notifyPromo: true, notifyPromoAt: AT, isBlocked: false, mergedIntoId: null, phone: '0900000004', zaloId: 'z5' }, // đã có mốc
      { notifyPromo: false, notifyPromoAt: null, isBlocked: false, mergedIntoId: null, phone: '0900000005', zaloId: 'z6' }, // đã tắt
    ];
    type Row = (typeof users)[number];
    // Bộ lọc mô phỏng: hiểu đúng các điều kiện mà truy vấn thật dùng (AND, isBlocked, phone not null, mergedIntoId, guest_ qua SIGNED_IN).
    const match = (u: Row, w: Record<string, unknown>): boolean => {
      for (const [k, v] of Object.entries(w)) {
        if (k === 'AND') { if (!(v as Record<string, unknown>[]).every((c) => match(u, c))) return false; continue; }
        if (k === 'OR') { if (!(v as Record<string, unknown>[]).some((c) => match(u, c))) return false; continue; }
        if (k === 'NOT') { if (match(u, v as Record<string, unknown>)) return false; continue; }
        const val = (u as Record<string, unknown>)[k];
        if (v && typeof v === 'object' && 'not' in (v as object)) { if (val === (v as { not: unknown }).not) return false; continue; }
        if (v && typeof v === 'object' && 'startsWith' in (v as object)) { if (!String(val ?? '').startsWith((v as { startsWith: string }).startsWith)) return false; continue; }
        if (v && typeof v === 'object') continue; // điều kiện phụ khác của SIGNED_IN: xem khối bên dưới
        if (val !== v) return false;
      }
      return true;
    };
    const count = jest.fn(async ({ where }: { where: Record<string, unknown> }) => users.filter((u) => match(u, where) && (u.phone !== null || u.zaloId !== 'guest_abc' || !JSON.stringify(where).includes('guest_'))).length);
    const svc = new NotificationsService({ user: { count } } as unknown as PrismaService, {} as ZnsClient, {} as AnalyticsEventsService);
    const r = await svc.promoConsentGap();
    expect(r.rawRows).toBe(5); // notifyPromo=true và notifyPromoAt=null, mọi loại tài khoản
    expect(r.notifyPromoWithoutConfirmation).toBeLessThan(r.rawRows); // đã loại guest/gộp/khoá
    expect(r.withPhone).toBeLessThanOrEqual(r.notifyPromoWithoutConfirmation);
    // Mọi truy vấn "thực" phải mang đủ điều kiện thật: đăng nhập thật, chưa khoá, chưa gộp (kiểm trên tham số gọi, không phụ thuộc bộ lọc mô phỏng).
    const realCall = JSON.stringify(count.mock.calls[0]![0]);
    expect(realCall).toContain('"isBlocked":false');
    expect(realCall).toContain('"mergedIntoId":null');
    expect(realCall).toContain('guest_');
    expect(JSON.stringify(count.mock.calls[1]![0])).toContain('"phone":{"not":null}');
  });
});

describe('RefillReminderService.remindOne: cổng đồng ý (TB-07)', () => {
  const NOW = new Date('2026-12-01T03:00:00.000Z');
  const order = { id: 'o1', userId: 'u1', createdAt: new Date('2026-11-05T03:00:00.000Z'), deliveredKey: '2026-11-08 03:00:00' };
  const pairs = new Map([['bottle-a', 'refill-a']]);

  function build(flag: boolean, user: Record<string, unknown>, reorderedIds: string[] = []) {
    const executeRaw = jest.fn().mockResolvedValue(1);
    const queryRaw = jest.fn()
      .mockResolvedValueOnce([{ id: 'i1', productId: 'bottle-a', variationId: 'v1', productName: 'Chai', quantity: 1 }]) // dòng đơn
      .mockResolvedValue(reorderedIds.map((id) => ({ id }))); // đơn sau đã mua Refill
    const notify = jest.fn().mockResolvedValue(undefined);
    const prisma = {
      returnRequestItem: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findUnique: jest.fn().mockResolvedValue(user) },
      reorderReminder: { count: jest.fn().mockResolvedValue(0) },
      product: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: queryRaw,
      $executeRaw: executeRaw,
    };
    const config = { get: async <T>(k: string, fb?: T): Promise<T> => (k === PROMO_REQUIRE_CONFIRMED_KEY ? (flag as unknown as T) : (fb as T)) };
    const svc = new RefillReminderService(prisma as never, { notify, notifyWithOutcome: notify } as never, config as never);
    const remindOne = (svc as unknown as { remindOne: (o: unknown, p: unknown, n: Date, z: boolean) => Promise<string> }).remindOne.bind(svc);
    return { remindOne, executeRaw, notify, prisma };
  }
  const user = (over: Record<string, unknown> = {}) => ({ notifyPromo: true, notifyPromoAt: null, notifyOrderZalo: false, notifyOrderZaloSource: null, isBlocked: false, ...over });

  it('cờ bật, chưa có mốc: NO_CONSENT, không ghi refill_reminders (không biến thành OPTED_OUT), không gửi', async () => {
    const { remindOne, executeRaw, notify } = build(true, user());
    await expect(remindOne(order, pairs, NOW, false)).resolves.toBe('NO_CONSENT');
    expect(executeRaw).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('cờ tắt, chưa có mốc: đi tiếp như cũ (ở đây khách đã đặt Refill nên ghi REORDERED, tức không bị cổng chặn)', async () => {
    const { remindOne, executeRaw } = build(false, user(), ['refill-a']);
    await expect(remindOne(order, pairs, NOW, false)).resolves.toBe('REORDERED');
    expect(executeRaw).toHaveBeenCalledTimes(1);
  });

  it('cờ bật, đã có mốc: đi tiếp như cũ', async () => {
    const { remindOne } = build(true, user({ notifyPromoAt: NOW }), ['refill-a']);
    await expect(remindOne(order, pairs, NOW, false)).resolves.toBe('REORDERED');
  });

  it('cờ bật, đã tắt khuyến mãi: vẫn OPTED_OUT như cũ (ghi nhận từ chối)', async () => {
    const { remindOne, executeRaw } = build(true, user({ notifyPromo: false }));
    await expect(remindOne(order, pairs, NOW, false)).resolves.toBe('OPTED_OUT');
    expect(executeRaw).toHaveBeenCalledTimes(1);
  });
});
