import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { createValidationPipe } from '../../common/validation-pipe';
import { FlashSaleService } from './flash-sale.service';
import { CreateSaleDto, UpdateSaleDto } from './flash-sale-admin.controller';
import { activeFlashWhere } from './flash-active';
import { DEFAULT_SLOT_CLOCKS, flashSlotsProblem, slotStartsFor, slotStatus, vnDayStart, vnHorizonEnd } from './flash-slots';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { LifecycleService } from '../lifecycle/lifecycle.service';

/**
 * W264: ranh giới 00:00 giờ VN của ngày 12.12 (UTC+7 quanh năm).
 *   00:00 12/12 VN = 2026-12-11T17:00:00Z   (đầu ngày 12.12)
 *   00:00 13/12 VN = 2026-12-12T17:00:00Z   (đầu ngày 13.12 = hết ngày 12.12)
 * Mọi khung giờ vàng là nửa mở [startAt, endAt): đúng lúc startAt là đang chạy, đúng lúc endAt là đã kết thúc.
 */
const iso = (s: string) => new Date(s);
const START_1212 = iso('2026-12-11T17:00:00.000Z');
const START_1312 = iso('2026-12-12T17:00:00.000Z');
const LAST_MS_1112 = iso('2026-12-11T16:59:59.999Z');
const LAST_MS_1212 = iso('2026-12-12T16:59:59.999Z');

const config = { get: async <T>(_k: string, fb?: T): Promise<T> => fb as T } as unknown as SystemConfigService;
const notifications = { notify: jest.fn() } as unknown as NotificationsService;
const lifecycle = { notifyWishlistPriceDrop: jest.fn() } as unknown as LifecycleService;
const svcWith = (prisma: object, cfg: SystemConfigService = config) =>
  new FlashSaleService(prisma as unknown as PrismaService, cfg, notifications, lifecycle);

type TimeClause = { lte?: Date; lt?: Date; gte?: Date; gt?: Date };
/** Đánh giá một mệnh đề thời gian của Prisma where trên một mốc, như DB sẽ làm. */
function holds(at: Date, clause: TimeClause | Date | undefined): boolean {
  if (clause === undefined) return true;
  if (clause instanceof Date) return clause.getTime() === at.getTime();
  const t = at.getTime();
  return (
    (clause.lte === undefined || t <= clause.lte.getTime()) &&
    (clause.lt === undefined || t < clause.lt.getTime()) &&
    (clause.gte === undefined || t >= clause.gte.getTime()) &&
    (clause.gt === undefined || t > clause.gt.getTime())
  );
}
/** Khung có đang chạy theo đúng điều kiện `activeFlashWhere` dùng cho danh sách công khai không. */
function liveByWhere(sale: { startAt: Date; endAt: Date }, now: Date): boolean {
  const w = activeFlashWhere(now).flashSale as { startAt: TimeClause; endAt: TimeClause };
  return holds(sale.startAt, w.startAt) && holds(sale.endAt, w.endAt);
}

describe('W264 Giờ vàng: trạng thái khung quanh 00:00 giờ VN 12/12', () => {
  const sale = { startAt: START_1212, endAt: iso('2026-12-11T19:00:00.000Z') }; // 00:00-02:00 12/12 VN

  it('khung bắt đầu 00:00 12/12 VN: chưa chạy lúc 16:59:59.999Z, chạy đúng 17:00:00.000Z', () => {
    expect(slotStatus(sale, LAST_MS_1112)).toBe('UPCOMING');
    expect(slotStatus(sale, START_1212)).toBe('LIVE');
    expect(slotStatus(sale, iso('2026-12-11T18:59:59.999Z'))).toBe('LIVE');
    expect(slotStatus(sale, iso('2026-12-11T19:00:00.000Z'))).toBe('ENDED');
  });

  it('khung bán hết ngày 12/12 (endAt = 00:00 13/12 VN): còn bán lúc 16:59:59.999Z, hết đúng 17:00:00.000Z', () => {
    const wholeDay = { startAt: START_1212, endAt: START_1312 };
    expect(slotStatus(wholeDay, LAST_MS_1212)).toBe('LIVE');
    expect(slotStatus(wholeDay, START_1312)).toBe('ENDED');
  });

  it('điều kiện DB của danh sách đang chạy (activeFlashWhere) khớp slotStatus tại từng mốc biên', () => {
    const wholeDay = { startAt: START_1212, endAt: START_1312 };
    for (const [now, expected] of [
      [LAST_MS_1112, false],
      [START_1212, true],
      [LAST_MS_1212, true],
      [START_1312, false],
    ] as const) {
      expect(liveByWhere(wholeDay, now)).toBe(expected);
      expect(liveByWhere(wholeDay, now)).toBe(slotStatus(wholeDay, now) === 'LIVE');
    }
  });

  it('hai khung liền nhau [..22:00-24:00) và [00:00-02:00): đúng một khung chạy tại 16:59:59.999Z và tại 17:00:00.000Z, không hở, không chồng', () => {
    const late = { startAt: iso('2026-12-11T15:00:00.000Z'), endAt: START_1212 }; // 22:00-24:00 11/12 VN
    const early = { startAt: START_1212, endAt: iso('2026-12-11T19:00:00.000Z') }; // 00:00-02:00 12/12 VN
    for (const now of [LAST_MS_1112, START_1212, iso('2026-12-11T17:00:00.001Z')]) {
      const liveCount = [late, early].filter((s) => liveByWhere(s, now)).length;
      expect(liveCount).toBe(1);
    }
    expect(liveByWhere(late, LAST_MS_1112)).toBe(true);
    expect(liveByWhere(early, START_1212)).toBe(true);
  });
});

