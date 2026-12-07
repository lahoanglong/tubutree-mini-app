import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { SystemConfigService } from './system-config.service';
import { CONFIG_CROSS_INVALIDATE_KEY } from './config-invalidation-bus';
import type { PrismaService } from '../../prisma/prisma.service';

/**
 * P-T-TG-SYSCONFIG-2: bù khoảng trống của system-config.service.spec: hạn đệm 60 giây, getByCategory, đổi kiểu mảng/object, update() (dòng mới không lịch sử,
 * next ném lỗi, không đổi thì giữ đệm), báo tiến trình khác. Sổ giả trong bộ nhớ, không Postgres.
 */
type Row = { key: string; value: unknown; category: string };
function build(initial: Row[] = []) {
  const rows = new Map(initial.map((r) => [r.key, { ...r }]));
  const calls = { findUnique: 0, upsert: 0, history: [] as { key: string; oldValue: unknown; newValue: unknown }[] };
  const findUnique = jest.fn(async ({ where }: { where: { key: string } }) => {
    calls.findUnique += 1;
    return rows.get(where.key) ?? null;
  });
  const systemConfig = {
    findUnique,
    findMany: jest.fn(async ({ where }: { where: { category: string } }) => [...rows.values()].filter((r) => r.category === where.category)),
    createMany: jest.fn(async ({ data }: { data: Row[] }) => {
      let count = 0;
      for (const d of data) {
        if (rows.has(d.key)) continue;
        rows.set(d.key, { key: d.key, value: d.value, category: d.category });
        count++;
      }
      return { count };
    }),
    upsert: jest.fn(async ({ where, update, create }: { where: { key: string }; update: { value: unknown }; create: Row }) => {
      calls.upsert += 1;
      const cur = rows.get(where.key);
      rows.set(where.key, cur ? { ...cur, value: update.value } : { key: create.key, value: create.value, category: create.category });
      return {};
    }),
  };
  const tx = {
    systemConfig,
    systemConfigHistory: { create: jest.fn(async ({ data }: { data: { key: string; oldValue: unknown; newValue: unknown } }) => (calls.history.push(data), {})) },
    $queryRaw: jest.fn(async (_s: TemplateStringsArray, key: string) => {
      const r = rows.get(key);
      return r ? [{ value: r.value }] : [];
    }),
  };
  const prisma = { systemConfig, $transaction: jest.fn(async (cb: (t: unknown) => unknown) => cb(tx)) } as unknown as PrismaService;
  return { prisma, rows, calls, systemConfig, tx };
}
const row = (key: string, value: unknown): Row => ({ key, value, category: key.split('.')[0]! });

describe('SystemConfigService.get: hạn đệm 60 giây', () => {
  afterEach(() => jest.useRealTimers());

  it('còn đệm khi chưa đủ 60 giây, đọc lại DB khi đủ đúng 60 giây', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-01T00:00:00Z'));
    const { prisma, calls } = build([row('shop.name', 'A')]);
    const svc = new SystemConfigService(prisma);
    await svc.get('shop.name');
    jest.setSystemTime(new Date('2026-12-01T00:00:59.999Z'));
    await svc.get('shop.name');
    expect(calls.findUnique).toBe(1);
    jest.setSystemTime(new Date('2026-12-01T00:01:00.000Z'));
    await svc.get('shop.name');
    expect(calls.findUnique).toBe(2);
  });

  it('hết hạn thì thấy giá trị mới ghi thẳng vào DB (không qua set)', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-01T00:00:00Z'));
    const { prisma, rows } = build([row('shop.name', 'A')]);
    const svc = new SystemConfigService(prisma);
    expect(await svc.get('shop.name')).toBe('A');
    rows.set('shop.name', row('shop.name', 'B'));
    expect(await svc.get('shop.name')).toBe('A');
    jest.setSystemTime(new Date('2026-12-01T00:01:00.001Z'));
    expect(await svc.get('shop.name')).toBe('B');
  });
});

describe('SystemConfigService.getByCategory', () => {
  it('trả { khoá: giá trị } của đúng nhóm; nhóm không có dòng nào → {}', async () => {
    const { prisma, systemConfig } = build([row('chat.enabled', true), row('chat.hours', { start: 8, end: 17 }), row('shop.name', 'A')]);
    const svc = new SystemConfigService(prisma);
    expect(await svc.getByCategory('chat')).toEqual({ 'chat.enabled': true, 'chat.hours': { start: 8, end: 17 } });
    expect(systemConfig.findMany).toHaveBeenCalledWith({ where: { category: 'chat' } });
    expect(await svc.getByCategory('none')).toEqual({});
  });
});

