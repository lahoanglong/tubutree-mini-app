import 'reflect-metadata';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ARTICLE_BODY_MAX } from '@tubutree/shared-types';
import { RolesGuard } from '../../common/guards/roles.guard';
import { ArticlesAdminController } from './articles-admin.controller';
import { ArticleTopicsAdminController } from './article-topics-admin.controller';
import { ArticlesController } from './articles.controller';
import { ArticleAiDraftDto, ArticleClaimsCheckDto, ArticleQualityCheckDto, CreateArticleDto, PublishArticleDto, UpdateArticleDto } from './dto/article.dto';
import { CreateArticleTopicDto, UpdateArticleTopicDto } from './dto/article-topic.dto';

const guard = new RolesGuard(new Reflector());
const ctx = (controller: new (...a: never[]) => object, handler: string, user: { role: string; staffPermissions?: string[] }): ExecutionContext =>
  ({
    getHandler: () => (controller.prototype as Record<string, object>)[handler],
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  }) as unknown as ExecutionContext;

const ADMIN = { role: 'ADMIN' };
const MARKETING = { role: 'STAFF', staffPermissions: ['MARKETING'] };
const CSKH = { role: 'STAFF', staffPermissions: ['CSKH'] };
const NO_GROUP = { role: 'STAFF', staffPermissions: [] };
const CUSTOMER = { role: 'CUSTOMER' };

const canEnter = (controller: new (...a: never[]) => object, handler: string, user: Parameters<typeof ctx>[2]) => {
  try {
    return guard.canActivate(ctx(controller, handler, user));
  } catch (e) {
    if (e instanceof ForbiddenException) return false;
    throw e;
  }
};

describe('Phân quyền /admin/articles', () => {
  it.each(['list', 'get', 'create', 'update', 'submit', 'claimsCheck', 'qualityGate', 'qualityCheck', 'aiDraft', 'linkSuggestions'])('%s: ADMIN và STAFF nhóm MARKETING vào được, nhóm khác và khách không', (h) => {
    expect(canEnter(ArticlesAdminController, h, ADMIN)).toBe(true);
    expect(canEnter(ArticlesAdminController, h, MARKETING)).toBe(true);
    expect(canEnter(ArticlesAdminController, h, CSKH)).toBe(false);
    expect(canEnter(ArticlesAdminController, h, NO_GROUP)).toBe(false);
    expect(canEnter(ArticlesAdminController, h, CUSTOMER)).toBe(false);
  });

  it.each(['publish', 'unpublish'])('%s: chỉ ADMIN; STAFF MARKETING bị 403 dù lớp mở cho MARKETING', (h) => {
    expect(canEnter(ArticlesAdminController, h, ADMIN)).toBe(true);
    expect(canEnter(ArticlesAdminController, h, MARKETING)).toBe(false);
    expect(canEnter(ArticlesAdminController, h, CUSTOMER)).toBe(false);
  });

  it('chủ đề list: ADMIN và MARKETING (form bài cần danh sách để chọn)', () => {
    expect(canEnter(ArticleTopicsAdminController, 'list', ADMIN)).toBe(true);
    expect(canEnter(ArticleTopicsAdminController, 'list', MARKETING)).toBe(true);
    expect(canEnter(ArticleTopicsAdminController, 'list', CSKH)).toBe(false);
  });

  it.each(['create', 'update'])('chủ đề %s: chỉ ADMIN (trang chủ đề công khai, đoạn mở vào meta); STAFF MARKETING bị 403', (h) => {
    expect(canEnter(ArticleTopicsAdminController, h, ADMIN)).toBe(true);
    expect(canEnter(ArticleTopicsAdminController, h, MARKETING)).toBe(false);
    expect(canEnter(ArticleTopicsAdminController, h, CSKH)).toBe(false);
    expect(canEnter(ArticleTopicsAdminController, h, CUSTOMER)).toBe(false);
  });

  it('khai các route tĩnh của /articles công khai trước :slug (topics, for-product)', () => {
    const proto = ArticlesController.prototype as unknown as Record<string, object>;
    const order = Object.getOwnPropertyNames(proto).filter((n) => n !== 'constructor');
    const paths = order.map((n) => Reflect.getMetadata('path', proto[n]!) as string);
    const slugAt = paths.indexOf(':slug');
    for (const p of ['public-slugs', 'topics', 'topics/:topicSlug', 'for-product/:productSlug']) {
      expect(paths).toContain(p);
      expect(paths.indexOf(p)).toBeLessThan(slugAt);
    }
  });
});

