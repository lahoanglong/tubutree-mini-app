import 'reflect-metadata';
import { BadRequestException, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ROLES_KEY } from '../../../common/decorators/roles.decorator';
import { ChodeliClientError } from './chodeli-client';
import { ChodeliSyncAdminController } from './chodeli-sync-admin.controller';
import { B2C_MISSING_ALERT_MIN, CHODELI_SYNC_CRON, ChodeliSyncRunner, toReport } from './chodeli-sync.runner';
import { ChodeliSyncError, type ChodeliSyncSummary } from './chodeli-sync.service';

const summary = (over: Partial<ChodeliSyncSummary['plan']> = {}): ChodeliSyncSummary => ({
  mode: 'dry-run',
  storefrontId: 'sf',
  branchCode: 'HCM',
  stockForNew: 0,
  written: { created: 0, updated: 0, deactivated: 0 },
  plan: { create: [], update: [], deactivate: [], reject: [], nameChangePending: [], missingImage: [], excluded: [], heldInactive: [], heldOff: [], haltedReason: null, ...over },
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

  it('Q-T33: lịch 19:40 có cờ riêng food.sync.schedule_enabled: food.sync.enabled bật mà cờ lịch tắt (mặc định) thì cron không chạy', async () => {
    process.env.CHODELI_BRANCH_CODE = 'HCM';
    const get = jest.fn(async (key: string) => key === 'food.sync.enabled');
    const r = new ChodeliSyncRunner({} as never, { get } as never);
    const spy = jest.spyOn(r, 'run');
    await r.daily();
    expect(spy).not.toHaveBeenCalled();
  });

  it('Q-T33: cờ lịch bật mà food.sync.enabled tắt thì cũng không chạy (cần cả hai)', async () => {
    process.env.CHODELI_BRANCH_CODE = 'HCM';
    const get = jest.fn(async (key: string) => key === 'food.sync.schedule_enabled');
    const r = new ChodeliSyncRunner({} as never, { get } as never);
    const spy = jest.spyOn(r, 'run');
    await r.daily();
    expect(spy).not.toHaveBeenCalled();
  });

  it('Q-T33: cả hai cờ bật thì cron chạy apply', async () => {
    process.env.CHODELI_BRANCH_CODE = 'HCM';
    const r = runner(true);
    const spy = jest.spyOn(r, 'run').mockResolvedValue({ mode: 'apply', written: { created: 0, updated: 0, deactivated: 0 }, planned: { reject: 0 }, heldOff: [] } as never);
    await r.daily();
    expect(spy).toHaveBeenCalledWith(true);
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

  function build(muaHo = false) {
    const notify = jest.fn(async () => undefined);
    const prisma = {
      user: { findMany: jest.fn(async () => [{ id: 'admin1' }, { id: 'admin2' }]) },
    };
    // Mọi cờ bật trừ cờ Mua hộ (mặc định tắt): các ca dưới chỉ xét lượt thực đơn.
    const get = jest.fn(async (key: string) => (key === 'food.muaho.enabled' ? muaHo : true));
    const r = new ChodeliSyncRunner(prisma as never, { get } as never, { notify } as never);
    return { r, notify, prisma };
  }

  it('Mua hộ: cờ tắt thì không chạy; cờ bật mà lượt lỗi thì báo admin (không ném, thực đơn không hỏng theo)', async () => {
    process.env.CHODELI_BRANCH_CODE = 'HCM';
    const off = build(false);
    jest.spyOn(off.r, 'run').mockResolvedValue({ ...(base as object) } as never);
    await off.r.daily();
    expect(off.notify).not.toHaveBeenCalled();
    const on = build(true);
    jest.spyOn(on.r, 'run').mockResolvedValue({ ...(base as object) } as never);
    await expect(on.r.daily()).resolves.toBeUndefined();
    expect(on.notify).toHaveBeenCalledTimes(2);
    const [, template, data, opts] = on.notify.mock.calls[0] as unknown as [
      string,
      string,
      { summary: string },
      { dedupeKey: string },
    ];
    expect(template).toBe('OPS_HEALTH_ALERT');
    expect(data.summary).toContain('lỗi');
    expect(opts.dedupeKey).toMatch(/^food-muaho-sync:/);
  });

  it('toReport: heldOff lấy từ plan.heldOff (cả khi lượt dừng và không tắt món nào); b2cMissing đếm dòng PRICE_B2C_MISSING', () => {
    const rep = toReport(
      summary({
        heldOff: [{ sku: 'CDL-a', reason: 'PRICE_JUMP_HELD' }, { sku: 'CDL-b', reason: 'PRICE_B2C_MISSING' }],
        reject: [{ externalId: 'x', reason: 'PRICE_B2C_MISSING' }, { externalId: 'y', reason: 'PRICE_JUMP' }],
        haltedReason: 'TOO_MANY_DEACTIVATIONS',
      }),
    );
    expect(rep.heldOff).toEqual([{ sku: 'CDL-a', reason: 'PRICE_JUMP_HELD' }, { sku: 'CDL-b', reason: 'PRICE_B2C_MISSING' }]);
    expect(rep.b2cMissing).toBe(1);
    expect(rep.priceJump).toBe(1);
    expect(rep.haltedReason).toBe('TOO_MANY_DEACTIVATIONS');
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

  it('Q-T33: lượt dừng vì quá nhiều món (heldOff nhưng không tắt món nào) vẫn báo admin, chữ nói rõ là dừng và chưa tắt', async () => {
    process.env.CHODELI_BRANCH_CODE = 'HCM';
    const { r, notify } = build();
    jest.spyOn(r, 'run').mockResolvedValue({ ...(base as object), written: { created: 0, updated: 0, deactivated: 0 }, haltedReason: 'TOO_MANY_DEACTIVATIONS', heldOff: [{ sku: 'CDL-a', reason: 'PRICE_JUMP_HELD' }, { sku: 'CDL-b', reason: 'PRICE_JUMP_HELD' }] } as never);
    await r.daily();
    expect(notify).toHaveBeenCalledTimes(2);
    const data = (notify.mock.calls[0] as unknown as [string, string, { summary: string }])[2];
    expect(data.summary).toContain('dừng');
    expect(data.summary).toContain('chưa tắt');
  });

  it('Q-T33: feed có priceB2c mà mọi dòng null (heldOff rỗng, chưa món nào bán): vẫn báo, không im lặng', async () => {
    process.env.CHODELI_BRANCH_CODE = 'HCM';
    const { r, notify } = build();
    jest.spyOn(r, 'run').mockResolvedValue({ ...(base as object), heldOff: [], b2cMissing: 40 } as never);
    await r.daily();
    expect(notify).toHaveBeenCalledTimes(2);
    const data = (notify.mock.calls[0] as unknown as [string, string, { summary: string }])[2];
    expect(data.summary).toContain('40');
    expect(data.summary).toContain('giá lẻ');
  });

  it('Q-T48: dòng giá lệch quá 5 lần bị từ chối (món vẫn bán giá cũ, không tắt) cũng báo admin, tiêu đề không nói "bị tắt"', async () => {
    process.env.CHODELI_BRANCH_CODE = 'HCM';
    const { r, notify } = build();
    jest.spyOn(r, 'run').mockResolvedValue({ ...(base as object), heldOff: [], priceJump: 12 } as never);
    await r.daily();
    expect(notify).toHaveBeenCalledTimes(2);
    const data = (notify.mock.calls[0] as unknown as [string, string, { title: string; summary: string }])[2];
    expect(data.title).toBe('Thực phẩm: giá từ ERP cần xem');
    expect(data.summary).toContain('12 dòng feed bị từ chối vì giá lệch');
    expect(data.summary).toContain('vẫn bán');
  });

  it('Q-T48: một vài dòng thiếu giá lẻ (dưới ngưỡng, ví dụ 1 món mới chưa có giá) không gây tin mỗi ngày', async () => {
    process.env.CHODELI_BRANCH_CODE = 'HCM';
    for (const n of [1, B2C_MISSING_ALERT_MIN - 1]) {
      const { r, notify } = build();
      jest.spyOn(r, 'run').mockResolvedValue({ ...(base as object), heldOff: [], b2cMissing: n } as never);
      await r.daily();
      expect(notify).not.toHaveBeenCalled();
    }
    const { r, notify } = build();
    jest.spyOn(r, 'run').mockResolvedValue({ ...(base as object), heldOff: [], b2cMissing: B2C_MISSING_ALERT_MIN } as never);
    await r.daily();
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('Q-T48: câu dừng lượt không khẳng định món nào còn bán giá cũ hay còn bán (lý do dừng có thể là món rời thực đơn hoặc món tăng giá)', async () => {
    process.env.CHODELI_BRANCH_CODE = 'HCM';
    const { r, notify } = build();
    jest.spyOn(r, 'run').mockResolvedValue({ ...(base as object), written: { created: 0, updated: 0, deactivated: 0 }, haltedReason: 'TOO_MANY_DEACTIVATIONS', heldOff: [] } as never);
    await r.daily();
    const data = (notify.mock.calls[0] as unknown as [string, string, { summary: string }])[2];
    expect(data.summary).not.toContain('giá cũ');
    expect(data.summary).toContain('quá nhiều món cần tắt');
    expect(data.summary).not.toContain('vẫn đang bán');
  });

  it('Q-T33: lượt dừng vì feed rỗng hoặc dòng không nhận dạng được cũng báo (trước đây im)', async () => {
    process.env.CHODELI_BRANCH_CODE = 'HCM';
    const { r, notify } = build();
    jest.spyOn(r, 'run').mockResolvedValue({ ...(base as object), heldOff: [], haltedReason: 'EMPTY_FEED' } as never);
    await r.daily();
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('báo lỗi thì không làm hỏng lượt đồng bộ đã ghi', async () => {
    process.env.CHODELI_BRANCH_CODE = 'HCM';
    const { r, notify } = build();
    notify.mockRejectedValue(new Error('boom'));
    jest.spyOn(r, 'run').mockResolvedValue({ ...(base as object), heldOff: [{ sku: 'CDL-a', reason: 'PRICE_JUMP_HELD' }] } as never);
    await expect(r.daily()).resolves.toBeUndefined();
  });
});
