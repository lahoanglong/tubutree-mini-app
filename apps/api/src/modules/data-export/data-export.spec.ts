import 'reflect-metadata';
import { RequestMethod, type INestApplication } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { THROTTLER_LIMIT, THROTTLER_TTL } from '@nestjs/throttler/dist/throttler.constants';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { PrismaService } from '../../prisma/prisma.service';
import { SessionStateService } from '../auth/session-state.service';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import type { SystemConfigService } from '../system-config/system-config.service';
import { DataExportController } from './data-export.controller';
import { DATA_EXPORT_ENABLED_KEY, DATA_EXPORT_LIST_CAP, DATA_EXPORT_WINDOW_MS, DataExportService } from './data-export.service';

const NOW = new Date('2026-12-05T03:00:00Z');
const at = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

type Row = { userId: string; createdAt: Date; [k: string]: unknown };
const usersDb = [
  { id: 'a', fullName: 'Khách A', phone: '0900000001', email: 'a@x.vn', guestTokenHash: 'SECRET-A', zaloAccessToken: 'TOKEN-A' },
  { id: 'b', fullName: 'Khách B', phone: '0900000002', email: 'b@x.vn', guestTokenHash: 'SECRET-B', zaloAccessToken: 'TOKEN-B' },
];

function fake(opts: { events?: Row[]; rows?: Record<string, Row[]>; failOn?: string; liveClock?: boolean } = {}) {
  const events: Row[] = [...(opts.events ?? [])];
  const tables: Record<string, Row[]> = {
    address: [{ userId: 'a', createdAt: at(1), street: 'A-street' }, { userId: 'b', createdAt: at(1), street: 'B-street' }],
    order: [
      { userId: 'a', createdAt: at(3), code: 'A-1', items: [{ productName: 'cây A' }] },
      { userId: 'b', createdAt: at(2), code: 'B-1', items: [{ productName: 'cây B' }] },
    ],
    review: [{ userId: 'a', createdAt: at(4), comment: 'của A' }, { userId: 'b', createdAt: at(4), comment: 'của B' }],
    pointsTransaction: [{ userId: 'a', createdAt: at(5), delta: 10, reason: 'CHECKIN:DAY_1' }, { userId: 'b', createdAt: at(5), delta: 99, reason: 'CHECKIN:DAY_1' }],
    walletTransaction: [{ userId: 'a', createdAt: at(6), delta: 1000 }, { userId: 'b', createdAt: at(6), delta: 9999 }],
    articleComment: [{ userId: 'a', createdAt: at(7), body: 'bình luận của A' }, { userId: 'b', createdAt: at(7), body: 'bình luận của B' }],
    ...opts.rows,
  };
  const selects: Record<string, unknown[]> = {};
  const list = (name: string) =>
    jest.fn(async ({ where, take, select }: { where: { userId: string }; take?: number; select: Record<string, unknown> }) => {
      if (opts.failOn === name) throw new Error(`${name} down`);
      (selects[name] ??= []).push(select);
      return (tables[name] ?? []).filter((r) => r.userId === where.userId).sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime()).slice(0, take);
    });
  const tx = {
    $executeRaw: jest.fn(async () => 1),
    userAdminEvent: {
      findFirst: jest.fn(async ({ where }: { where: { userId: string; kind: string; createdAt: { gte: Date } } }) =>
        events.filter((e) => e.userId === where.userId && e.kind === where.kind && e.createdAt >= where.createdAt.gte).sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())[0] ?? null),
      create: jest.fn(async ({ data }: { data: Row }) => { events.push({ ...data, createdAt: opts.liveClock ? new Date() : NOW }); return data; }),
    },
    user: {
      findUnique: jest.fn(async ({ where, select }: { where: { id: string }; select: Record<string, unknown> }) => {
        (selects.user ??= []).push(select);
        const u = usersDb.find((x) => x.id === where.id);
        return u ? Object.fromEntries(Object.keys(select).filter((k) => k in u).map((k) => [k, (u as Record<string, unknown>)[k]])) : null;
      }),
    },
    address: { findMany: list('address') },
    order: { findMany: list('order') },
    review: { findMany: list('review') },
    pointsTransaction: { findMany: list('pointsTransaction') },
    walletTransaction: { findMany: list('walletTransaction') },
    articleComment: { findMany: list('articleComment') },
  };
  const prisma = { userAdminEvent: tx.userAdminEvent, $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => {
    const before = events.length;
    try { return await fn(tx); } catch (e) { events.length = before; throw e; }
  }) } as unknown as PrismaService;
  return { prisma, tx, events, selects };
}
// 'unset' = no config row: the service's own default (false) comes back.
const config = (on: boolean | 'unset') => ({ get: jest.fn(async (_k: string, d: unknown) => (on === 'unset' ? d : on)) }) as unknown as SystemConfigService;
const svc = (f: ReturnType<typeof fake>, on: boolean | 'unset' = true) => new DataExportService(f.prisma, config(on));

