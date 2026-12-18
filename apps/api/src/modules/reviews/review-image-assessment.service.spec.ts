import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ReviewImageAssessmentService, REVIEW_AI_IMAGE_SUGGEST_ENABLED_KEY } from './review-image-assessment.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';

function setup(o: { flag?: unknown; review?: { imageVersions: string[] } | null; rows?: unknown[] } = {}) {
  const queryRaw = jest.fn(async (..._a: unknown[]) => o.rows ?? [{ id: 'a1' }]);
  const findUnique = jest.fn(async () => (o.review === undefined ? { imageVersions: ['k1', 'k2'] } : o.review));
  const prisma = { review: { findUnique }, $queryRaw: queryRaw, reviewImageAssessment: { findMany: jest.fn(async () => []) } } as unknown as PrismaService;
  const config = { get: jest.fn(async (k: string, fb?: unknown) => (k === REVIEW_AI_IMAGE_SUGGEST_ENABLED_KEY ? ('flag' in o ? o.flag : true) : fb)) } as unknown as SystemConfigService;
  const sqlText = () => ((queryRaw.mock.calls[0]![0] as Prisma.Sql).strings ?? []).join('?');
  return { svc: new ReviewImageAssessmentService(prisma, config), queryRaw, findUnique, sqlText };
}
const AI = { reviewId: 'r1', imageKey: 'k1', verdict: 'NEEDS_REVIEW' as const, reason: 'Ảnh mờ', model: 'claude-x' };

describe('ReviewImageAssessmentService: cờ reviews.ai_image_suggest_enabled', () => {
  it('tắt, thiếu hay không phải boolean true: 404, không đụng DB', async () => {
    for (const flag of [false, undefined, 'true', 1, null]) {
      const m = setup({ flag });
      await expect(m.svc.recordAi(AI)).rejects.toThrow(NotFoundException);
      await expect(m.svc.decide('admin1', 'r1', 'k1', 'APPROVED')).rejects.toThrow(NotFoundException);
      expect(m.findUnique).not.toHaveBeenCalled();
      expect(m.queryRaw).not.toHaveBeenCalled();
    }
  });
  it('khoá cờ đúng tên spec', () => {
    expect(REVIEW_AI_IMAGE_SUGGEST_ENABLED_KEY).toBe('reviews.ai_image_suggest_enabled');
  });
});

describe('recordAi: không bao giờ đè quyết định của người', () => {
  it('một câu SQL nguyên tử: ON CONFLICT (reviewId, imageKey) DO UPDATE ... WHERE decision IS NULL', async () => {
    const m = setup();
    await m.svc.recordAi(AI);
    const sql = m.sqlText();
    expect(sql).toMatch(/INSERT INTO review_image_assessments/);
    expect(sql).toMatch(/ON CONFLICT \("reviewId", "imageKey"\) DO UPDATE/);
    expect(sql).toMatch(/WHERE review_image_assessments\."decision" IS NULL/);
    expect(sql).not.toMatch(/SET[^]*"decision"\s*=/);
    expect(sql).not.toMatch(/SET[^]*"decidedBy"\s*=/);
  });
  it('trả "written" khi ghi được, "kept_human_decision" khi dòng đã có quyết định (câu SQL không trả dòng nào)', async () => {
    expect(await setup({ rows: [{ id: 'a1' }] }).svc.recordAi(AI)).toBe('written');
    expect(await setup({ rows: [] }).svc.recordAi(AI)).toBe('kept_human_decision');
  });
  it('ảnh không thuộc đánh giá, đánh giá không có, verdict lạ, khoá rỗng hay quá dài: từ chối trước khi ghi', async () => {
    await expect(setup().svc.recordAi({ ...AI, imageKey: 'khong-co' })).rejects.toThrow(BadRequestException);
    await expect(setup({ review: null }).svc.recordAi(AI)).rejects.toThrow(NotFoundException);
    await expect(setup().svc.recordAi({ ...AI, verdict: 'HACK' as never })).rejects.toThrow(BadRequestException);
    await expect(setup().svc.recordAi({ ...AI, imageKey: '' })).rejects.toThrow(BadRequestException);
    await expect(setup().svc.recordAi({ ...AI, imageKey: 'x'.repeat(501) })).rejects.toThrow(BadRequestException);
    const m = setup();
    await expect(m.svc.recordAi({ ...AI, imageKey: 'khong-co' })).rejects.toThrow();
    expect(m.queryRaw).not.toHaveBeenCalled();
  });
  it('lý do được làm sạch: bỏ <>, ký tự điều khiển, cắt 300; tên model cắt 80', async () => {
    const m = setup();
    await m.svc.recordAi({ ...AI, reason: `<b>mờ</b>${String.fromCharCode(0)} ${'x'.repeat(400)}`, model: 'm'.repeat(200) });
    const call = m.queryRaw.mock.calls[0]!;
    const values = (call[0] as Prisma.Sql).values as unknown[];
    const reason = values.find((v) => typeof v === 'string' && v.includes('mờ')) as string;
    expect(reason).not.toMatch(/[<>]/);
    expect(reason.includes(String.fromCharCode(0))).toBe(false);
    expect(reason.length).toBeLessThanOrEqual(300);
    expect(values.some((v) => typeof v === 'string' && v.length === 80)).toBe(true);
  });
});

