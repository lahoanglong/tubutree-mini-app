import { Prisma } from '@prisma/client';
import { ReorderCycleReminderService } from './reorder-cycle-reminder.service';
import { LifecycleService } from './lifecycle.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { NotificationsService } from '../notifications/notifications.service';

const DAY = 864e5;
const NOW = new Date('2026-12-21T03:00:00Z');
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const FOOD_SF = 'sf_food';

function configOf(values: Record<string, unknown>): SystemConfigService {
  return { get: async (k: string, fb?: unknown) => (k in values ? values[k] : fb) } as unknown as SystemConfigService;
}

const row = (over: Record<string, unknown> = {}) => ({
  userId: 'u1',
  variationId: 'v1',
  productName: 'Rau muống 500g',
  variationName: null,
  productSlug: 'rau-muong',
  quantity: 1,
  orderedAt: ago(7),
  deliveredAt: ago(6),
  storefrontId: FOOD_SF,
  ...over,
});

function setup(opts: { pages?: unknown[][]; recent?: unknown; inserted?: number; notifyError?: Error; values?: Record<string, unknown>; prev?: unknown[] } = {}) {
  const pages = [...(opts.pages ?? [[]])];
  const queryRaw = jest.fn().mockImplementation(async () => pages.shift() ?? []);
  const txExec = jest.fn().mockImplementation(async (strings: TemplateStringsArray) =>
    strings.join('').includes('INSERT INTO reorder_reminders') ? (opts.inserted ?? 1) : 1,
  );
  const findFirst = jest.fn().mockResolvedValue(opts.recent ?? null);
  const findMany = jest.fn().mockResolvedValue(opts.prev ?? []);
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const tx = { $executeRaw: txExec, reorderReminder: { findFirst, findMany } };
  const prisma = {
    $queryRaw: queryRaw,
    $transaction: jest.fn().mockImplementation(async (fn: (t: unknown) => unknown) => fn(tx)),
    reorderReminder: { updateMany },
  } as unknown as PrismaService;
  const notify = opts.notifyError ? jest.fn().mockRejectedValue(opts.notifyError) : jest.fn().mockResolvedValue(undefined);
  const config = configOf({ 'retention.reorder_cycle_enabled': true, 'food.chodeli_storefront_id': FOOD_SF, ...opts.values });
  const svc = new ReorderCycleReminderService(prisma, config, { notify } as unknown as NotificationsService);
  const runOnce = () => (svc as unknown as { runOnce(now: Date): Promise<Record<string, number>> }).runOnce(NOW);
  const inserts = () => txExec.mock.calls.filter((c) => (c[0] as TemplateStringsArray).join('').includes('INSERT INTO reorder_reminders'));
  return { svc, runOnce, queryRaw, notify, findFirst, updateMany, inserts };
}