describe('DataExportService', () => {
  it('cờ tắt (mặc định, kể cả khi chưa có dòng cấu hình): 404, không đụng cơ sở dữ liệu', async () => {
    const f = fake();
    await expect(svc(f, false).export('a', NOW)).rejects.toMatchObject({ status: 404 });
    await expect(svc(f, 'unset').export('a', NOW)).rejects.toMatchObject({ status: 404 });
    expect(f.prisma.$transaction).not.toHaveBeenCalled();
    expect(f.events).toHaveLength(0);
  });

  it('P-T2-701: dòng điểm quà thiện chí không mang refId (chứa id admin người tặng); dòng khác giữ refId', async () => {
    const f = fake({
      rows: {
        pointsTransaction: [
          { userId: 'a', createdAt: at(4), delta: 50, reason: 'GOODWILL_POINTS', refType: 'GOODWILL', refId: 'admin-77:key-1' },
          { userId: 'a', createdAt: at(5), delta: 10, reason: 'ORDER_DELIVERED:TUBU1', refType: 'ORDER', refId: 'order-9' },
        ],
      },
    });
    const out = await svc(f).export('a', NOW);
    expect(JSON.stringify(out)).not.toContain('admin-77');
    expect(out.pointsTransactions).toEqual([
      expect.objectContaining({ delta: 50, refType: 'GOODWILL', refId: null }),
      expect.objectContaining({ delta: 10, refType: 'ORDER', refId: 'order-9' }),
    ]);
  });

  it('khách A chỉ nhận dữ liệu của A, không có gì của B', async () => {
    const f = fake();
    const out = await svc(f).export('a', NOW);
    const json = JSON.stringify(out);
    expect(out.user).toMatchObject({ id: 'a', fullName: 'Khách A' });
    expect(out.addresses).toEqual([expect.objectContaining({ street: 'A-street' })]);
    expect(out.orders.map((o) => o.code)).toEqual(['A-1']);
    expect(out.pointsTransactions).toEqual([expect.objectContaining({ delta: 10 })]);
    expect(out.walletTransactions).toEqual([expect.objectContaining({ delta: 1000 })]);
    for (const leaked of ['Khách B', 'B-street', 'B-1', 'của B', '0900000002', 'b@x.vn', '9999', 'cây B']) expect(json).not.toContain(leaked);
  });

  it('lịch sử điểm bỏ dòng ORDER_REVERSED delta 0 như trong app (không ăn vào trần)', async () => {
    const f = fake();
    await svc(f).export('a', NOW);
    expect(f.tx.pointsTransaction.findMany.mock.calls[0]![0].where).toEqual({ userId: 'a', NOT: { delta: 0, reason: { startsWith: 'ORDER_REVERSED:' } } });
  });

  it('lịch sử điểm: reason REFERRAL_* chỉ còn mã (không lộ id người được mời), refId chỉ giữ ở loại trong danh sách trắng', async () => {
    const f = fake({
      rows: {
        pointsTransaction: [
          { userId: 'a', createdAt: at(7), delta: 5, reason: 'REFERRAL_ORDER2:cmfriend99', refType: 'REFERRAL', refId: 'cmfriend99' },
          { userId: 'a', createdAt: at(8), delta: 7, reason: 'ORDER_DELIVERED:TUBU1', refType: 'ORDER', refId: 'ord1' },
          { userId: 'a', createdAt: at(9), delta: 3, reason: 'LOAI_MOI:x', refType: 'LOAI_MOI', refId: 'other-user' },
        ],
      },
    });
    const out = await svc(f).export('a', NOW);
    expect(out.pointsTransactions.map((r) => [r.reason, r.refType, r.refId])).toEqual([
      ['REFERRAL_ORDER2', 'REFERRAL', null],
      ['ORDER_DELIVERED:TUBU1', 'ORDER', 'ord1'],
      ['LOAI_MOI:x', 'LOAI_MOI', null],
    ]);
    expect(JSON.stringify(out)).not.toContain('cmfriend99');
    expect(JSON.stringify(out)).not.toContain('other-user');
  });

  it('khách B nhận của B; mọi truy vấn lọc đúng userId của token', async () => {
    const f = fake();
    const out = await svc(f).export('b', NOW);
    expect(out.orders.map((o) => o.code)).toEqual(['B-1']);
    expect(JSON.stringify(out)).not.toContain('A-1');
    for (const m of [f.tx.address, f.tx.order, f.tx.review, f.tx.pointsTransaction, f.tx.walletTransaction]) {
      expect(m.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ userId: 'b' }) }));
    }
    expect(f.tx.user.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'b' } }));
  });

  it('không có mã băm, token hay dữ liệu nội bộ: mọi select liệt kê cột tường minh', async () => {
    const f = fake();
    const out = await svc(f).export('a', NOW);
    const json = JSON.stringify(out);
    for (const secret of ['SECRET-A', 'TOKEN-A', 'guestTokenHash', 'zaloAccessToken', 'zaloRefreshToken', 'passwordHash']) expect(json).not.toContain(secret);
    const keys = Object.values(f.selects).flat().flatMap((s) => Object.keys(s as object));
    for (const banned of ['guestTokenHash', 'guestIpHash', 'placedIpHash', 'zaloAccessToken', 'zaloRefreshToken', 'idempotencyKey', 'images', 'videoUrl', 'mssOrderEvents']) {
      expect(keys).not.toContain(banned);
    }
  });

  it('lần 2 trong 24 giờ trả 429 kèm số giây còn lại; lần xuất đầu ghi mốc DATA_EXPORT', async () => {
    const f = fake();
    await svc(f).export('a', NOW);
    expect(f.events).toEqual([expect.objectContaining({ userId: 'a', kind: 'DATA_EXPORT' })]);
    const later = new Date(NOW.getTime() + 3_600_000);
    const err = await svc(f).export('a', later).catch((e) => e);
    expect(err.status).toBe(429);
    expect(err.getResponse()).toMatchObject({ statusCode: 429, retryAfterSec: (DATA_EXPORT_WINDOW_MS - 3_600_000) / 1000 });
    expect(f.events).toHaveLength(1);
  });

  it('lần 2 bị từ chối TRƯỚC khi mở giao dịch (không giữ kết nối chờ khoá)', async () => {
    const f = fake({ events: [{ userId: 'a', kind: 'DATA_EXPORT', createdAt: at(1) }] });
    await expect(svc(f).export('a', NOW)).rejects.toMatchObject({ status: 429 });
    expect(f.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('hai lời gọi cùng qua bước kiểm nhanh: kiểm lại dưới khoá vẫn chặn lời gọi sau (429, không ghi thêm mốc)', async () => {
    const f = fake();
    // The first request's marker commits between the second request's quick check and its locked check.
    f.tx.userAdminEvent.findFirst.mockImplementationOnce(async () => null).mockImplementationOnce(async () => ({ userId: 'a', createdAt: at(0) }));
    await expect(svc(f).export('a', NOW)).rejects.toMatchObject({ status: 429 });
    expect(f.events).toHaveLength(0);
    expect(f.tx.userAdminEvent.create).not.toHaveBeenCalled();
  });

  it('hạn mức tính riêng từng khách: A đã xuất không chặn B', async () => {
    const f = fake();
    await svc(f).export('a', NOW);
    await expect(svc(f).export('b', NOW)).resolves.toMatchObject({ user: { id: 'b' } });
  });

  it('qua 24 giờ thì xuất lại được; mốc cũ hơn 24 giờ không chặn', async () => {
    const f = fake({ events: [{ userId: 'a', kind: 'DATA_EXPORT', createdAt: new Date(NOW.getTime() - DATA_EXPORT_WINDOW_MS - 1000) }] });
    await expect(svc(f).export('a', NOW)).resolves.toMatchObject({ user: { id: 'a' } });
  });

  it('mốc của loại sự kiện khác (vd BLOCK) không bị coi là lần xuất', async () => {
    const f = fake({ events: [{ userId: 'a', kind: 'BLOCK', createdAt: at(1) }] });
    await expect(svc(f).export('a', NOW)).resolves.toBeDefined();
  });

  it('dựng dữ liệu lỗi: lỗi nổi lên và KHÔNG ghi mốc (khách không mất lượt)', async () => {
    const f = fake({ failOn: 'walletTransaction' });
    await expect(svc(f).export('a', NOW)).rejects.toThrow('walletTransaction down');
    expect(f.events).toHaveLength(0);
    const retry = fake();
    await expect(svc(retry).export('a', NOW)).resolves.toBeDefined();
  });

  it('khoá advisory theo khách được lấy trước khi kiểm hạn mức', async () => {
    const f = fake();
    await svc(f).export('a', NOW);
    expect(f.tx.$executeRaw).toHaveBeenCalledTimes(1);
    const lastCheck = f.tx.userAdminEvent.findFirst.mock.invocationCallOrder.at(-1) ?? -1;
    expect(f.tx.$executeRaw.mock.invocationCallOrder[0] ?? Infinity).toBeLessThan(lastCheck);
  });

  it('danh sách dài hơn trần: cắt đúng trần, giữ phần mới nhất, đánh dấu truncated', async () => {
    const cap = DATA_EXPORT_LIST_CAP.orders;
    const many = Array.from({ length: cap + 5 }, (_, i) => ({ userId: 'a', createdAt: new Date(NOW.getTime() - i * 1000), code: `O-${i}`, items: [] }));
    const out = await svc(fake({ rows: { order: many } })).export('a', NOW);
    expect(out.orders).toHaveLength(cap);
    expect(out.orders[0]?.code).toBe('O-0');
    expect(out.truncated).toEqual({ orders: true, reviews: false, pointsTransactions: false, walletTransactions: false, articleComments: false });
  });

  it('bình luận bài Cẩm nang của CHÍNH khách có trong dữ liệu xuất; của người khác thì không; không kèm lý do giữ hay số người báo (nội bộ)', async () => {
    const f = fake();
    const out = await svc(f).export('a', NOW);
    expect(JSON.stringify(out.articleComments)).toContain('bình luận của A');
    expect(JSON.stringify(out)).not.toContain('bình luận của B');
    const select = f.selects.articleComment![0] as Record<string, unknown>;
    expect(Object.keys(select)).not.toContain('heldReason');
    expect(Object.keys(select)).not.toContain('reportCount');
    expect(Object.keys(select)).not.toContain('moderatedById');
  });

  it('bình luận dài hơn trần: cắt và đánh dấu truncated.articleComments', async () => {
    const cap = DATA_EXPORT_LIST_CAP.articleComments;
    const many = Array.from({ length: cap + 3 }, (_, i) => ({ userId: 'a', createdAt: new Date(NOW.getTime() - i * 1000), body: `b${i}` }));
    const out = await svc(fake({ rows: { articleComment: many } })).export('a', NOW);
    expect(out.articleComments).toHaveLength(cap);
    expect(out.truncated.articleComments).toBe(true);
  });

  it('khách không tồn tại: 404 và không ghi mốc', async () => {
    const f = fake();
    await expect(svc(f).export('ghost', NOW)).rejects.toMatchObject({ status: 404 });
    expect(f.events).toHaveLength(0);
  });

  it('tên cờ đúng như spec', () => {
    expect(DATA_EXPORT_ENABLED_KEY).toBe('me.data_export_enabled');
  });
});

describe('DataExportService — đường chưa phủ (P-T-TG-DATAEXPORT)', () => {
  const rowsOf = (n: number, extra: (i: number) => Record<string, unknown>): Row[] =>
    Array.from({ length: n }, (_, i) => ({ ...extra(i), userId: 'a', createdAt: new Date(NOW.getTime() - i * 1000) }));

  it('mỗi danh sách có trần riêng: điểm 2000, ví 2000, đánh giá 500; cắt đúng, giữ dòng mới nhất, chỉ cờ của danh sách đó bật', async () => {
    const cap = DATA_EXPORT_LIST_CAP;
    const rows = {
      pointsTransaction: rowsOf(cap.pointsTransactions + 3, (i) => ({ delta: i, reason: 'CHECKIN:DAY_1', refType: 'CHECKIN', refId: null })),
      walletTransaction: rowsOf(cap.walletTransactions + 1, (i) => ({ delta: i })),
      review: rowsOf(cap.reviews + 2, (i) => ({ comment: `R-${i}` })),
    };
    const out = await svc(fake({ rows })).export('a', NOW);
    expect(out.pointsTransactions).toHaveLength(cap.pointsTransactions);
    expect(out.pointsTransactions[0]).toMatchObject({ delta: 0 });
    expect(out.walletTransactions).toHaveLength(cap.walletTransactions);
    expect(out.reviews).toHaveLength(cap.reviews);
    expect(out.reviews[0]).toMatchObject({ comment: 'R-0' });
    expect(out.truncated).toEqual({ orders: false, reviews: true, pointsTransactions: true, walletTransactions: true, articleComments: false });
  });

  it('đúng bằng trần thì chưa cắt (take = trần + 1 để biết có dư)', async () => {
    const cap = DATA_EXPORT_LIST_CAP.reviews;
    const f = fake({ rows: { review: rowsOf(cap, (i) => ({ comment: `R-${i}` })) } });
    const out = await svc(f).export('a', NOW);
    expect(out.reviews).toHaveLength(cap);
    expect(out.truncated.reviews).toBe(false);
    expect(f.tx.review.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: cap + 1 }));
  });

  it('biên 24 giờ: mốc đúng 24 giờ trước vẫn chặn (429, Retry-After tối thiểu 1 giây), quá 1 mili giây thì cho xuất', async () => {
    const edge = fake({ events: [{ userId: 'a', kind: 'DATA_EXPORT', createdAt: new Date(NOW.getTime() - DATA_EXPORT_WINDOW_MS) }] });
    const err = await svc(edge).export('a', NOW).catch((e) => e);
    expect(err.status).toBe(429);
    expect(err.getResponse()).toMatchObject({ retryAfterSec: 1 });
    const past = fake({ events: [{ userId: 'a', kind: 'DATA_EXPORT', createdAt: new Date(NOW.getTime() - DATA_EXPORT_WINDOW_MS - 1) }] });
    await expect(svc(past).export('a', NOW)).resolves.toMatchObject({ user: { id: 'a' } });
    expect(past.events).toHaveLength(2);
  });

  it('kiểm nhanh bỏ lỡ (lời gọi song song vừa ghi mốc): kiểm dưới khoá vẫn chặn mốc đúng biên 24 giờ', async () => {
    const f = fake({ events: [{ userId: 'a', kind: 'DATA_EXPORT', createdAt: new Date(NOW.getTime() - DATA_EXPORT_WINDOW_MS) }] });
    (f.prisma as unknown as { userAdminEvent: { findFirst: jest.Mock } }).userAdminEvent = { findFirst: jest.fn(async () => null) };
    const err = await svc(f).export('a', NOW).catch((e) => e);
    expect(err.status).toBe(429);
    expect(f.events).toHaveLength(1);
  });

  it('cờ chỉ nhận đúng true: chuỗi "true", số 1, null đều 404 và không đụng cơ sở dữ liệu', async () => {
    for (const value of ['true', 1, null, 'on']) {
      const f = fake();
      const cfg = { get: jest.fn(async () => value) } as unknown as SystemConfigService;
      const err = await new DataExportService(f.prisma, cfg).export('a', NOW).catch((e) => e);
      expect([String(value), err.status]).toEqual([String(value), 404]);
      expect(f.prisma.$transaction).not.toHaveBeenCalled();
      expect(f.events).toHaveLength(0);
    }
  });

  it('khách bị khoá vẫn xuất được dữ liệu của chính mình (bộ lọc chỉ theo userId, không theo trạng thái)', async () => {
    const f = fake();
    await svc(f).export('a', NOW);
    for (const m of [f.tx.address, f.tx.order, f.tx.review, f.tx.pointsTransaction, f.tx.walletTransaction]) {
      const where = m.findMany.mock.calls[0]![0].where as Record<string, unknown>;
      // Giá trị undefined không lọc gì (đơn đã xoá vẫn nằm trong dữ liệu xuất cho khách).
      expect(Object.keys(where).filter((k) => k !== 'userId' && k !== 'NOT' && where[k] !== undefined)).toEqual([]);
    }
  });
});

