import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { PromoRoiController } from './promo-roi.controller';
import { pickDefaultEvent, PromoRoiService } from './promo-roi.service';

const D = 86_400_000;
const NOW = new Date('2026-12-24T03:00:00Z');
const ev = (id: string, startOffsetDays: number, lenDays: number) => ({
  id,
  title: id,
  startsAt: new Date(NOW.getTime() + startOffsetDays * D),
  endsAt: new Date(NOW.getTime() + (startOffsetDays + lenDays) * D),
  isActive: true,
  freeshipThresholdVnd: 199_000,
  giftClaimExpireDays: 7,
});

function fake(events = [ev('tet', 30, 10), ev('noel', -2, 6), ev('old', -60, 5)]) {
  const tx = {
    $queryRaw: jest.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.join('?');
      if (sql.includes('count(DISTINCT s."userId") AS n')) return [{ n: BigInt(3) }];
      // Khách không quay có đơn kỳ trước: số tăng thêm đáng tin, lãi/lỗ được tính.
      if (sql.includes('AS pre_spin')) return [{ part: false, is_now: false, pre_spin: false, orders: 1, buyers: 1, revenue: 100_000, tubu_revenue: 100_000 }];
      return [];
    }),
  };
  const prisma = {
    ...tx,
    seasonalEvent: {
      findMany: jest.fn(async () => events),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => events.find((e) => e.id === where.id) ?? null),
    },
    $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const config = { get: jest.fn(async (_k: string, fb: unknown) => fb) } as unknown as SystemConfigService;
  return { prisma, tx, svc: new PromoRoiService(prisma as unknown as PrismaService, config) };
}

describe('PromoRoiService', () => {
  it('mặc định chọn sự kiện đang chạy, không phải sự kiện mới nhất chưa bắt đầu', async () => {
    const { svc } = fake();
    const out = await svc.getSnapshot(undefined, null, NOW);
    expect(out.wheel?.eventId).toBe('noel');
    expect(out.events.map((e) => e.id)).toEqual(['tet', 'noel', 'old']);
    expect(out.assumptions).toEqual({ shipFeeVnd: 19_000, vndPerPoint: 1, shopFreeThresholdVnd: 199_000, marginPct: null });
  });

  it('mọi giá trị đi qua tham số ràng buộc; câu đầu của transaction đặt statement_timeout; số câu cố định', async () => {
    const { svc, tx } = fake();
    await svc.getSnapshot('noel', null, NOW);
    const sqls = tx.$queryRaw.mock.calls.map((c) => (c[0] as TemplateStringsArray).join('?'));
    expect(sqls[0]).toContain('set_config');
    expect(sqls.join('\n')).not.toContain('noel');
    expect(tx.$queryRaw).toHaveBeenCalledTimes(8);
  });

  it('giữ kết quả 60 giây theo sự kiện; đổi biên lãi không chạm DB; quá 60 giây thì tính lại', async () => {
    const { svc, prisma } = fake();
    const a = await svc.getSnapshot('noel', null, NOW);
    const b = await svc.getSnapshot('noel', 30, new Date(NOW.getTime() + 30_000));
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(a.wheel?.profit).toBeNull();
    expect(b.wheel?.profit).toBe(0);
    await svc.getSnapshot('noel', 30, new Date(NOW.getTime() + 61_000));
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });

  it('lần tính lỗi không bị giữ trong cache', async () => {
    const { svc, prisma } = fake();
    prisma.$transaction.mockRejectedValueOnce(new Error('timeout'));
    await expect(svc.getSnapshot('noel', null, NOW)).rejects.toThrow('timeout');
    await expect(svc.getSnapshot('noel', null, NOW)).resolves.toBeTruthy();
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });

  it('mã sự kiện không có: về sự kiện mặc định; sự kiện chưa bắt đầu: không mở transaction quét đơn', async () => {
    const { svc, prisma } = fake();
    expect((await svc.getSnapshot('khong-co', null, NOW)).wheel?.eventId).toBe('noel');
    const tet = await svc.getSnapshot('tet', null, NOW);
    expect(tet.window?.days).toBe(0);
    expect(tet.wheel?.players).toBe(3);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('chưa có sự kiện nào: trả rỗng, không lỗi', async () => {
    const { svc } = fake([]);
    expect(await svc.getSnapshot(undefined, 20, NOW)).toMatchObject({ events: [], window: null, wheel: null, shop: null, assumptions: { marginPct: 20 } });
  });
});

describe('pickDefaultEvent', () => {
  it('không có sự kiện đang chạy: sự kiện đã bắt đầu gần nhất, rồi sự kiện mới nhất', () => {
    expect(pickDefaultEvent([ev('tet', 30, 10), ev('old', -60, 5)], NOW)?.id).toBe('old');
    expect(pickDefaultEvent([ev('tet', 30, 10)], NOW)?.id).toBe('tet');
    expect(pickDefaultEvent([], NOW)).toBeNull();
  });
});

describe('PromoRoiController', () => {
  it('mã sự kiện lạ không đi xuống DB; biên lãi lạ thành null', async () => {
    const getSnapshot = jest.fn(async () => ({}) as never);
    const ctl = new PromoRoiController({ getSnapshot } as unknown as PromoRoiService);
    await ctl.snapshot("x' OR 1=1 --", '300');
    await ctl.snapshot('cm5abc123def456ghi789jk', '25');
    expect(getSnapshot.mock.calls).toEqual([
      [undefined, null],
      ['cm5abc123def456ghi789jk', 25],
    ]);
  });
});
