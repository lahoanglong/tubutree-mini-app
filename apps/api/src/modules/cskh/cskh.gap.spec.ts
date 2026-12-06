import 'reflect-metadata';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { PrismaService } from '../../prisma/prisma.service';
import { CskhAdminController } from './cskh-admin.controller';
import { CskhService } from './cskh.service';
import { CreateQuickReplyDto, UpdateQuickReplyDto } from './dto/quick-reply.dto';

/**
 * Khoảng trống test của CSKH (mẫu trả lời nhanh): quyền của controller admin qua RolesGuard thật, kiểm DTO, ánh xạ create, truy vấn
 * danh sách, và các nhánh của matchTemplate mà cskh.service.spec.ts chưa chạm. Không dữ liệu khách thật.
 */
function prisma(over: Record<string, jest.Mock> = {}) {
  const q = { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn(), create: jest.fn(async ({ data }: { data: object }) => ({ id: 'q1', ...data })), update: jest.fn(), delete: jest.fn(), ...over };
  return { p: { quickReplyTemplate: q } as unknown as PrismaService, q };
}

describe('CskhAdminController: quyền qua RolesGuard thật', () => {
  const guard = new RolesGuard(new Reflector());
  const handlers = ['listAll', 'create', 'update', 'remove'] as const;
  const can = (handler: (...a: never[]) => unknown, user: object) => {
    const ctx = {
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
      getHandler: () => handler,
      getClass: () => CskhAdminController,
    } as unknown as ExecutionContext;
    try {
      return guard.canActivate(ctx);
    } catch (e) {
      if (e instanceof ForbiddenException) return false;
      throw e;
    }
  };

  it.each(handlers)('%s: ADMIN và nhân viên nhóm CSKH vào được', (h) => {
    const fn = CskhAdminController.prototype[h] as never;
    expect(can(fn, { role: 'ADMIN' })).toBe(true);
    expect(can(fn, { role: 'STAFF', staffPermissions: ['CSKH'] })).toBe(true);
    expect(can(fn, { role: 'STAFF', staffPermissions: ['KHO', 'CSKH'] })).toBe(true);
  });

  it.each(handlers)('%s: nhân viên nhóm khác, chưa có nhóm, khách (kể cả mang nhóm CSKH trong token) bị chặn', (h) => {
    const fn = CskhAdminController.prototype[h] as never;
    expect(can(fn, { role: 'STAFF', staffPermissions: ['KHO', 'KE_TOAN', 'MARKETING'] })).toBe(false);
    expect(can(fn, { role: 'STAFF', staffPermissions: [] })).toBe(false);
    expect(can(fn, { role: 'STAFF' })).toBe(false);
    expect(can(fn, { role: 'CUSTOMER', staffPermissions: ['CSKH'] })).toBe(false);
    expect(can(fn, undefined as never)).toBe(false);
  });
});

describe('DTO mẫu trả lời nhanh', () => {
  const errs = async (cls: new () => object, body: object) => (await validate(plainToInstance(cls, body))).map((e) => e.property).sort();
  const base = { keywords: ['ship'], title: 'Phí ship', content: 'Nội thành freeship.' };

  it('tạo: hợp lệ thì không lỗi; thiếu title/content/keywords bị từ chối', async () => {
    expect(await errs(CreateQuickReplyDto, base)).toEqual([]);
    expect(await errs(CreateQuickReplyDto, { keywords: ['a'] })).toEqual(['content', 'title']);
    expect(await errs(CreateQuickReplyDto, { title: 't', content: 'c' })).toEqual(['keywords']);
  });

  it('tạo: giới hạn độ dài và số lượng (từ khoá 60 ký tự / 50 từ, tiêu đề 120, nội dung 2000, nhóm 60)', async () => {
    expect(await errs(CreateQuickReplyDto, { ...base, keywords: ['x'.repeat(61)] })).toEqual(['keywords']);
    expect(await errs(CreateQuickReplyDto, { ...base, keywords: Array.from({ length: 51 }, (_, i) => `k${i}`) })).toEqual(['keywords']);
    expect(await errs(CreateQuickReplyDto, { ...base, keywords: Array.from({ length: 50 }, (_, i) => `k${i}`) })).toEqual([]);
    expect(await errs(CreateQuickReplyDto, { ...base, title: 'x'.repeat(121) })).toEqual(['title']);
    expect(await errs(CreateQuickReplyDto, { ...base, content: 'x'.repeat(2001) })).toEqual(['content']);
    expect(await errs(CreateQuickReplyDto, { ...base, content: 'x'.repeat(2000) })).toEqual([]);
    expect(await errs(CreateQuickReplyDto, { ...base, category: 'x'.repeat(61) })).toEqual(['category']);
  });

  it('tạo: thứ tự không âm và là số nguyên; cờ phải là boolean thật', async () => {
    expect(await errs(CreateQuickReplyDto, { ...base, sortOrder: -1 })).toEqual(['sortOrder']);
    expect(await errs(CreateQuickReplyDto, { ...base, sortOrder: 1.5 })).toEqual(['sortOrder']);
    expect(await errs(CreateQuickReplyDto, { ...base, sortOrder: 0 })).toEqual([]);
    expect(await errs(CreateQuickReplyDto, { ...base, isActive: 'false' })).toEqual(['isActive']);
    expect(await errs(CreateQuickReplyDto, { ...base, isGreeting: 1 })).toEqual(['isGreeting']);
  });

  it('tạo: từ khoá và chuỗi được cắt khoảng trắng đầu/cuối', async () => {
    const dto = plainToInstance(CreateQuickReplyDto, { ...base, title: '  Tiêu đề  ', content: ' Nội dung ', keywords: ['  ship ', 'đổi trả  '] });
    expect([dto.title, dto.content, dto.keywords]).toEqual(['Tiêu đề', 'Nội dung', ['ship', 'đổi trả']]);
  });

  it('sửa: bỏ trống từng trường là được, nhưng gửi null cho trường nào cũng bị từ chối', async () => {
    expect(await errs(UpdateQuickReplyDto, {})).toEqual([]);
    expect(await errs(UpdateQuickReplyDto, { title: null, content: null, keywords: null, isActive: null, isGreeting: null, sortOrder: null, category: null })).toEqual([
      'category', 'content', 'isActive', 'isGreeting', 'keywords', 'sortOrder', 'title',
    ]);
    expect(await errs(UpdateQuickReplyDto, { sortOrder: -3 })).toEqual(['sortOrder']);
  });
});

