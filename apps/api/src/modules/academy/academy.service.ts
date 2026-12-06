import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { publicImage } from '../../common/public-image';

export type LessonContentType = 'VIDEO' | 'ARTICLE';

export interface CreateCourseInput {
  title: string;
  description?: string;
  coverUrl?: string;
  sortOrder?: number;
  isPublished?: boolean;
}

export type UpdateCourseInput = Partial<CreateCourseInput>;

export interface CreateLessonInput {
  title: string;
  contentType: LessonContentType;
  videoUrl?: string;
  body?: string;
  sortOrder?: number;
}

export type UpdateLessonInput = Partial<CreateLessonInput>;

/**
 * CTV Academy — khoá học/bài học đào tạo CTV (onboarding/kỹ năng bán hàng),
 * theo dõi tiến độ học theo từng user. Phạm vi hiện tại: courses → lessons →
 * progress (chưa có quiz/chứng chỉ).
 */
@Injectable()
export class AcademyService {
  constructor(private readonly prisma: PrismaService) {}

  /** User: danh sách khoá đang publish, kèm tiến độ học của user. */
  async listCourses(userId: string) {
    const courses = await this.prisma.course.findMany({
      where: { isPublished: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      include: { lessons: { select: { id: true } } },
    });

    const lessonIds = courses.flatMap((c: { lessons: { id: string }[] }) => c.lessons.map((l) => l.id));
    const completedIds = await this.completedLessonIdSet(userId, lessonIds);

    return courses.map((c: { id: string; lessons: { id: string }[]; [k: string]: unknown }) => {
      const { lessons, ...rest } = c;
      const lessonCount = lessons.length;
      const completedCount = lessons.filter((l) => completedIds.has(l.id)).length;
      return {
        ...rest,
        ...('coverUrl' in rest ? { coverUrl: publicImage('academy', c.id, 'cover', rest.coverUrl as string | null | undefined) } : {}),
        lessonCount,
        completedCount,
        isCompleted: lessonCount > 0 && completedCount === lessonCount,
      };
    });
  }

  /** User (hoặc admin): chi tiết khoá + bài học + các bài user đã hoàn thành. */
  async getCourse(userId: string, courseId: string, isAdmin = false) {
    const course = await this.prisma.course.findUnique({
      where: { id: courseId },
      // Tiebreaker createdAt: nhiều lesson cùng sortOrder=0 (mặc định addLesson không truyền
      // sortOrder) trước đây không có thứ tự phụ ổn định giữa các lần load — chỉ sort theo
      // sortOrder, hàng cùng giá trị phụ thuộc thứ tự vật lý/kế hoạch truy vấn (không đảm bảo).
      include: { lessons: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] } },
    });
    if (!course) throw new NotFoundException('Không tìm thấy khoá học.');
    if (!course.isPublished && !isAdmin) throw new NotFoundException('Không tìm thấy khoá học.');

    const lessonIds = (course.lessons as { id: string }[]).map((l) => l.id);
    const completedIds = await this.completedLessonIdSet(userId, lessonIds);

    return {
      ...course,
      // Quản trị cần ảnh nguyên bản để sửa; khách chỉ nhận đường dẫn tới endpoint ảnh.
      ...(isAdmin ? {} : { coverUrl: publicImage('academy', course.id, 'cover', course.coverUrl) }),
      completedLessonIds: [...completedIds],
    };
  }

  /** User: đánh dấu đã học xong 1 bài — idempotent (upsert theo unique [userId, lessonId]). */
  async completeLesson(userId: string, lessonId: string) {
    // Khoá nháp trả 404 như khoá không có: khách không dò được id bài của khoá chưa đăng.
    const lesson = await this.prisma.lesson.findFirst({ where: { id: lessonId, course: { isPublished: true } }, select: { id: true } });
    if (!lesson) throw new NotFoundException('Không tìm thấy bài học.');
    await this.prisma.userLessonProgress.upsert({
      where: { userId_lessonId: { userId, lessonId } },
      create: { userId, lessonId },
      update: {},
    });
    return { ok: true };
  }

  private async completedLessonIdSet(userId: string, lessonIds: string[]): Promise<Set<string>> {
    if (lessonIds.length === 0) return new Set();
    const rows = await this.prisma.userLessonProgress.findMany({
      where: { userId, lessonId: { in: lessonIds } },
      select: { lessonId: true },
    });
    return new Set(rows.map((r: { lessonId: string }) => r.lessonId));
  }

  // ── Admin ────────────────────────────────────────────

  /** Admin: toàn bộ course (gồm cả chưa publish), kèm lessons để quản lý. */
  adminListCourses() {
    return this.prisma.course.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      // Tiebreaker createdAt: nhiều lesson cùng sortOrder=0 (mặc định addLesson không truyền
      // sortOrder) trước đây không có thứ tự phụ ổn định giữa các lần load — chỉ sort theo
      // sortOrder, hàng cùng giá trị phụ thuộc thứ tự vật lý/kế hoạch truy vấn (không đảm bảo).
      include: { lessons: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] } },
    });
  }

  createCourse(dto: CreateCourseInput) {
    return this.prisma.course.create({
      data: {
        title: dto.title,
        description: dto.description ?? null,
        coverUrl: dto.coverUrl ?? null,
        sortOrder: dto.sortOrder ?? 0,
        isPublished: dto.isPublished ?? false,
      },
    });
  }

  /** Mô tả và ảnh bìa gửi chuỗi rỗng là admin xoá trắng: ghi null như lúc tạo khoá không có hai trường này. Không gửi trường thì giữ nguyên cột. */
  updateCourse(id: string, dto: UpdateCourseInput) {
    const { description, coverUrl, ...rest } = dto;
    return this.prisma.course.update({
      where: { id },
      data: {
        ...rest,
        ...(description !== undefined ? { description: description === '' ? null : description } : {}),
        ...(coverUrl !== undefined ? { coverUrl: coverUrl === '' ? null : coverUrl } : {}),
      },
    });
  }

  async deleteCourse(id: string) {
    // Dọn tiến độ cùng giao dịch (bảng tiến độ không có cascade): course.delete lỗi (không có khoá) thì deleteMany cũng được huỷ.
    await this.prisma.$transaction(async (tx) => {
      const lessons = await tx.lesson.findMany({ where: { courseId: id }, select: { id: true } });
      await tx.userLessonProgress.deleteMany({ where: { lessonId: { in: lessons.map((l) => l.id) } } });
      await tx.course.delete({ where: { id } });
    });
    return { ok: true };
  }

  addLesson(courseId: string, dto: CreateLessonInput) {
    return this.prisma.lesson.create({
      data: {
        courseId,
        title: dto.title,
        contentType: dto.contentType,
        videoUrl: dto.videoUrl ?? null,
        body: dto.body ?? null,
        sortOrder: dto.sortOrder ?? 0,
      },
    });
  }

  updateLesson(id: string, dto: UpdateLessonInput) {
    return this.prisma.lesson.update({ where: { id }, data: dto });
  }

  async deleteLesson(id: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.userLessonProgress.deleteMany({ where: { lessonId: id } });
      await tx.lesson.delete({ where: { id } });
    });
    return { ok: true };
  }
}
