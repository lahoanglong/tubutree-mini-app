/**
 * Chạy thật trên Postgres tạm: `TEST_PG_URL=postgresql://... npx jest review-image-assessment.pg`. Không có biến thì bỏ qua (CI thường không có DB).
 * Từ chối chạy nếu tên DB không chứa "temp" hoặc "test" (spec áp migration và ghi dòng thử). Áp TOÀN BỘ migration (prisma migrate deploy) lên DB trống.
 */
import { execSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import { ReviewImageAssessmentService } from './review-image-assessment.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';

const URL = process.env.TEST_PG_URL;
const dbName = URL ? new globalThis.URL(URL).pathname.replace(/^\//, '') : '';
if (URL && !/temp|test/i.test(dbName)) throw new Error(`TEST_PG_URL trỏ tới DB "${dbName}": chỉ chạy trên DB tạm (tên chứa temp hoặc test).`);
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
    const tag = `w355-${seq}-${Date.now()}`;
    const user = await db.user.create({ data: { referralCode: tag.toUpperCase().slice(0, 20), email: `${tag}@t.vn` } });
    const product = await db.product.create({ data: { name: `P ${tag}`, slug: tag, brand: 'T', description: 'd', basePrice: 1000 } });
    const r = await db.review.create({ data: { userId: user.id, productId: product.id, rating: 5, images, imageVersions: images } });
    return r.id;
  }
  const rowOf = (reviewId: string, imageKey = KEY) => db.reviewImageAssessment.findUniqueOrThrow({ where: { reviewId_imageKey: { reviewId, imageKey } } });

  it('migration tạo bảng; unique (reviewId, imageKey) chặn hai dòng', async () => {
    const reviewId = await makeReview([KEY]);
    await db.reviewImageAssessment.create({ data: { reviewId, imageKey: KEY } });
    await expect(db.reviewImageAssessment.create({ data: { reviewId, imageKey: KEY } })).rejects.toThrow();
  });

  it('CHECK: quyết định thiếu người quyết, người quyết thiếu quyết định, kết luận AI thiếu mốc chấm: DB từ chối', async () => {
    const reviewId = await makeReview(['k1', 'k2', 'k3']);
    await expect(db.reviewImageAssessment.create({ data: { reviewId, imageKey: 'k1', decision: 'APPROVED' } })).rejects.toThrow();
    await expect(db.reviewImageAssessment.create({ data: { reviewId, imageKey: 'k2', decidedBy: 'x' } })).rejects.toThrow();
    await expect(db.reviewImageAssessment.create({ data: { reviewId, imageKey: 'k3', aiVerdict: 'SUITABLE' } })).rejects.toThrow();
  });

  it('AI ghi rồi ghi lại: cập nhật; người quyết xong thì AI không đè và updatedAt không đổi (kể cả 50 lượt song song)', async () => {
    const reviewId = await makeReview([KEY]);
    expect(await svc.recordAi({ reviewId, imageKey: KEY, verdict: 'NEEDS_REVIEW', reason: 'mờ', model: 'm1' })).toBe('written');
    expect(await svc.recordAi({ reviewId, imageKey: KEY, verdict: 'SUITABLE', reason: 'rõ', model: 'm2' })).toBe('written');
    await svc.decide('admin-1', reviewId, KEY, 'REJECTED');
    const before = await rowOf(reviewId);
    expect(before).toMatchObject({ decision: 'REJECTED', decidedBy: 'admin-1', aiVerdict: 'SUITABLE', aiReason: 'rõ', aiModel: 'm2' });
    expect(before.assessedAt).not.toBeNull();
    const results = await Promise.all(Array.from({ length: 50 }, (_, i) => svc.recordAi({ reviewId, imageKey: KEY, verdict: i % 2 ? 'SUITABLE' : 'UNSUITABLE', reason: 'khác' })));
    expect(new Set(results)).toEqual(new Set(['kept_human_decision']));
    const after = await rowOf(reviewId);
    expect(after).toEqual(before);
  });

  it('xác định: giữ lượt AI chưa commit, người quyết xen vào, rồi AI commit: quyết định của người còn (và AI ghi trước khi người quyết thì không bị coi là quyết định)', async () => {
    const reviewId = await makeReview([KEY]);
    // Giao dịch giữ dòng của AI (chưa commit) trên dòng mới.
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    let started!: () => void;
    const inTx = new Promise<void>((r) => (started = r));
    const aiTx = db.$transaction(async (tx) => {
      await tx.$executeRaw`INSERT INTO review_image_assessments (id, "reviewId", "imageKey", "aiVerdict", "assessedAt", "createdAt", "updatedAt")
        VALUES (gen_random_uuid()::text, ${reviewId}, ${KEY}, 'UNSUITABLE'::"ReviewImageAiVerdict", now(), now(), now())`;
      started();
      await hold;
    });
    await inTx;
    const human = svc.decide('admin-3', reviewId, KEY, 'APPROVED'); // chờ khoá của giao dịch AI
    await new Promise((r) => setTimeout(r, 300));
    release();
    await aiTx;
    await human;
    expect(await rowOf(reviewId)).toMatchObject({ decision: 'APPROVED', decidedBy: 'admin-3', aiVerdict: 'UNSUITABLE' });
    expect(await svc.recordAi({ reviewId, imageKey: KEY, verdict: 'SUITABLE' })).toBe('kept_human_decision');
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

  it('người đổi ý được; thời điểm ghi bằng SQL thô đọc lại đúng (không lệch múi giờ)', async () => {
    const reviewId = await makeReview([KEY]);
    const t0 = Date.now();
    await svc.decide('a', reviewId, KEY, 'APPROVED');
    await svc.decide('b', reviewId, KEY, 'REJECTED');
    const row = await rowOf(reviewId);
    expect(row).toMatchObject({ decision: 'REJECTED', decidedBy: 'b' });
    expect(Math.abs(row.decidedAt!.getTime() - t0)).toBeLessThan(10_000);
  });

  it('xoá đánh giá kéo theo xoá dòng; Prisma đọc đánh giá thường không nạp quan hệ mới', async () => {
    const reviewId = await makeReview([KEY]);
    await svc.decide('a', reviewId, KEY, 'APPROVED');
    const plain = await db.review.findUniqueOrThrow({ where: { id: reviewId } });
    expect('imageAssessments' in plain).toBe(false);
    await db.review.delete({ where: { id: reviewId } });
    expect(await db.reviewImageAssessment.count({ where: { reviewId } })).toBe(0);
  });

  it('xoá một đánh giá chỉ xoá dòng của nó: dòng của đánh giá khác (kể cả cùng imageKey) còn nguyên, quyết định của người còn', async () => {
    const keep = await makeReview([KEY]);
    const drop = await makeReview([KEY]);
    await svc.decide('a', keep, KEY, 'APPROVED');
    await svc.decide('b', drop, KEY, 'REJECTED');
    await db.review.delete({ where: { id: drop } });
    expect(await db.reviewImageAssessment.count({ where: { reviewId: drop } })).toBe(0);
    expect(await db.reviewImageAssessment.count({ where: { reviewId: keep } })).toBe(1);
    expect(await rowOf(keep)).toMatchObject({ decision: 'APPROVED', decidedBy: 'a' });
  });
});
