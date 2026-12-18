import { NotFoundException } from '@nestjs/common';
import type { Response } from 'express';
import { runInClientChannel } from '../../common/client-channel';
import { CatalogController } from './catalog.controller';
import type { CatalogService } from './catalog.service';
import type { ProductQuery } from './dto/product-query.dto';

const TESTER = { sub: 'u-tester', role: 'USER' } as never;
const resMock = () => ({ locals: {} as Record<string, unknown>, setHeader: jest.fn() });
const base = { id: 'p1', slug: 'mon', name: 'Món', description: 'Mô tả.', ingredients: [] };

describe('CatalogController: cache SWR của trang sản phẩm và danh sách', () => {
  it('trang sản phẩm: khách vãng lai và khách đã đăng nhập dùng chung một bản, một lần đọc DB', async () => {
    const catalog = { getBySlug: jest.fn().mockResolvedValue(base) };
    const ctrl = new CatalogController(catalog as unknown as CatalogService);
    await ctrl.detail('mon');
    await ctrl.detail('mon', TESTER, resMock() as unknown as Response);
    expect(catalog.getBySlug).toHaveBeenCalledTimes(1);
    expect(catalog.getBySlug).toHaveBeenCalledWith('mon', { viewer: null });
  });

  it('hàng khu chưa mở không bao giờ vào cache chung: khách vãng lai 404, người thử nghiệm nhận bản riêng private', async () => {
    const preview = { ...base, internalPreviewOnly: true };
    const catalog = { getBySlug: jest.fn().mockResolvedValue(preview) };
    const ctrl = new CatalogController(catalog as unknown as CatalogService);
    const res = resMock();
    const out = (await ctrl.detail('mon', TESTER, res as unknown as Response)) as Record<string, unknown>;
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
    expect(out).not.toHaveProperty('internalPreviewOnly');
    // Ngay sau lượt của người thử nghiệm, khách vãng lai vẫn 404 (không lấy được bản riêng từ cache).
    await expect(ctrl.detail('mon')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('404 không được nhớ: sản phẩm vừa mở bán hiện ngay ở lần gọi sau', async () => {
    const catalog = { getBySlug: jest.fn().mockRejectedValueOnce(new NotFoundException()).mockResolvedValue(base) };
    const ctrl = new CatalogController(catalog as unknown as CatalogService);
    await expect(ctrl.detail('mon')).rejects.toBeInstanceOf(NotFoundException);
    await expect(ctrl.detail('mon')).resolves.toMatchObject({ slug: 'mon' });
  });

  it('lỗi khác 404 của khách đã đăng nhập không rơi sang đường riêng', async () => {
    const catalog = { getBySlug: jest.fn().mockRejectedValue(new Error('db down')) };
    const ctrl = new CatalogController(catalog as unknown as CatalogService);
    await expect(ctrl.detail('mon', TESTER, resMock() as unknown as Response)).rejects.toThrow('db down');
    expect(catalog.getBySlug).toHaveBeenCalledTimes(1);
  });

  it('danh sách: cùng bộ lọc khác thứ tự trường dùng chung bản; Mini App ẩn nhóm hàng và web có bản riêng', async () => {
    const catalog = { list: jest.fn().mockResolvedValue({ items: [], total: 0 }) };
    const ctrl = new CatalogController(catalog as unknown as CatalogService);
    await ctrl.list({ page: 1, limit: 20, storefront: 'cho-deli' } as unknown as ProductQuery);
    await ctrl.list({ storefront: 'cho-deli', limit: 20, page: 1 } as unknown as ProductQuery);
    expect(catalog.list).toHaveBeenCalledTimes(1);
    await runInClientChannel({ miniapp: true, hideRestricted: true }, () =>
      ctrl.list({ page: 1, limit: 20, storefront: 'cho-deli' } as unknown as ProductQuery),
    );
    expect(catalog.list).toHaveBeenCalledTimes(2);
  });

  it('admin lưu kệ: bỏ bản đã nhớ của danh sách và trang sản phẩm', async () => {
    let onChange: () => void = () => undefined;
    const catalog = {
      list: jest.fn().mockResolvedValue({ items: [] }),
      getBySlug: jest.fn().mockResolvedValue(base),
      onMerchShelvesChanged: (fn: () => void) => { onChange = fn; },
    };
    const ctrl = new CatalogController(catalog as unknown as CatalogService);
    await ctrl.list({ page: 1 } as unknown as ProductQuery);
    await ctrl.detail('mon');
    onChange();
    await ctrl.list({ page: 1 } as unknown as ProductQuery);
    await ctrl.detail('mon');
    expect(catalog.list).toHaveBeenCalledTimes(2);
    expect(catalog.getBySlug).toHaveBeenCalledTimes(2);
  });
});
