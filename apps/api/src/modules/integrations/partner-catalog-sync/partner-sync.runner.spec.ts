import { BadRequestException, ConflictException } from '@nestjs/common';
import type { JwtPayload } from '@tubutree/shared-types';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { SystemConfigService } from '../../system-config/system-config.service';
import { PartnerSyncAdminController } from './partner-sync.admin.controller';
import { PartnerSyncRunner } from './partner-sync.runner';
import { planPartnerSync, type PartnerFeed } from './partner-sync.plan';
import { PartnerSyncError, toReport, type PartnerSyncReport } from './partner-sync.service';

const report = (over: Partial<PartnerSyncReport> = {}): PartnerSyncReport => ({
  source: 'chodeli',
  mode: 'apply',
  feed: { items: 10, complete: true },
  planned: { create: 0, price: 0, stockUp: 0, stockOut: 0, hide: 0, unhide: 0, adopt: 0, reject: 0, keptOff: 0, newOutOfStock: 0, hideBlocked: 0, createBlocked: 0, priceBlocked: 0 },
  written: { create: 0, price: 0, stock: 0, hide: 0, unhide: 0, adopt: 0, conflict: 0 },
  halted: [],
  samples: { create: [], price: [], hide: [], reject: [] },
  ...over,
});

function runnerWith(flag: unknown, run: jest.Mock) {
  const config = { get: jest.fn(async (k: string, fb: unknown) => (k === 'catalog.partner_sync.enabled' ? flag : fb)) } as unknown as SystemConfigService;
  const runner = new PartnerSyncRunner({} as PrismaService, config);
  jest.spyOn(runner, 'service').mockReturnValue({ run } as never);
  const alert = jest.spyOn(runner as unknown as { alert: (s: string, d: string) => Promise<void> }, 'alert').mockResolvedValue(undefined);
  return { runner, alert };
}

