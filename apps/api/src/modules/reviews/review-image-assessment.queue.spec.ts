import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ReviewImageAssessmentService, REVIEW_AI_IMAGE_SUGGEST_ENABLED_KEY } from './review-image-assessment.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';

function setup(o: { flag?: unknown; review?: { imageVersions: string[] } | null; rows?: unknown[]; assessments?: unknown[] } = {}) {
  const queryRaw = jest.fn(async (..._a: unknown[]) => o.rows ?? [{ id: 'a1' }]);
  const findUnique = jest.fn(async () => (o.review === undefined ? { imageVersions: ['k1', 'k2'] } : o.review));
  const findMany = jest.fn(async (..._a: unknown[]) => o.assessments ?? []);
  const prisma = { review: { findUnique }, $queryRaw: queryRaw, reviewImageAssessment: { findMany } } as unknown as PrismaService;
  const config = { get: jest.fn(async (k: string, fb?: unknown) => (k === REVIEW_AI_IMAGE_SUGGEST_ENABLED_KEY ? ('flag' in o ? o.flag : true) : fb)) } as unknown as SystemConfigService;
  const sql = () => queryRaw.mock.calls[0]![0] as Prisma.Sql;
  return { svc: new ReviewImageAssessmentService(prisma, config), queryRaw, findUnique, findMany, sql };
}

describe('isEnabled', () => {
  it('chỉ boolean true mới bật', async () => {
    expect(await setup({ flag: true }).svc.isEnabled()).toBe(true);
    for (const flag of [false, undefined, 'true', 1, null]) expect(await setup({ flag }).svc.isEnabled()).toBe(false);
  });
});

describe('keep (nút Giữ ảnh)', () => {
  it('ghi quyết định APPROVED kèm người bấm (decidedBy)', async () => {
    const m = setup();
    await m.svc.keep('admin1', 'r1', 0, 'k1');
    const s = m.sql();
    expect(s.values).toEqual(expect.arrayContaining(['r1', 'k1', 'APPROVED', 'admin1']));
    expect(s.strings.join('?')).toMatch(/"decidedBy"/);
  });
  it('cờ tắt: 404, không đụng DB', async () => {
    const m = setup({ flag: false });
    await expect(m.svc.keep('admin1', 'r1', 0, 'k1')).rejects.toThrow(NotFoundException);
    expect(m.findUnique).not.toHaveBeenCalled();
    expect(m.queryRaw).not.toHaveBeenCalled();
  });
  it('không có đánh giá: 404; vị trí hay khoá không khớp (ảnh vừa đổi): 409, không ghi', async () => {
    await expect(setup({ review: null }).svc.keep('a', 'r1', 0, 'k1')).rejects.toThrow(NotFoundException);
    for (const [idx, key] of [[1, 'k1'], [0, 'zzz'], [-1, 'k1'], [5, 'k1'], [1.5, 'k2']] as const) {
      const m = setup();
      await expect(m.svc.keep('a', 'r1', idx, key)).rejects.toThrow(ConflictException);
      expect(m.queryRaw).not.toHaveBeenCalled();
    }
  });
});

describe('reviewIdsByLabel', () => {
  it('cờ tắt: rỗng, không gọi DB', async () => {
    const m = setup({ flag: false });
    expect(await m.svc.reviewIdsByLabel('any')).toEqual([]);
    expect(m.queryRaw).not.toHaveBeenCalled();
  });
  it('chỉ dòng chưa có quyết định của người, ảnh còn trong imageVersions, đúng nhãn; id duy nhất', async () => {
    const m = setup({ rows: [{ reviewId: 'r1' }, { reviewId: 'r1' }, { reviewId: 'r2' }] });
    expect(await m.svc.reviewIdsByLabel('any')).toEqual(['r1', 'r2']);
    const text = m.sql().strings.join('?');
    expect(text).toMatch(/"decision" IS NULL/);
    expect(text).toMatch(/ANY\(/);
    expect(m.sql().values).toContainEqual(['NEEDS_REVIEW', 'UNSUITABLE']);
  });
  it('nhãn riêng lẻ chỉ lọc đúng một kết luận', async () => {
    const a = setup({ rows: [] });
    await a.svc.reviewIdsByLabel('unsuitable');
    expect(a.sql().values).toContainEqual(['UNSUITABLE']);
    const b = setup({ rows: [] });
    await b.svc.reviewIdsByLabel('needs_review');
    expect(b.sql().values).toContainEqual(['NEEDS_REVIEW']);
  });
});

describe('labelsForReviews', () => {
  const rev = [{ id: 'r1', imageVersions: ['k1', 'k2'] }];
  it('cờ tắt hoặc không có đánh giá: Map rỗng, không gọi DB', async () => {
    const a = setup({ flag: false });
    expect((await a.svc.labelsForReviews(rev)).size).toBe(0);
    expect(a.findMany).not.toHaveBeenCalled();
    const b = setup();
    expect((await b.svc.labelsForReviews([])).size).toBe(0);
    expect(b.findMany).not.toHaveBeenCalled();
  });
  it('gắn vị trí ảnh theo imageVersions; bỏ dòng của ảnh không còn; không lộ khoá ảnh', async () => {
    const m = setup({
      assessments: [
        { reviewId: 'r1', imageKey: 'k2', aiVerdict: 'UNSUITABLE', aiReason: 'không phải sản phẩm', decision: null, decidedBy: null },
        { reviewId: 'r1', imageKey: 'gone', aiVerdict: 'UNSUITABLE', aiReason: 'x', decision: null, decidedBy: null },
        { reviewId: 'r1', imageKey: 'k1', aiVerdict: null, aiReason: null, decision: 'APPROVED', decidedBy: 'admin1' },
      ],
    });
    const out = await m.svc.labelsForReviews(rev);
    expect(out.get('r1')).toEqual([
      { index: 1, aiVerdict: 'UNSUITABLE', aiReason: 'không phải sản phẩm', decision: null },
      { index: 0, aiVerdict: null, aiReason: null, decision: 'APPROVED' },
    ]);
    expect(JSON.stringify([...out])).not.toMatch(/admin1|"k1"|"k2"/);
  });
});
