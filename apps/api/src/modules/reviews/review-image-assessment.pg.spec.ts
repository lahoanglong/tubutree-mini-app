/**
 * Chạy thật trên Postgres tạm: `TEST_PG_URL=postgresql://... npx jest review-image-assessment.pg`. Không có biến thì bỏ qua (CI thường không có DB).
 * Áp TOÀN BỘ migration (prisma migrate deploy) lên DB trống, rồi kiểm ràng buộc và đua ghi song song bằng PrismaClient thật.
 */
import { execSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import { ReviewImageAssessmentService } from './review-image-assessment.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';

const URL = process.env.TEST_PG_URL;
const d = URL ? describe : describe.skip;

d('review_image_assessments trên Postgres thật', () => {
  let db: PrismaClient;
  let svc: ReviewImageAssessmentService;
  const KEY = 'abcdef0123';

  beforeAll(async () => {
    execSync('npx prisma migrate deploy', { env: { ...process.env, DATABASE_URL: URL }, stdio: 'pipe', cwd: `${__dirname}/../../..` });
    db = new PrismaClient({ datasources: { db: { url: URL } } });
    const config = { get: async () => true } as unknown as SystemConfigService;
    svc = new ReviewImageAssessmentService(db as unknown as PrismaService, config);
  }, 300_000);
  afterAll(async () => {
    await db?.$disconnect();
  });

  let seq = 0;
  async function makeReview(images: string[]): Promise<string> {
    seq += 1;
    const user = await db.user.create({ data: { email: `w355-${seq}-${Date.now()}@t.vn`, name: 'T' } as never });
    const product = await db.product.create({ data: { name: `P${seq}`, slug: `w355-p-${seq}-${Date.now()}`, basePrice: 1000 } as never });
    const r = await db.review.create({ data: { userId: user.id, productId: product.id, rating: 5, images, imageVersions: images } as never });
    return r.id;
  }

  it('migration tạo bảng, unique (reviewId, imageKey) chặn hai dòng', async () => {
    const reviewId = await makeReview([KEY]);
    await db.reviewImageAssessment.create({ data: { reviewId, imageKey: KEY } });
    await expect(db.reviewImageAssessment.create({ data: { reviewId, imageKey: KEY } })).rejects.toThrow();
  });

  it('CHECK: quyết định không có người quyết bị DB từ chối', async () => {
    const reviewId = await makeReview(['k-check']);
    await expect(db.reviewImageAssessment.create({ data: { reviewId, imageKey: 'k-check', decision: 'APPROVED' } })).rejects.toThrow();
  });

  it('AI ghi rồi ghi lại: cập nhật; người quyết xong thì AI không đè (kể cả 50 lượt song song)', async () => {
    const reviewId = await makeReview([KEY]);
    expect(await svc.recordAi({ reviewId, imageKey: KEY, verdict: 'NEEDS_REVIEW' })).toBe('written');
    expect(await svc.recordAi({ reviewId, imageKey: KEY, verdict: 'SUITABLE' })).toBe('written');
    await svc.decide('admin-1', reviewId, KEY, 'REJECTED');
    const results = await Promise.all(Array.from({ length: 50 }, (_, i) => svc.recordAi({ reviewId, imageKey: KEY, verdict: i % 2 ? 'SUITABLE' : 'UNSUITABLE' })));
    expect(new Set(results)).toEqual(new Set(['kept_human_decision']));
    const row = await db.reviewImageAssessment.findUniqueOrThrow({ where: { reviewId_imageKey: { reviewId, imageKey: KEY } } });
    expect(row).toMatchObject({ decision: 'REJECTED', decidedBy: 'admin-1', aiVerdict: 'SUITABLE' });
  });

  it('đua: AI và người quyết cùng lúc trên dòng mới, quyết định của người LUÔN còn, đúng một dòng', async () => {
    for (let i = 0; i < 20; i++) {
      const key = `race-${i}`;
      const reviewId = await makeReview([key]);
      await Promise.all([
        ...Array.from({ length: 10 }, () => svc.recordAi({ reviewId, imageKey: key, verdict: 'UNSUITABLE' })),
        svc.decide('admin-2', reviewId, key, 'APPROVED'),
        ...Array.from({ length: 10 }, () => svc.recordAi({ reviewId, imageKey: key, verdict: 'NEEDS_REVIEW' })),
      ]);
      const rows = await db.reviewImageAssessment.findMany({ where: { reviewId } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ decision: 'APPROVED', decidedBy: 'admin-2' });
    }
  });

  it('người đổi ý được; đọc đánh giá thường không có khoá mới', async () => {
    const reviewId = await makeReview([KEY]);
    await svc.decide('a', reviewId, KEY, 'APPROVED');
    await svc.decide('b', reviewId, KEY, 'REJECTED');
    expect(await db.reviewImageAssessment.findFirst({ where: { reviewId } })).toMatchObject({ decision: 'REJECTED', decidedBy: 'b' });
    const plain = await db.review.findUniqueOrThrow({ where: { id: reviewId } });
    expect(Object.keys(plain)).not.toContain('imageAssessments');
  });
});
