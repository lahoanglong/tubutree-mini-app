import 'reflect-metadata';
import { BadRequestException, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ROLES_KEY } from '../../../common/decorators/roles.decorator';
import { ChodeliClientError } from './chodeli-client';
import { ChodeliSyncAdminController } from './chodeli-sync-admin.controller';
import { CHODELI_SYNC_CRON, ChodeliSyncRunner, toReport } from './chodeli-sync.runner';
import { ChodeliSyncError, type ChodeliSyncSummary } from './chodeli-sync.service';

const summary = (over: Partial<ChodeliSyncSummary['plan']> = {}): ChodeliSyncSummary => ({
  mode: 'dry-run',
  storefrontId: 'sf',
  branchCode: 'HCM',
  stockForNew: 0,
  written: { created: 0, updated: 0, deactivated: 0 },
  plan: { create: [], update: [], deactivate: [], reject: [], nameChangePending: [], missingImage: [], excluded: [], heldInactive: [], haltedReason: null, ...over },
});

describe('toReport', () => {
  it('chỉ có số đếm và mã sản phẩm/lý do, cắt danh sách ở 50', () => {
    const create = Array.from({ length: 60 }, (_, i) => ({ sku: `CDL-${i}`, productName: 'x', price: 1 })) as never;
    const r = toReport(summary({ create, reject: [{ externalId: 'a', reason: 'PRICE_JUMP_HELD', detail: 'CDL-a 1->2' }] }));
    expect(r.planned.create).toBe(60);
    expect(r.create).toHaveLength(50);
    expect(r.reject).toEqual([{ id: 'a', reason: 'PRICE_JUMP_HELD' }]);
  });
});

describe('ChodeliSyncRunner', () => {
  const OLD = { ...process.env };
  afterEach(() => {
    process.env = { ...OLD };
  });
  const runner = (flag: unknown) => new ChodeliSyncRunner({} as never, { get: jest.fn(async () => flag) } as never);

  it('cron 19:40 giờ VN, sau mốc 19:30', () => {
    expect(CHODELI_SYNC_CRON).toBe('0 40 19 * * *');
  });

  it('cron: cờ tắt thì không gọi gì (không đọc Chợ Deli, không ghi)', async () => {
    process.env.CHODELI_BRANCH_CODE = 'HCM';
    const r = runner(false);
    const spy = jest.spyOn(r, 'run');
    await r.daily();
    expect(spy).not.toHaveBeenCalled();
  });

  it('cron: thiếu CHODELI_BRANCH_CODE thì bỏ qua', async () => {
    delete process.env.CHODELI_BRANCH_CODE;
    const r = runner(true);
    const spy = jest.spyOn(r, 'run');
    await r.daily();
    expect(spy).not.toHaveBeenCalled();
  });

  it('run: thiếu chi nhánh thì lỗi rõ', async () => {
    delete process.env.CHODELI_BRANCH_CODE;
    await expect(runner(true).run(false)).rejects.toMatchObject({ code: 'storefront_not_set' });
  });
});

describe('ChodeliSyncAdminController', () => {
  const fn = ChodeliSyncAdminController.prototype.run;
  it('POST admin/food-sync/run, chỉ ADMIN', () => {
    expect(RequestMethod[Reflect.getMetadata(METHOD_METADATA, fn)]).toBe('POST');
    expect(Reflect.getMetadata(PATH_METADATA, fn)).toBe('run');
    expect(Reflect.getMetadata(PATH_METADATA, ChodeliSyncAdminController)).toBe('admin/food-sync');
    expect(Reflect.getMetadata(ROLES_KEY, ChodeliSyncAdminController)).toEqual(['ADMIN']);
  });

  it('mặc định xem thử; chỉ apply:true mới ghi', async () => {
    const run = jest.fn().mockResolvedValue('ok');
    const c = new ChodeliSyncAdminController({ run } as never);
    await c.run({});
    await c.run({ apply: false });
    await c.run({ apply: true });
    expect(run.mock.calls).toEqual([[false], [false], [true]]);
  });

  it('cờ tắt / chưa đặt gian hàng / Chợ Deli lỗi: 400 với câu rõ', async () => {
    for (const err of [new ChodeliSyncError('sync_disabled', 'food.sync.enabled đang tắt'), new ChodeliClientError('http', 'Chodeli trả HTTP 500')]) {
      const c = new ChodeliSyncAdminController({ run: jest.fn().mockRejectedValue(err) } as never);
      await expect(c.run({ apply: true })).rejects.toBeInstanceOf(BadRequestException);
    }
  });
});