describe('DTO bài viết', () => {
  const ok = { slug: 'qua-tet', title: 'Quà Tết', description: 'Gợi ý.', bodyHtml: '<p>x</p>' };
  const errs = (cls: new () => object, plain: object) => validateSync(plainToInstance(cls, plain), { whitelist: true, forbidNonWhitelisted: true });

  it('không còn nhận status: đổi trạng thái chỉ qua submit/publish/unpublish', () => {
    expect(errs(CreateArticleDto, ok)).toHaveLength(0);
    expect(errs(CreateArticleDto, { ...ok, status: 'PUBLISHED' }).length).toBeGreaterThan(0);
    expect(errs(UpdateArticleDto, { status: 'PUBLISHED' }).length).toBeGreaterThan(0);
  });

  it('chủ đề, từ khoá, người viết, chuyên gia: nhận được; null xoá chủ đề', () => {
    expect(errs(CreateArticleDto, { ...ok, topicId: 't1', focusKeyword: 'rửa rau', bylineName: 'Biên tập', expertName: 'A', expertTitle: 'B' })).toHaveLength(0);
    expect(errs(UpdateArticleDto, { topicId: null, expertName: null })).toHaveLength(0);
    expect(errs(CreateArticleDto, { ...ok, focusKeyword: 'x'.repeat(121) }).length).toBeGreaterThan(0);
    expect(errs(CreateArticleDto, { ...ok, bylineName: 'x'.repeat(81) }).length).toBeGreaterThan(0);
  });

  it('FAQ 0–8 cặp, hỏi ≤ 200, đáp ≤ 1000; nguồn 0–10, nhãn ≤ 120, URL http(s)', () => {
    const faq = (n: number) => Array.from({ length: n }, (_, i) => ({ q: `Hỏi ${i}?`, a: 'Đáp.' }));
    expect(errs(CreateArticleDto, { ...ok, faq: faq(8) })).toHaveLength(0);
    expect(errs(CreateArticleDto, { ...ok, faq: faq(9) }).length).toBeGreaterThan(0);
    expect(errs(CreateArticleDto, { ...ok, faq: [{ q: 'q'.repeat(201), a: 'a' }] }).length).toBeGreaterThan(0);
    expect(errs(CreateArticleDto, { ...ok, faq: [{ q: 'q', a: 'a'.repeat(1001) }] }).length).toBeGreaterThan(0);
    expect(errs(CreateArticleDto, { ...ok, faq: [{ q: 'q', a: 'a', extra: 1 }] }).length).toBeGreaterThan(0);
    const src = (n: number) => Array.from({ length: n }, () => ({ label: 'WHO', url: 'https://who.int/x' }));
    expect(errs(CreateArticleDto, { ...ok, sources: src(10) })).toHaveLength(0);
    expect(errs(CreateArticleDto, { ...ok, sources: src(11) }).length).toBeGreaterThan(0);
    expect(errs(CreateArticleDto, { ...ok, sources: [{ label: 'x'.repeat(121), url: 'https://a.b/' }] }).length).toBeGreaterThan(0);
    for (const url of ['javascript:alert(1)', 'ftp://a.b', '/x']) {
      expect(errs(CreateArticleDto, { ...ok, sources: [{ label: 'x', url }] }).length).toBeGreaterThan(0);
    }
  });

  it('đăng bài: warnAck là mảng chuỗi, mặc định vắng', () => {
    expect(errs(PublishArticleDto, {})).toHaveLength(0);
    expect(errs(PublishArticleDto, { warnAck: ['vi khuẩn'] })).toHaveLength(0);
    expect(errs(PublishArticleDto, { warnAck: [1] }).length).toBeGreaterThan(0);
    expect(errs(PublishArticleDto, { warnAck: 'vi khuẩn' }).length).toBeGreaterThan(0);
  });

  it('hẹn giờ: phải là ISO kèm múi giờ; thiếu múi giờ, chỉ có ngày, null hoặc sai khuôn đều bị chặn', () => {
    for (const scheduledAt of ['2027-01-05T07:00:00+07:00', '2027-01-05T00:00:00.000Z']) expect(errs(PublishArticleDto, { scheduledAt })).toHaveLength(0);
    for (const scheduledAt of ['2027-01-05T07:00', '2027-01-05T07:00:00', '2027-01-05', '2027-02-30T07:00:00Z', 'mai', null, 5]) expect(errs(PublishArticleDto, { scheduledAt }).length).toBeGreaterThan(0);
  });

  it('publish chuyển đủ giờ hẹn xuống dịch vụ; không gửi thì là undefined', () => {
    const publish = jest.fn();
    const c = new ArticlesAdminController({ publish } as never, {} as never, {} as never);
    c.publish('a1', { scheduledAt: '2027-01-05T07:00:00+07:00', expectedUpdatedAt: 'v' }, 'admin-1');
    c.publish('a1', {}, 'admin-1');
    expect(publish.mock.calls).toEqual([['a1', 'admin-1', [], 'v', '2027-01-05T07:00:00+07:00'], ['a1', 'admin-1', [], undefined, undefined]]);
  });

  it('đăng và sửa: expectedUpdatedAt tuỳ chọn, phải là ngày giờ ISO; sửa bài nhận thêm warnAck', () => {
    expect(errs(PublishArticleDto, { expectedUpdatedAt: '2026-11-30T15:00:00.000Z' })).toHaveLength(0);
    expect(errs(PublishArticleDto, { expectedUpdatedAt: 'hôm qua' }).length).toBeGreaterThan(0);
    expect(errs(UpdateArticleDto, { expectedUpdatedAt: '2026-11-30T15:00:00.000Z', warnAck: ['tự nhiên'] })).toHaveLength(0);
    expect(errs(UpdateArticleDto, { expectedUpdatedAt: 'xx' }).length).toBeGreaterThan(0);
    expect(errs(UpdateArticleDto, { warnAck: 'tự nhiên' }).length).toBeGreaterThan(0);
  });

  it('kiểm chữ: nhận tiêu đề, mô tả, thân bài, chữ ảnh bìa, FAQ; cho rỗng khi đang gõ dở', () => {
    expect(errs(ArticleClaimsCheckDto, { title: '', description: '', bodyHtml: '' })).toHaveLength(0);
    expect(errs(ArticleClaimsCheckDto, { title: 'a', description: 'b', bodyHtml: '<p>x</p>', coverAlt: null, faq: [{ q: 'q', a: 'a' }] })).toHaveLength(0);
    expect(errs(ArticleClaimsCheckDto, { title: 'a' }).length).toBeGreaterThan(0);
  });

  it('kiểm chữ: nhận thêm người viết, chuyên gia và nhãn nguồn (chưa cần link)', () => {
    const ok = { title: 'a', description: 'b', bodyHtml: '<p>x</p>' };
    expect(errs(ArticleClaimsCheckDto, { ...ok, bylineName: 'Biên tập', expertName: null, expertTitle: 'Bác sĩ', sources: [{ label: 'WHO' }] })).toHaveLength(0);
    expect(errs(ArticleClaimsCheckDto, { ...ok, sources: [{ label: 'x'.repeat(121) }] }).length).toBeGreaterThan(0);
  });

  it('kiểm chất lượng: nhận bài đang gõ dở, chặn thân quá dài và nguồn sai dạng', () => {
    const ok = { slug: '', title: '', description: '', bodyHtml: '' };
    expect(errs(ArticleQualityCheckDto, ok)).toHaveLength(0);
    expect(errs(ArticleQualityCheckDto, { ...ok, id: 'a1', focusKeyword: null, faq: [{ q: '', a: '' }], sources: [{ label: '', url: 'chưa gõ xong' }] })).toHaveLength(0);
    expect(errs(ArticleQualityCheckDto, { ...ok, bodyHtml: 'x'.repeat(ARTICLE_BODY_MAX + 1) }).length).toBeGreaterThan(0);
    expect(errs(ArticleQualityCheckDto, { ...ok, sources: [{ label: 'WHO' }] }).length).toBeGreaterThan(0);
    expect(errs(ArticleQualityCheckDto, { title: 'a' }).length).toBeGreaterThan(0);
  });
});

