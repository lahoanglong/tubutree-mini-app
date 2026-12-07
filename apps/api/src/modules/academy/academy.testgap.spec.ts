import 'reflect-metadata';
import { CanActivate, ExecutionContext, Injectable, Logger, UnauthorizedException, type INestApplication } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { PrismaExceptionFilter } from '../../common/filters/prisma-exception.filter';
import { RolesGuard } from '../../common/guards/roles.guard';
import { createValidationPipe } from '../../common/validation-pipe';
import { PrismaService } from '../../prisma/prisma.service';
import { AcademyAdminController } from './academy-admin.controller';
import { AcademyController } from './academy.controller';
import { AcademyService } from './academy.service';

/**
 * Lỗ hổng test module Academy. Dựng app Nest THẬT (hai controller + AcademyService + RolesGuard + ValidationPipe + PrismaExceptionFilter
 * của dự án) trên DB giả trong bộ nhớ có lọc `where`, sắp `orderBy`, khoá duy nhất [userId, lessonId] và xoá dây chuyền khoá → bài (giống
 * schema.prisma: bảng user_lesson_progress KHÔNG có khoá ngoại tới lessons). Chỉ bước đăng nhập là giả (đọc vai trò từ header).
 */

type Row = { id: string; [k: string]: unknown };
interface Db {
  courses: Row[];
  lessons: Row[];
  progress: Row[];
}

const T0 = new Date('2026-01-01T00:00:00.000Z');

function fixtures(): Db {
  const course = (id: string, title: string, sortOrder: number, isPublished: boolean): Row => ({
    id,
    title,
    description: null,
    coverUrl: null,
    sortOrder,
    isPublished,
    createdAt: T0,
    updatedAt: T0,
  });
  const lesson = (id: string, courseId: string, title: string, sortOrder: number): Row => ({
    id,
    courseId,
    title,
    contentType: 'ARTICLE',
    videoUrl: null,
    body: null,
    sortOrder,
    createdAt: T0,
  });
  return {
    courses: [course('C1', 'Khoá nhập môn', 0, true), course('C2', 'Khoá nâng cao', 1, true), course('CD', 'Khoá nháp', 2, false)],
    lessons: [
      lesson('L1', 'C1', 'Bài 1', 0),
      lesson('L2', 'C1', 'Bài 2', 1),
      lesson('L3', 'C1', 'Bài 3', 2),
      lesson('L4', 'C2', 'Bài 4', 0),
      lesson('LD', 'CD', 'Bài nháp', 0),
    ],
    progress: [],
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Args = Record<string, any>;
type OrderBy = Record<string, 'asc' | 'desc'>[];
interface LessonInclude {
  lessons?: { orderBy?: OrderBy; select?: Record<string, boolean> };
}

function failWith(code: string): never {
  throw new Prisma.PrismaClientKnownRequestError(`fake ${code}`, { code, clientVersion: 'test' });
}

function sortRows(rows: Row[], orderBy: OrderBy = []): Row[] {
  return [...rows].sort((a, b) => {
    for (const clause of orderBy) {
      const [field, dir] = Object.entries(clause)[0]!;
      const diff = Number(a[field] as number | Date) - Number(b[field] as number | Date);
      if (diff !== 0) return dir === 'asc' ? diff : -diff;
    }
    return 0;
  });
}

function matches(row: Row, where: Args = {}): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (v && typeof v === 'object' && 'in' in v) return (v.in as unknown[]).includes(row[k]);
    return row[k] === v;
  });
}

function pick(row: Row, select?: Record<string, boolean>): Row {
  if (!select) return { ...row };
  return Object.fromEntries(Object.entries(select).filter(([, on]) => on).map(([k]) => [k, row[k]])) as Row;
}

