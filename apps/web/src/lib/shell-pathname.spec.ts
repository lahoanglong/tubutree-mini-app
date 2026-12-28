import { describe, expect, it } from 'vitest';
import { shellPath } from './shell-pathname';

describe('shellPath: đường dẫn cho vỏ trang', () => {
  it('bản Trang chủ dựng sẵn tính là "/" để HTML server có thanh đáy như lần hydrate', () => {
    for (const p of ['/khoi-phuc/returning-1', '/khoi-phuc/new', '/khoi-phuc/unknown']) expect(shellPath(p)).toBe('/');
  });

  it('mã gợi ý lạ và slug danh mục ngoài khuôn là trang 404: giữ nguyên đường dẫn để vỏ trang khớp HTML 404 của máy chủ', () => {
    const slugTooLong = `/danh-muc/${'a'.repeat(121)}`;
    for (const p of ['/khoi-phuc/abc', '/khoi-phuc/abc.php', '/khoi-phuc/returning-3', '/danh-muc/khong!co', '/danh-muc/a.b', slugTooLong]) expect(shellPath(p), p).toBe(p);
    expect(shellPath('/danh-muc/tay-rua-sinh-hoc')).toBe('/san-pham');
  });

  it('bản tĩnh của hub Danh mục tính là "/san-pham" (ô tìm ở header ẩn, URL ghi lại là đường dẫn thật)', () => {
    expect(shellPath('/hub-san-pham')).toBe('/san-pham');
    expect(shellPath('/hub-san-pham/x')).toBe('/hub-san-pham/x');
  });

  it('bản dựng sẵn cho khách của Giỏ hàng và Vườn Xanh tính là đường dẫn thật (thanh đáy, tab đang chọn khớp lần hydrate)', () => {
    expect(shellPath('/gio-hang/khach')).toBe('/gio-hang');
    expect(shellPath('/vuon-xanh/khach')).toBe('/vuon-xanh');
    expect(shellPath('/vuon-xanh/khach/x')).toBe('/vuon-xanh/khach/x');
  });

  it('đường dẫn khác giữ nguyên, null giữ null', () => {
    for (const p of ['/', '/san-pham', '/khoi-phuc', '/khoi-phuc/a/b', '/tai-khoan/khoi-phuc/x']) expect(shellPath(p)).toBe(p);
    expect(shellPath(null)).toBeNull();
  });
});
