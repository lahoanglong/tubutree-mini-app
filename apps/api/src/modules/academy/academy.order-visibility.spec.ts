import 'reflect-metadata';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { PrismaService } from '../../prisma/prisma.service';
import { AcademyAdminController } from './academy-admin.controller';
import { AcademyController } from './academy.controller';
import { AcademyService } from './academy.service';

/**
 * Academy: lọc ẩn/hiện, thứ tự (sortOrder rồi giờ tạo), tiến độ tách theo người học, nối controller với service, quyền theo vai trò.
 * Service chạy THẬT trên kho giả có lọc `where`, sắp `orderBy` (cả bài lồng trong khoá) và `in` của tiến độ. Không đụng completeLesson,
 * deleteCourse, deleteLesson (đang được sửa ở nhánh gom khác).
 */

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type OrderBy = Record<string, 'asc' | 'desc'>[];
type Args = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const T0 = new Date('2026-01-01T00:00:00.000Z');
const at = (n: number) => new Date(T0.getTime() + n * 60_000);

function sortRows(rows: Row[], orderBy: OrderBy = []): Row[] {
  return [...rows].sort((a, b) => {
    for (const clause of orderBy) {
      const [field, dir] = Object.entries(clause)[0]!;
      const diff = Number(a[field]) - Number(b[field]);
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

const course = (id: string, sortOrder: number, isPublished: boolean, minute: number): Row => ({
  id,
  title: `Khoá ${id}`,
  description: null,
  coverUrl: null,
  sortOrder,
  isPublished,
  createdAt: at(minute),
  updatedAt: at(minute),
});
const lesson = (id: string, courseId: string, sortOrder: number, minute: number): Row => ({
  id,
  courseId,
  title: `Bài ${id}`,
  contentType: 'ARTICLE',
  videoUrl: null,
  body: `Nội dung ${id}`,
  sortOrder,
  createdAt: at(minute),
});

// Chèn KHÁC thứ tự mong đợi: thiếu tiêu chí phụ createdAt thì thứ tự rơi về thứ tự chèn và ca sắp xếp đỏ.
function fixtures() {
  return {
    courses: [
      course('K3', 0, true, 3),
      course('KD', 0, false, 0),
      course('K9', 9, true, 5),
      course('K1', 0, true, 1),
      course('K2', 0, true, 2),
      course('K5', 5, true, 4),
    ],
    lessons: [
      lesson('L3', 'K1', 0, 3),
      lesson('L9', 'K1', 9, 5),
      lesson('L1', 'K1', 0, 1),
      lesson('L2', 'K1', 0, 2),
      lesson('L5', 'K1', 5, 4),
      lesson('LD', 'KD', 0, 1),
      lesson('LX', 'K2', 0, 1),
    ],
    progress: [] as Row[],
  };
}

function makeStore(db = fixtures()) {
  const shape = (c: Row, include?: Args): Row => {
    const inc = include?.lessons as Args | undefined;
    if (!inc) return { ...c };
    const lessons = sortRows(db.lessons.filter((l) => l.courseId === c.id), inc.orderBy).map((l) =>
      inc.select ? Object.fromEntries(Object.entries(inc.select).filter(([, on]) => on).map(([k]) => [k, l[k]])) : { ...l },
    );
    return { ...c, lessons };
  };
  const prisma = {
    course: {
      findMany: jest.fn(async ({ where, orderBy, include }: Args) =>
        sortRows(db.courses.filter((c) => matches(c, where)), orderBy).map((c) => shape(c, include)),
      ),
      findUnique: jest.fn(async ({ where, include }: Args) => {
        const c = db.courses.find((r) => r.id === where.id);
        return c ? shape(c, include) : null;
      }),
      create: jest.fn(),
      update: jest.fn(async ({ where, data }: Args) => {
        const c = db.courses.find((r) => r.id === where.id)!;
        Object.assign(c, data);
        return { ...c };
      }),
      delete: jest.fn(),
    },
    lesson: {
      create: jest.fn(),
      update: jest.fn(async ({ where, data }: Args) => {
        const l = db.lessons.find((r) => r.id === where.id)!;
        Object.assign(l, data);
        return { ...l };
      }),
      delete: jest.fn(),
    },
    userLessonProgress: {
      findMany: jest.fn(async ({ where, select }: Args) =>
        db.progress.filter((r) => matches(r, where)).map((r) => (select ? { lessonId: r.lessonId } : { ...r })),
      ),
      upsert: jest.fn(),
    },
  };
  return { db, prisma, svc: new AcademyService(prisma as unknown as PrismaService) };
}

const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

describe('Academy: ẩn/hiện khoá với người học', () => {
  it('người học chỉ thấy khoá đã đăng, xếp theo sortOrder rồi giờ tạo; khoá nháp không lọt', async () => {
    const { svc } = makeStore();
    const out = await svc.listCourses('u1');
    expect(ids(out)).toEqual(['K1', 'K2', 'K3', 'K5', 'K9']);
    expect(JSON.stringify(out)).not.toContain('KD');
  });

  it('danh sách người học không kèm nội dung bài: chỉ đếm, không có mảng lessons, body, videoUrl', async () => {
    const { svc } = makeStore();
    const out = await svc.listCourses('u1');
    expect(out[0]).toMatchObject({ id: 'K1', lessonCount: 5 });
    expect(out.every((c) => !('lessons' in c))).toBe(true);
    expect(JSON.stringify(out)).not.toContain('Nội dung');
  });

  it('quản trị thấy cả khoá nháp, cùng thứ tự sortOrder rồi giờ tạo', async () => {
    const { svc } = makeStore();
    const out = await svc.adminListCourses();
    // KD (sortOrder 0, phút 0) đứng đầu nhóm 0 vì tạo sớm nhất.
    expect(ids(out)).toEqual(['KD', 'K1', 'K2', 'K3', 'K5', 'K9']);
  });

  it('khoá nháp: người học nhận 404 ở chi tiết, quản trị (isAdmin) thấy cả bài', async () => {
    const { svc } = makeStore();
    await expect(svc.getCourse('u1', 'KD')).rejects.toThrow('Không tìm thấy khoá học.');
    const admin = await svc.getCourse('adm', 'KD', true);
    expect(ids(admin.lessons as { id: string }[])).toEqual(['LD']);
  });

  it('bật/tắt isPublished qua updateCourse: khoá hiện rồi biến khỏi danh sách người học', async () => {
    const { svc } = makeStore();
    await svc.updateCourse('KD', { isPublished: true });
    expect(ids(await svc.listCourses('u1'))).toContain('KD');
    await svc.updateCourse('KD', { isPublished: false });
    expect(ids(await svc.listCourses('u1'))).not.toContain('KD');
    await expect(svc.getCourse('u1', 'KD')).rejects.toThrow('Không tìm thấy khoá học.');
  });
});

describe('Academy: thứ tự khoá và bài', () => {
  it('chi tiết khoá: bài xếp theo sortOrder rồi giờ tạo, trùng sortOrder thì bài tạo trước đứng trước', async () => {
    const { svc } = makeStore();
    const out = await svc.getCourse('u1', 'K1');
    expect(ids(out.lessons as { id: string }[])).toEqual(['L1', 'L2', 'L3', 'L5', 'L9']);
  });

  it('danh sách quản trị: bài lồng trong từng khoá cũng xếp sortOrder rồi giờ tạo', async () => {
    const { svc } = makeStore();
    const out = await svc.adminListCourses();
    const k1 = out.find((c: { id: string }) => c.id === 'K1')!;
    expect(ids(k1.lessons as { id: string }[])).toEqual(['L1', 'L2', 'L3', 'L5', 'L9']);
  });

  it('đổi thứ tự khoá: sortOrder gửi lên (kể cả 0) được ghi nguyên, các trường khác không bị đụng', async () => {
    const { svc, prisma } = makeStore();
    await svc.updateCourse('K9', { sortOrder: 0 });
    expect(prisma.course.update).toHaveBeenLastCalledWith({ where: { id: 'K9' }, data: { sortOrder: 0 } });
    // K9 tạo phút 5, sau K3 (phút 3): vào nhóm 0 thì đứng cuối nhóm, K5 (sortOrder 5) xuống cuối cùng.
    expect(ids(await svc.listCourses('u1'))).toEqual(['K1', 'K2', 'K3', 'K9', 'K5']);
  });

  it('đổi thứ tự bài: sortOrder gửi lên (kể cả 0) được ghi nguyên và đưa bài từ nhóm 9 vào nhóm 0', async () => {
    const { svc, prisma } = makeStore();
    await svc.updateLesson('L9', { sortOrder: 0 });
    expect(prisma.lesson.update).toHaveBeenLastCalledWith({ where: { id: 'L9' }, data: { sortOrder: 0 } });
    const out = await svc.getCourse('u1', 'K1');
    // L9 tạo phút 5, sau L3 (phút 3): vào nhóm 0 thì đứng cuối nhóm, L5 (sortOrder 5) xuống cuối cùng.
    expect(ids(out.lessons as { id: string }[])).toEqual(['L1', 'L2', 'L3', 'L9', 'L5']);
  });

  it('sửa isPublished hoặc sortOrder không làm mất mô tả/ảnh bìa: khoá không có trường thì cột giữ nguyên', async () => {
    const { svc, prisma } = makeStore();
    await svc.updateCourse('K1', { isPublished: false });
    expect(prisma.course.update).toHaveBeenLastCalledWith({ where: { id: 'K1' }, data: { isPublished: false } });
    await svc.updateCourse('K1', { isPublished: true });
    expect(prisma.course.update).toHaveBeenLastCalledWith({ where: { id: 'K1' }, data: { isPublished: true } });
  });
});

describe('Academy: tiến độ tách theo người học', () => {
  function withProgress() {
    const s = makeStore();
    s.db.progress.push({ userId: 'ua', lessonId: 'L1' }, { userId: 'ua', lessonId: 'L2' }, { userId: 'ub', lessonId: 'LX' });
    return s;
  }

  it('danh sách khoá: câu đọc tiến độ lọc theo ĐÚNG người gọi và chỉ bài của các khoá đang hiện', async () => {
    const { svc, prisma } = withProgress();
    await svc.listCourses('ua');
    const where = prisma.userLessonProgress.findMany.mock.calls[0]![0].where as { userId: string; lessonId: { in: string[] } };
    expect(where.userId).toBe('ua');
    expect([...where.lessonId.in].sort()).toEqual(['L1', 'L2', 'L3', 'L5', 'L9', 'LX']);
    expect(where.lessonId.in).not.toContain('LD');
  });

  it('người này học xong không làm người kia thấy đã học (danh sách và chi tiết)', async () => {
    const { svc } = withProgress();
    const ua = await svc.listCourses('ua');
    const uc = await svc.listCourses('uc');
    expect(ua.find((c) => c.id === 'K1')).toMatchObject({ completedCount: 2, lessonCount: 5, isCompleted: false });
    expect(uc.find((c) => c.id === 'K1')).toMatchObject({ completedCount: 0 });
    expect(uc.find((c) => c.id === 'K2')).toMatchObject({ completedCount: 0 });
    expect((await svc.getCourse('uc', 'K1')).completedLessonIds).toEqual([]);
    expect((await svc.getCourse('ua', 'K1')).completedLessonIds.sort()).toEqual(['L1', 'L2']);
    expect((await svc.getCourse('ub', 'K2')).completedLessonIds).toEqual(['LX']);
  });

  it('chi tiết khoá: câu đọc tiến độ chỉ hỏi bài thuộc khoá đó, không kéo tiến độ khoá khác', async () => {
    const { svc, prisma } = withProgress();
    await svc.getCourse('ua', 'K2');
    expect(prisma.userLessonProgress.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { userId: 'ua', lessonId: { in: ['LX'] } } }),
    );
  });

  it('không có khoá hay bài nào: không gọi đọc tiến độ', async () => {
    const { svc, prisma, db } = makeStore();
    db.courses.length = 0;
    expect(await svc.listCourses('ua')).toEqual([]);
    expect(prisma.userLessonProgress.findMany).not.toHaveBeenCalled();
  });
});

describe('Academy: controller nối đúng với service', () => {
  it('AcademyController.listCourses là danh sách NGƯỜI HỌC: kho nhận where isPublished=true, không phải bản quản trị', async () => {
    const { svc, prisma } = makeStore();
    const out = await new AcademyController(svc).listCourses('u1');
    expect(prisma.course.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { isPublished: true } }));
    expect(ids(out)).not.toContain('KD');
  });

  it('AcademyAdminController.listCourses là danh sách quản trị: không lọc isPublished, thấy khoá nháp', async () => {
    const { svc, prisma } = makeStore();
    const out = await new AcademyAdminController(svc).listCourses();
    expect(prisma.course.findMany.mock.calls[0]![0].where).toBeUndefined();
    expect(ids(out)).toContain('KD');
  });

  it('AcademyController.getCourse chỉ chuyển (userId, id), không bao giờ bật isAdmin: khoá nháp vẫn 404 qua route người học', async () => {
    const getCourse = jest.fn().mockResolvedValue({ id: 'K1' });
    await new AcademyController({ getCourse } as never).getCourse('u1', 'K1');
    expect(getCourse).toHaveBeenCalledWith('u1', 'K1');
    expect(getCourse.mock.calls[0]).toHaveLength(2);

    const { svc } = makeStore();
    await expect(new AcademyController(svc).getCourse('u1', 'KD')).rejects.toThrow('Không tìm thấy khoá học.');
  });

  it('AcademyAdminController: chuyển đúng thứ tự tham số (id trước, thân sau; courseId trước khi thêm bài)', async () => {
    const academy = {
      createCourse: jest.fn().mockResolvedValue({}),
      updateCourse: jest.fn().mockResolvedValue({}),
      addLesson: jest.fn().mockResolvedValue({}),
      updateLesson: jest.fn().mockResolvedValue({}),
      deleteCourse: jest.fn().mockResolvedValue({ ok: true }),
      deleteLesson: jest.fn().mockResolvedValue({ ok: true }),
    };
    const c = new AcademyAdminController(academy as never);
    const course = { title: 'Khoá mới' } as never;
    const les = { title: 'Bài mới', contentType: 'ARTICLE' } as never;
    await c.createCourse(course);
    await c.updateCourse('K1', { isPublished: true });
    await c.addLesson('K1', les);
    await c.updateLesson('L1', { sortOrder: 2 });
    await c.deleteCourse('K2');
    await c.deleteLesson('L2');
    expect(academy.createCourse).toHaveBeenCalledWith(course);
    expect(academy.updateCourse).toHaveBeenCalledWith('K1', { isPublished: true });
    expect(academy.addLesson).toHaveBeenCalledWith('K1', les);
    expect(academy.updateLesson).toHaveBeenCalledWith('L1', { sortOrder: 2 });
    expect(academy.deleteCourse).toHaveBeenCalledWith('K2');
    expect(academy.deleteLesson).toHaveBeenCalledWith('L2');
  });
});

