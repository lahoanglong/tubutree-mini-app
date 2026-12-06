import { BadRequestException } from '@nestjs/common';
import { IDEMPOTENCY_KEY_RE, parseIdempotencyKey } from './idempotency-key';

describe('parseIdempotencyKey (P-T2-513)', () => {
  it('vắng, rỗng hoặc chỉ khoảng trắng → undefined (không khoá), không ném', () => {
    for (const raw of [undefined, null, '', '   ', '\t\n']) expect(parseIdempotencyKey(raw)).toBeUndefined();
  });

  it('UUID và khoá idk-… do web/Mini sinh hợp lệ; cắt khoảng trắng hai đầu', () => {
    const uuid = '3f2b1c4e-8a9d-4f60-b7c1-1234567890ab';
    expect(parseIdempotencyKey(uuid)).toBe(uuid);
    expect(parseIdempotencyKey('idk-lq3x9a-k2j4h8s1d0')).toBe('idk-lq3x9a-k2j4h8s1d0');
    expect(parseIdempotencyKey(`  ${uuid}  `)).toBe(uuid);
  });

  it('quá ngắn (7), quá dài (129, 3000), ký tự lạ, khoảng trắng giữa → 400', () => {
    for (const bad of ['a'.repeat(7), 'a'.repeat(129), 'x'.repeat(3000), 'abc def ghi jkl', 'khoá-tiếng-việt-12345', 'a;b;c;d;e;f;g;h']) {
      expect(() => parseIdempotencyKey(bad)).toThrow(BadRequestException);
    }
    expect(IDEMPOTENCY_KEY_RE.test('a'.repeat(8))).toBe(true);
    expect(IDEMPOTENCY_KEY_RE.test('a'.repeat(128))).toBe(true);
  });
});
