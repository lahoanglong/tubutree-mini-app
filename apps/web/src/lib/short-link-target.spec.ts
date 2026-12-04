import { describe, expect, it } from 'vitest';
import { isSafeShortLinkTarget } from './short-link-target';

describe('isSafeShortLinkTarget', () => {
  it.each(['https://tubutree.com/', 'https://www.tubutree.com/a?b=1', 'https://blog.tubutree.com/x'])('nhận %s', (u) => {
    expect(isSafeShortLinkTarget(u)).toBe(true);
  });
  it.each([
    '//evil.com',
    'https://evil.com',
    'https://tubutree.com@evil.com/',
    'https://user:pw@tubutree.com/',
    'https://tubutree.com:8443/',
    'https://tubutree.com:443/',
    'https://tubutree.com.evil.com/',
    'http://tubutree.com/',
    'javascript:alert(1)',
    'https://tubutree.com\\@evil.com',
    'https://tubutree.com/ x',
    '',
    undefined,
    42,
  ])('từ chối %s', (u) => {
    expect(isSafeShortLinkTarget(u)).toBe(false);
  });
});
