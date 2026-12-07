import 'reflect-metadata';
import { CanActivate, ExecutionContext, Inject, Injectable, Logger, UnauthorizedException, type INestApplication } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { PUBLIC_CACHE } from '../../common/decorators/public-cache.decorator';
import { PrismaExceptionFilter } from '../../common/filters/prisma-exception.filter';
import { RolesGuard } from '../../common/guards/roles.guard';
import { createValidationPipe } from '../../common/validation-pipe';
import { PrismaService } from '../../prisma/prisma.service';
import { FaqAdminController } from './faq-admin.controller';
import { FaqController } from './faq.controller';
import { FaqService } from './faq.service';

/**
 * FAQ qua HTTP: controller + FaqService + RolesGuard + ValidationPipe + PrismaExceptionFilter thật của dự án, DB giả trong bộ nhớ có
 * lọc `where.isActive`, sắp `orderBy` và P2025 khi id không có. Chỉ bước đăng nhập là giả (đọc vai trò từ header, bỏ qua route @Public).
 */

interface Row {
  id: string;
  category: string | null;
  question: string;
  answer: string;
  isActive: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

const T0 = new Date('2026-01-01T00:00:00.000Z');
const at = (n: number) => new Date(T0.getTime() + n * 60_000);

// Xếp trong mảng KHÁC thứ tự giờ tạo và thứ tự mong đợi: thiếu tiêu chí phụ createdAt thì thứ tự rơi về thứ tự chèn và ca sắp xếp đỏ.
function fixtures(): Row[] {
  const row = (id: string, question: string, isActive: boolean, sortOrder: number, minute: number): Row => ({
    id,
    category: null,
    question,
    answer: `Trả lời mẫu cho ${id}`,
    isActive,
    sortOrder,
    createdAt: at(minute),
    updatedAt: at(minute),
  });
  return [
    row('C', 'Ship bao lâu?', true, 0, 3),
    row('E', 'Phí vận chuyển?', true, 5, 7),
    row('H2', 'Câu ẩn thứ tự 2', false, 2, 6),
    row('A', 'Đổi trả thế nào?', true, 0, 1),
    row('D', 'Có giao hỏa tốc không?', true, 1, 4),
    row('H1', 'Câu nháp chưa duyệt', false, 0, 0),
    row('B', 'Dùng thử có mất phí không?', true, 0, 2),
  ];
}

type Args = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type OrderBy = Record<string, 'asc' | 'desc'>[];

function sortRows(rows: Row[], orderBy: OrderBy = []): Row[] {
  return [...rows].sort((a, b) => {
    for (const clause of orderBy) {
      const [field, dir] = Object.entries(clause)[0]!;
      const diff = Number(a[field as keyof Row]) - Number(b[field as keyof Row]);
      if (diff !== 0) return dir === 'asc' ? diff : -diff;
    }
    return 0;
  });
}

function notFound(): never {
  throw new Prisma.PrismaClientKnownRequestError('fake P2025', { code: 'P2025', clientVersion: 'test' });
}

function makeFakePrisma(state: { rows: Row[] }) {
  let seq = 0;
  let tick = 100;
  const find = (id: string) => state.rows.find((r) => r.id === id) ?? notFound();
  return {
    faqEntry: {
      findMany: async ({ where, orderBy }: Args) =>
        sortRows(
          state.rows.filter((r) => where?.isActive === undefined || r.isActive === where.isActive),
          orderBy,
        ).map((r) => ({ ...r })),
      create: async ({ data }: Args) => {
        const row: Row = { id: `new${++seq}`, ...data, createdAt: at(++tick), updatedAt: at(tick) };
        state.rows.push(row);
        return { ...row };
      },
      update: async ({ where, data }: Args) => {
        const row = find(where.id);
        Object.assign(row, data);
        return { ...row };
      },
      delete: async ({ where }: Args) => {
        const row = find(where.id);
        state.rows = state.rows.filter((r) => r !== row);
        return { ...row };
      },
    },
  };
}

@Injectable()
class FakeAuth implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}
  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<{ headers: Record<string, string | undefined>; user?: unknown }>();
    const raw = req.headers['x-user'];
    if (raw) req.user = JSON.parse(raw);
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])) return true;
    if (!raw) throw new UnauthorizedException();
    return true;
  }
}