describe('SystemConfigService.set: đổi kiểu', () => {
  const tryWrite = async (stored: unknown, next: unknown) => {
    const { prisma, calls, rows } = build([row('shop.thing', stored)]);
    const svc = new SystemConfigService(prisma);
    await svc.set('shop.thing', next as never, 'po');
    return { calls, rows };
  };

  it.each([
    ['mảng → object', [1], { a: 1 }, 'array', 'object'],
    ['object → mảng', { a: 1 }, [1], 'object', 'array'],
    ['boolean → chuỗi', true, 'yes', 'boolean', 'string'],
    ['chuỗi → số', 'x', 5, 'string', 'number'],
  ])('%s: 400 nêu cả hai kiểu, không ghi gì', async (_n, stored, next, oldType, newType) => {
    const { prisma, calls } = build([row('shop.thing', stored)]);
    const svc = new SystemConfigService(prisma);
    await expect(svc.set('shop.thing', next as never, 'po')).rejects.toThrow(new RegExp(`"${newType}".*"${oldType}"`));
    expect(calls.upsert).toBe(0);
    expect(calls.history).toHaveLength(0);
  });

  it.each([
    ['mảng → mảng', [1], [2, 3]],
    ['object → object', { a: 1 }, { b: 2 }],
    ['boolean → boolean', true, false],
    ['số → số', 3, 4],
  ])('%s: ghi được, một dòng lịch sử có oldValue và newValue', async (_n, stored, next) => {
    const { calls, rows } = await tryWrite(stored, next);
    expect(calls.history).toEqual([{ key: 'shop.thing', oldValue: stored, newValue: next, changedBy: 'po' }]);
    expect(rows.get('shop.thing')!.value).toEqual(next);
  });

  it('khoá chưa có: tạo dòng không ghi lịch sử; lần ghi thứ hai mới có lịch sử với oldValue là bản lần đầu', async () => {
    const { prisma, calls } = build();
    const svc = new SystemConfigService(prisma);
    await svc.set('misc2', 1, 'po');
    expect(calls.history).toHaveLength(0);
    await svc.set('misc2', 2, 'po');
    expect(calls.history).toEqual([{ key: 'misc2', oldValue: 1, newValue: 2, changedBy: 'po' }]);
  });

  it('ghi khoá này không làm mất đệm của khoá khác', async () => {
    const { prisma, calls } = build([row('shop.a', 1), row('shop.b', 1)]);
    const svc = new SystemConfigService(prisma);
    await svc.get('shop.a');
    await svc.get('shop.b');
    await svc.set('shop.a', 2, 'po');
    const before = calls.findUnique;
    expect(await svc.get('shop.b')).toBe(1);
    expect(calls.findUnique).toBe(before);
    expect(await svc.get('shop.a')).toBe(2);
    expect(calls.findUnique).toBe(before + 1);
  });
});