const BRIEF = {
  question: 'Rửa bình sữa bao lâu một lần?',
  type: 'QUICK',
  sources: [
    { label: 'Bộ Y tế', url: 'https://moh.gov.vn/a', note: 'Rửa sau mỗi cữ.' },
    { label: 'WHO', url: 'https://who.int/b' },
  ],
  ownFacts: [{ kind: 'STAFF', detail: 'Nhân viên khuyên phơi úp bình.' }],
};

describe('DTO AI soạn nháp', () => {
  const errs = (plain: object) => validateSync(plainToInstance(ArticleAiDraftDto, plain), { whitelist: true, forbidNonWhitelisted: true });
  const ok = { focusKeyword: 'vệ sinh bình sữa', topicId: 'topic-me-va-be', productIds: ['p1'], brief: BRIEF };

  it('từ khoá ≤ 120, chủ đề bắt buộc, 1–2 sản phẩm', () => {
    expect(errs(ok)).toHaveLength(0);
    expect(errs({ ...ok, productIds: ['p1', 'p2'] })).toHaveLength(0);
    expect(errs({ ...ok, productIds: [] }).length).toBeGreaterThan(0);
    expect(errs({ ...ok, productIds: ['p1', 'p2', 'p3'] }).length).toBeGreaterThan(0);
    expect(errs({ ...ok, focusKeyword: 'x'.repeat(121) }).length).toBeGreaterThan(0);
    expect(errs({ ...ok, focusKeyword: '   ' }).length).toBeGreaterThan(0);
    expect(errs({ ...ok, topicId: '' }).length).toBeGreaterThan(0);
  });

  it('không nhận chữ mô tả sản phẩm từ máy khách', () => {
    expect(errs({ ...ok, products: [{ name: 'x' }] }).length).toBeGreaterThan(0);
  });
});

