import 'reflect-metadata';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { translateValidationErrors } from '../../common/validation-pipe';
import { RolesGuard } from '../../common/guards/roles.guard';
import { ClipsAdminController } from './clips-admin.controller';
import { ClipsController } from './clips.controller';
import { AdminClipListQuery, BulkScheduleClipsDto, ClipListQuery, CreateClipDto, PresignClipDto, PublishClipDto, UpdateClipDto } from './dto/clip.dto';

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

const canEnter = (handler: string, user: Parameters<typeof ctx>[2]) => {
  try {
    return guard.canActivate(ctx(ClipsAdminController, handler, user));
  } catch (e) {
    if (e instanceof ForbiddenException) return false;
    throw e;
  }
};

describe('Phân quyền /admin/clips', () => {
  it.each(['presign', 'list', 'create', 'update', 'submit'])('%s: ADMIN và STAFF nhóm MARKETING vào được, nhóm khác và khách không', (h) => {
    expect(canEnter(h, ADMIN)).toBe(true);
    expect(canEnter(h, MARKETING)).toBe(true);
    expect(canEnter(h, CSKH)).toBe(false);
    expect(canEnter(h, NO_GROUP)).toBe(false);
    expect(canEnter(h, CUSTOMER)).toBe(false);
  });

  it.each(['publish', 'unpublish', 'bulkSchedule'])('%s: chỉ ADMIN; STAFF MARKETING bị 403 dù lớp mở cho MARKETING', (h) => {
    expect(canEnter(h, ADMIN)).toBe(true);
    expect(canEnter(h, MARKETING)).toBe(false);
    expect(canEnter(h, CUSTOMER)).toBe(false);
  });
});

describe('Route công khai /clips', () => {
  it('khai `home` và `public-ids` trước `:id` để đường dẫn tĩnh không bị nuốt', () => {
    const proto = ClipsController.prototype as unknown as Record<string, object>;
    const paths = Object.getOwnPropertyNames(proto)
      .filter((n) => n !== 'constructor')
      .map((n) => Reflect.getMetadata('path', proto[n]!) as string);
    for (const p of ['home', 'public-ids']) {
      expect(paths).toContain(p);
      expect(paths.indexOf(p)).toBeLessThan(paths.indexOf(':id'));
    }
  });

  it('mọi route công khai gắn @Public (không cần đăng nhập) và cache STATIC', () => {
    const proto = ClipsController.prototype as unknown as Record<string, object>;
    for (const n of Object.getOwnPropertyNames(proto).filter((x) => x !== 'constructor')) {
      expect(Reflect.getMetadata('isPublic', proto[n]!)).toBe(true);
      expect(Reflect.getMetadata('public-cache-policy', proto[n]!)).toBe('STATIC');
    }
  });

  it('route quản trị khai `presign` và `bulk-schedule` trước `:id`', () => {
    const proto = ClipsAdminController.prototype as unknown as Record<string, object>;
    const paths = Object.getOwnPropertyNames(proto)
      .filter((n) => n !== 'constructor')
      .map((n) => Reflect.getMetadata('path', proto[n]!) as string);
    const firstDynamic = paths.findIndex((p) => p.startsWith(':id'));
    for (const p of ['presign', 'bulk-schedule']) expect(paths.indexOf(p)).toBeLessThan(firstDynamic);
  });
});

