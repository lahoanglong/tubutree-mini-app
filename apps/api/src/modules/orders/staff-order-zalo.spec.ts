import { Logger } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import { readMssEnv } from '../integrations/mss/mss-config';
import { MSS_JSON_RULES, MSS_STAFF_ORDER_ZALO_KEY, MSS_STAFF_ORDER_ZALO_RECIPIENT_KEY } from '../integrations/mss/mss-flag-keys';
import { MssClient, type MssFetch } from '../integrations/mss/mss.client';
import { findUnqueuedStaffOrderNotices, parseStaffZaloRecipient, readStaffOrderFacts, readStaffZaloSettings,staffOrderZaloText, type StaffOrderFacts, type StaffOrderZaloCandidate } from './staff-order-zalo';
import { StaffOrderZaloCron } from './staff-order-zalo.cron';

/** Phần không cần DB: chữ tin, thử lại, chống trùng, cờ. Câu SQL chọn đơn và nhãn đơn thử nằm ở test/integration-race/staff-order-zalo.race-spec.ts. */
const GROUP = '1234567890123456789';
const NOW = new Date('2026-12-29T07:32:00Z');
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const facts = (over: Partial<StaffOrderFacts> = {}): StaffOrderFacts => ({
  code: 'TB123', total: 213_750, status: 'CONFIRMED', paymentMethod: 'COD', paymentStatus: 'UNPAID', isTest: false, ...over,
});

interface Row {
  id: string;
  orderId: string;
  kind: string;
  eventId: string;
  status: string;
  attempts: number;
  nextAttemptAt: Date;
  createdAt: Date;
}