interface Who {
  sub: string;
  role: 'CUSTOMER' | 'AFFILIATE' | 'DEALER' | 'STAFF' | 'ADMIN';
  staffPermissions?: string[];
}
const ADMIN: Who = { sub: 'admin1', role: 'ADMIN' };
const MARKETING_STAFF: Who = { sub: 'staff-mkt', role: 'STAFF', staffPermissions: ['MARKETING'] };
const CUSTOMER: Who = { sub: 'cust1', role: 'CUSTOMER' };

describe('FAQ qua HTTP: ẩn/hiện, thứ tự, quyền sửa (guard, pipe, filter thật; DB giả trong bộ nhớ)', () => {
  const state = { rows: fixtures() };
  const snap = () => JSON.stringify(state.rows);
  let app: INestApplication;
  let base: string;
  let warn: jest.SpyInstance;

  beforeAll(async () => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const mod = await Test.createTestingModule({
      controllers: [FaqController, FaqAdminController],
      providers: [
        FaqService,
        { provide: PrismaService, useValue: makeFakePrisma(state) },
        { provide: APP_GUARD, useClass: FakeAuth },
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: APP_PIPE, useValue: createValidationPipe() },
        { provide: APP_FILTER, useClass: PrismaExceptionFilter },
      ],
    }).compile();
    app = mod.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`;
  });

  afterAll(async () => {
    warn.mockRestore();
    await app?.close();
  });

  beforeEach(() => {
    state.rows = fixtures();
  });

  async function call(who: Who | null, method: string, path: string, body?: unknown) {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(who ? { 'x-user': JSON.stringify(who) } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: (text ? JSON.parse(text) : null) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
  }
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
  const publicIds = async (who: Who | null = null) => ids((await call(who, 'GET', '/faqs')).body);
  const adminIds = async () => ids((await call(ADMIN, 'GET', '/admin/faqs')).body);

  describe('khách chỉ thấy mục đang bật', () => {
    it('khách chưa đăng nhập: 200, chỉ mục isActive, xếp theo sortOrder rồi giờ tạo; mục ẩn/nháp không lọt', async () => {
      const res = await call(null, 'GET', '/faqs');
      expect(res.status).toBe(200);
      expect(ids(res.body)).toEqual(['A', 'B', 'C', 'D', 'E']);
      expect(res.body.every((r: Row) => r.isActive === true)).toBe(true);
      expect(JSON.stringify(res.body)).not.toContain('Câu nháp chưa duyệt');
      expect(JSON.stringify(res.body)).not.toContain('Câu ẩn thứ tự 2');
    });

    it('thành công mới gắn Cache-Control công khai (nhóm STATIC)', async () => {
      const res = await call(null, 'GET', '/faqs');
      expect(res.headers.get('cache-control')).toBe(PUBLIC_CACHE.STATIC);
    });

    it('khách đăng nhập, kể cả quản trị, vẫn chỉ nhận mục đang bật ở /faqs (bản đủ nằm ở /admin/faqs)', async () => {
      expect(await publicIds(CUSTOMER)).toEqual(['A', 'B', 'C', 'D', 'E']);
      expect(await publicIds(ADMIN)).toEqual(['A', 'B', 'C', 'D', 'E']);
      expect(await publicIds(MARKETING_STAFF)).toEqual(['A', 'B', 'C', 'D', 'E']);
    });

    it('chưa có mục nào đang bật: trả mảng rỗng, không lỗi', async () => {
      state.rows = fixtures().map((r) => ({ ...r, isActive: false }));
      const res = await call(null, 'GET', '/faqs');
      expect(res.status).toBe(200);
      expect(res.body).toEqual([]);
    });
  });

  describe('quản trị bật/tắt mục', () => {
    it('tắt isActive: mục biến khỏi /faqs nhưng còn ở /admin/faqs; bật lại: hiện đúng chỗ cũ', async () => {
      expect((await call(ADMIN, 'PATCH', '/admin/faqs/B', { isActive: false })).status).toBe(200);
      expect(await publicIds()).toEqual(['A', 'C', 'D', 'E']);
      expect(await adminIds()).toContain('B');

      await call(ADMIN, 'PATCH', '/admin/faqs/B', { isActive: true });
      expect(await publicIds()).toEqual(['A', 'B', 'C', 'D', 'E']);
    });

    it('bật một mục đang ẩn: hiện cho khách, xếp theo sortOrder của nó', async () => {
      await call(ADMIN, 'PATCH', '/admin/faqs/H2', { isActive: true });
      expect(await publicIds()).toEqual(['A', 'B', 'C', 'D', 'H2', 'E']);
    });

    it('nhân viên nhóm MARKETING bật/tắt được', async () => {
      expect((await call(MARKETING_STAFF, 'PATCH', '/admin/faqs/A', { isActive: false })).status).toBe(200);
      expect(await publicIds()).toEqual(['B', 'C', 'D', 'E']);
    });

    it('tạo mới: mặc định hiện cho khách; tạo với isActive=false thì khách không thấy, quản trị vẫn thấy', async () => {
      const shown = await call(ADMIN, 'POST', '/admin/faqs', { question: 'Câu mới hiện?', answer: 'Có.' });
      expect(shown.status).toBe(201);
      expect(shown.body.isActive).toBe(true);
      const hidden = await call(ADMIN, 'POST', '/admin/faqs', { question: 'Câu mới ẩn?', answer: 'Chưa.', isActive: false });
      expect(hidden.status).toBe(201);
      expect(hidden.body.isActive).toBe(false);

      const pub = await publicIds();
      expect(pub).toContain(shown.body.id);
      expect(pub).not.toContain(hidden.body.id);
      expect(await adminIds()).toEqual(expect.arrayContaining([shown.body.id, hidden.body.id]));
    });

    it('xoá một mục: biến khỏi cả /faqs lẫn /admin/faqs', async () => {
      expect((await call(ADMIN, 'DELETE', '/admin/faqs/C')).body).toEqual({ ok: true });
      expect(await publicIds()).toEqual(['A', 'B', 'D', 'E']);
      expect(await adminIds()).not.toContain('C');
    });

    it('/admin/faqs liệt kê cả mục ẩn: mục đang bật trước, mục ẩn sau, mỗi nhóm theo sortOrder tăng dần', async () => {
      const rows = (await call(ADMIN, 'GET', '/admin/faqs')).body as Row[];
      expect(rows).toHaveLength(7);
      expect(rows.map((r) => [r.isActive, r.sortOrder])).toEqual([
        [true, 0],
        [true, 0],
        [true, 0],
        [true, 1],
        [true, 5],
        [false, 0],
        [false, 2],
      ]);
    });
  });

  describe('thứ tự hiển thị', () => {
    it('đổi sortOrder: đẩy một mục xuống cuối, kéo mục khác vào nhóm 0 (sortOrder 0 gửi lên phải được ghi, không bị coi là rỗng)', async () => {
      await call(ADMIN, 'PATCH', '/admin/faqs/A', { sortOrder: 9 });
      expect(await publicIds()).toEqual(['B', 'C', 'D', 'E', 'A']);

      await call(ADMIN, 'PATCH', '/admin/faqs/E', { sortOrder: 0 });
      // E tạo muộn nhất (phút 7) nên đứng cuối nhóm sortOrder 0, sau B(2) và C(3); D (sortOrder 1) xuống sau.
      expect(await publicIds()).toEqual(['B', 'C', 'E', 'D', 'A']);
    });

    it('trùng sortOrder: mục tạo trước đứng trước, lần nào tải cũng vậy', async () => {
      const first = await publicIds();
      const second = await publicIds();
      expect(first.slice(0, 3)).toEqual(['A', 'B', 'C']);
      expect(second).toEqual(first);
    });

    it('mục tạo thêm với sortOrder 0 đứng SAU các mục cũ cùng sortOrder 0', async () => {
      const created = await call(ADMIN, 'POST', '/admin/faqs', { question: 'Câu mới cùng nhóm 0', answer: 'Ok.', sortOrder: 0 });
      expect((await publicIds()).slice(0, 4)).toEqual(['A', 'B', 'C', created.body.id]);
    });

    // Lỗi thật (ghi pool P-T1-701): listAll chỉ sắp [isActive desc, sortOrder asc], không có createdAt như listActive; FAQ mới mặc
    // định sortOrder 0 nên danh sách quản trị có nhiều mục trùng khoá và thứ tự giữa các mục đó không được đảm bảo giữa các lần tải.
    it('/admin/faqs: các mục trùng isActive và sortOrder xếp theo giờ tạo tăng dần như /faqs (P-T1-701)', async () => {
      // Kho giả xếp [C,E,H2,A,D,H1,B]: thiếu tiêu chí phụ createdAt thì nhóm sortOrder 0 ra theo thứ tự chèn [C,A,B].
      expect(await adminIds()).toEqual(['A', 'B', 'C', 'D', 'E', 'H1', 'H2']);
      expect(await adminIds()).toEqual(await adminIds());
    });

    it('/admin/faqs: mục mới sortOrder 0 đứng sau các mục cũ cùng nhóm, mục ẩn vẫn nằm sau mục bật', async () => {
      const created = await call(ADMIN, 'POST', '/admin/faqs', { question: 'Câu mới cùng nhóm 0', answer: 'Ok.', sortOrder: 0 });
      expect((await adminIds()).slice(0, 4)).toEqual(['A', 'B', 'C', created.body.id]);
      expect((await adminIds()).slice(-2)).toEqual(['H1', 'H2']);
    });
  });

  describe('quyền sửa: RolesGuard thật trên 4 route quản trị', () => {
    const adminRoutes: [string, string, string, unknown?][] = [
      ['xem tất cả', 'GET', '/admin/faqs', undefined],
      ['tạo', 'POST', '/admin/faqs', { question: 'Câu hỏi thử?', answer: 'Trả lời thử.' }],
      ['sửa', 'PATCH', '/admin/faqs/A', { answer: 'Đã sửa.' }],
      ['xoá', 'DELETE', '/admin/faqs/A', undefined],
    ];
    const allowed: [string, Who][] = [
      ['ADMIN', ADMIN],
      ['STAFF nhóm MARKETING', MARKETING_STAFF],
      ['STAFF nhóm CSKH + MARKETING', { sub: 's', role: 'STAFF', staffPermissions: ['CSKH', 'MARKETING'] }],
    ];
    const denied: [string, Who][] = [
      ['khách thường', CUSTOMER],
      ['CTV (AFFILIATE)', { sub: 'x', role: 'AFFILIATE' }],
      ['đại lý (DEALER)', { sub: 'x', role: 'DEALER' }],
      ['STAFF chưa có nhóm', { sub: 'x', role: 'STAFF' }],
      ['STAFF nhóm rỗng', { sub: 'x', role: 'STAFF', staffPermissions: [] }],
      ['STAFF chỉ CSKH, KHO, KE_TOAN', { sub: 'x', role: 'STAFF', staffPermissions: ['CSKH', 'KHO', 'KE_TOAN'] }],
    ];

    it.each(allowed.flatMap(([who, user]) => adminRoutes.map(([name, method, path, body]) => [`${who}: ${name}`, user, method, path, body] as const)))(
      '%s được vào',
      async (_label, user, method, path, body) => {
        const res = await call(user, method, path, body);
        expect(res.status).toBeGreaterThanOrEqual(200);
        expect(res.status).toBeLessThan(300);
      },
    );

    it.each(denied.flatMap(([who, user]) => adminRoutes.map(([name, method, path, body]) => [`${who}: ${name}`, user, method, path, body] as const)))(
      '%s bị chặn 403 và dữ liệu không đổi',
      async (_label, user, method, path, body) => {
        const before = snap();
        const res = await call(user, method, path, body);
        expect(res.status).toBe(403);
        expect(snap()).toBe(before);
      },
    );

    it.each(adminRoutes)('chưa đăng nhập: 401 ở "%s", dữ liệu không đổi', async (_name, method, path, body) => {
      const before = snap();
      expect((await call(null, method, path, body)).status).toBe(401);
      expect(snap()).toBe(before);
    });

    it('người bị chặn không ẩn được mục của khách: mục vẫn hiện ở /faqs sau lần PATCH bị 403', async () => {
      await call(CUSTOMER, 'PATCH', '/admin/faqs/A', { isActive: false });
      await call({ sub: 'x', role: 'STAFF', staffPermissions: ['KHO'] }, 'PATCH', '/admin/faqs/A', { isActive: false });
      expect(await publicIds()).toContain('A');
    });
  });

  describe('id không có', () => {
    it.each<[string, string, string, unknown?]>([
      ['sửa', 'PATCH', '/admin/faqs/NOPE', { answer: 'x' }],
      ['xoá', 'DELETE', '/admin/faqs/NOPE', undefined],
    ])('%s: 404 (không phải 500), dữ liệu không đổi', async (_name, method, path, body) => {
      const before = snap();
      const res = await call(ADMIN, method, path, body);
      expect(res.status).toBe(404);
      expect(snap()).toBe(before);
    });
  });
});