function makeFakePrisma(state: { db: Db }) {
  let seq = 0;
  let tick = 0;
  const nextId = (prefix: string) => `${prefix}-new${++seq}`;
  const stamp = () => new Date(T0.getTime() + ++tick * 1000);
  const find = (rows: Row[], id: string): Row => rows.find((r) => r.id === id) ?? failWith('P2025');
  const shape = (c: Row, include?: LessonInclude): Row => {
    const inc = include?.lessons;
    if (!inc) return { ...c };
    const lessons = sortRows(state.db.lessons.filter((l) => l.courseId === c.id), inc.orderBy).map((l) => pick(l, inc.select));
    return { ...c, lessons };
  };
  const progressExists = (userId: unknown, lessonId: unknown) => state.db.progress.some((r) => r.userId === userId && r.lessonId === lessonId);

  const fake: Record<string, unknown> = {
    course: {
      findMany: async ({ where, orderBy, include }: Args) =>
        sortRows(state.db.courses.filter((c) => matches(c, where)), orderBy).map((c) => shape(c, include)),
      findUnique: async ({ where, include }: Args) => {
        const c = state.db.courses.find((r) => r.id === where.id);
        return c ? shape(c, include) : null;
      },
      create: async ({ data }: Args) => {
        const row: Row = { id: nextId('course'), description: null, coverUrl: null, ...data, createdAt: stamp(), updatedAt: stamp() };
        state.db.courses.push(row);
        return { ...row };
      },
      update: async ({ where, data }: Args) => {
        const row = find(state.db.courses, where.id);
        Object.assign(row, data, { updatedAt: stamp() });
        return { ...row };
      },
      delete: async ({ where }: Args) => {
        const row = find(state.db.courses, where.id);
        state.db.courses = state.db.courses.filter((c) => c !== row);
        state.db.lessons = state.db.lessons.filter((l) => l.courseId !== row.id);
        return { ...row };
      },
    },
    lesson: {
      findFirst: async ({ where }: Args) => {
        const l = state.db.lessons.find((r) => r.id === where.id);
        if (!l) return null;
        const c = state.db.courses.find((r) => r.id === l.courseId);
        if (where.course?.isPublished !== undefined && c?.isPublished !== where.course.isPublished) return null;
        return { ...l, course: c ? { id: c.id, isPublished: c.isPublished } : null };
      },
      findMany: async ({ where }: Args) => state.db.lessons.filter((l) => l.courseId === where.courseId).map((l) => ({ id: l.id })),
      create: async ({ data }: Args) => {
        if (!state.db.courses.some((c) => c.id === data.courseId)) failWith('P2003');
        const row: Row = { id: nextId('lesson'), ...data, createdAt: stamp() };
        state.db.lessons.push(row);
        return { ...row };
      },
      update: async ({ where, data }: Args) => {
        const row = find(state.db.lessons, where.id);
        Object.assign(row, data);
        return { ...row };
      },
      delete: async ({ where }: Args) => {
        const row = find(state.db.lessons, where.id);
        state.db.lessons = state.db.lessons.filter((l) => l !== row);
        return { ...row };
      },
    },
    userLessonProgress: {
      deleteMany: async ({ where }: Args) => {
        const ids = Object.prototype.hasOwnProperty.call(where.lessonId as { in?: string[] } | string, 'in') ? ((where.lessonId as { in: string[] }).in) : [where.lessonId as string];
        const before = state.db.progress.length;
        state.db.progress = state.db.progress.filter((r) => !ids.includes(r.lessonId as string));
        return { count: before - state.db.progress.length };
      },
      findMany: async ({ where, select }: Args) => state.db.progress.filter((r) => matches(r, where)).map((r) => pick(r, select)),
      create: async ({ data }: Args) => {
        if (progressExists(data.userId, data.lessonId)) failWith('P2002');
        const row: Row = { id: nextId('progress'), ...data, completedAt: stamp() };
        state.db.progress.push(row);
        return { ...row };
      },
      upsert: async ({ where, create, update }: Args) => {
        const key = where.userId_lessonId as { userId: string; lessonId: string };
        const hit = state.db.progress.find((r) => r.userId === key.userId && r.lessonId === key.lessonId);
        if (hit) {
          Object.assign(hit, update);
          return { ...hit };
        }
        const row: Row = { id: nextId('progress'), ...create, completedAt: stamp() };
        state.db.progress.push(row);
        return { ...row };
      },
    },
  };
  // Giao dịch giả: chạy callback với chính DB giả (không rollback; ca cần rollback kiểm bằng thứ tự lỗi trước khi ghi).
  fake.$transaction = async (cb: (tx: unknown) => unknown) => cb(fake);
  return fake;
}

