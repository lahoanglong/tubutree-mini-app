import { readFileSync } from 'node:fs';
import { Logger } from '@nestjs/common';
import { join } from 'node:path';
import { NotificationsService } from './notifications.service';
import { TEMPLATE_VARIABLES } from './notification-variables';
import type { PrismaService } from '../../prisma/prisma.service';
import type { ZnsClient } from '../integrations/zns/zns.client';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';

/**
 * Quét hồi quy MỌI mẫu tin trong prisma/seed.ts qua NotificationsService.notify() thật (prisma giả có trạng thái):
 * đủ biến, không còn `{{...}}` hay chữ rác trong tin khách đọc, không gửi trùng khi gọi lại cùng khoá, hàng đợi ZNS nhận đúng một job.
 * Mẫu mới thêm vào seed tự rơi vào các ca dưới đây, không cần viết thêm spec.
 */
type SeedTemplate = { code: string; channel: 'INAPP' | 'ZNS'; bodyTemplate: string };

function seededTemplates(): SeedTemplate[] {
  const src = readFileSync(join(__dirname, '../../../prisma/seed.ts'), 'utf-8');
  const start = src.indexOf('const NOTIFICATION_TEMPLATES = [');
  expect(start).toBeGreaterThanOrEqual(0);
  const open = src.indexOf('[', src.indexOf('=', start));
  const end = src.indexOf('\n];', open);
  return new Function(`return ${src.slice(open, end + 2)};`)() as SeedTemplate[];
}

const PLACEHOLDER = /\{\{(\w+)\}\}/g;
const placeholdersOf = (body: string) => [...body.matchAll(PLACEHOLDER)].map((m) => m[1]!);
const GARBAGE = /\{\{|\}\}|undefined|null|NaN|\[object Object\]/;

type Log = {
  id: string;
  userId: string;
  templateCode: string;
  channel: string;
  status: string;
  payload: { body?: string; data?: Record<string, string>; dedupeKey?: string };
};