describe('Academy: quyền theo vai trò, RolesGuard thật trên từng route', () => {
  type Who = { sub: string; role: 'CUSTOMER' | 'AFFILIATE' | 'DEALER' | 'STAFF' | 'ADMIN'; staffPermissions?: string[] };

  function allows(controller: new (...a: never[]) => object, handler: string, user: Who | undefined): boolean {
    const ctx = {
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
      getHandler: () => (controller.prototype as Record<string, unknown>)[handler],
      getClass: () => controller,
    } as unknown as ExecutionContext;
    try {
      return new RolesGuard(new Reflector()).canActivate(ctx);
    } catch (e) {
      if (e instanceof ForbiddenException) return false;
      throw e;
    }
  }

  const learnerHandlers = ['listCourses', 'getCourse', 'completeLesson'];
  const adminHandlers = ['listCourses', 'createCourse', 'updateCourse', 'deleteCourse', 'addLesson', 'updateLesson', 'deleteLesson'];

  it.each<[string, Who]>([
    ['CTV (AFFILIATE)', { sub: 'u', role: 'AFFILIATE' }],
    ['đại lý (DEALER)', { sub: 'u', role: 'DEALER' }],
    ['STAFF chưa có nhóm', { sub: 'u', role: 'STAFF' }],
    ['STAFF nhóm rỗng', { sub: 'u', role: 'STAFF', staffPermissions: [] }],
    ['STAFF nhóm CSKH', { sub: 'u', role: 'STAFF', staffPermissions: ['CSKH'] }],
    ['ADMIN', { sub: 'u', role: 'ADMIN' }],
  ])('người học: %s vào được cả 3 route Academy', (_n, who) => {
    for (const h of learnerHandlers) expect(allows(AcademyController, h, who)).toBe(true);
  });

  it.each<[string, Who | undefined]>([
    ['khách thường (CUSTOMER)', { sub: 'u', role: 'CUSTOMER' }],
    ['không có người dùng trong request', undefined],
  ])('người học: %s bị chặn ở cả 3 route Academy', (_n, who) => {
    for (const h of learnerHandlers) expect(allows(AcademyController, h, who)).toBe(false);
  });

  it.each<[string, Who]>([
    ['ADMIN', { sub: 'u', role: 'ADMIN' }],
    ['STAFF nhóm MARKETING', { sub: 'u', role: 'STAFF', staffPermissions: ['MARKETING'] }],
    ['STAFF nhóm CSKH + MARKETING', { sub: 'u', role: 'STAFF', staffPermissions: ['CSKH', 'MARKETING'] }],
  ])('quản trị Academy: %s sửa được cả 7 route', (_n, who) => {
    for (const h of adminHandlers) expect(allows(AcademyAdminController, h, who)).toBe(true);
  });

  it.each<[string, Who | undefined]>([
    ['khách thường', { sub: 'u', role: 'CUSTOMER' }],
    ['CTV (AFFILIATE)', { sub: 'u', role: 'AFFILIATE' }],
    ['đại lý (DEALER)', { sub: 'u', role: 'DEALER' }],
    ['STAFF chưa có nhóm', { sub: 'u', role: 'STAFF' }],
    ['STAFF nhóm rỗng', { sub: 'u', role: 'STAFF', staffPermissions: [] }],
    ['STAFF chỉ CSKH, KHO, KE_TOAN', { sub: 'u', role: 'STAFF', staffPermissions: ['CSKH', 'KHO', 'KE_TOAN'] }],
    ['không có người dùng trong request', undefined],
  ])('quản trị Academy: %s bị chặn ở cả 7 route', (_n, who) => {
    for (const h of adminHandlers) expect(allows(AcademyAdminController, h, who)).toBe(false);
  });
});
