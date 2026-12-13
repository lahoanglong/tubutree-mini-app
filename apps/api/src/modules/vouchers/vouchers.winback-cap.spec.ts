import { Logger } from '@nestjs/common';
import { VouchersService, WINBACK_MAX_PER_RUN_KEY } from './vouchers.service';
import { WinbackPreviewController } from './winback-preview.controller';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { NotificationsService } from '../notifications/notifications.service';

const sqlOf = (call: unknown[]): string => (call[0] as readonly string[]).join('?').replace(/\s+/g, ' ');
const isCount = (call: unknown[]): boolean => sqlOf(call).includes('COUNT(*)');

function setup(opts: { cfg?: Record<string, unknown>; eligible?: number; rows?: string[]; store?: Map<string, unknown>; admins?: string[] } = {}) {
  const store = opts.store ?? new Map<string, unknown>();
  const rows = opts.rows ?? ['u1', 'u2', 'u3'];
  let rowsServed = false;
  const queryRaw = jest.fn(async (...a: unknown[]) => {
    if (isCount(a)) return [{ n: opts.eligible ?? rows.length }];
    if (rowsServed) return [];
    rowsServed = true;
    return rows.map((userId) => ({ userId }));
  });
  const create = jest.fn(async ({ data }: { data: { code: string } }) => {
    store.set(data.code, data);
    return {};
  });
  const prisma = {
    $queryRaw: queryRaw,
    coupon: { findUnique: jest.fn(async ({ where }: { where: { code: string } }) => store.get(where.code) ?? null), create },
    user: { findMany: jest.fn().mockResolvedValue((opts.admins ?? ['a1', 'a2']).map((id) => ({ id }))) },
  } as unknown as PrismaService;
  const all: Record<string, unknown> = { 'vouchers.winback_enabled': true, ...opts.cfg };
  // Như SystemConfigService thật: khoá chưa có dòng và không có giá trị mặc định thì ném lỗi (PROD chưa gieo khoá trần).
  const config = {
    get: async <T>(k: string, fb?: T): Promise<T> => {
      if (k in all) return all[k] as T;
      if (fb === undefined) throw new Error(`SystemConfig "${k}" chưa được cấu hình.`);
      return fb;
    },
  } as unknown as SystemConfigService;
  const notify = jest.fn().mockResolvedValue(true);
  const notifications = { notify, notifySafe: notify } as unknown as NotificationsService;
  const svc = new VouchersService(prisma, config, notifications);
  return { svc, prisma, queryRaw, create, notify, store };
}