describe('PartnerSyncRunner.daily (lượt tự chạy)', () => {
  it('cờ tắt hoặc không phải đúng true: không chạy', async () => {
    for (const flag of [false, 'true', 1, null]) {
      const run = jest.fn();
      const { runner } = runnerWith(flag, run);
      await runner.daily('chodeli');
      expect(run).not.toHaveBeenCalled();
    }
  });

  it('lượt khác đang chạy / lịch DAILY bật: bỏ lượt, không báo lỗi', async () => {
    for (const code of ['already_running', 'other_sync_on'] as const) {
      const run = jest.fn().mockRejectedValue(new PartnerSyncError(code, code));
      const { runner, alert } = runnerWith(true, run);
      await expect(runner.daily('chodeli')).resolves.toBeUndefined();
      expect(alert).not.toHaveBeenCalled();
    }
  });

  it('nguồn lỗi: báo admin rồi ném để bảng cron ghi lỗi', async () => {
    const run = jest.fn().mockRejectedValue(new Error('ERP 503'));
    const { runner, alert } = runnerWith(true, run);
    await expect(runner.daily('lveb')).rejects.toThrow('ERP 503');
    expect(alert).toHaveBeenCalledWith('lveb', expect.stringContaining('ERP 503'));
  });

  it('dừng vì quá ngưỡng ẩn hoặc nguồn chưa trọn: báo admin số món và lý do', async () => {
    const run = jest.fn().mockResolvedValue(report({ halted: ['TOO_MANY_HIDES', 'FEED_INCOMPLETE'], planned: { ...report().planned, hideBlocked: 412 } }));
    const { runner, alert } = runnerWith(true, run);
    await runner.daily('chodeli');
    expect(run).toHaveBeenCalledWith('chodeli', { apply: true }, 'cron');
    expect(alert).toHaveBeenCalledWith('chodeli', expect.stringContaining('412 món vắng ở nguồn'));
    expect(alert).toHaveBeenCalledWith('chodeli', expect.stringContaining('đọc chưa trọn'));
  });

  it('nguồn chưa trọn: tin báo nêu đúng trang lỗi và lý do', async () => {
    const errors = [
      { url: 'https://lavieestbelle.vn/collections/bo-hoa', reason: 'HTTP 503' },
      { url: 'https://lavieestbelle.vn/collections/nen', reason: 'đọc được 2/57 món' },
    ];
    const run = jest.fn().mockResolvedValue(report({ source: 'lveb', priceOnly: true, feed: { items: 10, complete: false, errors, errorCount: 7 }, halted: ['FEED_INCOMPLETE'] }));
    const { runner, alert } = runnerWith(true, run);
    await runner.daily('lveb');
    expect(alert).toHaveBeenCalledWith('lveb', 'nguồn đọc chưa trọn (/collections/bo-hoa: HTTP 503, và 6 trang khác) nên có món chưa được khớp giá');
  });

  it('ảnh ERP không gửi: chỉ báo khi có món mới, và để sau cảnh báo khác; số cũ không báo lại mỗi tối', async () => {
    const planned = { ...report().planned, photoBlocked: 81 };
    const quiet = runnerWith(true, jest.fn().mockResolvedValue(report({ priceOnly: true, planned: { ...planned, photoNew: 0 } })));
    await quiet.runner.daily('chodeli');
    expect(quiet.alert).not.toHaveBeenCalled();
    const { runner, alert } = runnerWith(true, jest.fn().mockResolvedValue(report({ priceOnly: true, planned: { ...planned, photoNew: 3, reject: 2 } })));
    await runner.daily('chodeli');
    expect(alert).toHaveBeenCalledWith('chodeli', expect.stringMatching(/^2 dòng giữ nguyên.*; thêm 3 món ERP không gửi ảnh/));
  });

  it('LVEB dừng vì đổi giá hàng loạt: báo số món', async () => {
    const run = jest.fn().mockResolvedValue(report({ source: 'lveb', halted: ['TOO_MANY_PRICES'], planned: { ...report().planned, priceBlocked: 37 } }));
    const { runner, alert } = runnerWith(true, run);
    await runner.daily('lveb');
    expect(alert).toHaveBeenCalledWith('lveb', expect.stringContaining('37 món đổi giá cùng lúc'));
  });

  it('dòng bị giữ giá (lệch quá 5 lần, đổi đơn vị): báo kèm mã món', async () => {
    const reject = [
      { ref: 'CDL-AAAA1111', reason: 'PRICE_JUMP' },
      { ref: 'CDL-BBBB2222', reason: 'UNIT_CHANGED' },
    ];
    const run = jest.fn().mockResolvedValue(report({ planned: { ...report().planned, reject: 2 }, samples: { ...report().samples, reject } }));
    const { runner, alert } = runnerWith(true, run);
    await runner.daily('chodeli');
    expect(alert).toHaveBeenCalledWith('chodeli', expect.stringContaining('CDL-AAAA1111, CDL-BBBB2222'));
  });

  it('nguồn hụt so với lượt trước: báo admin một tin có đủ hai số', async () => {
    const run = jest.fn().mockResolvedValue(report({ priceOnly: true, feed: { items: 3, complete: false, priced: 3, short: { now: 3, before: 140 } }, halted: ['SOURCE_SHORT', 'FEED_INCOMPLETE'] }));
    const { runner, alert } = runnerWith(true, run);
    await runner.daily('chodeli');
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledWith('chodeli', 'nguồn chỉ còn 3 món có giá, lượt trước 140, nên chưa ghi giá món nào');
  });

  it('lượt ghi đầu chưa có lượt trước để so: báo số món không có giá để người đối chiếu', async () => {
    const first = report({ priceOnly: true, feed: { items: 3, complete: true, priced: 3, short: null, baseline: null }, planned: { ...report().planned, missing: 457 } });
    const { runner, alert } = runnerWith(true, jest.fn().mockResolvedValue(first));
    await runner.daily('chodeli');
    expect(alert).toHaveBeenCalledWith('chodeli', 'lượt đầu, chưa có lượt trước để so: 457 món không có giá ở nguồn');
  });

  it('chạy lại trong ngày: tin báo dùng cùng khoá chống trùng của nguồn và ngày', async () => {
    const notify = jest.fn().mockResolvedValue(undefined);
    const config = { get: jest.fn(async () => true) } as unknown as SystemConfigService;
    const prisma = { user: { findMany: jest.fn().mockResolvedValue([{ id: 'a1' }]) } } as unknown as PrismaService;
    const runner = new PartnerSyncRunner(prisma, config, { notify } as never);
    const short = report({ priceOnly: true, feed: { items: 3, complete: true, priced: 3, short: { now: 3, before: 140 } }, halted: ['SOURCE_SHORT'] });
    jest.spyOn(runner, 'service').mockReturnValue({ run: jest.fn().mockResolvedValue(short) } as never);
    await runner.daily('chodeli');
    await runner.daily('chodeli');
    const keys = notify.mock.calls.map((c) => (c as [string, string, unknown, { dedupeKey: string }])[3].dedupeKey);
    expect(keys[0]).toMatch(/^partner-sync:chodeli:\d{4}-\d{2}-\d{2}$/);
    expect(new Set(keys).size).toBe(1);
  });

  it('lượt êm: không báo', async () => {
    const { runner, alert } = runnerWith(true, jest.fn().mockResolvedValue(report()));
    await runner.daily('chodeli');
    expect(alert).not.toHaveBeenCalled();
  });
});

