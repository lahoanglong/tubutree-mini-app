import { validateShortLinkTarget } from './short-link-target';

describe('validateShortLinkTarget', () => {
  it('nhận host trong allowlist và chuẩn hoá', () => {
    expect(validateShortLinkTarget('https://tubutree.com/san-pham/x?a=1')).toEqual({ ok: true, url: 'https://tubutree.com/san-pham/x?a=1' });
    expect(validateShortLinkTarget('https://WWW.TubuTree.com/')).toEqual({ ok: true, url: 'https://www.tubutree.com/' });
    expect(validateShortLinkTarget('https://blog.tubutree.com/bai').ok).toBe(true);
  });
  it.each([
    ['//evil.com'],
    ['https://evil.com/'],
    ['https://tubutree.com@evil.com/'],
    ['https://user:pw@tubutree.com/'],
    ['https://tubutree.com:8443/'],
    ['https://tubutree.com:443/'],
    ['https://tubutree.com.evil.com/'],
    ['https://eviltubutree.com/'],
    ['http://tubutree.com/'],
    ['javascript:alert(1)'],
    ['data:text/html,x'],
    ['https:tubutree.com'],
    ['https://tubutree.com\\@evil.com'],
    ['https://tubutree.com/\n'],
    ['https://tubutree.com/ a'],
    ['/tai-khoan'],
    [''],
    ['https://tubutree.com/' + 'a'.repeat(2100)],
  ])('từ chối %j', (u) => {
    expect(validateShortLinkTarget(u).ok).toBe(false);
  });
  it('từ chối kiểu không phải chuỗi', () => {
    expect(validateShortLinkTarget(undefined).ok).toBe(false);
    expect(validateShortLinkTarget({ toString: () => 'https://tubutree.com' }).ok).toBe(false);
  });
});