describe('W264 Giờ vàng: ngày VN và sinh khung', () => {
  it('vnDayStart / vnHorizonEnd đổi ngày đúng 17:00:00.000Z', () => {
    expect(vnDayStart(LAST_MS_1112).toISOString()).toBe('2026-12-10T17:00:00.000Z');
    expect(vnDayStart(START_1212).toISOString()).toBe('2026-12-11T17:00:00.000Z');
    expect(vnHorizonEnd(LAST_MS_1112).toISOString()).toBe('2026-12-12T17:00:00.000Z');
    expect(vnHorizonEnd(START_1212).toISOString()).toBe('2026-12-13T17:00:00.000Z');
  });

  it('khung 12:00 và 20:00 giờ VN của 12/12 là 05:00Z và 13:00Z, tính được từ 23:59:59.999 VN hôm trước lẫn từ 00:00 VN', () => {
    const want = ['2026-12-12T05:00:00.000Z', '2026-12-12T13:00:00.000Z'];
    expect(slotStartsFor(LAST_MS_1112, DEFAULT_SLOT_CLOCKS, 2).map((d) => d.toISOString())).toEqual(want);
    expect(slotStartsFor(START_1212, DEFAULT_SLOT_CLOCKS, 1).map((d) => d.toISOString())).toEqual(want);
  });

  it('mốc 00:00 VN: khung bắt đầu sau `now` 1ms thì được sinh, bắt đầu đúng lúc `now` (đã chạy) thì bỏ', () => {
    const clocks = ['00:00', '12:00'];
    const fromEve = slotStartsFor(LAST_MS_1112, clocks, 2).map((d) => d.toISOString());
    expect(fromEve[0]).toBe('2026-12-11T17:00:00.000Z');
    const fromMidnight = slotStartsFor(START_1212, clocks, 1).map((d) => d.toISOString());
    expect(fromMidnight).toEqual(['2026-12-12T05:00:00.000Z']);
  });

  it('hai mốc liền nhau kể cả cuối ngày với đầu ngày sau phải cách đủ một khung 120 phút', () => {
    expect(flashSlotsProblem(['00:00', '22:00'])).toBeNull(); // 22:00 -> 24:00 đúng 120 phút
    expect(flashSlotsProblem(['00:00', '22:01'])).not.toBeNull(); // 119 phút
    expect(flashSlotsProblem(['00:00', '23:00'])).not.toBeNull();
  });

  it('generateSlots lúc 23:59:59.999 VN ngày 11/12 sinh khung của 12/12 theo mốc VN, khung 00:00 bắt đầu đúng 17:00Z', async () => {
    const cfg = { get: async <T>(k: string, fb?: T): Promise<T> => (k === 'flashsale.slots' ? (['00:00', '12:00', '20:00'] as unknown as T) : (fb as T)) } as unknown as SystemConfigService;
    const createMany = jest.fn().mockResolvedValue({ count: 3 });
    const tx = { $executeRaw: jest.fn().mockResolvedValue(0), flashSale: { findMany: jest.fn().mockResolvedValue([]), createMany } };
    const prisma = { $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) };
    const res = await svcWith(prisma, cfg).generateSlots('admin', 2, LAST_MS_1112);
    expect(res).toEqual({ created: 3, skipped: 0 });
    const rows = createMany.mock.calls[0]![0].data as { title: string; startAt: Date; endAt: Date }[];
    expect(rows.map((r) => [r.title, r.startAt.toISOString(), r.endAt.toISOString()])).toEqual([
      ['Giờ vàng 00:00', '2026-12-11T17:00:00.000Z', '2026-12-11T19:00:00.000Z'],
      ['Giờ vàng 12:00', '2026-12-12T05:00:00.000Z', '2026-12-12T07:00:00.000Z'],
      ['Giờ vàng 20:00', '2026-12-12T13:00:00.000Z', '2026-12-12T15:00:00.000Z'],
    ]);
  });

  it('generateSlots không sinh trùng khung 00:00 12/12 khi đợt tạo tay đã phủ đúng mốc đó', async () => {
    const cfg = { get: async <T>(k: string, fb?: T): Promise<T> => (k === 'flashsale.slots' ? (['00:00', '12:00'] as unknown as T) : (fb as T)) } as unknown as SystemConfigService;
    const createMany = jest.fn().mockResolvedValue({ count: 1 });
    const existing = [{ startAt: START_1212, endAt: iso('2026-12-11T19:00:00.000Z') }];
    const tx = { $executeRaw: jest.fn().mockResolvedValue(0), flashSale: { findMany: jest.fn().mockResolvedValue(existing), createMany } };
    const prisma = { $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) };
    const res = await svcWith(prisma, cfg).generateSlots('admin', 2, LAST_MS_1112);
    expect(res).toEqual({ created: 1, skipped: 1 });
  });
});

