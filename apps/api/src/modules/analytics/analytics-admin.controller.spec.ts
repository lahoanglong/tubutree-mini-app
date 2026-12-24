import 'reflect-metadata';
import { AnalyticsAdminController } from './analytics-admin.controller';
import type { LaunchWatchService } from './launch-watch.service';
import type { PurchaseFunnelService } from './purchase-funnel.service';
import type { ZoneCheckoutFunnelService } from './zone-checkout-funnel';
import type { PrismaService } from '../../prisma/prisma.service';

const noLaunchWatch = {} as LaunchWatchService;
const noFunnel = {} as PurchaseFunnelService;
const noZoneFunnel = {} as ZoneCheckoutFunnelService;

describe('AnalyticsAdminController.retentionDaily', () => {
  it('days=200 bị clamp về 90', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { retentionDailySnapshot: { findMany } } as unknown as PrismaService;
    await new AnalyticsAdminController(prisma, noLaunchWatch, noFunnel, noZoneFunnel).retentionDaily('200');
    const since = findMany.mock.calls[0][0].where.date.gte as Date;
    const diffDays = Math.round((Date.now() - since.getTime()) / 86_400_000);
    expect(diffDays).toBeLessThanOrEqual(91);
    expect(diffDays).toBeGreaterThanOrEqual(89);
  });

  it('days không hợp lệ (NaN) → mặc định 30', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { retentionDailySnapshot: { findMany } } as unknown as PrismaService;
    await new AnalyticsAdminController(prisma, noLaunchWatch, noFunnel, noZoneFunnel).retentionDaily('abc');
    const since = findMany.mock.calls[0][0].where.date.gte as Date;
    const diffDays = Math.round((Date.now() - since.getTime()) / 86_400_000);
    expect(diffDays).toBeLessThanOrEqual(31);
    expect(diffDays).toBeGreaterThanOrEqual(29);
  });
});

describe('AnalyticsAdminController.funnelDaily', () => {
  afterEach(() => jest.useRealTimers());

  it('days=30 lúc 10:00 giờ VN lấy từ ngày VN hôm nay − 30 (đủ 30 ngày đã chốt, không mất ngày đầu)', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-24T03:00:00Z') });
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { funnelDailySnapshot: { findMany } } as unknown as PrismaService;
    await new AnalyticsAdminController(prisma, noLaunchWatch, noFunnel, noZoneFunnel).funnelDaily('30');
    expect(findMany.mock.calls[0][0].where.date.gte).toEqual(new Date('2026-10-25T00:00:00Z'));
  });

  it('days=200 bị clamp về 90', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-24T03:00:00Z') });
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { funnelDailySnapshot: { findMany } } as unknown as PrismaService;
    await new AnalyticsAdminController(prisma, noLaunchWatch, noFunnel, noZoneFunnel).funnelDaily('200');
    expect(findMany.mock.calls[0][0].where.date.gte).toEqual(new Date('2026-08-26T00:00:00Z'));
  });
});

describe('AnalyticsAdminController.launchWatchSnapshot', () => {
  it('trả nguyên kết quả của LaunchWatchService.getSnapshot', async () => {
    const dto = {
      generatedAt: '2026-11-16T12:00:00.000Z',
      webhookRejects: {
        thresholdPerHour: 10,
        sources: [{ source: 'pancake', lastHour: 52, last24h: 600, peakPerHour: 60, lastAt: '2026-11-16T11:55:00.000Z', alert: true }],
      },
    };
    const getSnapshot = jest.fn().mockResolvedValue(dto);
    const controller = new AnalyticsAdminController({} as PrismaService, { getSnapshot } as unknown as LaunchWatchService, noFunnel, noZoneFunnel);
    await expect(controller.launchWatchSnapshot()).resolves.toBe(dto);
    expect(getSnapshot).toHaveBeenCalledTimes(1);
  });

  it('GET admin/analytics/launch-watch và chỉ ADMIN (không @AllowStaff)', () => {
    expect(Reflect.getMetadata('path', AnalyticsAdminController)).toBe('admin/analytics');
    expect(Reflect.getMetadata('path', AnalyticsAdminController.prototype.launchWatchSnapshot)).toBe('launch-watch');
    expect(Reflect.getMetadata('method', AnalyticsAdminController.prototype.launchWatchSnapshot)).toBe(0); // RequestMethod.GET
    expect(Reflect.getMetadata('roles', AnalyticsAdminController)).toEqual(['ADMIN']);
  });
});