function setup(opts: { flag?: unknown; recipient?: unknown; configured?: boolean; lateQueryFails?: boolean; lateReadFails?: boolean } = {}) {
  const rows: Row[] = [];
  const orders = new Map<string, StaffOrderFacts>([['o1', facts()]]);
  const candidates: StaffOrderZaloCandidate[] = [{ orderId: 'o1', kind: 'staff.order_new' }];
  const calls: { key: string; body: Record<string, unknown> }[] = [];
  const net = { status: 202 };
  const prisma = {
    systemConfig: {
      findMany: async () => [
        { key: MSS_STAFF_ORDER_ZALO_KEY, value: 'flag' in opts ? opts.flag : true, updatedAt: NOW },
        { key: MSS_STAFF_ORDER_ZALO_RECIPIENT_KEY, value: 'recipient' in opts ? opts.recipient : GROUP, updatedAt: NOW },
        ...(opts.lateQueryFails || opts.lateReadFails ? [{ key: 'mss.staff_order_late_zalo_enabled', value: true, updatedAt: NOW }] : []),
      ],
    },
    $queryRaw: async (sql: { sql: string; values: unknown[] }) => {
      if (opts.lateQueryFails && sql.sql.includes('LATERAL') && !sql.sql.includes('UNION ALL')) throw new Error('late query failed');
      if (sql.sql.includes('UNION ALL')) return candidates.filter((c) => !rows.some((r) => r.orderId === c.orderId && r.kind === c.kind));
      const order = orders.get(String(sql.values.at(-1)));
      return order ? [order] : [];
    },
    staffOrderZaloNotice: {
      createMany: async ({ data }: { data: Omit<Row, 'id' | 'status' | 'attempts'>[] }) => {
        for (const d of data) rows.push({ id: `n${rows.length}`, status: 'PENDING', attempts: 0, ...d });
        return { count: data.length };
      },
      updateMany: async ({ where }: { where: { createdAt: { lt: Date } } }) => {
        const old = rows.filter((r) => r.status === 'PENDING' && r.createdAt < where.createdAt.lt);
        for (const r of old) r.status = 'DEAD';
        return { count: old.length };
      },
      findMany: async ({ where }: { where: { nextAttemptAt: { lte: Date }; kind: { in?: string[]; startsWith?: string } } }) => {
        if (opts.lateReadFails && where.kind.startsWith) throw new Error('late read failed');
        return rows
          .filter((r) => r.status === 'PENDING' && r.nextAttemptAt <= where.nextAttemptAt.lte)
          .filter((r) => where.kind.in?.includes(r.kind) ?? r.kind.startsWith(where.kind.startsWith!))
          .map((r) => ({ ...r }));
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => Object.assign(rows.find((r) => r.id === where.id)!, data),
    },
  };
  const env = () =>
    readMssEnv(
      opts.configured === false
        ? { NODE_ENV: 'test' }
        : {
            NODE_ENV: 'test',
            MSS_BASE_URL: 'https://mss.example.test/',
            MSS_KEY_ID: 'tubu-test',
            MSS_OUTBOUND_SECRET: 'outbound-secret-not-for-prod-0123456789',
            MSS_INBOUND_SECRET: 'inbound-secret-not-for-prod-0123456789',
          },
    );
  const fetchImpl: MssFetch = async (_url, init) => {
    calls.push({ key: (init.headers as Record<string, string>)['Idempotency-Key']!, body: JSON.parse(String(init.body)) as Record<string, unknown> });
    return new Response('{}', { status: net.status });
  };
  const cron = new StaffOrderZaloCron(prisma as unknown as PrismaService, new MssClient(env, fetchImpl));
  return { cron, rows, orders, candidates, calls, net };
}

beforeEach(() => {
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('đơn khách tự huỷ rồi bị quản trị xoá', () => {
  it('hai câu truy vấn không lọc đơn đã xoá: nhóm đã nhận đơn mới vẫn phải nhận tin huỷ', async () => {
    const seen: string[] = [];
    const prisma = { $queryRaw: async (sql: { sql: string }) => (seen.push(sql.sql), []) } as never;
    await findUnqueuedStaffOrderNotices(prisma, new Date(0), new Date());
    await readStaffOrderFacts(prisma, 'o1');
    expect(seen).toHaveLength(2);
    for (const sql of seen) expect(sql).not.toContain('deletedAt');
  });
});

describe('chữ của tin', () => {
  it('đơn mới: mã, tổng tiền, cách trả, đường dẫn', () => {
    expect(staffOrderZaloText('staff.order_new', facts())).toBe(
      'Đơn mới TB123\nTổng tiền: 213.750đ\nCách trả: trả khi nhận hàng (COD)\nMở đơn: https://tubutree.com/admin?tab=orders&q=TB123',
    );
  });

  it('khách tự huỷ đơn đã trả tiền: nhắc kiểm khoản hoàn; đơn thử có nhãn', () => {
    const text = staffOrderZaloText('staff.order_cancelled', facts({ paymentMethod: 'BANK_TRANSFER', paymentStatus: 'REFUNDED', isTest: true }));
    expect(text.split('\n').slice(0, 3)).toEqual([
      '[ĐƠN THỬ] Khách tự huỷ đơn TB123',
      'Tổng tiền: 213.750đ',
      'Cách trả: chuyển khoản, khách đã trả tiền, kiểm lại khoản hoàn',
    ]);
  });
});

describe('người nhận và cờ', () => {
  it('nhóm, một người, hoặc không gửi; luật lưu cấu hình khớp cách đọc', () => {
    expect(parseStaffZaloRecipient(GROUP)).toEqual({ kind: 'group', group_id: GROUP });
    expect(parseStaffZaloRecipient('0901234567')).toEqual({ kind: 'person', phone: '0901234567' });
    const rule = MSS_JSON_RULES[MSS_STAFF_ORDER_ZALO_RECIPIENT_KEY]!;
    for (const bad of ['nhom kho', '+84901234567', ' 0901234567', 901234567, null]) {
      expect(parseStaffZaloRecipient(bad)).toBeNull();
      expect(rule(bad)).not.toBeNull();
    }
    for (const ok of ['', GROUP, '0901234567']) expect(rule(ok)).toBeNull();
    expect(MSS_JSON_RULES[MSS_STAFF_ORDER_ZALO_KEY]!('true')).not.toBeNull();
  });

  it.each([
    ['cờ tắt', { flag: false }],
    ['cờ là chuỗi', { flag: 'true' }],
    ['chưa khai người nhận', { recipient: '' }],
    ['thiếu biến MSS', { configured: false }],
  ])('%s: không ghi dòng, không gọi MSS', async (_name, opts) => {
    const t = setup(opts);
    expect(await t.cron.run(NOW)).toBe('DISABLED');
    expect(t.rows).toEqual([]);
    expect(t.calls).toEqual([]);
  });
});

describe('mốc xếp tin: không báo bù đơn cũ', () => {
  const since = async (flagAt: Date, recipientAt: Date) => {
    const findMany = async () => [
      { key: MSS_STAFF_ORDER_ZALO_KEY, value: true, updatedAt: flagAt },
      { key: MSS_STAFF_ORDER_ZALO_RECIPIENT_KEY, value: GROUP, updatedAt: recipientAt },
    ];
    return (await readStaffZaloSettings({ systemConfig: { findMany } } as unknown as PrismaService, NOW))!.since;
  };

  it('tính từ lúc cả cờ lẫn người nhận đều đã khai', async () => {
    expect(await since(later(-600), later(-30))).toEqual(later(-40));
    expect(await since(later(-30), later(-600))).toEqual(later(-40));
  });

  it('không lùi quá 24 giờ, kể cả khi cờ bật từ lâu mà thiếu biến MSS nhiều ngày', async () => {
    expect(await since(later(-20 * 1440), later(-20 * 1440))).toEqual(later(-1440));
  });
});

describe('gửi, thử lại, chống trùng', () => {
  it('một đơn một tin dù quét nhiều lần', async () => {
    const t = setup();
    for (const m of [0, 1, 60, 600]) await t.cron.run(later(m));
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]!.body.recipient).toEqual({ kind: 'group', group_id: GROUP });
    expect(t.rows).toMatchObject([{ status: 'SENT', attempts: 1 }]);
  });

  it.each([404, 422, 500, 503])('MSS trả %i: gửi lại với đúng khoá và event_id cũ, nhận rồi thì thôi', async (status) => {
    const t = setup();
    t.net.status = status;
    expect(await t.cron.run(NOW)).toMatchObject({ failed: 1, sent: 0 });
    await t.cron.run(NOW);
    expect(t.calls).toHaveLength(1);
    t.net.status = 202;
    await t.cron.run(later(5));
    await t.cron.run(later(60));
    expect(t.calls).toHaveLength(2);
    expect(t.calls[1]!.key).toBe(t.calls[0]!.key);
    expect(t.calls[0]!.key).toMatch(/^stf-[0-9a-f]{40}$/);
    expect(t.calls[1]!.body.event_id).toBe(t.calls[0]!.body.event_id);
  });

  it('hỏng mãi: thử tới 24 giờ rồi thôi', async () => {
    const t = setup();
    t.net.status = 404;
    for (let m = 0; m <= 23 * 60; m += 10) await t.cron.run(later(m));
    expect(t.rows[0]!.status).toBe('PENDING');
    const before = t.calls.length;
    expect(before).toBeGreaterThan(6);
    expect(before).toBeLessThan(25);
    await t.cron.run(later(25 * 60));
    await t.cron.run(later(30 * 60));
    expect(t.calls).toHaveLength(before);
    expect(t.rows[0]!.status).toBe('DEAD');
  });

  it('MSS không trả lời được thì dừng lượt, tin còn lại chờ lượt sau', async () => {
    const t = setup();
    t.orders.set('o2', facts({ code: 'TB124' }));
    t.candidates.push({ orderId: 'o2', kind: 'staff.order_new' });
    t.net.status = 503;
    await t.cron.run(NOW);
    expect(t.calls).toHaveLength(1);
    t.net.status = 202;
    await t.cron.run(later(5));
    expect(t.rows.map((r) => r.status)).toEqual(['SENT', 'SENT']);
  });

  it('lỗi tìm đơn trễ không làm dừng tin đơn mới', async () => {
    const t = setup({ lateQueryFails: true });
    expect(await t.cron.run(NOW)).toMatchObject({ queued: 1, sent: 1, failed: 0 });
    expect(t.calls.map((c) => c.body.type)).toEqual(['staff.order_new']);
  });

  it('lỗi đọc tin trễ đang chờ gửi không làm dừng tin đơn mới', async () => {
    const t = setup({ lateReadFails: true });
    expect(await t.cron.run(NOW)).toMatchObject({ sent: 1, failed: 0 });
    expect(t.calls.map((c) => c.body.type)).toEqual(['staff.order_new']);
  });

  it('đơn đã huỷ trước khi tin đơn mới đi được: bỏ tin đơn mới, vẫn gửi tin huỷ', async () => {
    const t = setup();
    t.net.status = 503;
    await t.cron.run(NOW);
    t.orders.set('o1', facts({ status: 'CANCELLED' }));
    t.candidates.push({ orderId: 'o1', kind: 'staff.order_cancelled' });
    t.net.status = 202;
    await t.cron.run(later(10));
    expect(t.rows.map((r) => [r.kind, r.status])).toEqual([['staff.order_new', 'SKIPPED'], ['staff.order_cancelled', 'SENT']]);
    expect(t.calls.at(-1)!.body.type).toBe('staff.order_cancelled');
  });
});