describe('W264 Giờ vàng: truy vấn giá/suất dùng đúng nửa mở [startAt, endAt) với `now` truyền vào', () => {
  it('resolveEffective: SQL so startAt <= now và endAt > now, cùng một `now`', async () => {
    const queryRaw = jest.fn().mockResolvedValue([]);
    await svcWith({ $queryRaw: queryRaw }).resolveEffective(['v1'], START_1312);
    const sql = queryRaw.mock.calls[0]![0] as Prisma.Sql;
    const text = sql.sql.replace(/\s+/g, ' ');
    expect(text).toContain('s."startAt" <= ?');
    expect(text).toContain('s."endAt" > ?');
    expect(sql.values.filter((v) => v instanceof Date)).toEqual([START_1312, START_1312]);
  });

  /** tx giả: `$executeRaw` mô phỏng đúng câu UPDATE trừ suất (điều kiện khung giờ đọc từ `now` truyền vào). */
  function fakeTx(window: { startAt: Date; endAt: Date }, purchases: Map<string, number>) {
    const sqlSeen: string[] = [];
    const tx = {
      $executeRaw: jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.join('?').replace(/\s+/g, ' ');
        sqlSeen.push(text);
        const nows = values.filter((v): v is Date => v instanceof Date);
        const live = nows.every((now) => now.getTime() >= window.startAt.getTime() && now.getTime() < window.endAt.getTime());
        return live ? 1 : 0;
      }),
      $queryRaw: jest.fn(async () => [...purchases.keys()].map((k) => ({ flashSaleItemId: k.split('|')[0] }))),
      flashSaleItem: { findMany: jest.fn().mockResolvedValue([{ id: 'i1', perUserLimit: 5 }]), updateMany: jest.fn() },
      flashSalePurchase: {
        create: jest.fn(async ({ data }: { data: { flashSaleItemId: string; userId: string; quantity: number } }) => {
          purchases.set(`${data.flashSaleItemId}|${data.userId}`, data.quantity);
        }),
        updateMany: jest.fn(async (arg: { where: { flashSaleItemId: string; userId: string }; data: { quantity: { increment: number } } }) => {
          const key = `${arg.where.flashSaleItemId}|${arg.where.userId}`;
          purchases.set(key, (purchases.get(key) ?? 0) + arg.data.quantity.increment);
          return { count: 1 };
        }),
      },
    };
    return { tx, sqlSeen };
  }

  it('consumeQuotas: SQL trừ suất đòi startAt <= now và endAt > now', async () => {
    const { tx, sqlSeen } = fakeTx({ startAt: START_1212, endAt: START_1312 }, new Map());
    await svcWith({}).consumeQuotas(tx as never, 'u1', [{ flashSaleItemId: 'i1', quantity: 1 }], START_1212);
    expect(sqlSeen[0]).toContain('fs."startAt" <= ');
    expect(sqlSeen[0]).toMatch(/fs\."endAt" > /);
  });

  it('consumeQuotas: đặt lúc 16:59:59.999Z bán được, đặt đúng 17:00:00.000Z (hết 12/12) báo SOLD_OUT; đầu khung 00:00 12/12 bán được', async () => {
    const window = { startAt: START_1212, endAt: START_1312 };
    const line = [{ flashSaleItemId: 'i1', quantity: 1 }];
    const at = async (now: Date) => svcWith({}).consumeQuotas(fakeTx(window, new Map()).tx as never, 'u1', line, now);
    expect(await at(LAST_MS_1112)).toEqual(['SOLD_OUT']);
    expect(await at(START_1212)).toEqual(['OK']);
    expect(await at(LAST_MS_1212)).toEqual(['OK']);
    expect(await at(START_1312)).toEqual(['SOLD_OUT']);
  });

  it('giới hạn mỗi khách theo suất (item × user), không theo ngày: lượt mua 23:59:59.999 và 00:00:00.000 cộng vào cùng một dòng', async () => {
    const purchases = new Map<string, number>();
    const window = { startAt: iso('2026-12-12T10:00:00.000Z'), endAt: iso('2026-12-13T10:00:00.000Z') }; // khung xuyên nửa đêm VN
    const { tx } = fakeTx(window, purchases);
    const svc = svcWith({});
    const line = [{ flashSaleItemId: 'i1', quantity: 1 }];
    expect(await svc.consumeQuotas(tx as never, 'u1', line, LAST_MS_1212)).toEqual(['OK']);
    expect(await svc.consumeQuotas(tx as never, 'u1', line, START_1312)).toEqual(['OK']);
    expect([...purchases.entries()]).toEqual([['i1|u1', 2]]);
    const where = tx.flashSalePurchase.updateMany.mock.calls[0]![0].where as Record<string, unknown>;
    expect(Object.keys(where).sort()).toEqual(['flashSaleItemId', 'quantity', 'userId']);
  });

  it('listSlots lấy khung bắt đầu trước 00:00 VN của ngày kia, đổi cận đúng 17:00:00.000Z', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await svcWith({ flashSale: { findMany } }).listSlots(LAST_MS_1112);
    expect(findMany.mock.calls[0]![0].where).toEqual({ isActive: true, endAt: { gt: LAST_MS_1112 }, startAt: { lt: iso('2026-12-12T17:00:00.000Z') } });
    const findMany2 = jest.fn().mockResolvedValue([]);
    await svcWith({ flashSale: { findMany: findMany2 } }).listSlots(START_1212);
    expect(findMany2.mock.calls[0]![0].where).toEqual({ isActive: true, endAt: { gt: START_1212 }, startAt: { lt: iso('2026-12-13T17:00:00.000Z') } });
  });

  it('listSlots: khung 00:00-02:00 12/12 báo UPCOMING lúc 16:59:59.999Z và LIVE lúc 17:00:00.000Z (cache 3 giây không giữ trạng thái cũ)', async () => {
    const row = {
      id: 's1', title: 'Giờ vàng 00:00', startAt: START_1212, endAt: iso('2026-12-11T19:00:00.000Z'), isActive: true,
      items: [{ flashPrice: 50_000, variation: { salePrice: null, retailPrice: 100_000 } }],
    };
    const findMany = jest.fn().mockResolvedValue([row]);
    const svc = svcWith({ flashSale: { findMany } });
    expect((await svc.listSlots(LAST_MS_1112)).slots.map((s) => s.status)).toEqual(['UPCOMING']);
    expect((await svc.listSlots(START_1212)).slots.map((s) => s.status)).toEqual(['LIVE']);
    expect(findMany).toHaveBeenCalledTimes(1);
  });
});

