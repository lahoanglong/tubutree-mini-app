import { Logger } from '@nestjs/common';
import { DEFAULT_WAREHOUSE_SCHEDULE, WAREHOUSE_SCHEDULE_KEY } from '../system-config/shipping-eta';
import { OrderWaybillReminderCron } from './waybill-reminder.cron';
import {
  DEFAULT_WAYBILL_REMINDER_HOURS, isWarehouseWorkday, readWaybillReminderHours, WAYBILL_REMINDER_HOURS_KEY, warehouseWorkingMs, waybillReminderList,
} from './waybill-reminder';

const HOUR = 3_600_000;
const vn = (local: string) => new Date(`${local}:00.000+07:00`);
const schedule = { ...DEFAULT_WAREHOUSE_SCHEDULE, holidays: ['2027-01-01'] };
const hours = (from: string, to: string) => warehouseWorkingMs(vn(from), vn(to), schedule) / HOUR;

describe('giờ làm việc của kho', () => {
  it('chỉ cộng 08:00 tới 17:00 của ngày kho mở, bỏ Chủ nhật', () => {
    expect(hours('2026-12-28T09:00', '2026-12-28T11:30')).toBe(2.5);
    expect(hours('2026-12-28T05:00', '2026-12-28T23:00')).toBe(9);
    expect(hours('2026-12-28T20:00', '2026-12-29T09:00')).toBe(1);
    // Thứ Bảy 14:30 tới thứ Ba 09:00: 2,5 giờ thứ Bảy, 0 giờ Chủ nhật, 9 giờ thứ Hai, 1 giờ thứ Ba.
    expect(hours('2026-12-26T14:30', '2026-12-29T09:00')).toBe(12.5);
    expect(hours('2026-12-27T08:00', '2026-12-27T17:00')).toBe(0);
  });

  it('bỏ ngày nghỉ khai trong lịch kho', () => {
    expect(hours('2026-12-31T16:00', '2027-01-02T09:00')).toBe(2);
    expect(isWarehouseWorkday(vn('2027-01-01T10:00'), schedule)).toBe(false);
    expect(isWarehouseWorkday(vn('2027-01-02T10:00'), schedule)).toBe(true);
    // 00:30 thứ Hai giờ VN vẫn là Chủ nhật theo UTC.
    expect(isWarehouseWorkday(vn('2026-12-28T00:30'), schedule)).toBe(true);
    expect(isWarehouseWorkday(vn('2026-12-27T10:00'), schedule)).toBe(false);
  });

  it('mốc sau lúc xét thì là 0', () => {
    expect(hours('2026-12-29T10:00', '2026-12-29T09:00')).toBe(0);
  });
});

describe('readWaybillReminderHours', () => {
  const cfg = (v: unknown) => ({ get: jest.fn(async () => v) }) as never;
  it('đọc số giờ cấu hình; thiếu, sai kiểu hoặc ngoài 1–200 về mặc định 12', async () => {
    expect(DEFAULT_WAYBILL_REMINDER_HOURS).toBe(12);
    await expect(readWaybillReminderHours(cfg(20))).resolves.toBe(20);
    for (const bad of [undefined, null, '12', 0, -1, 1.5, 201, Number.NaN]) await expect(readWaybillReminderHours(cfg(bad))).resolves.toBe(12);
  });
});

describe('waybillReminderList', () => {
  const order = (n: number) => ({ code: `TB${n}`, orderedAt: vn('2026-12-26T14:31'), since: vn('2026-12-26T14:31') });
  it('nêu tối đa 5 mã cũ nhất kèm ngày đặt, còn lại gộp thành số', () => {
    expect(waybillReminderList([order(1)])).toBe('TB1 (đặt 26/12/2026)');
    const text = waybillReminderList([1, 2, 3, 4, 5, 6, 7].map(order));
    expect(text).toContain('TB5 (đặt 26/12/2026) và 2 đơn nữa');
    expect(text).not.toContain('TB6');
  });
});

describe('OrderWaybillReminderCron', () => {
  const rows = [{ code: 'TB1', orderedAt: vn('2026-12-26T14:31'), since: vn('2026-12-26T14:31') }];
  function setup(opts: { admins?: { id: string }[] } = {}) {
    const notify = jest.fn().mockResolvedValue(undefined);
    const $queryRaw = jest.fn().mockResolvedValue(rows);
    const prisma = { $queryRaw, user: { findMany: jest.fn().mockResolvedValue(opts.admins ?? [{ id: 'ad1' }]) } };
    const config = {
      get: jest.fn(async (key: string, fallback: unknown) => (key === WAREHOUSE_SCHEDULE_KEY ? schedule : key === WAYBILL_REMINDER_HOURS_KEY ? 12 : fallback)),
    };
    return { cron: new OrderWaybillReminderCron(prisma as never, config as never, { notify } as never), notify, $queryRaw };
  }

  it('gửi một tin gộp, khoá theo ngày Việt Nam', async () => {
    const { cron, notify } = setup();
    await expect(cron.run(vn('2026-12-29T09:10'))).resolves.toBe('SENT');
    expect(notify.mock.calls).toEqual([
      [
        'ad1',
        'OPS_ORDERS_NO_WAYBILL',
        { count: '1', hours: '12', orders: 'TB1 (đặt 26/12/2026)', order_code: 'TB1' },
        { dedupeKey: 'OPS_ORDERS_NO_WAYBILL:2026-12-29' },
      ],
    ]);
  });

  it('chưa đủ giờ làm việc thì không gửi', async () => {
    const { cron, notify } = setup();
    await expect(cron.run(vn('2026-12-28T16:10'))).resolves.toBe('EMPTY');
    expect(notify).not.toHaveBeenCalled();
  });

  it('ngày kho nghỉ thì không đọc đơn, không gửi', async () => {
    const { cron, notify, $queryRaw } = setup();
    await expect(cron.run(vn('2027-01-01T09:10'))).resolves.toBe('OFF_DAY');
    expect($queryRaw).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('có đơn chờ mà không ai nhận được tin thì ghi lỗi để màn sức khoẻ hệ thống báo', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const { cron } = setup({ admins: [] });
      await expect(cron.run(vn('2026-12-29T09:10'))).resolves.toBe('FAILED');
      expect(error).toHaveBeenCalledTimes(1);
    } finally {
      error.mockRestore();
      warn.mockRestore();
    }
  });
});