describe('GET /me/data-export (controller)', () => {
  const handler = DataExportController.prototype.get;
  it('là GET me/data-export, cần đăng nhập, không giới hạn role, không cache chung, không nhận tham số khách', () => {
    expect(Reflect.getMetadata(PATH_METADATA, DataExportController)).toBe('me/data-export');
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, handler)).toBeUndefined();
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, DataExportController)).toBeUndefined();
    expect(Reflect.getMetadata(ROLES_KEY, handler)).toBeUndefined();
    expect(Reflect.getMetadata('__headers__', handler)).toEqual([{ name: 'Cache-Control', value: 'private, no-store' }]);
    expect(handler.length).toBe(2);
  });

  it('giới hạn tốc độ phụ: 5 lần mỗi 60 giây (chặn dò liên tục; hạn mức 24 giờ do service giữ)', () => {
    expect(Reflect.getMetadata(`${THROTTLER_LIMIT}default`, handler)).toBe(5);
    expect(Reflect.getMetadata(`${THROTTLER_TTL}default`, handler)).toBe(60_000);
  });
});

describe('GET /me/data-export qua HTTP thật với JwtAuthGuard toàn app', () => {
  const SECRET = 'data-export-test-secret';
  const f = fake({ liveClock: true });
  const on = { value: true };
  const service = new DataExportService(f.prisma, { get: async (_k: string, d: unknown) => (on.value ? true : d) } as unknown as SystemConfigService);
  let app: INestApplication;
  let base: string;
  let jwt: JwtService;
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: SECRET })],
      controllers: [DataExportController],
      providers: [
        JwtStrategy,
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: DataExportService, useValue: service },
        { provide: ConfigService, useValue: { get: () => SECRET } },
        { provide: SessionStateService, useValue: { get: async () => ({ role: 'CUSTOMER', isBlocked: false }) } },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`;
    jwt = moduleRef.get(JwtService);
  });
  afterAll(async () => { await app?.close(); });
  const call = (sub: string, qs = '') => fetch(`${base}/me/data-export${qs}`, { headers: { authorization: `Bearer ${jwt.sign({ sub })}` } });

  it('không token: 401', async () => {
    expect((await fetch(`${base}/me/data-export`)).status).toBe(401);
  });

  it('A lấy được dữ liệu của A (200, no-store); thêm ?userId=b không đổi được người; B không thấy dữ liệu A', async () => {
    const a = await call('a', '?userId=b');
    expect(a.status).toBe(200);
    expect(a.headers.get('cache-control')).toBe('private, no-store');
    const aBody = JSON.stringify(await a.json());
    expect(aBody).toContain('A-1');
    expect(aBody).not.toContain('B-1');
    const b = await call('b');
    expect(b.status).toBe(200);
    const bBody = JSON.stringify(await b.json());
    expect(bBody).toContain('B-1');
    expect(bBody).not.toContain('A-1');
  });

  it('lần thứ 2 của A: 429', async () => {
    const again = await call('a');
    expect(again.status).toBe(429);
    expect(await again.json()).toMatchObject({ statusCode: 429 });
  });

  it('429 có header Retry-After (giây còn lại) và số giây trong thân', async () => {
    const res = await call('a');
    expect(res.status).toBe(429);
    const retry = Number(res.headers.get('retry-after'));
    expect(retry).toBeGreaterThan(0);
    expect(retry).toBeLessThanOrEqual(DATA_EXPORT_WINDOW_MS / 1000);
    expect(((await res.json()) as { retryAfterSec: number }).retryAfterSec).toBe(retry);
  });

  it('cờ tắt: 404', async () => {
    on.value = false;
    expect((await call('c')).status).toBe(404);
    on.value = true;
  });
});