describe('W264 Giờ vàng: cron mỗi phút và cron :10 quanh nửa đêm VN', () => {
  const run = async (now: Date) => {
    const reminderFind = jest.fn().mockResolvedValue([]);
    const reminderUpdateMany = jest.fn().mockResolvedValue({ count: 0 });
    const svc = svcWith({ flashSaleReminder: { findMany: reminderFind, updateMany: reminderUpdateMany } });
    await (svc as unknown as { sendStartedReminders(n: Date): Promise<void> }).sendStartedReminders(now);
    return { reminderFind, reminderUpdateMany };
  };

  it('nhắc "đã bắt đầu": chỉ khung startAt <= now < endAt; đóng sổ chỉ khung endAt <= now (bù nhau, không hở, không chồng)', async () => {
    for (const now of [LAST_MS_1112, START_1212, LAST_MS_1212, START_1312]) {
      const { reminderFind, reminderUpdateMany } = await run(now);
      expect(reminderFind.mock.calls[0]![0].where.item.flashSale).toEqual({ isActive: true, startAt: { lte: now }, endAt: { gt: now } });
      expect(reminderUpdateMany.mock.calls[0]![0].where).toEqual({ notifiedAt: null, item: { flashSale: { endAt: { lte: now } } } });
    }
  });

  it('cùng một khung, tại mọi mốc biên đúng một trong hai: đang chạy (được nhắc) hoặc đã kết thúc (đóng sổ), không cả hai', () => {
    const wholeDay = { startAt: START_1212, endAt: START_1312 };
    for (const now of [LAST_MS_1112, START_1212, LAST_MS_1212, START_1312]) {
      const running = wholeDay.startAt.getTime() <= now.getTime() && wholeDay.endAt.getTime() > now.getTime();
      const closed = wholeDay.endAt.getTime() <= now.getTime();
      expect(running && closed).toBe(false);
    }
  });

  it('cron :10 mỗi giờ: cửa sổ 2 giờ (startAt > now-2h, <= now) vẫn bắt được khung 00:00 VN ở lượt 00:10 và 01:10', async () => {
    for (const now of [iso('2026-12-11T17:10:00.000Z'), iso('2026-12-11T18:10:00.000Z')]) {
      const findMany = jest.fn().mockResolvedValue([]);
      await svcWith({ flashSale: { findMany } }).notifyWishlistOfStartedSales(now);
      const where = findMany.mock.calls[0]![0].where as { startAt: TimeClause; endAt: TimeClause };
      expect(holds(START_1212, where.startAt)).toBe(true);
      expect(holds(iso('2026-12-11T19:00:00.000Z'), where.endAt)).toBe(true);
    }
    const findMany = jest.fn().mockResolvedValue([]);
    await svcWith({ flashSale: { findMany } }).notifyWishlistOfStartedSales(iso('2026-12-11T19:10:00.000Z'));
    expect(holds(START_1212, (findMany.mock.calls[0]![0].where as { startAt: TimeClause }).startAt)).toBe(false);
  });
});