describe('SystemConfigService.update', () => {
  it('khoá chưa có: next nhận fallback, dòng được tạo với giá trị mới, không có dòng lịch sử', async () => {
    const { prisma, calls, rows } = build();
    const svc = new SystemConfigService(prisma);
    const seen: unknown[] = [];
    const out = await svc.update('shop.list', [] as string[], (cur) => (seen.push(cur), ['a']), 'po');
    expect(seen).toEqual([[]]);
    expect(out).toEqual(['a']);
    expect(rows.get('shop.list')!.value).toEqual(['a']);
    expect(calls.history).toHaveLength(0);
    expect(rows.get('shop.list')!.category).toBe('shop');
  });

  it('khoá đã có: next nhận bản đang lưu, ghi bản mới kèm đúng một dòng lịch sử', async () => {
    const { prisma, calls, rows } = build([row('shop.list', ['a'])]);
    const svc = new SystemConfigService(prisma);
    await svc.update('shop.list', [] as string[], (cur) => [...(cur as string[]), 'b'], 'po');
    expect(rows.get('shop.list')!.value).toEqual(['a', 'b']);
    expect(calls.history).toEqual([{ key: 'shop.list', oldValue: ['a'], newValue: ['a', 'b'], changedBy: 'po' }]);
  });

  it('next ném lỗi: ném lại nguyên lỗi, không upsert, không lịch sử, đệm của khoá vẫn còn', async () => {
    const { prisma, calls } = build([row('shop.list', ['a'])]);
    const svc = new SystemConfigService(prisma);
    await svc.get('shop.list');
    await expect(svc.update('shop.list', [] as string[], () => { throw new Error('hết quyền'); }, 'po')).rejects.toThrow('hết quyền');
    expect(calls.upsert).toBe(0);
    expect(calls.history).toHaveLength(0);
    const before = calls.findUnique;
    await svc.get('shop.list');
    expect(calls.findUnique).toBe(before);
  });

  it('bản mới bằng bản đang lưu: giữ đệm (không xoá), không báo tiến trình khác; bản mới khác: xoá đệm', async () => {
    const publish = jest.fn().mockResolvedValue(undefined);
    const bus = { listen: jest.fn(), publish } as never;
    const { prisma, calls } = build([row('shop.list', ['a']), row(CONFIG_CROSS_INVALIDATE_KEY, true)]);
    const svc = new SystemConfigService(prisma, undefined, bus);
    await svc.get('shop.list');
    await svc.update('shop.list', [] as string[], (cur) => cur as string[], 'po');
    await new Promise((r) => setImmediate(r));
    expect(publish).not.toHaveBeenCalled();
    const before = calls.findUnique;
    await svc.get('shop.list');
    expect(calls.findUnique).toBe(before);

    await svc.update('shop.list', [] as string[], () => ['b'], 'po');
    await new Promise((r) => setImmediate(r));
    expect(publish).toHaveBeenCalledWith('shop.list');
    expect(await svc.get('shop.list')).toEqual(['b']);
  });

  it('đổi kiểu so với bản đang lưu: 400, không ghi; trả null cho khoá thường: 400', async () => {
    const { prisma, calls } = build([row('shop.list', ['a'])]);
    const svc = new SystemConfigService(prisma);
    await expect(svc.update('shop.list', [] as never, () => ({ a: 1 }) as never, 'po')).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.update('shop.list', [] as never, () => null as never, 'po')).rejects.toThrow('không được null/undefined');
    expect(calls.upsert).toBe(0);
    expect(calls.history).toHaveLength(0);
  });
});

describe('báo tiến trình khác khi ghi (cờ config.cross_process_invalidate_enabled)', () => {
  const tick = () => new Promise((r) => setImmediate(r));

  it('cờ bật: publish đúng khoá vừa ghi; cờ tắt hoặc thiếu dòng cờ: không publish', async () => {
    for (const [flagRows, expected] of [[[row(CONFIG_CROSS_INVALIDATE_KEY, true)], 1], [[row(CONFIG_CROSS_INVALIDATE_KEY, false)], 0], [[], 0]] as const) {
      const publish = jest.fn().mockResolvedValue(undefined);
      const { prisma } = build([row('shop.a', 1), ...flagRows]);
      await new SystemConfigService(prisma, undefined, { listen: jest.fn(), publish } as never).set('shop.a', 2, 'po');
      await tick();
      expect(publish).toHaveBeenCalledTimes(expected);
      if (expected) expect(publish).toHaveBeenCalledWith('shop.a');
    }
  });

  it('cờ là chuỗi "true" (không phải boolean true): không publish', async () => {
    const publish = jest.fn().mockResolvedValue(undefined);
    const { prisma } = build([row('shop.a', 1), row(CONFIG_CROSS_INVALIDATE_KEY, 'true')]);
    await new SystemConfigService(prisma, undefined, { listen: jest.fn(), publish } as never).set('shop.a', 2, 'po');
    await tick();
    expect(publish).not.toHaveBeenCalled();
  });

  it('publish ném lỗi: lần ghi vẫn thành công và không ném', async () => {
    const publish = jest.fn().mockRejectedValue(new Error('redis down'));
    const { prisma, rows } = build([row('shop.a', 1), row(CONFIG_CROSS_INVALIDATE_KEY, true)]);
    await expect(new SystemConfigService(prisma, undefined, { listen: jest.fn(), publish } as never).set('shop.a', 2, 'po')).resolves.toBeUndefined();
    await tick();
    expect(rows.get('shop.a')!.value).toBe(2);
  });
});