describe('toReport: trang nguồn lỗi', () => {
  const build = (errors?: PartnerFeed['errors']) => {
    const feed: PartnerFeed = { items: [], complete: false, rejected: [], unreadable: [], errors };
    return toReport('lveb', 'dry-run', feed, planPartnerSync(feed, [], { source: 'lveb', priceOnly: true, stockLevel: 50, takenSkus: new Set() })).feed;
  };

  it('lưu 10 trang đầu, cắt lý do dài, giữ tổng số', () => {
    const f = build(Array.from({ length: 12 }, (_, i) => ({ url: `https://lavieestbelle.vn/collections/c${i}`, reason: 'x'.repeat(300) })));
    expect(f.errors).toHaveLength(10);
    expect(f.errors![0]).toEqual({ url: 'https://lavieestbelle.vn/collections/c0', reason: 'x'.repeat(120) });
    expect(f.errorCount).toBe(12);
  });

  it('không có trang lỗi: báo cáo không thêm trường', () => {
    for (const f of [build(), build([])]) expect(Object.keys(f)).not.toEqual(expect.arrayContaining(['errors']));
  });
});

describe('thiếu biến môi trường của nguồn Chợ Deli', () => {
  const KEYS = ['CHODELI_BASE_URL', 'CHODELI_BRANCH_CODE'] as const;
  const saved = KEYS.map((k) => process.env[k]);
  const setEnv = (values: readonly (string | undefined)[]) =>
    KEYS.forEach((k, i) => {
      const value = values[i];
      if (value === undefined) delete process.env[k];
      else process.env[k] = value;
    });
  afterEach(() => setEnv(saved));

  const make = () => {
    const create = jest.fn();
    const runs = { create, findFirst: jest.fn().mockResolvedValue(null), findUnique: jest.fn() };
    const config = { get: jest.fn(async (_k: string, fb: unknown) => fb) } as unknown as SystemConfigService;
    return { create, runner: new PartnerSyncRunner({ partnerCatalogSyncRun: runs } as unknown as PrismaService, config) };
  };

  it.each([
    { env: [undefined, undefined], missing: ['CHODELI_BASE_URL', 'CHODELI_BRANCH_CODE'] },
    { env: [undefined, 'HCM'], missing: ['CHODELI_BASE_URL'] },
    { env: ['https://erp.example.vn', ' '], missing: ['CHODELI_BRANCH_CODE'] },
  ])('thiếu $missing: màn quản trị và nút đồng bộ nêu đúng tên, không mở lượt', async ({ env, missing }) => {
    setEnv(env);
    const { runner, create } = make();
    const o = await runner.overview();
    expect(o.sources.map((s) => [s.source, s.missingEnv])).toEqual([
      ['chodeli', missing],
      ['lveb', []],
    ]);
    await expect(runner.start('chodeli', { apply: false }, 'admin-1')).rejects.toMatchObject({ code: 'source_not_configured', message: expect.stringContaining(missing.join(', ')) });
    expect(create).not.toHaveBeenCalled();
  });

  it('đủ biến: không báo thiếu; mặc định là chỉ khớp giá', async () => {
    setEnv(['https://erp.example.vn', 'HCM']);
    const o = await make().runner.overview();
    expect(o.sources.map((s) => s.missingEnv)).toEqual([[], []]);
    expect(o.priceOnly).toBe(true);
  });
});