@Injectable()
class FakeAuth implements CanActivate {
  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<{ headers: Record<string, string | undefined>; user?: unknown }>();
    const raw = req.headers['x-user'];
    if (!raw) throw new UnauthorizedException();
    req.user = JSON.parse(raw);
    return true;
  }
}

interface Who {
  sub: string;
  role: 'CUSTOMER' | 'AFFILIATE' | 'DEALER' | 'STAFF' | 'ADMIN';
  staffPermissions?: string[];
}
const learner = (sub: string): Who => ({ sub, role: 'AFFILIATE' });
const ADMIN: Who = { sub: 'admin1', role: 'ADMIN' };
const MARKETING_STAFF: Who = { sub: 'staff-mkt', role: 'STAFF', staffPermissions: ['MARKETING'] };

describe('Academy qua HTTP (guard, pipe, filter thật; DB giả trong bộ nhớ)', () => {
  const state = { db: fixtures() };
  const snap = () => JSON.stringify(state.db);
  let app: INestApplication;
  let base: string;
  let warn: jest.SpyInstance;

  beforeAll(async () => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const mod = await Test.createTestingModule({
      controllers: [AcademyController, AcademyAdminController],
      providers: [
        AcademyService,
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
    state.db = fixtures();
  });

  async function call(who: Who, method: string, path: string, body?: unknown) {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', 'x-user': JSON.stringify(who) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (text ? JSON.parse(text) : null) as any };
  }
  const complete = (who: Who, lessonId: string) => call(who, 'POST', `/academy/lessons/${lessonId}/complete`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const progressOf = async (who: Who) => (await call(who, 'GET', '/academy/courses')).body.map((c: any) => [c.id, c.completedCount, c.lessonCount, c.isCompleted]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const idsOf = (rows: any[]) => rows.map((r) => r.id);

  describe('quyền theo vai trò: RolesGuard thật trên controller thật', () => {
    const userRoutes: [string, string, string][] = [
      ['xem danh sách khoá', 'GET', '/academy/courses'],
      ['xem chi tiết khoá', 'GET', '/academy/courses/C1'],
      ['đánh dấu hoàn thành bài', 'POST', '/academy/lessons/L1/complete'],
    ];
    const learners: [string, Who][] = [
      ['AFFILIATE', { sub: 'u', role: 'AFFILIATE' }],
      ['DEALER', { sub: 'u', role: 'DEALER' }],
      ['STAFF chưa có nhóm việc', { sub: 'u', role: 'STAFF' }],
      ['STAFF nhóm rỗng', { sub: 'u', role: 'STAFF', staffPermissions: [] }],
      ['ADMIN', { sub: 'u', role: 'ADMIN' }],
    ];

    it.each(learners.flatMap(([role, who]) => userRoutes.map(([name, method, path]) => [`${role}: ${name}`, who, method, path] as const)))(
      '%s được vào',
      async (_label, who, method, path) => {
        const res = await call(who, method, path);
        expect(res.status).toBeGreaterThanOrEqual(200);
        expect(res.status).toBeLessThan(300);
      },
    );

    it.each(userRoutes)('khách thường (CUSTOMER) bị chặn 403 ở "%s", không ghi gì', async (_name, method, path) => {
      const before = snap();
      const res = await call({ sub: 'cust1', role: 'CUSTOMER' }, method, path);
      expect(res.status).toBe(403);
      expect(snap()).toBe(before);
    });

    const adminRoutes: [string, string, string, unknown?][] = [
      ['xem danh sách khoá (kèm nháp)', 'GET', '/admin/academy/courses'],
      ['tạo khoá', 'POST', '/admin/academy/courses', { title: 'Khoá mới' }],
      ['sửa khoá', 'PATCH', '/admin/academy/courses/C1', { title: 'Tên mới' }],
      ['xoá khoá', 'DELETE', '/admin/academy/courses/C2'],
      ['thêm bài', 'POST', '/admin/academy/courses/C1/lessons', { title: 'Bài mới', contentType: 'ARTICLE' }],
      ['sửa bài', 'PATCH', '/admin/academy/lessons/L1', { title: 'Bài sửa' }],
      ['xoá bài', 'DELETE', '/admin/academy/lessons/L4'],
    ];
    const adminOk: [string, Who][] = [
      ['ADMIN', ADMIN],
      ['STAFF nhóm MARKETING', MARKETING_STAFF],
      ['STAFF nhóm CSKH + MARKETING', { sub: 's', role: 'STAFF', staffPermissions: ['CSKH', 'MARKETING'] }],
    ];
    const adminNo: [string, Who][] = [
      ['khách thường', { sub: 'x', role: 'CUSTOMER' }],
      ['CTV (AFFILIATE)', { sub: 'x', role: 'AFFILIATE' }],
      ['đại lý (DEALER)', { sub: 'x', role: 'DEALER' }],
      ['STAFF chưa có nhóm', { sub: 'x', role: 'STAFF' }],
      ['STAFF chỉ CSKH, KHO, KE_TOAN', { sub: 'x', role: 'STAFF', staffPermissions: ['CSKH', 'KHO', 'KE_TOAN'] }],
    ];

    it.each(adminOk.flatMap(([role, who]) => adminRoutes.map(([name, method, path, body]) => [`${role}: ${name}`, who, method, path, body] as const)))(
      'quản trị %s được vào',
      async (_label, who, method, path, body) => {
        const res = await call(who, method, path, body);
        expect(res.status).toBeGreaterThanOrEqual(200);
        expect(res.status).toBeLessThan(300);
      },
    );

    it.each(adminNo.flatMap(([role, who]) => adminRoutes.map(([name, method, path, body]) => [`${role}: ${name}`, who, method, path, body] as const)))(
      'quản trị %s bị chặn 403 và không ghi gì',
      async (_label, who, method, path, body) => {
        const before = snap();
        const res = await call(who, method, path, body);
        expect(res.status).toBe(403);
        expect(snap()).toBe(before);
      },
    );
  });

  describe('đánh dấu hoàn thành và tiến độ khoá', () => {
    it('người học được lấy từ token, không từ body hay query (không đánh dấu giùm người khác)', async () => {
      const res = await call(learner('u1'), 'POST', '/academy/lessons/L1/complete?userId=u2', { userId: 'u2' });
      expect(res.body).toEqual({ ok: true });
      expect(state.db.progress.map((r) => [r.userId, r.lessonId])).toEqual([['u1', 'L1']]);
    });

    it('hoàn thành cùng một bài hai lần: cả hai lần ok, chỉ MỘT dòng tiến độ, tiến độ khoá không nhân đôi', async () => {
      const u1 = learner('u1');
      expect((await complete(u1, 'L1')).body).toEqual({ ok: true });
      expect((await complete(u1, 'L1')).body).toEqual({ ok: true });
      expect(state.db.progress).toHaveLength(1);
      expect(await progressOf(u1)).toEqual([
        ['C1', 1, 3, false],
        ['C2', 0, 1, false],
      ]);
    });

    it('khoá chỉ hoàn thành khi đủ mọi bài; xong khoá này không làm khoá kia xong theo', async () => {
      const u1 = learner('u1');
      expect(await progressOf(u1)).toEqual([
        ['C1', 0, 3, false],
        ['C2', 0, 1, false],
      ]);
      await complete(u1, 'L1');
      await complete(u1, 'L2');
      expect(await progressOf(u1)).toEqual([
        ['C1', 2, 3, false],
        ['C2', 0, 1, false],
      ]);
      await complete(u1, 'L3');
      expect(await progressOf(u1)).toEqual([
        ['C1', 3, 3, true],
        ['C2', 0, 1, false],
      ]);
      await complete(u1, 'L4');
      expect(await progressOf(u1)).toEqual([
        ['C1', 3, 3, true],
        ['C2', 1, 1, true],
      ]);
    });

    it('tiến độ của mỗi người tách biệt: người này học xong không làm người kia thấy đã học', async () => {
      const u1 = learner('u1');
      const u2 = learner('u2');
      for (const id of ['L1', 'L2', 'L3']) await complete(u1, id);
      expect(await progressOf(u2)).toEqual([
        ['C1', 0, 3, false],
        ['C2', 0, 1, false],
      ]);
      expect((await call(u2, 'GET', '/academy/courses/C1')).body.completedLessonIds).toEqual([]);
      expect((await call(u1, 'GET', '/academy/courses/C1')).body.completedLessonIds.sort()).toEqual(['L1', 'L2', 'L3']);
    });

    it('chi tiết khoá chỉ liệt kê bài đã học THUỘC khoá đó, theo thứ tự bài', async () => {
      const u1 = learner('u1');
      await complete(u1, 'L1');
      await complete(u1, 'L4');
      const c1 = (await call(u1, 'GET', '/academy/courses/C1')).body;
      const c2 = (await call(u1, 'GET', '/academy/courses/C2')).body;
      expect(idsOf(c1.lessons)).toEqual(['L1', 'L2', 'L3']);
      expect(c1.completedLessonIds).toEqual(['L1']);
      expect(c2.completedLessonIds).toEqual(['L4']);
    });

    it('xoá một bài đã học: dòng tiến độ cũ không còn được tính, khoá có 2 bài và 0 bài xong', async () => {
      const u1 = learner('u1');
      await complete(u1, 'L1');
      expect((await call(ADMIN, 'DELETE', '/admin/academy/lessons/L1')).body).toEqual({ ok: true });
      expect(await progressOf(u1)).toEqual([
        ['C1', 0, 2, false],
        ['C2', 0, 1, false],
      ]);
      await complete(u1, 'L2');
      await complete(u1, 'L3');
      expect(await progressOf(u1)).toEqual([
        ['C1', 2, 2, true],
        ['C2', 0, 1, false],
      ]);
    });

    it('xoá bài chưa học trong khoá đã học gần hết: khoá xong theo số bài còn lại', async () => {
      const u1 = learner('u1');
      await complete(u1, 'L1');
      await complete(u1, 'L2');
      await call(ADMIN, 'DELETE', '/admin/academy/lessons/L3');
      expect((await progressOf(u1))[0]).toEqual(['C1', 2, 2, true]);
    });

    it('xoá cả khoá: khoá biến khỏi danh sách và chi tiết trả 404, bài của khoá cũng mất', async () => {
      const u1 = learner('u1');
      await complete(u1, 'L1');
      expect((await call(ADMIN, 'DELETE', '/admin/academy/courses/C1')).body).toEqual({ ok: true });
      expect(idsOf((await call(u1, 'GET', '/academy/courses')).body)).toEqual(['C2']);
      expect((await call(u1, 'GET', '/academy/courses/C1')).status).toBe(404);
      expect(state.db.lessons.filter((l) => l.courseId === 'C1')).toEqual([]);
    });
  });

  describe('khoá chưa đăng: người học không thấy, quản trị thấy và điều khiển được', () => {
    it('danh sách người học bỏ khoá nháp, chi tiết khoá nháp trả 404; quản trị vẫn thấy nháp kèm bài', async () => {
      const u1 = learner('u1');
      expect(idsOf((await call(u1, 'GET', '/academy/courses')).body)).toEqual(['C1', 'C2']);
      const detail = await call(u1, 'GET', '/academy/courses/CD');
      expect(detail.status).toBe(404);
      expect(detail.body.message).toBe('Không tìm thấy khoá học.');
      const admin = (await call(ADMIN, 'GET', '/admin/academy/courses')).body;
      expect(idsOf(admin)).toEqual(['C1', 'C2', 'CD']);
      expect(idsOf(admin[2].lessons)).toEqual(['LD']);
    });

    it('khoá mới tạo mặc định chưa đăng: người học chưa thấy cho tới khi quản trị bật isPublished, tắt lại thì biến mất', async () => {
      const u1 = learner('u1');
      const created = await call(ADMIN, 'POST', '/admin/academy/courses', { title: 'Khoá mới' });
      expect(created.status).toBe(201);
      expect(created.body.isPublished).toBe(false);
      const id = created.body.id as string;
      expect(idsOf((await call(u1, 'GET', '/academy/courses')).body)).not.toContain(id);
      expect((await call(u1, 'GET', `/academy/courses/${id}`)).status).toBe(404);

      await call(MARKETING_STAFF, 'PATCH', `/admin/academy/courses/${id}`, { isPublished: true });
      expect(idsOf((await call(u1, 'GET', '/academy/courses')).body)).toContain(id);
      expect((await call(u1, 'GET', `/academy/courses/${id}`)).status).toBe(200);

      await call(ADMIN, 'PATCH', `/admin/academy/courses/${id}`, { isPublished: false });
      expect(idsOf((await call(u1, 'GET', '/academy/courses')).body)).not.toContain(id);
      expect((await call(u1, 'GET', `/academy/courses/${id}`)).status).toBe(404);
    });
  });

  describe('quản trị: id lạ, thứ tự bài, dữ liệu gửi lên', () => {
    it.each<[string, string, string, unknown?]>([
      ['sửa khoá', 'PATCH', '/admin/academy/courses/NOPE', { title: 'x' }],
      ['xoá khoá', 'DELETE', '/admin/academy/courses/NOPE', undefined],
      ['sửa bài', 'PATCH', '/admin/academy/lessons/NOPE', { title: 'x' }],
      ['xoá bài', 'DELETE', '/admin/academy/lessons/NOPE', undefined],
    ])('%s với id không có: 404 (không phải 500), dữ liệu không đổi', async (_name, method, path, body) => {
      const before = snap();
      const res = await call(ADMIN, method, path, body);
      expect(res.status).toBe(404);
      expect(snap()).toBe(before);
    });

    it('thêm bài vào khoá không có: lỗi phía khách (4xx, không phải 500), không sinh bài mồ côi', async () => {
      const before = snap();
      const res = await call(ADMIN, 'POST', '/admin/academy/courses/NOPE/lessons', { title: 'Bài', contentType: 'ARTICLE' });
      expect([400, 404]).toContain(res.status);
      expect(snap()).toBe(before);
    });

    it('bài thêm sau xếp theo sortOrder rồi theo giờ tạo; không truyền sortOrder là 0', async () => {
      await call(ADMIN, 'POST', '/admin/academy/courses/C1/lessons', { title: 'Bài B', contentType: 'ARTICLE', sortOrder: 5 });
      const a = await call(ADMIN, 'POST', '/admin/academy/courses/C1/lessons', { title: 'Bài A', contentType: 'VIDEO' });
      expect(a.status).toBe(201);
      expect(a.body.sortOrder).toBe(0);
      const c1 = (await call(ADMIN, 'GET', '/admin/academy/courses')).body[0];
      expect(c1.lessons.map((l: { title: string }) => l.title)).toEqual(['Bài 1', 'Bài A', 'Bài 2', 'Bài 3', 'Bài B']);
    });

    it.each<[string, string, string, unknown]>([
      ['tên khoá toàn khoảng trắng', 'POST', '/admin/academy/courses', { title: '   ' }],
      ['isPublished là chuỗi', 'POST', '/admin/academy/courses', { title: 'X', isPublished: 'true' }],
      ['gửi kèm id', 'POST', '/admin/academy/courses', { title: 'X', id: 'C-evil' }],
      ['sortOrder âm', 'POST', '/admin/academy/courses', { title: 'X', sortOrder: -1 }],
      ['sortOrder lẻ', 'POST', '/admin/academy/courses', { title: 'X', sortOrder: 1.5 }],
      ['sửa khoá: isPublished null', 'PATCH', '/admin/academy/courses/C1', { isPublished: null }],
      ['sửa khoá: gửi createdAt', 'PATCH', '/admin/academy/courses/C1', { createdAt: '2020-01-01' }],
      ['thêm bài: contentType lạ', 'POST', '/admin/academy/courses/C1/lessons', { title: 'X', contentType: 'QUIZ' }],
      ['thêm bài: thiếu contentType', 'POST', '/admin/academy/courses/C1/lessons', { title: 'X' }],
      ['thêm bài: gửi courseId trong body', 'POST', '/admin/academy/courses/C1/lessons', { title: 'X', contentType: 'VIDEO', courseId: 'C2' }],
      ['sửa bài: chuyển sang khoá khác bằng courseId', 'PATCH', '/admin/academy/lessons/L1', { courseId: 'C2' }],
      ['sửa bài: contentType null', 'PATCH', '/admin/academy/lessons/L1', { contentType: null }],
    ])('dữ liệu sai bị 400 và không ghi: %s', async (_name, method, path, body) => {
      const before = snap();
      const res = await call(ADMIN, method, path, body);
      expect(res.status).toBe(400);
      expect(snap()).toBe(before);
    });
  });

  describe('R11 T-ACADEMY-FIX: tiến độ chỉ ghi cho bài có thật của khoá đã đăng; xoá dọn tiến độ', () => {
    it('completeLesson với id bài không tồn tại: 404 và KHÔNG ghi dòng tiến độ', async () => {
      const before = snap();
      const res = await complete(learner('u1'), 'KHONG-CO');
      expect(res.status).toBe(404);
      expect(snap()).toBe(before);
    });

    it('completeLesson bài của khoá CHƯA ĐĂNG: 404 như getCourse, không ghi tiến độ', async () => {
      const before = snap();
      const res = await complete(learner('u1'), 'LD');
      expect(res.status).toBe(404);
      expect(snap()).toBe(before);
    });

    it('bài của khoá đã đăng vẫn đánh dấu được, chạy hai lần chỉ một dòng', async () => {
      expect((await complete(learner('u1'), 'L1')).body).toEqual({ ok: true });
      expect((await complete(learner('u1'), 'L1')).body).toEqual({ ok: true });
      expect(state.db.progress.filter((r) => r.lessonId === 'L1')).toHaveLength(1);
    });

    it('xoá bài: dọn dòng tiến độ của đúng bài đó (mọi người dùng), tiến độ bài khác giữ nguyên', async () => {
      await complete(learner('u1'), 'L1');
      await complete(learner('u2'), 'L1');
      await complete(learner('u1'), 'L2');
      expect((await call(ADMIN, 'DELETE', '/admin/academy/lessons/L1')).status).toBeLessThan(300);
      expect(state.db.progress.map((r) => [r.userId, r.lessonId])).toEqual([['u1', 'L2']]);
    });

    it('xoá khoá: dọn dòng tiến độ của mọi bài trong khoá, khoá khác giữ nguyên', async () => {
      await complete(learner('u1'), 'L1');
      await complete(learner('u1'), 'L3');
      await complete(learner('u1'), 'L4');
      expect((await call(ADMIN, 'DELETE', '/admin/academy/courses/C1')).status).toBeLessThan(300);
      expect(state.db.progress.map((r) => [r.userId, r.lessonId])).toEqual([['u1', 'L4']]);
    });

    it('xoá bài/khoá không tồn tại: 404 và không đụng tiến độ nào', async () => {
      await complete(learner('u1'), 'L1');
      const before = snap();
      expect((await call(ADMIN, 'DELETE', '/admin/academy/lessons/KHONG-CO')).status).toBe(404);
      expect((await call(ADMIN, 'DELETE', '/admin/academy/courses/KHONG-CO')).status).toBe(404);
      expect(snap()).toBe(before);
    });
  });
});