describe('Win-back: trần số khách mỗi lượt (voucher.winback_max_per_run)', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('không đặt khoá: như cũ, không truy vấn đếm, cấp cho cả tệp', async () => {
    const t = setup();
    await t.svc.winbackVouchers();
    expect(t.create).toHaveBeenCalledTimes(3);
    expect(t.queryRaw.mock.calls.some((c) => isCount(c))).toBe(false);
    expect(t.notify).toHaveBeenCalledTimes(3);
  });

  it.each([['0', 0], ['âm', -5], ['số lẻ', 2.5], ['chuỗi', '2'], ['null', null]])('khoá sai dạng (%s): coi như không đặt, không chặn', async (_n, v) => {
    const t = setup({ cfg: { [WINBACK_MAX_PER_RUN_KEY]: v }, eligible: 9999 });
    await t.svc.winbackVouchers();
    expect(t.create).toHaveBeenCalledTimes(3);
    expect(t.queryRaw.mock.calls.some((c) => isCount(c))).toBe(false);
  });

  it('dưới trần: cấp đủ', async () => {
    const t = setup({ cfg: { [WINBACK_MAX_PER_RUN_KEY]: 10 }, eligible: 3 });
    await t.svc.winbackVouchers();
    expect(t.create).toHaveBeenCalledTimes(3);
  });

  it('bằng trần: vẫn cấp (chỉ vượt mới chặn)', async () => {
    const t = setup({ cfg: { [WINBACK_MAX_PER_RUN_KEY]: 3 }, eligible: 3 });
    await t.svc.winbackVouchers();
    expect(t.create).toHaveBeenCalledTimes(3);
  });

  it('vượt trần: không cấp mã nào, không quét danh sách khách, ghi log, báo mọi ADMIN một tin trong app', async () => {
    const t = setup({ cfg: { [WINBACK_MAX_PER_RUN_KEY]: 2 }, eligible: 3 });
    await t.svc.winbackVouchers();
    expect(t.create).not.toHaveBeenCalled();
    expect(t.queryRaw.mock.calls.filter((c) => !isCount(c))).toHaveLength(0);
    expect(warn.mock.calls.some((c) => String(c[0]).includes('3 khách đủ điều kiện vượt trần 2'))).toBe(true);
    expect(t.notify).toHaveBeenCalledTimes(2);
    const [userId, template, data, o] = t.notify.mock.calls[0] as [string, string, Record<string, string>, { dedupeKey: string }];
    expect(userId).toBe('a1');
    expect(template).toBe('OPS_HEALTH_ALERT');
    expect(data.title).toBe('Win-back 50k tạm dừng');
    expect(data.summary).toContain('3 khách đủ điều kiện');
    expect(data.summary).toContain('trần 2');
    expect(o.dedupeKey).toMatch(/^winback-cap:\d{4}-\d{2}-\d{2}$/);
    // không mang dữ liệu khách nào vào tin
    expect(JSON.stringify(t.notify.mock.calls)).not.toMatch(/u1|u2|u3/);
  });

  it('khách không nhận tin win-back nào khi bị chặn (chỉ ADMIN nhận tin cảnh báo)', async () => {
    const t = setup({ cfg: { [WINBACK_MAX_PER_RUN_KEY]: 1 }, eligible: 3 });
    await t.svc.winbackVouchers();
    for (const c of t.notify.mock.calls) expect(c[1]).not.toBe('WINBACK_VOUCHER');
  });

  it('không báo được ADMIN (lỗi truy vấn) thì vẫn không cấp và không ném', async () => {
    const t = setup({ cfg: { [WINBACK_MAX_PER_RUN_KEY]: 1 }, eligible: 3 });
    (t.prisma.user.findMany as jest.Mock).mockRejectedValue(new Error('db down'));
    await expect(t.svc.winbackVouchers()).resolves.toBeUndefined();
    expect(t.create).not.toHaveBeenCalled();
  });

  it('cờ vouchers.winback_enabled tắt: không đếm, không báo dù có trần', async () => {
    const t = setup({ cfg: { 'vouchers.winback_enabled': false, [WINBACK_MAX_PER_RUN_KEY]: 1 }, eligible: 99 });
    await t.svc.winbackVouchers();
    expect(t.queryRaw).not.toHaveBeenCalled();
    expect(t.notify).not.toHaveBeenCalled();
  });

  it('chạy lại trong tháng không cấp trùng: lượt hai chỉ còn người chưa có mã', async () => {
    const store = new Map<string, unknown>();
    const first = setup({ cfg: { [WINBACK_MAX_PER_RUN_KEY]: 5 }, eligible: 3, store });
    await first.svc.winbackVouchers();
    expect(first.create).toHaveBeenCalledTimes(3);
    // Lượt hai: cùng tệp khách nhưng đã có đủ mã => số chưa có mã = 0 (≤ trần), danh sách vẫn trả 3 người, grant() thấy mã có sẵn.
    const second = setup({ cfg: { [WINBACK_MAX_PER_RUN_KEY]: 5 }, eligible: 0, store });
    await second.svc.winbackVouchers();
    expect(second.create).not.toHaveBeenCalled();
    expect(store.size).toBe(3);
  });

  it('truy vấn đếm dùng đúng điều kiện của cron và loại người đã có mã tháng này', async () => {
    const t = setup({ cfg: { [WINBACK_MAX_PER_RUN_KEY]: 5 }, eligible: 1, rows: [] });
    await t.svc.winbackVouchers();
    const count = sqlOf(t.queryRaw.mock.calls.find((c) => isCount(c))!);
    expect(count).toContain("u.role::text NOT IN ('STAFF', 'ADMIN')");
    expect(count).toContain('HAVING MAX(o."createdAt") <');
    expect(count).toContain('NOT EXISTS (SELECT 1 FROM coupons c WHERE c.code = UPPER(');
    expect(count).not.toMatch(/phone|email|name/i);
  });

  describe('thẻ admin chỉ đọc "Lần chạy tới"', () => {
    it('trả số đếm, trần, cờ chặn; không có dữ liệu khách', async () => {
      const t = setup({ cfg: { [WINBACK_MAX_PER_RUN_KEY]: 2, 'voucher.winback_days': 45 }, eligible: 7 });
      const ctrl = new WinbackPreviewController(t.svc);
      const r = await ctrl.preview();
      expect(r).toEqual({ enabled: true, cap: 2, eligible: 7, blockedByCap: true, days: 45, amount: 50000 });
      expect(t.create).not.toHaveBeenCalled();
      expect(t.notify).not.toHaveBeenCalled();
    });

    it('không đặt trần: cap null, không bị chặn; cờ tắt: không bị chặn dù vượt trần', async () => {
      expect(await setup({ eligible: 400 }).svc.winbackPreview()).toMatchObject({ cap: null, eligible: 400, blockedByCap: false });
      expect(await setup({ cfg: { 'vouchers.winback_enabled': false, [WINBACK_MAX_PER_RUN_KEY]: 1 }, eligible: 5 }).svc.winbackPreview()).toMatchObject({ enabled: false, blockedByCap: false });
    });
  });
});
