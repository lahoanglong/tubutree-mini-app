import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { SELLABLE_VARIATION_WHERE } from '../cart/sellable';
import { RESTOCK_MAX_PENDING_PER_USER, RestockAlertsService } from './restock-alerts.service';
import { RESTOCK_ROUND_COOLDOWN_MS, RestockAlertsDispatcher } from './restock-alerts.dispatcher';

/**
 * Khoảng trống test của báo hàng về (không cần Postgres): đăng ký / huỷ / trạng thái ở service, gửi + trả dòng về chờ + đặt tên tin + mở đợt ở
 * dispatcher. SQL thật đã có ở test/integration-race/notify-cap-restock.race-spec.ts.
 */
const cfg = (enabled: unknown) => ({ get: jest.fn().mockResolvedValue(enabled) }) as unknown as SystemConfigService & { get: jest.Mock };
const p2002 = () => new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' });

describe('RestockAlertsService.subscribe', () => {
  function setup(o: { enabled?: unknown; variation?: { stock: number } | null; pendingSame?: boolean; pendingCount?: number; createErr?: unknown } = {}) {
    const create = jest.fn(async () => {
      if (o.createErr) throw o.createErr;
      return {};
    });
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      restockAlert: {
        findFirst: jest.fn().mockResolvedValue(o.pendingSame ? { id: 'a1' } : null),
        count: jest.fn().mockResolvedValue(o.pendingCount ?? 0),
        create,
      },
    };
    const prisma = {
      variation: { findFirst: jest.fn().mockResolvedValue(o.variation === undefined ? { stock: 0 } : o.variation) },
      $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    } as unknown as PrismaService;
    const config = cfg(o.enabled === undefined ? true : o.enabled);
    return { svc: new RestockAlertsService(prisma, config), tx, create, prisma };
  }

  it('cờ tắt hoặc không đúng true: NotFound, không đọc biến thể, không ghi', async () => {
    for (const enabled of [false, 'true', 1]) {
      const { svc, prisma, create } = setup({ enabled });
      await expect(svc.subscribe('u1', 'v1')).rejects.toBeInstanceOf(NotFoundException);
      expect((prisma.variation.findFirst as jest.Mock)).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
    }
  });

  it('biến thể ngừng bán / không có: NotFound, đọc kèm điều kiện bán được', async () => {
    const { svc, prisma, create } = setup({ variation: null });
    await expect(svc.subscribe('u1', 'v1')).rejects.toBeInstanceOf(NotFoundException);
    expect((prisma.variation.findFirst as jest.Mock).mock.calls[0][0].where).toEqual({ id: 'v1', ...SELLABLE_VARIATION_WHERE });
    expect(create).not.toHaveBeenCalled();
  });

  it('đang có hàng (stock > 0): Conflict, không ghi', async () => {
    const { svc, create } = setup({ variation: { stock: 1 } });
    await expect(svc.subscribe('u1', 'v1')).rejects.toBeInstanceOf(ConflictException);
    expect(create).not.toHaveBeenCalled();
  });

  it('hết hàng: khoá advisory theo khách, tạo đúng một dòng, trả đã đăng ký', async () => {
    const { svc, tx, create } = setup();
    await expect(svc.subscribe('u1', 'v1')).resolves.toEqual({ variationId: 'v1', subscribed: true });
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(String((tx.$executeRaw.mock.calls[0] as unknown[])[1])).toBe('restock-sub:u1');
    expect(create).toHaveBeenCalledWith({ data: { userId: 'u1', variationId: 'v1' } });
  });

  it('đã đăng ký biến thể này: trả như lần đầu, không tạo thêm, không đếm trần', async () => {
    const { svc, tx, create } = setup({ pendingSame: true, pendingCount: 99 });
    await expect(svc.subscribe('u1', 'v1')).resolves.toEqual({ variationId: 'v1', subscribed: true });
    expect(create).not.toHaveBeenCalled();
    expect(tx.restockAlert.count).not.toHaveBeenCalled();
  });

  it('trần 20: đủ 20 đang chờ thì Conflict nêu số 20, 19 thì vẫn tạo', async () => {
    const full = setup({ pendingCount: RESTOCK_MAX_PENDING_PER_USER });
    const err = await full.svc.subscribe('u1', 'v1').catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(String(err.message)).toContain('20');
    expect(full.create).not.toHaveBeenCalled();
    const ok = setup({ pendingCount: RESTOCK_MAX_PENDING_PER_USER - 1 });
    await ok.svc.subscribe('u1', 'v1');
    expect(ok.create).toHaveBeenCalledTimes(1);
  });

  it('trần đếm theo dòng ĐANG CHỜ (notifiedAt null) của chính khách', async () => {
    const { svc, tx } = setup();
    await svc.subscribe('u1', 'v1');
    expect(tx.restockAlert.count).toHaveBeenCalledWith({ where: { userId: 'u1', notifiedAt: null } });
    expect(tx.restockAlert.findFirst).toHaveBeenCalledWith({ where: { userId: 'u1', variationId: 'v1', notifiedAt: null }, select: { id: true } });
  });

  it('P2002 (bấm song song, dòng đã có) tính là đã đăng ký; lỗi khác nổi lên', async () => {
    const dup = setup({ createErr: p2002() });
    await expect(dup.svc.subscribe('u1', 'v1')).resolves.toEqual({ variationId: 'v1', subscribed: true });
    const other = setup({ createErr: new Error('db down') });
    await expect(other.svc.subscribe('u1', 'v1')).rejects.toThrow('db down');
  });
});