describe('AnalyticsAdminController.purchaseFunnelSnapshot', () => {
  it('GET admin/analytics/purchase-funnel, chỉ ADMIN, trả nguyên kết quả của PurchaseFunnelService', async () => {
    const dto = { generatedAt: '2026-11-16T12:00:00.000Z' };
    const getSnapshot = jest.fn().mockResolvedValue(dto);
    const controller = new AnalyticsAdminController({} as PrismaService, noLaunchWatch, { getSnapshot } as unknown as PurchaseFunnelService, noZoneFunnel);
    await expect(controller.purchaseFunnelSnapshot()).resolves.toBe(dto);
    expect(Reflect.getMetadata('path', AnalyticsAdminController.prototype.purchaseFunnelSnapshot)).toBe('purchase-funnel');
    expect(Reflect.getMetadata('method', AnalyticsAdminController.prototype.purchaseFunnelSnapshot)).toBe(0);
    expect(Reflect.getMetadata('roles', AnalyticsAdminController)).toEqual(['ADMIN']);
  });
});

describe('AnalyticsAdminController.webToMini', () => {
  it('GET admin/analytics/web-to-mini, chỉ ADMIN; cửa sổ lạ hoặc thiếu rơi về d7', async () => {
    const dto = { generatedAt: '2026-12-23T03:00:00.000Z', window: 'd7', rows: [] };
    const getWebToMini = jest.fn().mockResolvedValue(dto);
    const controller = new AnalyticsAdminController({} as PrismaService, noLaunchWatch, { getWebToMini } as unknown as PurchaseFunnelService, noZoneFunnel);
    await expect(controller.webToMini('h72')).resolves.toBe(dto);
    await controller.webToMini('d365');
    await controller.webToMini(undefined);
    expect(getWebToMini.mock.calls.map((c) => c[0])).toEqual(['h72', 'd7', 'd7']);
    expect(Reflect.getMetadata('path', AnalyticsAdminController.prototype.webToMini)).toBe('web-to-mini');
    expect(Reflect.getMetadata('method', AnalyticsAdminController.prototype.webToMini)).toBe(0);
  });
});

describe('AnalyticsAdminController.zoneCheckoutFunnel', () => {
  it('GET admin/analytics/zone-funnel, chỉ ADMIN; cửa sổ hợp lệ đi thẳng, cửa sổ lạ hoặc thiếu rơi về d7', async () => {
    const dto = { generatedAt: '2026-12-18T03:00:00.000Z', window: 'd7', hcmOnly: true, rows: [] };
    const get = jest.fn().mockResolvedValue(dto);
    const controller = new AnalyticsAdminController({} as PrismaService, noLaunchWatch, noFunnel, { get } as unknown as ZoneCheckoutFunnelService);
    await expect(controller.zoneCheckoutFunnel('d30')).resolves.toBe(dto);
    await controller.zoneCheckoutFunnel('h72');
    await controller.zoneCheckoutFunnel('d365');
    await controller.zoneCheckoutFunnel("d7'; DROP TABLE x");
    await controller.zoneCheckoutFunnel(undefined);
    expect(get.mock.calls.map((c) => c[0])).toEqual(['d30', 'h72', 'd7', 'd7', 'd7']);
    expect(Reflect.getMetadata('path', AnalyticsAdminController.prototype.zoneCheckoutFunnel)).toBe('zone-funnel');
    expect(Reflect.getMetadata('method', AnalyticsAdminController.prototype.zoneCheckoutFunnel)).toBe(0);
    expect(Reflect.getMetadata('roles', AnalyticsAdminController)).toEqual(['ADMIN']);
  });
});
