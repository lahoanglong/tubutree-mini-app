import { IMAGE_WIDTHS, RESIZABLE_HOSTS, WIDE_IMAGE_WIDTHS, resizedImageUrl } from '../../../../../packages/app-core/src/image-src';
import { RESIZE_PIPELINE_VERSION, allowedHosts, cacheKey, isAllowedWidth, isPrivateAddress, negotiateFormat, parseOwnImagePath, parseRemoteSource } from './image-resize';

describe('parseRemoteSource (chống SSRF)', () => {
  it('nhận ảnh https trên Pancake CDN và Cloudinary', () => {
    expect(parseRemoteSource('https://content.pancake.vn/2-26/s800x800/a.jpg')?.hostname).toBe('content.pancake.vn');
    expect(parseRemoteSource('https://res.cloudinary.com/demo/image/upload/v1/x.png')?.hostname).toBe('res.cloudinary.com');
  });

  it('host lạ, host nhái, http, user:pass, cổng, IP, không phải chuỗi → null', () => {
    for (const bad of [
      'https://evil.example.com/a.jpg',
      'https://content.pancake.vn.evil.com/a.jpg',
      'https://evil.com/?https://content.pancake.vn/a.jpg',
      'https://content.pancake.vn@evil.com/a.jpg',
      'http://content.pancake.vn/a.jpg',
      'https://user:pw@content.pancake.vn/a.jpg',
      'https://content.pancake.vn:8443/a.jpg',
      'https://127.0.0.1/a.jpg',
      'https://169.254.169.254/latest/meta-data',
      'https://[::1]/a.jpg',
      'file:///etc/passwd',
      '//content.pancake.vn/a.jpg',
      '',
      'x'.repeat(1001),
    ]) {
      expect(parseRemoteSource(bad)).toBeNull();
    }
    expect(parseRemoteSource(undefined)).toBeNull();
    expect(parseRemoteSource(['https://content.pancake.vn/a.jpg'])).toBeNull();
  });

  it('Cloudinary: chỉ nhận /<cloud>/image/upload/, bỏ query; image/fetch bị loại', () => {
    expect(parseRemoteSource('https://res.cloudinary.com/demo/image/fetch/https://evil.example/x.jpg')).toBeNull();
    expect(parseRemoteSource('https://res.cloudinary.com/demo/image/url/https://evil.example/x.jpg')).toBeNull();
    expect(parseRemoteSource('https://res.cloudinary.com/demo/video/upload/x.mp4')).toBeNull();
    expect(parseRemoteSource('https://res.cloudinary.com/x.jpg')).toBeNull();
    expect(parseRemoteSource('https://res.cloudinary.com/demo/image/upload/v1/x.png?a=1&b=2#h')?.toString()).toBe('https://res.cloudinary.com/demo/image/upload/v1/x.png');
  });

  it('ảnh món của gian hàng đối tác (Chợ Deli, La Vie Est Belle) qua được; host nhái thì không', () => {
    expect(parseRemoteSource('https://mmpro.vn/media/catalog/product/cache/74c1/4/4/442757.webp')?.hostname).toBe('mmpro.vn');
    expect(parseRemoteSource('https://erp.chodeli.com/uploads/p/1.jpg')?.hostname).toBe('erp.chodeli.com');
    expect(parseRemoteSource('https://cdn.lavieestbelle.vn/a/b.jpg')?.hostname).toBe('cdn.lavieestbelle.vn');
    expect(parseRemoteSource('https://mmpro.vn.evil.com/a.jpg')).toBeNull();
    expect(parseRemoteSource('http://mmpro.vn/a.jpg')).toBeNull();
  });

  it('web và Mini App chỉ gửi /img ảnh của host mà API nhận (RESIZABLE_HOSTS khớp danh sách gốc của API)', () => {
    expect([...RESIZABLE_HOSTS].sort()).toEqual(allowedHosts('', []).sort());
  });

  it('ảnh Shopee: chỉ đúng mẫu https://<tên>.img.susercontent.com/file/<mã>, không nhận cả tên miền', () => {
    const ok = 'https://down-vn.img.susercontent.com/file/vn-11134207-7ras8-mdn0gs9wofxo88';
    expect(parseRemoteSource(ok, [])?.toString()).toBe(ok);
    expect(resizedImageUrl(ok, 320, 'https://api.test/api')).toBe(`https://api.test/api/img?w=320&u=${encodeURIComponent(ok)}`);
    for (const bad of [
      'https://down-vn.img.susercontent.com.evil.com/file/abc',
      'https://down-vnimg.susercontent.com/file/abc',
      'https://img.susercontent.com/file/abc',
      'https://a.b.img.susercontent.com/file/abc',
      'https://susercontent.com/file/abc',
      'https://evil.com/down-vn.img.susercontent.com/file/abc',
      'https://down-vn.img.susercontent.com@evil.com/file/abc',
      'https://u:p@down-vn.img.susercontent.com/file/abc',
      'https://down-vn.img.susercontent.com:8443/file/abc',
      'http://down-vn.img.susercontent.com/file/abc',
      'https://down-vn.img.susercontent.com/other/abc',
      'https://down-vn.img.susercontent.com/file/',
      'https://down-vn.img.susercontent.com/file/a/b',
      'https://down-vn.img.susercontent.com/file/../x',
      'https://down-vn.img.susercontent.com/file/%2e%2e',
      'https://down-vn.img.susercontent.com/file/abc?x=1',
      'https://down-vn.img.susercontent.com/file/abc#h',
    ]) {
      expect([bad, parseRemoteSource(bad, []), resizedImageUrl(bad, 320, 'https://api.test/api')]).toEqual([bad, null, null]);
    }
  });

  it('host thêm qua danh sách cấu hình', () => {
    expect(parseRemoteSource('https://img.tubutree.com/a.jpg')).toBeNull();
    expect(parseRemoteSource('https://img.tubutree.com/a.jpg', ['img.tubutree.com'])?.hostname).toBe('img.tubutree.com');
  });
});

