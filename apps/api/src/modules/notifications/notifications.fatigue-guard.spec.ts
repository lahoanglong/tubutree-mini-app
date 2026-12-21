import { znsQuietDelayMs, NotificationsService } from './notifications.service';
import { readProactiveCap } from './notification-proactive-cap';
import type { PrismaService } from '../../prisma/prisma.service';
import type { ZnsClient } from '../integrations/zns/zns.client';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';
import type { SystemConfigService } from '../system-config/system-config.service';

const MIN = 60_000;
const HOUR = 60 * MIN;
/** Giờ VN = UTC+7: `vn('21:30')` là 21:30 giờ VN ngày 20/12/2026. */
const vn = (hhmm: string, day = 20) => new Date(`2026-12-${String(day).padStart(2, '0')}T${hhmm}:00.000+07:00`);

function configOf(values: Record<string, unknown>): SystemConfigService {
  return { get: async <T>(k: string, fb?: T): Promise<T> => (k in values ? (values[k] as T) : (fb as T)) } as unknown as SystemConfigService;
}

function service(values: Record<string, unknown> = {}) {
  return new NotificationsService({} as PrismaService, {} as ZnsClient, {} as AnalyticsEventsService, undefined, configOf(values));
}

describe('giờ nghỉ Zalo theo phút (znsQuietDelayMs)', () => {
  it('21:29 còn gửi, 21:30 đúng là giờ nghỉ và chờ tới 07:30 sáng hôm sau', () => {
    expect(znsQuietDelayMs(vn('21:29'), 21, 7, 30, 30)).toBe(0);
    expect(znsQuietDelayMs(vn('21:30'), 21, 7, 30, 30)).toBe(10 * HOUR);
  });

  it('qua nửa đêm: 02:15 chờ tới 07:30 cùng ngày; 07:29 chờ 1 phút; 07:30 đúng thì gửi', () => {
    expect(znsQuietDelayMs(vn('02:15'), 21, 7, 30, 30)).toBe(5 * HOUR + 15 * MIN);
    expect(znsQuietDelayMs(vn('07:29'), 21, 7, 30, 30)).toBe(MIN);
    expect(znsQuietDelayMs(vn('07:30'), 21, 7, 30, 30)).toBe(0);
  });

  it('khung trong ngày (không qua nửa đêm) cũng tính theo phút', () => {
    expect(znsQuietDelayMs(vn('12:10'), 12, 13, 0, 30)).toBe(HOUR + 20 * MIN);
    expect(znsQuietDelayMs(vn('13:30'), 12, 13, 0, 30)).toBe(0);
  });

  it('mốc đầu bằng mốc cuối (kể cả phút) = tắt giờ nghỉ', () => {
    expect(znsQuietDelayMs(vn('02:00'), 0, 0, 30, 30)).toBe(0);
    expect(znsQuietDelayMs(vn('02:00'), 8, 8)).toBe(0);
  });

  it('lẻ giây: tin lúc 21:30:45.250 tới đúng 07:30:00.000, tin lúc 07:29:59.500 chờ 0,5 giây', () => {
    const at = new Date('2026-12-20T21:30:45.250+07:00');
    expect(at.getTime() + znsQuietDelayMs(at, 21, 7, 30, 30)).toBe(vn('07:30', 21).getTime());
    expect(znsQuietDelayMs(new Date('2026-12-21T07:29:59.500+07:00'), 21, 7, 30, 30)).toBe(500);
  });

  it('không truyền phút: giữ cách tính theo giờ chẵn như cũ', () => {
    expect(znsQuietDelayMs(vn('02:00'), 21, 8)).toBe(6 * HOUR);
  });
});

describe('NotificationsService.quietDelayMs: mặc định 21:30–07:30 giờ VN', () => {
  afterEach(() => jest.useRealTimers());

  it('không có cấu hình: 21:45 là giờ nghỉ, chờ tới 07:30', async () => {
    jest.useFakeTimers().setSystemTime(vn('21:45'));
    expect(await service().quietDelayMs()).toBe(9 * HOUR + 45 * MIN);
  });

  it('không có cấu hình: 21:15 và 07:30 đều gửi ngay', async () => {
    jest.useFakeTimers().setSystemTime(vn('21:15'));
    expect(await service().quietDelayMs()).toBe(0);
    jest.setSystemTime(vn('07:30', 21));
    expect(await service().quietDelayMs()).toBe(0);
  });

  it('đọc phút từ Cấu hình; phút sai khuôn thì dùng mặc định', async () => {
    jest.useFakeTimers().setSystemTime(vn('22:05'));
    const custom = service({ 'notifications.zns_quiet_start_hour': 22, 'notifications.zns_quiet_start_minute': 0, 'notifications.zns_quiet_end_hour': 6, 'notifications.zns_quiet_end_minute': 45 });
    expect(await custom.quietDelayMs()).toBe(8 * HOUR + 40 * MIN);
    const bad = service({ 'notifications.zns_quiet_start_minute': 75, 'notifications.zns_quiet_end_minute': '30' });
    expect(await bad.quietDelayMs()).toBe(9 * HOUR + 25 * MIN);
  });

  it('DB còn khung 21 → 8 mà thiếu dòng phút: giữ giờ chẵn 21:00–08:00, không thành 21:30–08:30', async () => {
    const prod = service({ 'notifications.zns_quiet_start_hour': 21, 'notifications.zns_quiet_end_hour': 8 });
    jest.useFakeTimers().setSystemTime(vn('08:10', 21));
    expect(await prod.quietDelayMs()).toBe(0);
    jest.setSystemTime(vn('21:10'));
    expect(await prod.quietDelayMs()).toBe(10 * HOUR + 50 * MIN);
  });
});

describe('trần tin chủ động: mặc định 2 tin/khách/ngày', () => {
  it('bật trần mà chưa đặt số: 2 tin/ngày', async () => {
    expect(await readProactiveCap(configOf({ 'notify.proactive_cap_enabled': true }))).toEqual({ perDay: 2, perWeek: 4 });
  });

  it('cờ tắt: không trần', async () => {
    expect(await readProactiveCap(configOf({}))).toBeNull();
  });
});