describe('PartnerSyncAdminController', () => {
  const user = { sub: 'admin-1' } as JwtPayload;
  const make = (start: jest.Mock) => new PartnerSyncAdminController({ start } as unknown as PartnerSyncRunner);

  it('GET: chỉ chuyển runId đúng khuôn cuid', async () => {
    const overview = jest.fn().mockResolvedValue({ enabled: false, sources: [], run: null });
    const c = new PartnerSyncAdminController({ overview } as unknown as PartnerSyncRunner);
    await c.overview('cmrun0000000000000000001');
    expect(overview).toHaveBeenLastCalledWith('cmrun0000000000000000001');
    await c.overview("x' OR 1=1");
    expect(overview).toHaveBeenLastCalledWith(undefined);
  });

  it('nguồn lạ: 400, không mở lượt', async () => {
    const start = jest.fn();
    await expect(make(start).run('shopee', {}, user)).rejects.toBeInstanceOf(BadRequestException);
    expect(start).not.toHaveBeenCalled();
  });

  it('mặc định xem thử; mã lượt xem thử chỉ đi kèm khi ghi', async () => {
    const start = jest.fn().mockResolvedValue({ runId: 'r1' });
    const c = make(start);
    await c.run('lveb', { confirmRunId: 'cmrun0000000000000000001' }, user);
    expect(start).toHaveBeenLastCalledWith('lveb', { apply: false, confirmRunId: undefined }, 'admin-1');
    await c.run('chodeli', { apply: true, confirmRunId: 'cmrun0000000000000000001' }, user);
    expect(start).toHaveBeenLastCalledWith('chodeli', { apply: true, confirmRunId: 'cmrun0000000000000000001' }, 'admin-1');
    await c.run('chodeli', { apply: true, confirmRunId: 'cmrun0000000000000000001', clearPhotos: true }, user);
    expect(start).toHaveBeenLastCalledWith('chodeli', { apply: true, confirmRunId: 'cmrun0000000000000000001', clearPhotos: true }, 'admin-1');
    await expect(c.run('chodeli', { apply: true }, user)).resolves.toEqual({ runId: 'r1' });
    expect(start).toHaveBeenLastCalledWith('chodeli', { apply: true, confirmRunId: undefined }, 'admin-1');
  });

  it('đang có lượt: 409; cờ tắt hoặc lượt xem thử không hợp lệ: 400', async () => {
    await expect(make(jest.fn().mockRejectedValue(new PartnerSyncError('already_running', 'x'))).run('chodeli', {}, user)).rejects.toBeInstanceOf(ConflictException);
    await expect(make(jest.fn().mockRejectedValue(new PartnerSyncError('sync_disabled', 'x'))).run('chodeli', { apply: true }, user)).rejects.toBeInstanceOf(BadRequestException);
    await expect(make(jest.fn().mockRejectedValue(new PartnerSyncError('confirm_invalid', 'x'))).run('chodeli', { apply: true }, user)).rejects.toBeInstanceOf(BadRequestException);
  });
});