/** Prisma giả đủ cho notify(): mẫu lấy từ seed, log lưu thật, truy vấn chống trùng đọc đúng dedupeKey + kênh + trạng thái. */
function harness(templates: SeedTemplate[], opts: { withTemplates?: boolean } = {}) {
  const logs: Log[] = [];
  let seq = 0;
  const byCode = new Map(templates.map((t) => [t.code, t]));
  const matches = (
    l: Log,
    where: {
      userId: string | { in: string[] };
      channel: string;
      payload?: { equals: string };
      status?: { in: string[] };
    },
  ) =>
    (typeof where.userId === 'string'
      ? l.userId === where.userId
      : where.userId.in.includes(l.userId)) &&
    l.channel === where.channel &&
    (!where.payload || l.payload.dedupeKey === where.payload.equals) &&
    (!where.status || where.status.in.includes(l.status));
  const notificationLog = {
    create: jest.fn(async ({ data }: { data: Omit<Log, 'id'> }) => {
      const row = { ...data, id: `log-${++seq}` } as Log;
      logs.push(row);
      return row;
    }),
    findFirst: jest.fn(
      async ({ where }: { where: Parameters<typeof matches>[1] }) =>
        logs.find((l) => matches(l, where)) ?? null,
    ),
    findMany: jest.fn().mockResolvedValue([]),
    count: jest.fn().mockResolvedValue(0),
    update: jest.fn().mockResolvedValue({}),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  };
  const prisma = {
    notificationTemplate: {
      findUnique: jest.fn(async ({ where }: { where: { code: string } }) => {
        const t = opts.withTemplates === false ? undefined : byCode.get(where.code);
        return t
          ? {
              id: `nt-${t.code}`,
              code: t.code,
              channel: t.channel,
              bodyTemplate: t.bodyTemplate,
              zaloTemplateId: t.channel === 'ZNS' ? `zt-${t.code}` : null,
            }
          : null;
      }),
    },
    user: {
      findUnique: jest
        .fn()
        .mockResolvedValue({
          id: 'u1',
          phone: '0900000000',
          phoneVerifiedAt: new Date(),
          isBlocked: false,
          notifyPromo: true,
          notifyPromoAt: new Date(),
          notifyGarden: true,
          notifySocial: true,
        }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    accountDeletionRequest: { findFirst: jest.fn().mockResolvedValue(null) },
    notificationLog,
    $executeRaw: jest.fn().mockResolvedValue(1),
    $transaction: jest.fn(),
  };
  (prisma.$transaction as jest.Mock).mockImplementation(async (fn: (tx: unknown) => unknown) =>
    fn(prisma),
  );
  const add = jest.fn().mockResolvedValue({});
  const analytics = {
    recordBestEffort: jest.fn().mockResolvedValue(undefined),
  } as unknown as AnalyticsEventsService;
  const svc = new NotificationsService(
    prisma as unknown as PrismaService,
    { sendTemplate: jest.fn() } as unknown as ZnsClient,
    analytics,
    { add } as never,
  );
  return { svc, logs, add };
}

const sampleData = (code: string) =>
  Object.fromEntries((TEMPLATE_VARIABLES[code] ?? []).map((k) => [k, `GT_${k}`]));

describe('hồi quy mẫu tin Zalo / thông báo: quét toàn bộ seed', () => {
  const templates = seededTemplates();
  beforeAll(() => Logger.overrideLogger(false));
  afterAll(() => Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']));

  it('seed có mẫu, mã không trùng, kênh chỉ INAPP hoặc ZNS, nội dung là chuỗi NFC không rỗng', () => {
    expect(templates.length).toBeGreaterThan(100);
    expect(new Set(templates.map((t) => t.code)).size).toBe(templates.length);
    for (const t of templates) {
      expect(t.code).toMatch(/^[A-Z][A-Z0-9_]+$/);
      expect(['INAPP', 'ZNS']).toContain(t.channel);
      expect(typeof t.bodyTemplate).toBe('string');
      expect(t.bodyTemplate.trim().length).toBeGreaterThan(0);
      expect(t.bodyTemplate.normalize('NFC')).toBe(t.bodyTemplate);
    }
  });

  describe.each(templates.map((t) => [t.code, t] as const))('%s', (code, t) => {
    it('ngoặc kép {{ }} cân, không khoảng trắng thừa, không sót ngoặc đơn lẻ', () => {
      expect(t.bodyTemplate.replace(PLACEHOLDER, '')).not.toMatch(/[{}]/);
    });

    it('mọi biến trong lời mẫu nằm trong danh sách biến mã điền cho mẫu này', () => {
      expect(Object.prototype.hasOwnProperty.call(TEMPLATE_VARIABLES, code)).toBe(true);
      for (const v of placeholdersOf(t.bodyTemplate)) expect(TEMPLATE_VARIABLES[code]).toContain(v);
    });

    it('notify() điền đủ biến: tin trong app có đủ giá trị, không còn {{}}, không undefined/null/NaN', async () => {
      const { svc, logs } = harness(templates);
      const data = sampleData(code);
      await svc.notify('u1', code, data, { dedupeKey: `reg:${code}` });
      const inapp = logs.find((l) => l.channel === 'INAPP');
      expect(inapp).toBeDefined();
      const body = inapp!.payload.body!;
      expect(body).not.toMatch(GARBAGE);
      for (const v of new Set(placeholdersOf(t.bodyTemplate))) expect(body).toContain(`GT_${v}`);
      expect(inapp!.payload.dedupeKey).toBe(`reg:${code}`);
    });

    it('mã quên điền biến: chỗ đó rỗng, không hiện tên biến, undefined hay {{}} cho khách', async () => {
      const { svc, logs } = harness(templates);
      await svc.notify('u1', code, {}, { dedupeKey: `reg-empty:${code}` });
      const body = logs.find((l) => l.channel === 'INAPP')!.payload.body!;
      expect(body).not.toMatch(GARBAGE);
    });

    it('gọi lại cùng khoá chống trùng: đúng một tin trong app và tối đa một job ZNS', async () => {
      const { svc, logs, add } = harness(templates);
      const data = sampleData(code);
      await svc.notify('u1', code, data, { dedupeKey: `dup:${code}` });
      await svc.notify('u1', code, data, { dedupeKey: `dup:${code}` });
      expect(logs.filter((l) => l.channel === 'INAPP')).toHaveLength(1);
      expect(logs.filter((l) => l.channel === 'ZNS')).toHaveLength(add.mock.calls.length);
      expect(add.mock.calls.length).toBeLessThanOrEqual(1);
    });
  });

  it('mẫu ZNS: notify() xếp đúng một job vào hàng đợi với mã mẫu Zalo, SĐT thô không vào job', async () => {
    const zns = templates.filter((t) => t.channel === 'ZNS');
    expect(zns.length).toBeGreaterThan(0);
    for (const t of zns) {
      const { svc, logs, add } = harness(templates);
      await svc.notify('u1', t.code, sampleData(t.code), { dedupeKey: `q:${t.code}` });
      expect(add).toHaveBeenCalledTimes(1);
      const [name, job, o] = add.mock.calls[0]!;
      expect(name).toBe('zns-send');
      expect(job).toMatchObject({ templateId: `zt-${t.code}` });
      expect(JSON.stringify(job)).not.toContain('0900000000');
      expect(o).toMatchObject({ jobId: expect.stringMatching(/^zns-log-/) });
      expect(logs.filter((l) => l.channel === 'ZNS')).toHaveLength(1);
      expect(logs.find((l) => l.channel === 'ZNS')!.status).toBe('PENDING');
    }
  });

  it('mẫu INAPP: không xếp job ZNS nào', async () => {
    for (const t of templates.filter((x) => x.channel === 'INAPP')) {
      const { svc, add } = harness(templates);
      await svc.notify('u1', t.code, sampleData(t.code), { dedupeKey: `i:${t.code}` });
      expect(add).not.toHaveBeenCalled();
    }
  });

  it('inAppOnly: không mẫu nào xếp job ZNS', async () => {
    for (const t of templates) {
      const { svc, add } = harness(templates);
      await svc.notify('u1', t.code, sampleData(t.code), {
        dedupeKey: `o:${t.code}`,
        inAppOnly: true,
      });
      expect(add).not.toHaveBeenCalled();
    }
  });

  it('thiếu mẫu ở DB: khách nhận câu trung tính, không bao giờ thấy mã mẫu', async () => {
    const { svc, logs } = harness(templates, { withTemplates: false });
    await svc.notify('u1', 'ORDER_CONFIRMED', { order_code: 'T1' }, { dedupeKey: 'missing' });
    const body = logs.find((l) => l.channel === 'INAPP')!.payload.body!;
    expect(body).not.toContain('ORDER_CONFIRMED');
    expect(body).not.toMatch(GARBAGE);
    expect(body.length).toBeGreaterThan(10);
  });

  it('hai khách khác nhau cùng khoá chống trùng vẫn nhận tin riêng (khoá tính theo khách)', async () => {
    const { svc, logs } = harness(templates);
    await svc.notify(
      'u1',
      'ORDER_SHIPPING',
      { order_code: 'T1' },
      { dedupeKey: 'k', inAppOnly: true },
    );
    await svc.notify(
      'u2',
      'ORDER_SHIPPING',
      { order_code: 'T1' },
      { dedupeKey: 'k', inAppOnly: true },
    );
    expect(
      logs
        .filter((l) => l.channel === 'INAPP')
        .map((l) => l.userId)
        .sort(),
    ).toEqual(['u1', 'u2']);
  });
});
