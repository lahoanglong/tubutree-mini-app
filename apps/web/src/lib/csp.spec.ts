import { describe, expect, it } from 'vitest';
import { buildCsp } from './csp.mjs';

describe('buildCsp: Meta Pixel (R62b B3)', () => {
  const policy = buildCsp({ apiBaseUrl: 'https://api.example.com' }).policy;
  const directive = (name: string) => policy.split('; ').find((d) => d.startsWith(`${name} `)) ?? '';

  it('script-src cho phép bộ nạp pixel, connect-src cho phép nơi pixel gửi sự kiện', () => {
    expect(directive('script-src')).toContain('https://connect.facebook.net');
    expect(directive('connect-src')).toContain('https://www.facebook.com');
    expect(directive('connect-src')).toContain('https://connect.facebook.net');
  });

  it('không mở rộng sang nguồn khác (default-src vẫn chỉ self)', () => {
    expect(directive('default-src')).toBe("default-src 'self'");
  });
});
