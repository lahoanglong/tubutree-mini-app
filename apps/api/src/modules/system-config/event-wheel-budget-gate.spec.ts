import { SystemConfigService } from './system-config.service';

function prismaWith(events: Array<{ title: string; configJson: unknown }>) {
  const writes: string[] = [];
  const tx: any = {
    seasonalEvent: { findMany: jest.fn().mockResolvedValue(events) },
    systemConfig: { createMany: jest.fn(async () => ({ count: 0 })), findUnique: jest.fn(async () => ({ value: false })) },
    systemConfigHistory: { create: jest.fn(async () => ({})) },
    $queryRaw: jest.fn(async () => [{ value: false }]),
    $executeRaw: jest.fn(async () => 0),
  };
  tx.systemConfig.upsert = jest.fn(async ({ where }: any) => (writes.push(where.key), {}));
  tx.systemConfig.update = jest.fn(async ({ where }: any) => (writes.push(where.key), {}));
  tx.$transaction = async (cb: (t: unknown) => unknown) => cb(tx);
  return { prisma: tx, writes, tx };
}

const FULL = { pointsTotalCap: 100_000, pointsPerUserCap: 2_000 };

describe('Bật vòng quay đòi trần Điểm Xanh', () => {
  it('có sự kiện đang bật chưa đặt trần nào: không bật được cờ, không ghi gì', async () => {
    for (const cfg of [{}, { pointsTotalCap: 100_000 }, { pointsPerUserCap: 2_000 }, { pointsTotalCap: 0, pointsPerUserCap: 5 }]) {
      const { prisma, writes } = prismaWith([{ title: 'Giáng Sinh', configJson: cfg }]);
      await expect(new SystemConfigService(prisma).set('event_wheel.enabled', true, 'admin')).rejects.toThrow(/chưa đặt trần Điểm Xanh/);
      expect(writes).toEqual([]);
    }
  });

  it('mọi sự kiện đang bật đều đủ hai trần: bật được; tắt luôn được dù thiếu trần', async () => {
    const ok = prismaWith([{ title: 'A', configJson: FULL }]);
    await new SystemConfigService(ok.prisma).set('event_wheel.enabled', true, 'admin');
    expect(ok.tx.seasonalEvent.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { isActive: true } }));
    const off = prismaWith([{ title: 'A', configJson: {} }]);
    await new SystemConfigService(off.prisma).set('event_wheel.enabled', false, 'admin');
    expect(off.tx.seasonalEvent.findMany).not.toHaveBeenCalled();
  });

  it('cờ khác không bị cổng này chặn', async () => {
    const o = prismaWith([{ title: 'A', configJson: {} }]);
    await new SystemConfigService(o.prisma).set('checkout.gift_wrap_enabled', true, 'admin');
    expect(o.tx.seasonalEvent.findMany).not.toHaveBeenCalled();
  });
});