describe('DTO video', () => {
  const errs = (cls: new () => object, plain: object) => validateSync(plainToInstance(cls, plain), { whitelist: true, forbidNonWhitelisted: true });
  const messages = (cls: new () => object, plain: object) => translateValidationErrors(errs(cls, plain));

  it('presign: video ≤ 100 MB, ảnh bìa ≤ 5 MB, chỉ video/mp4', () => {
    const ok = { bytes: 100 * 1024 * 1024, posterBytes: 5 * 1024 * 1024, contentType: 'video/mp4' };
    expect(errs(PresignClipDto, ok)).toHaveLength(0);
    expect(errs(PresignClipDto, { ...ok, bytes: 100 * 1024 * 1024 + 1 }).length).toBeGreaterThan(0);
    expect(errs(PresignClipDto, { ...ok, posterBytes: 5 * 1024 * 1024 + 1 }).length).toBeGreaterThan(0);
    expect(errs(PresignClipDto, { ...ok, bytes: 0 }).length).toBeGreaterThan(0);
    expect(errs(PresignClipDto, { ...ok, contentType: 'video/quicktime' }).length).toBeGreaterThan(0);
  });

  it('tạo: video ≤ 90 giây, tiêu đề ≤ 120, chú thích ≤ 300, tối đa 3 sản phẩm, không nhận status', () => {
    const ok = { key: 'clips/2026/12/a.mp4', posterKey: 'clips/2026/12/a.jpg', durationSec: 90, width: 720, height: 1280, bytes: 1000 };
    expect(errs(CreateClipDto, ok)).toHaveLength(0);
    expect(errs(CreateClipDto, { ...ok, durationSec: 91 }).length).toBeGreaterThan(0);
    expect(errs(CreateClipDto, { ...ok, title: 'x'.repeat(121) }).length).toBeGreaterThan(0);
    expect(errs(CreateClipDto, { ...ok, caption: 'x'.repeat(301) }).length).toBeGreaterThan(0);
    expect(errs(CreateClipDto, { ...ok, productIds: ['a', 'b', 'c'] })).toHaveLength(0);
    expect(errs(CreateClipDto, { ...ok, productIds: ['a', 'b', 'c', 'd'] }).length).toBeGreaterThan(0);
    expect(errs(CreateClipDto, { ...ok, status: 'PUBLISHED' }).length).toBeGreaterThan(0);
  });

  it('sửa: không nhận status hay giờ hẹn; null xoá chủ đề và bài, null cho tiêu đề bị chặn', () => {
    expect(errs(UpdateClipDto, { topicId: null, articleId: null, title: '', caption: '', productIds: [] })).toHaveLength(0);
    expect(errs(UpdateClipDto, { status: 'PUBLISHED' }).length).toBeGreaterThan(0);
    expect(errs(UpdateClipDto, { scheduledAt: '2026-12-10T00:00:00Z' }).length).toBeGreaterThan(0);
    expect(errs(UpdateClipDto, { title: null }).length).toBeGreaterThan(0);
  });

  it('đăng: warnAck là mảng chuỗi, scheduledAt là ISO 8601', () => {
    expect(errs(PublishClipDto, {})).toHaveLength(0);
    expect(errs(PublishClipDto, { warnAck: ['dị ứng'], scheduledAt: '2026-12-10T07:00:00+07:00' })).toHaveLength(0);
    expect(errs(PublishClipDto, { scheduledAt: 'mai' }).length).toBeGreaterThan(0);
    expect(errs(PublishClipDto, { warnAck: [1] }).length).toBeGreaterThan(0);
  });

  it('hẹn giờ hàng loạt: 1–200 id, ngày YYYY-MM-DD, 1/2/3 video mỗi ngày (chuỗi từ query vẫn đổi sang số)', () => {
    const ok = { ids: ['a'], startDate: '2026-12-10', perDay: 2 };
    expect(errs(BulkScheduleClipsDto, ok)).toHaveLength(0);
    expect(errs(BulkScheduleClipsDto, { ...ok, perDay: '3' })).toHaveLength(0);
    expect(errs(BulkScheduleClipsDto, { ...ok, ids: [] }).length).toBeGreaterThan(0);
    expect(errs(BulkScheduleClipsDto, { ...ok, ids: Array.from({ length: 201 }, (_, i) => `v${i}`) }).length).toBeGreaterThan(0);
    expect(errs(BulkScheduleClipsDto, { ...ok, perDay: 4 }).length).toBeGreaterThan(0);
    expect(errs(BulkScheduleClipsDto, { ...ok, startDate: '10/12/2026' }).length).toBeGreaterThan(0);
  });

  it('danh sách công khai: limit ≤ 20; danh sách admin: status phải là trạng thái có thật', () => {
    expect(errs(ClipListQuery, { limit: '20', cursor: 'abc', topic: 'me-va-be', product: 'sua-tam' })).toHaveLength(0);
    expect(errs(ClipListQuery, { limit: '21' }).length).toBeGreaterThan(0);
    expect(errs(AdminClipListQuery, { status: 'IN_REVIEW' })).toHaveLength(0);
    expect(errs(AdminClipListQuery, { status: 'XOA' }).length).toBeGreaterThan(0);
  });

  it('lỗi 400 nói tiếng Việt, không lộ tên trường kỹ thuật', () => {
    const all = [
      ...messages(CreateClipDto, { key: 'k', posterKey: 'p', durationSec: 91, width: 720, height: 1280, bytes: 1000 }),
      ...messages(BulkScheduleClipsDto, { ids: ['a'], startDate: 'x', perDay: 9 }),
      ...messages(PresignClipDto, { bytes: 0, posterBytes: 1, contentType: 'video/mp4' }),
    ];
    expect(all.length).toBeGreaterThan(0);
    expect(all.filter((m) => /Trường «/.test(m))).toEqual([]);
    expect(all.join(' ')).toContain('Thời lượng video');
  });
});