describe('isPrivateAddress', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::1', 'khong-phai-ip'])(
    '%s là nội bộ',
    (a) => expect(isPrivateAddress(a)).toBe(true),
  );
  it.each(['8.8.8.8', '172.32.0.1', '2606:4700::1111', '::ffff:8.8.8.8', '::ffff:808:808'])('%s là công cộng', (a) => expect(isPrivateAddress(a)).toBe(false));
  // WHATWG URL viết lại `[::ffff:127.0.0.1]` thành `::ffff:7f00:1`: dạng hex này phải được đọc như IPv4 bên trong.
  it.each(['::ffff:7f00:1', '::ffff:a00:5', '::ffff:c0a8:101', '::ffff:a9fe:a9fe', '0:0:0:0:0:ffff:7f00:1'])('%s (IPv4 ánh xạ, dạng hex) là nội bộ', (a) =>
    expect(isPrivateAddress(a)).toBe(true),
  );
});

describe('parseOwnImagePath', () => {
  it('nhận đường dẫn ảnh của chính API, không nhận gì khác', () => {
    expect(parseOwnImagePath('/public-image/product/abc123/thumb?v=0123abcd')).toEqual({ kind: 'product', id: 'abc123', slot: 'thumb', version: '0123abcd' });
    expect(parseOwnImagePath('/public-image/product/abc123/2')).toEqual({ kind: 'product', id: 'abc123', slot: '2', version: undefined });
    expect(parseOwnImagePath('/public-image/../../etc/passwd')).toBeNull();
    expect(parseOwnImagePath('/other/product/a/0')).toBeNull();
    expect(parseOwnImagePath('http://localhost:3001/api/public-image/product/a/0')).toBeNull();
  });
});

describe('width, định dạng, khoá cache', () => {
  it('mọi bề rộng web/Mini App xin (app-core) đều được API nhận, nếu không /img trả 400', () => {
    expect([...IMAGE_WIDTHS, ...WIDE_IMAGE_WIDTHS].every(isAllowedWidth)).toBe(true);
  });
  it('chỉ bảy bề rộng cố định (thẻ 160/320/480, chi tiết 640/960, banner 1280/1920)', () => {
    expect([160, 320, 480, 640, 960, 1280, 1920].every(isAllowedWidth)).toBe(true);
    expect([0, 100, 161, 1000, 1200, 2400, NaN].some(isAllowedWidth)).toBe(false);
  });
  it('webp khi trình duyệt nhận, không thì jpeg', () => {
    expect(negotiateFormat('image/avif,image/webp,*/*')).toBe('avif');
    expect(negotiateFormat('image/webp,*/*')).toBe('webp');
    expect(negotiateFormat('image/AVIF')).toBe('avif');
    expect(negotiateFormat('image/png,*/*')).toBe('jpeg');
    expect(negotiateFormat(undefined)).toBe('jpeg');
    expect(negotiateFormat('image/avif;q=0, image/webp;q=0.8, */*')).toBe('webp');
    expect(negotiateFormat('image/avif; q=0.0, image/webp;q=0')).toBe('jpeg');
    expect(negotiateFormat('image/avif;q=0.5,image/webp')).toBe('avif');
  });
  it('khoá cache ổn định và khác nhau theo nguồn, bề rộng, định dạng', () => {
    const k = cacheKey('https://a/x.jpg', 320, 'webp');
    expect(k).toBe(cacheKey('https://a/x.jpg', 320, 'webp'));
    expect(
      new Set([k, cacheKey('https://a/y.jpg', 320, 'webp'), cacheKey('https://a/x.jpg', 640, 'webp'), cacheKey('https://a/x.jpg', 320, 'jpeg'), cacheKey('https://a/x.jpg', 320, 'avif')]).size,
    ).toBe(5);
  });
  it('khoá cache đổi theo phiên bản cách đổi cỡ (cache bền qua deploy không phát bản của cách cũ)', () => {
    expect(cacheKey('https://a/x.jpg', 320, 'webp')).toBe(cacheKey('https://a/x.jpg', 320, 'webp', RESIZE_PIPELINE_VERSION));
    expect(cacheKey('https://a/x.jpg', 320, 'webp', RESIZE_PIPELINE_VERSION + 1)).not.toBe(cacheKey('https://a/x.jpg', 320, 'webp'));
  });
});
