import { describe, expect, it } from 'vitest';
import { isLegacyAppHost, tenantSubdomain } from './tenant-subdomain';

describe('tenantSubdomain', () => {
  it.each([
    ['ctv-an.tubutree.com', 'ctv-an'],
    ['CTV-An.TubuTree.com', 'ctv-an'],
    ['ctv-an.tubutree.com:3000', 'ctv-an'],
    ['ctv-an.localhost', 'ctv-an'],
    ['ctv-an.localhost:3000', 'ctv-an'],
  ])('%s → %s', (host, out) => {
    expect(tenantSubdomain(host)).toBe(out);
  });

  it.each([
    ['ctv-an.tubutree.com', 'tubutree.com', 'ctv-an'],
    ['ctv-an.staging.tubutree.com', 'staging.tubutree.com', 'ctv-an'],
    ['ctv-an.localhost', 'staging.tubutree.com', 'ctv-an'],
  ])('%s với gốc %s → %s', (host, root, out) => {
    expect(tenantSubdomain(host, root)).toBe(out);
  });

  it.each([
    ['du-an-xanh.vercel.app', 'tubutree.com'],
    ['tubutree-web-git-main-x.vercel.app', 'tubutree.com'],
    ['ctv-an.example.com', 'tubutree.com'],
    ['ctv-an.nottubutree.com', 'tubutree.com'],
    ['ctv-an.tubutree.com.evil.test', 'tubutree.com'],
    ['a.b.tubutree.com', 'tubutree.com'],
    ['ctv-an.staging.tubutree.com', 'tubutree.com'],
    ['ctv-an.tubutree.com', 'staging.tubutree.com'],
    ['xanh.10.0.0.5.nip.io', 'tubutree.com'],
  ])('%s không thuộc gốc %s → không phải gian hàng', (host, root) => {
    expect(tenantSubdomain(host, root)).toBeNull();
  });

  it.each([
    ['tubutree.com'],
    ['localhost'],
    ['localhost:3000'],
    ['a.b.localhost'],
    ['app.tubutree.com'],
    ['www.tubutree.com'],
    ['admin.tubutree.com'],
    ['api.tubutree.com'],
    ['mail.tubutree.com'],
    ['www.localhost'],
    [''],
  ])('%s → null (host thường hoặc subdomain hệ thống)', (host) => {
    expect(tenantSubdomain(host)).toBeNull();
  });

  // Nhãn đi thẳng vào đường dẫn rewrite `/s/<nhãn>`: ký tự ngoài nhãn DNS đổi được đường dẫn hoặc sinh trang ISR rác.
  it.each([
    ['a?x=1.tubutree.com'],
    ['a#b.tubutree.com'],
    ['a%2fb.tubutree.com'],
    ['a/b.tubutree.com'],
    ['a\\b.tubutree.com'],
    ['a b.tubutree.com'],
    ['a_b.tubutree.com'],
    ['-abc.tubutree.com'],
    ['abc-.tubutree.com'],
    ['ctv-ân.tubutree.com'],
    [`${'a'.repeat(64)}.tubutree.com`],
    ['a?x=1.localhost'],
  ])('%s → null (nhãn không đúng dạng nhãn DNS)', (host) => {
    expect(tenantSubdomain(host)).toBeNull();
  });

  it('nhãn DNS hợp lệ ngắn nhất và dài nhất vẫn là gian hàng', () => {
    expect(tenantSubdomain('a.tubutree.com')).toBe('a');
    expect(tenantSubdomain(`${'a'.repeat(63)}.tubutree.com`)).toBe('a'.repeat(63));
  });
});

describe('isLegacyAppHost', () => {
  it.each(['app.tubutree.com', 'APP.TubuTree.com', 'app.tubutree.com:443', 'app.tubutree.com:3000'])('%s là host cũ app.', (host) => {
    expect(isLegacyAppHost(host)).toBe(true);
  });

  it.each(['tubutree.com', 'www.tubutree.com', 'ctv-an.tubutree.com', 'api.tubutree.com', 'notapp.tubutree.com', 'app.tubutree.com.evil.test', 'x.app.tubutree.com', 'app.localhost', 'localhost:3000', ''])(
    '%s không phải host cũ app.',
    (host) => {
      expect(isLegacyAppHost(host)).toBe(false);
    },
  );

  it('theo tên miền gốc truyền vào (staging)', () => {
    expect(isLegacyAppHost('app.staging.tubutree.com', 'staging.tubutree.com')).toBe(true);
    expect(isLegacyAppHost('app.tubutree.com', 'staging.tubutree.com')).toBe(false);
  });
});