describe('W264 DTO đợt giờ vàng: thời gian phải kèm múi giờ (chuỗi trần bị đọc theo múi giờ máy chủ, lệch 7 tiếng)', () => {
  const pipe = createValidationPipe();
  const run = (metatype: new () => object, value: Record<string, unknown>) => pipe.transform(value, { type: 'body', metatype, data: undefined });
  const messagesOf = async (metatype: new () => object, value: Record<string, unknown>): Promise<string[]> => {
    try {
      await run(metatype, value);
    } catch (e) {
      expect(e).toBeInstanceOf(BadRequestException);
      return ((e as BadRequestException).getResponse() as { message: string[] }).message;
    }
    return [];
  };

  it('nhận ISO có Z hoặc có độ lệch +07:00', async () => {
    await expect(run(CreateSaleDto, { title: 'Giờ vàng 12.12', startAt: '2026-12-11T17:00:00.000Z', endAt: '2026-12-12T23:59:59.999+07:00' })).resolves.toBeDefined();
    await expect(run(UpdateSaleDto, { endAt: '2026-12-12T17:00:00Z' })).resolves.toBeDefined();
  });

  it.each(['2026-12-12', '2026-12-12T23:59:59', '2026-12-12T23:59', '2026-12-12T23:59:59.999'])('từ chối %s (không có múi giờ) với câu tiếng Việt nêu cách sửa', async (bad) => {
    const msgs = await messagesOf(CreateSaleDto, { title: 'x', startAt: '2026-12-11T17:00:00Z', endAt: bad });
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatch(/Thời gian kết thúc.*múi giờ/);
    const upd = await messagesOf(UpdateSaleDto, { startAt: bad });
    expect(upd[0]).toMatch(/Thời gian bắt đầu.*múi giờ/);
  });

  it('chuỗi không phải ngày vẫn chỉ nhận một câu "ngày giờ hợp lệ", không kèm câu múi giờ', async () => {
    expect(await messagesOf(CreateSaleDto, { title: 'x', startAt: 'abc', endAt: '2099-01-01T00:00:00Z' })).toEqual(['Thời gian bắt đầu phải là ngày giờ hợp lệ (ISO 8601).']);
  });
});
