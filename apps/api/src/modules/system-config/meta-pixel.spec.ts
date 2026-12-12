import { metaPixelIdOf } from './meta-pixel';
import { validateAdminConfigValue } from '../admin/admin-config-rules';
import { META_PIXEL_ID_KEY } from './meta-pixel';

describe('meta pixel id (storefront.meta_pixel_id)', () => {
  it('chỉ ID 15–16 chữ số ra công khai, còn lại là chuỗi rỗng (pixel tắt)', () => {
    expect(metaPixelIdOf('123456789012345')).toBe('123456789012345');
    expect(metaPixelIdOf(' 1234567890123456 ')).toBe('1234567890123456');
    for (const bad of ['', '12345', '12345678901234567', 'abc', '1234 5678 9012 345', null, undefined, {}, true]) expect(metaPixelIdOf(bad)).toBe('');
  });
  it('admin chỉ lưu được ID đúng khuôn hoặc để trống', () => {
    expect(() => validateAdminConfigValue(META_PIXEL_ID_KEY, '123456789012345')).not.toThrow();
    expect(() => validateAdminConfigValue(META_PIXEL_ID_KEY, '')).not.toThrow();
    expect(() => validateAdminConfigValue(META_PIXEL_ID_KEY, 'abc')).toThrow();
    expect(() => validateAdminConfigValue(META_PIXEL_ID_KEY, 12345678901234)).toThrow();
  });
});
