import { describe, expect, it, vi } from 'vitest';
import CatalogWpImagesPage from './page';

const redirect = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ redirect }));

describe('Đường cũ /admin/catalog-wp-images', () => {
  it('chuyển sang Kiểm tra sản phẩm, tab Thiếu ảnh', () => {
    CatalogWpImagesPage();
    expect(redirect).toHaveBeenCalledWith('/admin?tab=catalogQuality#thieu-anh');
  });
});