describe('decide: quyết định của người luôn thắng và được ghi lại ai quyết', () => {
  it('upsert ghi decision, decidedBy, decidedAt; người quyết lại thì được ghi đè', async () => {
    const m = setup();
    await m.svc.decide('admin1', 'r1', 'k1', 'REJECTED');
    const sql = m.sqlText();
    expect(sql).toMatch(/ON CONFLICT \("reviewId", "imageKey"\) DO UPDATE/);
    expect(sql).toMatch(/"decision" = EXCLUDED\."decision"/);
    expect(sql).toMatch(/"decidedBy" = EXCLUDED\."decidedBy"/);
    expect(sql).not.toMatch(/WHERE review_image_assessments/);
    const values = (m.queryRaw.mock.calls[0]![0] as Prisma.Sql).values as unknown[];
    expect(values).toContain('admin1');
    expect(values).toContain('REJECTED');
  });
  it('decision lạ hay thiếu người quyết: từ chối', async () => {
    await expect(setup().svc.decide('admin1', 'r1', 'k1', 'MAYBE' as never)).rejects.toThrow(BadRequestException);
    await expect(setup().svc.decide('', 'r1', 'k1', 'APPROVED')).rejects.toThrow(BadRequestException);
  });
});

describe('lỗi khoá ngoại và danh sách', () => {
  it('đánh giá bị xoá giữa lúc kiểm và lúc ghi (23503): 404, không phải 500', async () => {
    const m = setup();
    m.queryRaw.mockRejectedValueOnce(Object.assign(new Error('fk'), { code: 'P2010', meta: { code: '23503' } }));
    await expect(m.svc.recordAi(AI)).rejects.toThrow(NotFoundException);
    const n = setup();
    n.queryRaw.mockRejectedValueOnce(new Error('lỗi khác'));
    await expect(n.svc.decide('a', 'r1', 'k1', 'APPROVED')).rejects.toThrow('lỗi khác');
  });
  it('liệt kê chỉ ảnh còn trong imageVersions', async () => {
    const findMany = jest.fn(async () => []);
    const prisma = { review: { findUnique: jest.fn(async () => ({ imageVersions: ['k1'] })) }, reviewImageAssessment: { findMany } } as unknown as PrismaService;
    const config = { get: jest.fn(async () => true) } as unknown as SystemConfigService;
    await new ReviewImageAssessmentService(prisma, config).listForReview('r1');
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { reviewId: 'r1', imageKey: { in: ['k1'] } } }));
  });
});

describe('đường đọc công khai: cờ tắt không đọc bảng đánh giá ảnh, cờ bật chỉ đọc để ẩn ảnh, không rò trường AI (hành vi thật, không grep)', () => {
  const T = new Date('2026-12-01T00:00:00.000Z');
  const row = (id: string, over: Record<string, unknown> = {}) => ({
    id, rating: 5, comment: 'tốt', videoUrl: null, createdAt: T, ecoTags: [], imageVersions: ['k1'], source: 'APP', sourceShopName: null, variantLabel: null, externalReviewedAt: null,
    externalAuthorName: null, helpfulCount: 0, shopReplyText: null, shopReplyAt: null, isVerified: false, user: { fullName: 'Nguyen Van A' }, ...over,
  });
  /** Dòng "rò rỉ" cố ý: dù lớp dữ liệu có trả thêm các trường đánh giá AI, bản công khai không được mang chúng ra. */
  const leaky = (id: string) => row(id, { imageAssessments: [{ imageKey: 'k1', aiVerdict: 'NEEDS_REVIEW', aiReason: 'Ảnh mờ', aiModel: 'claude-x', decision: 'REJECTED' }], aiVerdict: 'NEEDS_REVIEW', aiReason: 'Ảnh mờ', decision: 'REJECTED' });

  async function listPublic(flagOn: boolean) {
    const { ReviewsService } = await import('./reviews.service');
    const findMany = jest.fn().mockResolvedValue([leaky('r1'), leaky('r2')]);
    // Cờ tắt: bảng đánh giá AI bị cấm đụng tới, truy cập là ném. Cờ bật: chỉ được hỏi danh sách ảnh cần ẩn (không trả gì ra payload).
    const forbidden = flagOn
      ? { findMany: jest.fn().mockResolvedValue([]) }
      : new Proxy({}, { get: () => () => { throw new Error('cờ tắt: đường công khai không được đọc review_image_assessments'); } });
    const prisma = {
      product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1' }) },
      review: { findMany, groupBy: jest.fn().mockResolvedValue([{ rating: 5, source: 'APP', _count: { _all: 2 } }]), count: jest.fn().mockResolvedValue(2) },
      reviewImageAssessment: forbidden,
    } as unknown as PrismaService;
    const config = { get: jest.fn(async (k: string, fb?: unknown) => (k === REVIEW_AI_IMAGE_SUGGEST_ENABLED_KEY ? flagOn : fb)) } as unknown as SystemConfigService;
    const svc = new ReviewsService(prisma, { record: jest.fn(), recordBestEffort: jest.fn() } as never, {} as never, config);
    return { result: await svc.listByProduct('tinh-dau'), findMany };
  }

  it.each([[false], [true]])('cờ AI gợi ý = %s: kết quả công khai không có trường đánh giá AI, select không kéo quan hệ mới', async (flagOn) => {
    const { result, findMany } = await listPublic(flagOn);
    const json = JSON.stringify(result);
    expect(json).not.toMatch(/aiVerdict|aiReason|aiModel|decision|imageAssessments|assessed|NEEDS_REVIEW|claude-x|Ảnh mờ/);
    for (const it of result.items) expect(Object.keys(it).filter((k) => /assess|^ai[A-Z]|decision/i.test(k))).toEqual([]);
    for (const call of findMany.mock.calls) {
      const select = (call[0] as { select?: Record<string, unknown> }).select ?? {};
      expect(Object.keys(select).filter((k) => /assess|^ai[A-Z]|decision/i.test(k))).toEqual([]);
    }
  });
});