describe('CskhService: create / listAll', () => {
  it('create giữ giá trị khách điền (tắt, lời chào, thứ tự, nhóm), không đè bằng mặc định', async () => {
    const { p, q } = prisma();
    await new CskhService(p).create({ category: 'Giao hàng', keywords: ['ship'], title: 't', content: 'c', isGreeting: true, sortOrder: 5, isActive: false });
    expect(q.create).toHaveBeenCalledWith({ data: { category: 'Giao hàng', keywords: ['ship'], title: 't', content: 'c', isGreeting: true, sortOrder: 5, isActive: false } });
  });

  it('create chỉ chép các trường đã biết: trường lạ (id, createdAt) trong dto không lọt vào data', async () => {
    const { p, q } = prisma();
    await new CskhService(p).create({ keywords: [], title: 't', content: 'c', id: 'evil', createdAt: 'x' } as never);
    expect(Object.keys((q.create.mock.calls[0]![0] as { data: object }).data).sort()).toEqual(['category', 'content', 'isActive', 'isGreeting', 'keywords', 'sortOrder', 'title']);
  });

  it('listAll: mẫu đang bật trước, rồi theo thứ tự tăng dần; gồm cả mẫu đang tắt (không lọc)', async () => {
    const { p, q } = prisma();
    await new CskhService(p).listAll();
    expect(q.findMany).toHaveBeenCalledWith({ orderBy: [{ isActive: 'desc' }, { sortOrder: 'asc' }] });
  });
});

describe('CskhService.matchTemplate: nhánh chưa phủ', () => {
  const t = (id: string, keywords: string[]) => ({ id, isGreeting: false, sortOrder: 0, keywords });

  it('chỉ xét mẫu đang bật và KHÔNG phải lời chào, theo thứ tự tăng dần (điều kiện truy vấn)', async () => {
    const { p, q } = prisma();
    await new CskhService(p).matchTemplate('ship');
    expect(q.findMany).toHaveBeenCalledWith({ where: { isActive: true, isGreeting: false }, orderBy: { sortOrder: 'asc' } });
  });

  it('từ khoá rỗng hoặc toàn khoảng trắng không khớp mọi tin; mẫu không có từ khoá không khớp', async () => {
    const { p } = prisma({ findMany: jest.fn().mockResolvedValue([t('blank', ['', '   ']), t('none', []), t('real', ['ship'])]) });
    const svc = new CskhService(p);
    expect((await svc.matchTemplate('Chào shop'))?.id).toBeUndefined();
    expect((await svc.matchTemplate('Ship bao lâu'))?.id).toBe('real');
  });

  it('từ khoá viết HOA vẫn khớp tin viết thường', async () => {
    const { p } = prisma({ findMany: jest.fn().mockResolvedValue([t('up', ['PHÍ SHIP'])]) });
    expect((await new CskhService(p).matchTemplate('cho hỏi phí ship'))?.id).toBe('up');
  });

  it('text null/undefined: trả null, không truy vấn, không ném', async () => {
    const { p, q } = prisma();
    const svc = new CskhService(p);
    expect(await svc.matchTemplate(undefined as never)).toBeNull();
    expect(await svc.matchTemplate(null as never)).toBeNull();
    expect(q.findMany).not.toHaveBeenCalled();
  });

  it('nhiều mẫu cùng khớp: lấy mẫu đứng đầu danh sách truy vấn trả về (đã xếp theo thứ tự)', async () => {
    const { p } = prisma({ findMany: jest.fn().mockResolvedValue([t('first', ['ship']), t('second', ['ship'])]) });
    expect((await new CskhService(p).matchTemplate('ship'))?.id).toBe('first');
  });
});