describe('ReorderCycleReminderService', () => {
  it('cờ tắt: không đọc đơn, không gửi', async () => {
    const { svc, queryRaw, notify } = setup({ values: { 'retention.reorder_cycle_enabled': false } });
    expect(await svc.sendDue(NOW)).toEqual({ skipped: 'OFF' });
    expect(queryRaw).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('thực phẩm giao 6 ngày trước tới hạn (7 × 0,8); nước rửa chén giao 10 ngày trước chưa tới: một tin, chỉ trong app khi cờ ZNS tắt', async () => {
    const dish = row({ variationId: 'v2', productName: 'Nước rửa chén Fuwa3e 500ml', productSlug: 'nrc', storefrontId: null, orderedAt: ago(11), deliveredAt: ago(10) });
    const { runOnce, notify, inserts } = setup({ pages: [[row(), dish]] });
    const stats = await runOnce();
    expect(stats).toMatchObject({ users: 1, sent: 1, notYet: 1 });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(
      'u1',
      'REORDER_REMINDER',
      { product: 'Rau muống 500g', variation_id: 'v1', product_slug: 'rau-muong' },
      { dedupeKey: `reorder-cycle:v1:${ago(7).getTime()}`, inAppOnly: true, retryZns: false },
    );
    expect(inserts()).toHaveLength(1);
  });

  it('nước rửa chén tới hạn ở ngày 24, nước giặt ở ngày 36 (chưa tới ở ngày 30)', async () => {
    const dish = row({ productName: 'Nước rửa chén 500ml', storefrontId: null, deliveredAt: ago(25), orderedAt: ago(26) });
    const laundry = row({ variationId: 'v2', productName: 'Nước giặt 3,8L', storefrontId: null, deliveredAt: ago(30), orderedAt: ago(31) });
    const { runOnce, notify } = setup({ pages: [[dish, laundry]] });
    expect(await runOnce()).toMatchObject({ sent: 1, notYet: 1 });
    expect(notify.mock.calls[0][2]).toMatchObject({ product: 'Nước rửa chén 500ml', variation_id: 'v1' });
  });

  it('nhiều món tới hạn cùng lúc: một tin, món tới hạn sớm nhất dẫn, đếm số món còn lại', async () => {
    const a = row({ variationId: 'va', productName: 'Cải ngọt', deliveredAt: ago(6) });
    const b = row({ variationId: 'vb', productName: 'Rau muống', deliveredAt: ago(7) });
    const { runOnce, notify, inserts } = setup({ pages: [[a, b]] });
    await runOnce();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][2]).toMatchObject({ product: 'Rau muống và 1 món khác', variation_id: 'vb' });
    expect(inserts()).toHaveLength(2);
  });

  it('cờ ZNS bật: tin đi cả Zalo (inAppOnly false); khoá chống trùng theo chu kỳ của món dẫn, lượt sau chỉ gửi nốt ZNS', async () => {
    const { runOnce, notify } = setup({ pages: [[row()]], values: { 'retention.reorder_cycle_zns_enabled': true } });
    await runOnce();
    expect(notify.mock.calls[0][3]).toEqual({ dedupeKey: `reorder-cycle:v1:${ago(7).getTime()}`, inAppOnly: false, retryZns: true });
  });

  it('câu đọc loại sẵn khách MSS báo từ chối tin Zalo và khách vừa được nhắc trong 3 ngày (không chiếm chỗ đọc của khách khác)', async () => {
    const { runOnce, queryRaw } = setup({ pages: [[]] });
    await runOnce();
    // Ghép cả mảnh câu lồng nhau, đúng chữ gửi xuống Postgres.
    const { sql, values: params } = Prisma.sql(...(queryRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]]));
    expect(sql).toContain(`"notifyOrderZaloSource" IS DISTINCT FROM 'mss_opt_out'`);
    expect(sql).toMatch(/NOT EXISTS \(\s*SELECT 1 FROM reorder_reminders g\s+WHERE g\."userId" = o\."userId" AND g\."remindedAt" >= \?/);
    // Trần cách ngày lùi 1 giờ: lượt 10:00 ba ngày sau bắt đầu sớm vài mili giây vẫn không bị chặn.
    expect(params).toContainEqual(new Date(NOW.getTime() - 3 * DAY + 3600e3));
  });

  it('câu đọc chia cửa sổ: hàng gian Chợ Deli chỉ đọc trong cửa sổ thực phẩm', async () => {
    const { runOnce, queryRaw } = setup({ pages: [[]] });
    await runOnce();
    const [strings, ...params] = queryRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    // Đoạn SQL lồng (Prisma.sql) tới mock dưới dạng tham số: làm phẳng như Prisma làm trước khi gửi.
    const q = Prisma.sql(strings, ...params);
    expect(q.sql).toMatch(/p\."storefrontId" = \? AND o\."deliveredAt" > \? AND o\."deliveredAt" <= \?/);
    expect(q.values).toContain(FOOD_SF);
    expect(q.values).toContainEqual(new Date(NOW.getTime() - (14 * 0.8 + 5) * DAY));
  });

  it('đọc đủ sâu: trần trang đủ cho hàng chục nghìn dòng mỗi lượt', () => {
    expect(ReorderCycleReminderService.PAGE * ReorderCycleReminderService.MAX_PAGES).toBeGreaterThanOrEqual(50_000);
  });

  it('khách đã nhận tin nhắc mua lại trong 3 ngày: không nhận việc, không gửi', async () => {
    const { runOnce, notify, inserts } = setup({ pages: [[row()]], recent: { id: 'r' } });
    expect(await runOnce()).toMatchObject({ gap: 1, sent: 0 });
    expect(inserts()).toHaveLength(0);
    expect(notify).not.toHaveBeenCalled();
  });

  it('lượt khác đã nhận cặp này (INSERT … ON CONFLICT không ghi): không gửi', async () => {
    const { runOnce, notify } = setup({ pages: [[row()]], inserted: 0 });
    expect(await runOnce()).toMatchObject({ taken: 1, sent: 0 });
    expect(notify).not.toHaveBeenCalled();
  });

  it('gửi lỗi: trả remindedAt về giá trị cũ để lượt sau thử lại', async () => {
    const prevAt = ago(60);
    const { runOnce, updateMany } = setup({ pages: [[row()]], notifyError: new Error('db down'), prev: [{ variationId: 'v1', remindedAt: prevAt }] });
    expect(await runOnce()).toMatchObject({ failed: 1 });
    expect(updateMany).toHaveBeenCalledWith({ where: { userId: 'u1', variationId: 'v1', remindedAt: NOW }, data: { remindedAt: prevAt } });
  });

  it('quá hạn bù (thực phẩm giao 12 ngày trước): không nhắc', async () => {
    const { runOnce, notify } = setup({ pages: [[row({ deliveredAt: ago(12), orderedAt: ago(13) })]] });
    expect(await runOnce()).toMatchObject({ lapsed: 1, users: 0 });
    expect(notify).not.toHaveBeenCalled();
  });

  it('chưa đặt gian Chợ Deli: món của gian đó theo chu kỳ mặc định 30 ngày, chưa tới hạn ở ngày 6', async () => {
    const { runOnce, notify } = setup({ pages: [[row()]], values: { 'food.chodeli_storefront_id': '' } });
    expect(await runOnce()).toMatchObject({ notYet: 1 });
    expect(notify).not.toHaveBeenCalled();
  });

  describe('đọc theo trang', () => {
    const page = ReorderCycleReminderService.PAGE;
    beforeEach(() => Object.defineProperty(ReorderCycleReminderService, 'PAGE', { value: 2, configurable: true }));
    afterEach(() => Object.defineProperty(ReorderCycleReminderService, 'PAGE', { value: page, configurable: true }));

    it('dòng của một khách tràn sang trang sau vẫn gộp thành một tin; trang sau đọc tiếp sau con trỏ', async () => {
      const u1 = row();
      const u2a = row({ userId: 'u2', variationId: 'va', productName: 'Cải ngọt', deliveredAt: ago(6) });
      const u2b = row({ userId: 'u2', variationId: 'vb', productName: 'Rau muống', deliveredAt: ago(7) });
      const { runOnce, notify, queryRaw } = setup({ pages: [[u1, u2a], [u2b]] });
      expect(await runOnce()).toMatchObject({ users: 2, sent: 2 });
      expect(notify).toHaveBeenCalledTimes(2);
      expect(notify.mock.calls[1][0]).toBe('u2');
      expect(notify.mock.calls[1][2]).toMatchObject({ product: 'Rau muống và 1 món khác' });
      expect(queryRaw).toHaveBeenCalledTimes(2);
    });
  });
});

describe('LifecycleService.sendReorderReminders khi cờ chu kỳ bật', () => {
  it('nhường cho nhắc theo chu kỳ: không đọc đơn, không gửi', async () => {
    const queryRaw = jest.fn().mockResolvedValue([]);
    const notify = jest.fn();
    const svc = new LifecycleService(
      { $queryRaw: queryRaw } as unknown as PrismaService,
      configOf({ 'retention.reorder_cycle_enabled': true }),
      { notify } as unknown as NotificationsService,
    );
    await svc.sendReorderReminders();
    expect(queryRaw).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });
});