describe('RestockAlertsService.status / unsubscribe', () => {
  it('status: cờ tắt hoặc chưa đăng nhập → rỗng, không đọc DB', async () => {
    const findMany = jest.fn();
    const prisma = { restockAlert: { findMany } } as unknown as PrismaService;
    expect(await new RestockAlertsService(prisma, cfg(false)).status('p1', 'u1')).toEqual({ enabled: false, variationIds: [] });
    expect(await new RestockAlertsService(prisma, cfg(true)).status('p1')).toEqual({ enabled: true, variationIds: [] });
    expect(findMany).not.toHaveBeenCalled();
  });

  it('status: chỉ đăng ký đang chờ của chính khách trên sản phẩm đó, cũ trước', async () => {
    const findMany = jest.fn().mockResolvedValue([{ variationId: 'v1' }, { variationId: 'v2' }]);
    const prisma = { restockAlert: { findMany } } as unknown as PrismaService;
    const res = await new RestockAlertsService(prisma, cfg(true)).status('p1', 'u1');
    expect(res).toEqual({ enabled: true, variationIds: ['v1', 'v2'] });
    expect(findMany).toHaveBeenCalledWith({ where: { userId: 'u1', notifiedAt: null, variation: { productId: 'p1' } }, select: { variationId: true }, orderBy: { createdAt: 'asc' } });
  });

  it('unsubscribe: chỉ xoá dòng đang chờ của chính khách, không phụ thuộc cờ', async () => {
    const deleteMany = jest.fn().mockResolvedValue({ count: 1 });
    const config = cfg(false);
    const prisma = { restockAlert: { deleteMany } } as unknown as PrismaService;
    await expect(new RestockAlertsService(prisma, config).unsubscribe('u1', 'v1')).resolves.toEqual({ variationId: 'v1', subscribed: false });
    expect(deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1', variationId: 'v1', notifiedAt: null } });
    expect(config.get).not.toHaveBeenCalled();
  });
});

describe('RestockAlertsDispatcher.dispatchRun (gửi, trả về chờ, đặt tên, mở đợt)', () => {
  const NOW = new Date('2026-10-15T03:00:00Z');
  type Claimed = { id: string; userId: string; roundId: string };

  function setup(o: {
    variations?: string[];
    claimed?: Record<string, Claimed[]>;
    notifyOk?: boolean | ((userId: string) => boolean);
    names?: { name: string; product: { name: string; slug: string; _count: { variations: number } } } | null | Error;
    round?: { id: string; startedAt: Date } | null;
    stock?: number;
    updateManyErr?: unknown;
    /** `createdAt` mới nhất của đăng ký đang chờ lúc mở đợt (null: không có đăng ký nào trong mốc). */
    newestPending?: Date | null;
  } = {}) {
    const claimed = o.claimed ?? { v1: [{ id: 'a1', userId: 'u1', roundId: 'r1' }] };
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      restockAlertRound: {
        findFirst: jest.fn().mockResolvedValue(o.round === undefined ? { id: 'r1', startedAt: NOW } : o.round),
        create: jest.fn(async (args: { data: { startedAt: Date } }) => ({ id: 'rNew', startedAt: args.data.startedAt })),
      },
      restockAlert: {
        aggregate: jest.fn().mockResolvedValue({ _max: { createdAt: o.newestPending === undefined ? new Date(NOW.getTime() - 60_000) : o.newestPending } }),
      },
      variation: { findUnique: jest.fn().mockResolvedValue({ stock: o.stock ?? 5 }) },
      $queryRaw: jest.fn(),
    };
    const claimLimits: number[] = [];
    tx.$queryRaw.mockImplementation(async (_s: TemplateStringsArray, ...a: unknown[]) => {
      // tham số CTE claim: [variationId, round.startedAt, limit, notifiedAt, roundId, variationId]
      claimLimits.push(Number(a[2]));
      return claimed[String(a[0])] ?? [];
    });
    const updateMany = jest.fn(async () => {
      if (o.updateManyErr) throw o.updateManyErr;
      return { count: 1 };
    });
    const deleteMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = {
      $queryRaw: jest.fn(async (s: TemplateStringsArray) => (s.join('?').includes('RESTOCK_AVAILABLE') ? [] : (o.variations ?? ['v1']).map((id) => ({ id })))),
      $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
      variation: {
        findUnique: jest.fn(async () => {
          if (o.names instanceof Error) throw o.names;
          return o.names === undefined ? { name: 'Cỡ M', product: { name: 'Áo', slug: 'ao', _count: { variations: 1 } } } : o.names;
        }),
      },
      restockAlert: { updateMany, deleteMany },
    } as unknown as PrismaService;
    const notifySafe = jest.fn(async (userId: string, ..._rest: unknown[]) => (typeof o.notifyOk === 'function' ? o.notifyOk(userId) : (o.notifyOk ?? true)));
    const d = new RestockAlertsDispatcher(prisma, { enabled: jest.fn() } as never, { notifySafe } as unknown as NotificationsService);
    const logger = (d as unknown as { logger: { warn: () => void; error: () => void } }).logger;
    jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const err = jest.spyOn(logger, 'error').mockImplementation(() => undefined);
    return { d, tx, notifySafe, updateMany, deleteMany, claimLimits, err };
  }

  it('gửi thành công: khoá chống trùng restock:<id>, mã tin RESTOCK_AVAILABLE, đếm đã gửi / đã thử', async () => {
    const { d, notifySafe, updateMany } = setup();
    await expect(d.dispatchRun(NOW, 100)).resolves.toEqual({ sent: 1, attempted: 1 });
    expect(notifySafe).toHaveBeenCalledWith('u1', 'RESTOCK_AVAILABLE', { product: 'Áo', product_slug: 'ao' }, { dedupeKey: 'restock:a1' }, 'restock=a1');
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('gửi lỗi: dòng trả về chờ (notifiedAt/roundId null, đúng id + roundId), không tính đã gửi nhưng vẫn tính đã thử', async () => {
    const { d, updateMany } = setup({ notifyOk: false });
    await expect(d.dispatchRun(NOW, 100)).resolves.toEqual({ sent: 0, attempted: 1 });
    expect(updateMany).toHaveBeenCalledWith({ where: { id: 'a1', roundId: 'r1' }, data: { notifiedAt: null, roundId: null } });
  });

  it('một khách lỗi không chặn khách khác cùng biến thể', async () => {
    const claimed = { v1: [{ id: 'a1', userId: 'u1', roundId: 'r1' }, { id: 'a2', userId: 'u2', roundId: 'r1' }] };
    const { d, updateMany } = setup({ claimed, notifyOk: (u) => u === 'u2' });
    await expect(d.dispatchRun(NOW, 100)).resolves.toEqual({ sent: 1, attempted: 2 });
    expect(updateMany).toHaveBeenCalledTimes(1);
  });

  it('trả về chờ gặp P2002 (khách đã đăng ký lại): xoá dòng cũ theo id + roundId, không ném', async () => {
    const { d, deleteMany } = setup({ notifyOk: false, updateManyErr: p2002() });
    await expect(d.dispatchRun(NOW, 100)).resolves.toEqual({ sent: 0, attempted: 1 });
    expect(deleteMany).toHaveBeenCalledWith({ where: { id: 'a1', roundId: 'r1' } });
  });

  it('trả về chờ gặp lỗi khác: chỉ ghi log, không xoá, không ném', async () => {
    const { d, deleteMany } = setup({ notifyOk: false, updateManyErr: new Error('db down') });
    await expect(d.dispatchRun(NOW, 100)).resolves.toEqual({ sent: 0, attempted: 1 });
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it('không đọc được tên biến thể: log lỗi, trả HẾT dòng đã nhận về chờ, không gửi tin nào', async () => {
    const claimed = { v1: [{ id: 'a1', userId: 'u1', roundId: 'r1' }, { id: 'a2', userId: 'u2', roundId: 'r1' }] };
    const { d, notifySafe, updateMany, err } = setup({ claimed, names: new Error('read fail') });
    await expect(d.dispatchRun(NOW, 100)).resolves.toEqual({ sent: 0, attempted: 2 });
    expect(notifySafe).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledTimes(2);
    expect(err).toHaveBeenCalled();
  });

  it('tên tin: sản phẩm nhiều phân loại thì kèm tên phân loại, một phân loại hoặc phân loại không tên thì chỉ tên sản phẩm', async () => {
    const multi = setup({ names: { name: 'Cỡ M', product: { name: 'Áo', slug: 'ao', _count: { variations: 3 } } } });
    await multi.d.dispatchRun(NOW, 100);
    expect(multi.notifySafe.mock.calls[0]![2]).toEqual({ product: 'Áo (Cỡ M)', product_slug: 'ao' });
    const noName = setup({ names: { name: '', product: { name: 'Áo', slug: 'ao', _count: { variations: 3 } } } });
    await noName.d.dispatchRun(NOW, 100);
    expect(noName.notifySafe.mock.calls[0]![2]).toEqual({ product: 'Áo', product_slug: 'ao' });
  });

  it('biến thể bị xoá giữa chừng (không đọc được): vẫn gửi với tên chung, không có product_slug', async () => {
    const { d, notifySafe } = setup({ names: null });
    await d.dispatchRun(NOW, 100);
    expect(notifySafe.mock.calls[0]![2]).toEqual({ product: 'Sản phẩm bạn chờ' });
  });

  it('ngân sách: nhận tối đa phần còn lại, hết ngân sách thì không nhận biến thể kế', async () => {
    const claimed = {
      v1: [{ id: 'a1', userId: 'u1', roundId: 'r1' }, { id: 'a2', userId: 'u2', roundId: 'r1' }],
      v2: [{ id: 'a3', userId: 'u3', roundId: 'r1' }],
    };
    const { d, claimLimits, notifySafe } = setup({ variations: ['v1', 'v2'], claimed });
    await expect(d.dispatchRun(NOW, 2)).resolves.toEqual({ sent: 2, attempted: 2 });
    expect(claimLimits).toEqual([2]);
    expect(notifySafe).toHaveBeenCalledTimes(2);
  });

  it('đợt: còn trong 24 giờ thì dùng lại đợt đó; đủ 24 giờ thì mở đợt mới kèm tồn lúc mở', async () => {
    const recent = setup({ round: { id: 'r1', startedAt: new Date(NOW.getTime() - RESTOCK_ROUND_COOLDOWN_MS + 1) } });
    await recent.d.dispatchRun(NOW, 100);
    expect(recent.tx.restockAlertRound.create).not.toHaveBeenCalled();
    const expired = setup({ round: { id: 'r0', startedAt: new Date(NOW.getTime() - RESTOCK_ROUND_COOLDOWN_MS) }, stock: 7 });
    await expired.d.dispatchRun(NOW, 100);
    expect(expired.tx.restockAlertRound.create).toHaveBeenCalledWith({ data: { variationId: 'v1', startedAt: NOW, stockAtStart: 7 }, select: { id: true, startedAt: true } });
  });

  it('mở đợt: mốc là createdAt mới nhất của đăng ký đang chờ nếu nhỉnh hơn now, tìm trong now + 1 giây, bỏ tài khoản đã gộp; claim nhận theo mốc đó', async () => {
    const ahead = new Date(NOW.getTime() + 1);
    const { d, tx } = setup({ round: null, newestPending: ahead });
    await d.dispatchRun(NOW, 100);
    expect(tx.restockAlert.aggregate).toHaveBeenCalledWith({
      where: { variationId: 'v1', notifiedAt: null, createdAt: { lte: new Date(NOW.getTime() + 1_000) }, user: { mergedIntoId: null } },
      _max: { createdAt: true },
    });
    expect(tx.restockAlertRound.create).toHaveBeenCalledWith({ data: { variationId: 'v1', startedAt: ahead, stockAtStart: 5 }, select: { id: true, startedAt: true } });
    expect(tx.$queryRaw.mock.calls[0]![2]).toEqual(ahead);
  });

  it('không đăng ký nào trong mốc lúc mở đợt: không mở đợt rỗng (không khoá biến thể 24 giờ), không nhận', async () => {
    const { d, tx, notifySafe } = setup({ round: null, newestPending: null });
    await expect(d.dispatchRun(NOW, 100)).resolves.toEqual({ sent: 0, attempted: 0 });
    expect(tx.restockAlertRound.create).not.toHaveBeenCalled();
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(notifySafe).not.toHaveBeenCalled();
  });

  it('hết hàng lại lúc mở đợt: không mở đợt, không nhận, không gửi', async () => {
    const { d, tx, notifySafe } = setup({ round: null, stock: 0 });
    await expect(d.dispatchRun(NOW, 100)).resolves.toEqual({ sent: 0, attempted: 0 });
    expect(tx.restockAlertRound.create).not.toHaveBeenCalled();
    expect(notifySafe).not.toHaveBeenCalled();
  });
});
