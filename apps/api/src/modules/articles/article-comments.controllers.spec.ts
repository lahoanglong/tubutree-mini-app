import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { PUBLIC_CACHE_POLICY_KEY } from '../../common/decorators/public-cache.decorator';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { STAFF_PERMISSIONS_KEY } from '../../common/staff-permissions';
import { ArticleCommentsAdminController } from './article-comments-admin.controller';
import { ArticleCommentsController } from './article-comments.controller';
import type { ArticleCommentsService } from './article-comments.service';

// Quyền, giới hạn tốc độ và bộ nhớ đệm của route bình luận Cẩm nang nằm ở decorator, không ở service: khoá bằng metadata.
const meta = (key: string, target: object) => Reflect.getMetadata(key, target);
const proto = ArticleCommentsController.prototype;
const route = (name: keyof ArticleCommentsController) => proto[name] as unknown as object;
const THROTTLE_LIMIT = 'THROTTLER:LIMITdefault';
const THROTTLE_TTL = 'THROTTLER:TTLdefault';
const METHOD = 'method';
const PATH = 'path';
const RequestMethod = { GET: 0, POST: 1, PUT: 2, DELETE: 3 };

describe('ArticleCommentsController: đọc công khai, ghi cần đăng nhập', () => {
  it('chỉ danh sách và số đếm công khai (@Public), kèm bộ nhớ đệm USER_CONTENT', () => {
    for (const name of ['list', 'counts'] as const) {
      expect(meta(IS_PUBLIC_KEY, route(name))).toBe(true);
      expect(meta(PUBLIC_CACHE_POLICY_KEY, route(name))).toBe('USER_CONTENT');
    }
  });

  it('mọi route ghi hoặc đọc riêng của khách KHÔNG công khai và KHÔNG có bộ nhớ đệm chung', () => {
    for (const name of ['like', 'unlike', 'report', 'mine', 'create'] as const) {
      expect(meta(IS_PUBLIC_KEY, route(name))).toBeUndefined();
      expect(meta(PUBLIC_CACHE_POLICY_KEY, route(name))).toBeUndefined();
    }
  });

  it('giới hạn tốc độ: thích 30/phút, bỏ thích 30/phút, báo 10/phút, gửi bình luận 10/phút', () => {
    const expected: Array<[keyof ArticleCommentsController, number]> = [['like', 30], ['unlike', 30], ['report', 10], ['create', 10]];
    for (const [name, limit] of expected) {
      expect(meta(THROTTLE_LIMIT, route(name))).toBe(limit);
      expect(meta(THROTTLE_TTL, route(name))).toBe(60_000);
    }
  });

  it('phương thức và đường dẫn: thích PUT, bỏ thích DELETE, báo POST, gửi POST, đọc GET', () => {
    const expected: Array<[keyof ArticleCommentsController, number, string]> = [
      ['counts', RequestMethod.GET, 'comments/counts'],
      ['like', RequestMethod.PUT, 'comments/:id/like'],
      ['unlike', RequestMethod.DELETE, 'comments/:id/like'],
      ['report', RequestMethod.POST, 'comments/:id/report'],
      ['list', RequestMethod.GET, ':slug/comments'],
      ['mine', RequestMethod.GET, ':slug/comments/mine'],
      ['create', RequestMethod.POST, ':slug/comments'],
    ];
    for (const [name, method, path] of expected) {
      expect(meta(METHOD, route(name))).toBe(method);
      expect(meta(PATH, route(name))).toBe(path);
    }
  });

  it('route tĩnh comments/... khai trước :slug/comments (không bị nuốt)', () => {
    const names = Object.getOwnPropertyNames(proto).filter((n) => n !== 'constructor');
    expect(names.indexOf('counts')).toBeLessThan(names.indexOf('list'));
    expect(names.indexOf('like')).toBeLessThan(names.indexOf('list'));
    expect(names.indexOf('report')).toBeLessThan(names.indexOf('list'));
  });

  it('mine: Cache-Control private, no-store, đúng khách và bài', async () => {
    const svc = { mine: jest.fn().mockResolvedValue({ liked: ['c1'] }) };
    const ctrl = new ArticleCommentsController(svc as unknown as ArticleCommentsService);
    const res = { set: jest.fn() };
    await expect(ctrl.mine('u1', 'bai-a', res as never)).resolves.toEqual({ liked: ['c1'] });
    expect(res.set).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
    expect(svc.mine).toHaveBeenCalledWith('u1', 'bai-a');
  });

  it('chuyển đúng tham số cho service (người thao tác lấy từ phiên, không từ body)', async () => {
    const svc = { counts: jest.fn(), setLike: jest.fn(), report: jest.fn(), list: jest.fn(), create: jest.fn() };
    const ctrl = new ArticleCommentsController(svc as unknown as ArticleCommentsService);
    ctrl.counts({ slugs: 'a,b' } as never);
    expect(svc.counts).toHaveBeenCalledWith(['a', 'b']);
    ctrl.like('u1', 'c1', undefined as never);
    expect(svc.setLike).toHaveBeenCalledWith('u1', 'c1', true, undefined);
    ctrl.like('u1', 'c1', { kind: 'love' } as never);
    expect(svc.setLike).toHaveBeenCalledWith('u1', 'c1', true, 'love');
    ctrl.unlike('u1', 'c1');
    expect(svc.setLike).toHaveBeenCalledWith('u1', 'c1', false);
    ctrl.report('u1', 'c1', { reason: 'spam' } as never);
    expect(svc.report).toHaveBeenCalledWith('u1', 'c1', 'spam');
    const q = { sort: 'top' };
    ctrl.list('bai-a', q as never);
    expect(svc.list).toHaveBeenCalledWith('bai-a', q);
    const dto = { body: 'xin chào' };
    ctrl.create('u1', 'bai-a', dto as never);
    expect(svc.create).toHaveBeenCalledWith('u1', 'bai-a', dto);
  });
});

describe('ArticleCommentsAdminController: ADMIN và STAFF nhóm MARKETING', () => {
  const C = ArticleCommentsAdminController;
  it('Roles ADMIN, AllowStaff MARKETING, đúng tiền tố admin/article-comments', () => {
    expect(meta(ROLES_KEY, C)).toEqual(['ADMIN']);
    expect(meta(STAFF_PERMISSIONS_KEY, C)).toEqual(['MARKETING']);
    expect(meta(PATH, C)).toBe('admin/article-comments');
  });

  it('không route nào công khai', () => {
    for (const n of ['list', 'act'] as const) expect(meta(IS_PUBLIC_KEY, C.prototype[n] as unknown as object)).toBeUndefined();
  });

  it('act: thao tác lạ 400 và không gọi service; thao tác hợp lệ gọi moderate với người làm từ phiên', async () => {
    const svc = { moderate: jest.fn().mockResolvedValue({ id: 'c1' }), adminList: jest.fn() };
    const ctrl = new C(svc as unknown as ArticleCommentsService);
    expect(() => ctrl.act('a1', 'c1', 'delete')).toThrow(BadRequestException);
    expect(svc.moderate).not.toHaveBeenCalled();
    for (const action of ['hide', 'show', 'remove', 'pin', 'unpin']) await ctrl.act('a1', 'c1', action);
    expect(svc.moderate.mock.calls.map((c) => c[2])).toEqual(['hide', 'show', 'remove', 'pin', 'unpin']);
    expect(svc.moderate.mock.calls.every((c) => c[0] === 'a1' && c[1] === 'c1')).toBe(true);
    const q = { status: 'PENDING' };
    ctrl.list(q as never);
    expect(svc.adminList).toHaveBeenCalledWith(q);
  });
});