describe('DTO chủ đề', () => {
  const errs = (cls: new () => object, plain: object) => validateSync(plainToInstance(cls, plain), { whitelist: true, forbidNonWhitelisted: true });

  it('tạo: slug, tên, đoạn mở bắt buộc; giới hạn độ dài', () => {
    expect(errs(CreateArticleTopicDto, { slug: 'me-va-be', name: 'Mẹ & bé', intro: 'Gợi ý.' })).toHaveLength(0);
    expect(errs(CreateArticleTopicDto, { slug: 'a'.repeat(81), name: 'x', intro: 'y' }).length).toBeGreaterThan(0);
    expect(errs(CreateArticleTopicDto, { slug: 'me-va-be', name: 'x'.repeat(81), intro: 'y' }).length).toBeGreaterThan(0);
    expect(errs(CreateArticleTopicDto, { slug: 'me-va-be', name: 'x', intro: 'y'.repeat(601) }).length).toBeGreaterThan(0);
    expect(errs(CreateArticleTopicDto, { name: 'x', intro: 'y' }).length).toBeGreaterThan(0);
  });

  it('tạo và sửa: warnAck là mảng chuỗi tuỳ chọn', () => {
    expect(errs(CreateArticleTopicDto, { slug: 'me-va-be', name: 'Mẹ & bé', intro: 'Gợi ý.', warnAck: ['an toàn'] })).toHaveLength(0);
    expect(errs(UpdateArticleTopicDto, { warnAck: ['an toàn'] })).toHaveLength(0);
    expect(errs(UpdateArticleTopicDto, { warnAck: 'an toàn' }).length).toBeGreaterThan(0);
  });

  it('sửa: mọi trường tuỳ chọn; coverImage null được', () => {
    expect(errs(UpdateArticleTopicDto, {})).toHaveLength(0);
    expect(errs(UpdateArticleTopicDto, { coverImage: null, isActive: false, sortOrder: 3 })).toHaveLength(0);
    expect(errs(UpdateArticleTopicDto, { sortOrder: 'a' }).length).toBeGreaterThan(0);
  });
});
