import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ROLES_KEY } from '../../../common/decorators/roles.decorator';
import { ScreenViewDto, ScreenViewsController } from './screen-views.controller';
import { screenRole, ScreenViewsService } from './screen-views.service';

describe('Đếm lượt mở màn quản trị', () => {
  it('vai: quản trị viên, nhân viên theo nhóm việc (xếp ổn định), nhân viên chưa có nhóm', () => {
    expect(screenRole({ role: 'ADMIN', staffPermissions: ['KHO'] })).toBe('ADMIN');
    expect(screenRole({ role: 'STAFF', staffPermissions: ['KHO', 'CSKH'] })).toBe('CSKH+KHO');
    expect(screenRole({ role: 'STAFF', staffPermissions: [] })).toBe('STAFF');
    expect(screenRole({ role: 'STAFF' })).toBe('STAFF');
  });

  it('chỉ ghi ngày giờ Việt Nam, màn, vai: không có mã người trong lệnh ghi', async () => {
    const prisma = { $executeRaw: jest.fn().mockResolvedValue(1) };
    const svc = new ScreenViewsService(prisma as never);
    await svc.record({ sub: 'user-bi-mat', role: 'ADMIN' }, 'catalogQuality', new Date('2026-12-23T18:00:00Z'));
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    const values = prisma.$executeRaw.mock.calls[0].slice(1);
    expect(values).toEqual(['2026-12-24', 'catalogQuality', 'ADMIN']);
  });

  it('tên màn chỉ nhận khoá ngắn: không nhận link, mã đơn hay chữ có dấu cách', () => {
    const errors = (screen: unknown) => validateSync(plainToInstance(ScreenViewDto, { screen })).length;
    for (const ok of ['orders', 'cam-nang', 'su-kien-quay-qua']) expect(errors(ok)).toBe(0);
    for (const bad of ['', 'a b', '/admin/x', 'https://x.vn', 'x'.repeat(61), 5]) expect(errors(bad)).toBe(1);
  });

  it('nhân viên gửi được lượt mở, chỉ quản trị viên xem số', () => {
    expect(Reflect.getMetadata(ROLES_KEY, ScreenViewsController.prototype.record)).toEqual(['ADMIN', 'STAFF']);
    expect(Reflect.getMetadata(ROLES_KEY, ScreenViewsController.prototype.report)).toEqual(['ADMIN']);
  });

  it('bảng số: cộng theo màn, tách theo vai, màn mở nhiều đứng trước, kèm ngày mở gần nhất', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { day: '2026-12-22', screen: 'faqs', role: 'ADMIN', views: 1 },
      { day: '2026-12-23', screen: 'orders', role: 'ADMIN', views: 3 },
      { day: '2026-12-24', screen: 'orders', role: 'KHO', views: 4 },
    ]);
    const svc = new ScreenViewsService({ adminScreenDaily: { findMany } } as never);
    expect(await svc.report(30, new Date('2026-12-24T03:00:00Z'))).toEqual({
      days: 30,
      from: '2026-11-25',
      since: '2026-12-22',
      screens: [
        { screen: 'orders', views: 7, lastDay: '2026-12-24', roles: [{ role: 'KHO', views: 4 }, { role: 'ADMIN', views: 3 }] },
        { screen: 'faqs', views: 1, lastDay: '2026-12-22', roles: [{ role: 'ADMIN', views: 1 }] },
      ],
    });
    expect(findMany).toHaveBeenCalledWith({ where: { day: { gte: '2026-11-25' } }, orderBy: { day: 'asc' } });
  });
});