describe('isLegacyAppRedirectOn / legacyAppRedirectTarget (cờ LEGACY_APP_HOST_REDIRECT)', () => {
  const base = { enabled: true, host: 'app.tubutree.com', pathname: '/san-pham/x', search: '?ref=A&utm_source=zalo', siteUrl: 'https://tubutree.com' };

  it('chỉ 1/true/on/yes (không phân biệt hoa thường) mới bật; trống và giá trị lạ là tắt', async () => {
    const { isLegacyAppRedirectOn } = await import('./tenant-subdomain');
    for (const v of ['1', 'true', 'TRUE', ' on ', 'Yes']) expect(isLegacyAppRedirectOn(v), v).toBe(true);
    for (const v of [undefined, null, '', '0', 'false', 'off', 'no', 'enabled', '2']) expect(isLegacyAppRedirectOn(v as string | undefined), String(v)).toBe(false);
  });

  it('giữ nguyên đường dẫn và toàn bộ query của link hoa hồng, utm, thẻ, mã', async () => {
    const { legacyAppRedirectTarget } = await import('./tenant-subdomain');
    expect(legacyAppRedirectTarget(base)).toBe('https://tubutree.com/san-pham/x?ref=A&utm_source=zalo');
    expect(legacyAppRedirectTarget({ ...base, pathname: '/product/x', search: '?ref=A' })).toBe('https://tubutree.com/product/x?ref=A');
    expect(legacyAppRedirectTarget({ ...base, pathname: '/quet-ma', search: '?card=c1&n=001' })).toBe('https://tubutree.com/quet-ma?card=c1&n=001');
    expect(legacyAppRedirectTarget({ ...base, pathname: '/dang-nhap', search: '?next=%2Fgio-hang' })).toBe('https://tubutree.com/dang-nhap?next=%2Fgio-hang');
    expect(legacyAppRedirectTarget({ ...base, pathname: '/dang-nhap/callback', search: '?code=1' })).toBeNull();
    expect(legacyAppRedirectTarget({ ...base, pathname: '/dang-nhap/google', search: '?code=1' })).toBeNull();
    expect(legacyAppRedirectTarget({ ...base, pathname: '/', search: '' })).toBe('https://tubutree.com/');
    expect(legacyAppRedirectTarget({ ...base, pathname: '/s/an', search: '?q=%C4%91%C3%A1' })).toBe('https://tubutree.com/s/an?q=%C4%91%C3%A1');
  });

  it('cờ tắt, host khác app.*, gian hàng CTV, host lạ: null', async () => {
    const { legacyAppRedirectTarget } = await import('./tenant-subdomain');
    expect(legacyAppRedirectTarget({ ...base, enabled: false })).toBeNull();
    for (const host of ['tubutree.com', 'www.tubutree.com', 'ctv-an.tubutree.com', 'app.example.com', 'app.tubutree.com.evil.test']) {
      expect(legacyAppRedirectTarget({ ...base, host }), host).toBeNull();
    }
  });

  it('host app. có cổng và hoa/thường vẫn chuyển', async () => {
    const { legacyAppRedirectTarget } = await import('./tenant-subdomain');
    expect(legacyAppRedirectTarget({ ...base, host: 'APP.Tubutree.com:443' })).toBe('https://tubutree.com/san-pham/x?ref=A&utm_source=zalo');
  });

  it('ảnh xem trước /opengraph-image* được miễn; đường dẫn gần giống thì vẫn chuyển', async () => {
    const { legacyAppRedirectTarget } = await import('./tenant-subdomain');
    for (const pathname of ['/opengraph-image', '/opengraph-image.png', '/opengraph-image-abc', '/opengraph-image/x']) {
      expect(legacyAppRedirectTarget({ ...base, pathname }), pathname).toBeNull();
    }
    expect(legacyAppRedirectTarget({ ...base, pathname: '/opengraph-imagery' })).not.toBeNull();
    expect(legacyAppRedirectTarget({ ...base, pathname: '/x/opengraph-image.png' })).not.toBeNull();
  });

  it('SITE_URL hỏng hoặc chính là app.* (vòng lặp) hoặc không phải http(s): null', async () => {
    const { legacyAppRedirectTarget } = await import('./tenant-subdomain');
    for (const siteUrl of ['', 'tubutree.com', 'https://app.tubutree.com', 'https://APP.tubutree.com:8443', 'javascript:alert(1)', 'ftp://tubutree.com']) {
      expect(legacyAppRedirectTarget({ ...base, siteUrl }), siteUrl).toBeNull();
    }
  });

  it('đường dẫn bắt đầu // không đổi được host đích (đích luôn là SITE_URL)', async () => {
    const { legacyAppRedirectTarget } = await import('./tenant-subdomain');
    const t = legacyAppRedirectTarget({ ...base, pathname: '//evil.com/x', search: '' })!;
    expect(new URL(t).host).toBe('tubutree.com');
  });
});