describe('Q-T28: báo admin khi món bị tắt vì giá', () => {
  const OLD = { ...process.env };
  afterEach(() => {
    process.env = { ...OLD };
  });
  const base = { mode: 'apply', written: { created: 0, updated: 0, deactivated: 1 }, planned: {}, haltedReason: null, create: [], update: [], deactivate: [], reject: [] } as never;

  function build() {
    const notify = jest.fn(async () => undefined);
    const prisma = { user: { findMany: jest.fn(async () => [{ id: 'admin1' }, { id: 'admin2' }]) } };
    const r = new ChodeliSyncRunner(prisma as never, { get: jest.fn(async () => true) } as never, { notify } as never);
    return { r, notify, prisma };
  }

  it('toReport: heldOff chỉ gồm món tắt vì giá, không gồm món mất khỏi feed', () => {
    const rep = toReport(
      summary({
        deactivate: [
          { productId: 'p1', sku: 'CDL-a', reason: 'PRICE_JUMP_HELD', hold: 'MISSING_FROM_FEED' },
          { productId: 'p2', sku: 'CDL-b', reason: 'PRICE_B2C_MISSING', hold: 'MISSING_FROM_FEED' },
          { productId: 'p3', sku: 'CDL-c', reason: 'MISSING_FROM_FEED', hold: 'MISSING_FROM_FEED' },
        ],
      }),
    );
    expect(rep.heldOff).toEqual([{ sku: 'CDL-a', reason: 'PRICE_JUMP_HELD' }, { sku: 'CDL-b', reason: 'PRICE_B2C_MISSING' }]);
  });

  it('cron apply có món tắt vì giá: mỗi admin nhận một tin OPS_HEALTH_ALERT, khoá chống trùng theo ngày, không lộ giá', async () => {
    process.env.CHODELI_BRANCH_CODE = 'HCM';
    const { r, notify } = build();
    jest.spyOn(r, 'run').mockResolvedValue({ ...(base as object), heldOff: [{ sku: 'CDL-a', reason: 'PRICE_JUMP_HELD' }] } as never);
    await r.daily();
    expect(notify).toHaveBeenCalledTimes(2);
    const [, template, data, opts] = notify.mock.calls[0] as unknown as [string, string, { summary: string }, { dedupeKey: string }];
    expect(template).toBe('OPS_HEALTH_ALERT');
    expect(data.summary).toContain('1 món');
    expect(data.summary).toContain('a');
    expect(opts.dedupeKey).toMatch(/^food-sync-held:\d{4}-\d{2}-\d{2}$/);
  });

  it('không có món tắt vì giá, hoặc chỉ xem thử (dry-run): không báo', async () => {
    process.env.CHODELI_BRANCH_CODE = 'HCM';
    const a = build();
    jest.spyOn(a.r, 'run').mockResolvedValue({ ...(base as object), heldOff: [] } as never);
    await a.r.daily();
    expect(a.notify).not.toHaveBeenCalled();
    const b = build();
    jest.spyOn(b.r, 'run').mockResolvedValue({ ...(base as object), mode: 'dry-run', heldOff: [{ sku: 'CDL-a', reason: 'PRICE_JUMP_HELD' }] } as never);
    await b.r.daily();
    expect(b.notify).not.toHaveBeenCalled();
  });

  it('báo lỗi thì không làm hỏng lượt đồng bộ đã ghi', async () => {
    process.env.CHODELI_BRANCH_CODE = 'HCM';
    const { r, notify } = build();
    notify.mockRejectedValue(new Error('boom'));
    jest.spyOn(r, 'run').mockResolvedValue({ ...(base as object), heldOff: [{ sku: 'CDL-a', reason: 'PRICE_JUMP_HELD' }] } as never);
    await expect(r.daily()).resolves.toBeUndefined();
  });
});
